// Who may do what.
//
//   admin   - you. A device becomes admin by opening /admin?key=<ADMIN_KEY> once.
//             Approves new trips; can manage every trip.
//   owner   - the person a trip was created for. Approves who joins it.
//   member  - approved by the owner; can view, add and save photos.
//   pending / declined / removed - asked to join; can't see anything yet.
//
// There are no accounts. Each browser makes a random "device key" and sends it
// with every request; the server only stores its SHA-256 hash.
//
// Storage (all in the bucket, so the IAM policy for trips/* already covers it):
//   trips/<CODE>/trip.json      { name, createdAt, owner: { hash, name }, adminOwned }
//   trips/<CODE>/members.json   { members: [{ id, hash, name, status, requestedAt, decidedAt }] }
//   trips/_requests/<id>.json   requests to create a trip
//
// Caches below assume ONE server instance (true on Render's free plan), which
// also lets a simple in-process lock keep writes to members.json from racing.

import crypto from 'node:crypto';
import { getJson, putJson, listObjects, isConflict } from './s3.js';

// ---------------------------------------------------------------------------
// Keys & signatures
// ---------------------------------------------------------------------------

const ADMIN_KEY = process.env.ADMIN_KEY || '';
export const adminConfigured = ADMIN_KEY.length >= 16;

const signingKey = crypto
  .createHash('sha256')
  .update(`tripshare-signing:${ADMIN_KEY || crypto.randomBytes(32).toString('hex')}`)
  .digest();

export const sign = (text) => crypto.createHmac('sha256', signingKey).update(text).digest('base64url').slice(0, 32);

export function verify(text, sig) {
  const expected = Buffer.from(sign(text));
  const given = Buffer.from(String(sig ?? ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

export function isAdmin(req) {
  if (!adminConfigured) return false;
  return crypto.timingSafeEqual(sha256(req.get('x-admin-key') ?? ''), sha256(ADMIN_KEY));
}

// The device key arrives in the X-Device-Key header (saved by the page) and in
// an HttpOnly cookie (set by the server). The cookie is the backup: Safari wipes
// page-saved data after 7 days without a visit, but not server-set cookies.
export const DEVICE_COOKIE = 'ts_device';
const DEVICE_KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
export const validDeviceKey = (key) => typeof key === 'string' && DEVICE_KEY_RE.test(key);
export const newDeviceKey = () => crypto.randomBytes(32).toString('base64url');

export function readCookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

// Cookie first: it's the longer-lived identity. The header is used when there's
// no cookie (e.g. cookies blocked), and the two are normally the same anyway.
export function deviceKeyOf(req) {
  const cookie = readCookie(req, DEVICE_COOKIE);
  if (validDeviceKey(cookie)) return cookie;
  const header = req.get('x-device-key');
  return validDeviceKey(header) ? header : null;
}

export function deviceHash(req) {
  const key = deviceKeyOf(req);
  return key ? sha256(key).toString('hex') : null;
}

// ---------------------------------------------------------------------------
// Per-key lock: runs fn after any earlier fn for the same key has finished
// ---------------------------------------------------------------------------

const locks = new Map();
function withLock(key, fn) {
  const run = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => locks.get(key) === tail && locks.delete(key));
  return run;
}

// ---------------------------------------------------------------------------
// Trips
// ---------------------------------------------------------------------------

// No I, L, O, 0, 1 so codes are easy to read out loud and type.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export function normalizeCode(raw) {
  const code = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(code) ? code : null;
}

function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}

const tripKey = (code) => `trips/${code}/trip.json`;
const tripCache = new Map();

export async function getTrip(code) {
  if (tripCache.has(code)) return tripCache.get(code);
  const trip = await getJson(tripKey(code));
  if (trip) tripCache.set(code, trip);
  return trip;
}

/** owner: { hash, name }. Resolves with the new code. */
export async function createTrip({ name, owner, adminOwned }) {
  const trip = { name, createdAt: new Date().toISOString(), owner, adminOwned };
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    try {
      await putJson(tripKey(code), trip, { onlyIfMissing: true }); // never overwrite on a collision
      tripCache.set(code, trip);
      return code;
    } catch (err) {
      if (!isConflict(err)) throw err;
    }
  }
  throw new Error('Could not find a free trip code');
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const membersKey = (code) => `trips/${code}/members.json`;
const memberCache = new Map();

async function loadMembers(code) {
  if (!memberCache.has(code)) memberCache.set(code, (await getJson(membersKey(code)))?.members ?? []);
  return memberCache.get(code);
}

export const getMembers = loadMembers;

/** mutate(list) edits a copy in place and returns anything; the copy is saved. */
function updateMembers(code, mutate) {
  return withLock(`members:${code}`, async () => {
    const list = structuredClone(await loadMembers(code));
    const result = mutate(list);
    await putJson(membersKey(code), { members: list });
    memberCache.set(code, list);
    return result;
  });
}

const MAX_PENDING_PER_TRIP = 50;

/** Resolves with { member, isNew } (isNew: worth notifying the owner). */
export function requestJoin(code, hash, name) {
  return updateMembers(code, (list) => {
    let member = list.find((m) => m.hash === hash);
    if (member?.status === 'approved' || member?.status === 'pending') {
      return { member, isNew: false };
    }
    if (list.filter((m) => m.status === 'pending').length >= MAX_PENDING_PER_TRIP) {
      throw Object.assign(new Error('Too many people are waiting to join this trip.'), { status: 429 });
    }
    if (member) {
      Object.assign(member, { name, status: 'pending', requestedAt: Date.now(), decidedAt: null });
    } else {
      member = { id: crypto.randomBytes(4).toString('hex'), hash, name, status: 'pending', requestedAt: Date.now() };
      list.push(member);
    }
    return { member, isNew: true };
  });
}

/** status: approved | declined | removed. Resolves with the member or null. */
export function setMemberStatus(code, id, status, extra = {}) {
  return updateMembers(code, (list) => {
    const member = list.find((m) => m.id === id);
    if (!member) return null;
    Object.assign(member, { status, decidedAt: Date.now(), ...extra });
    return member;
  });
}

export const publicMember = ({ id, name, status, requestedAt, decidedAt }) => ({
  id,
  name,
  status,
  requestedAt,
  decidedAt: decidedAt ?? null,
});

/** The caller's role in a trip: admin | owner | member | pending | declined | removed | none */
export async function roleIn(req, code, trip) {
  if (isAdmin(req)) return { role: 'admin', name: null };
  const hash = deviceHash(req);
  if (!hash) return { role: 'none' };
  if (trip.owner?.hash === hash) return { role: 'owner', name: trip.owner.name };
  const member = (await loadMembers(code)).find((m) => m.hash === hash);
  if (!member) return { role: 'none' };
  return { role: member.status === 'approved' ? 'member' : member.status, name: member.name };
}

export const canView = (role) => role === 'admin' || role === 'owner' || role === 'member';
export const canManage = (role) => role === 'admin' || role === 'owner';

// ---------------------------------------------------------------------------
// Requests to create a trip
// ---------------------------------------------------------------------------

const REQUESTS_PREFIX = 'trips/_requests/';
const requestKey = (id) => `${REQUESTS_PREFIX}${id}.json`;
const requestCache = new Map();
let requestsLoaded = null;

async function loadRequests() {
  requestsLoaded ??= (async () => {
    const objects = await listObjects(REQUESTS_PREFIX);
    const all = await Promise.all(objects.map((o) => getJson(o.Key)));
    for (const r of all) if (r) requestCache.set(r.id, r);
  })();
  await requestsLoaded;
  return requestCache;
}

async function saveRequest(r) {
  await putJson(requestKey(r.id), r);
  requestCache.set(r.id, r);
}

export async function listRequests() {
  return [...(await loadRequests()).values()].sort((a, b) => b.createdAt - a.createdAt);
}

export async function getRequest(id) {
  return (await loadRequests()).get(id) ?? null;
}

const MAX_PENDING_PER_DEVICE = 3;
const MAX_PENDING_TOTAL = 30;

export async function createRequest({ tripName, name, hash }) {
  const all = await listRequests();
  const pending = all.filter((r) => r.status === 'pending');
  if (pending.filter((r) => r.hash === hash).length >= MAX_PENDING_PER_DEVICE) {
    throw Object.assign(new Error('You already have trips waiting for approval.'), { status: 429 });
  }
  if (pending.length >= MAX_PENDING_TOTAL) {
    throw Object.assign(new Error('Too many trips are waiting for approval. Try again later.'), { status: 429 });
  }
  const r = {
    id: crypto.randomBytes(6).toString('hex'),
    tripName,
    name,
    hash,
    status: 'pending',
    createdAt: Date.now(),
  };
  await saveRequest(r);
  return r;
}

export function updateRequest(id, changes) {
  return withLock(`request:${id}`, async () => {
    const r = await getRequest(id);
    if (!r) return null;
    const next = { ...r, ...changes };
    await saveRequest(next);
    return next;
  });
}

/** Approve (creates the trip, owned by the requester) or decline. Safe to call twice. */
export function decideRequest(id, approve) {
  return withLock(`request:${id}`, async () => {
    const r = await getRequest(id);
    if (!r || r.status !== 'pending') return r;
    const next = { ...r, status: approve ? 'approved' : 'declined', decidedAt: Date.now() };
    if (approve) {
      next.tripCode = await createTrip({
        name: r.tripName,
        owner: { hash: r.hash, name: r.name },
        adminOwned: false,
      });
    }
    await saveRequest(next);
    return next;
  });
}

export const publicRequest = ({ id, tripName, name, status, createdAt, decidedAt, tripCode }) => ({
  id,
  tripName,
  name,
  status,
  createdAt,
  decidedAt: decidedAt ?? null,
  tripCode: tripCode ?? null,
});
