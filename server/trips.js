// Trips, members and requests to create a trip (all in DynamoDB; see db.js).
//
//   admin   - a phone in ADMIN_PHONES. Approves new trips; can manage every trip.
//   owner   - the person a trip was created for. Approves who joins it.
//   member  - approved by the owner; can view, add and save photos, add expenses.
//   pending / declined / removed - asked to join; can't see anything yet.

import crypto from 'node:crypto';
import * as db from './db.js';
import { getJson } from './s3.js';

// ---------------------------------------------------------------------------
// Codes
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

/** Time-ordered random id (sorts by creation time). */
export const newId = () => Date.now().toString(36).padStart(9, '0') + crypto.randomBytes(4).toString('hex');

// Simple per-key lock, so two taps on Approve can't both create a trip.
const locks = new Map();
export function withLock(key, fn) {
  const run = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => locks.get(key) === tail && locks.delete(key));
  return run;
}

// ---------------------------------------------------------------------------
// Trips
// ---------------------------------------------------------------------------

const tripPK = (code) => `TRIP#${code}`;

export async function getTrip(code) {
  const trip = await db.get(tripPK(code), 'META');
  if (trip) return trip;
  return importLegacyTrip(code);
}

// Trips made before the database existed live in S3 as trips/<CODE>/trip.json.
// Bring one over the first time it's opened. Old approvals were tied to devices,
// not phone numbers, so there's no owner: the admin manages it and people re-join.
async function importLegacyTrip(code) {
  const legacy = await getJson(`trips/${code}/trip.json`).catch(() => null);
  if (!legacy?.name) return null;
  const trip = {
    PK: tripPK(code),
    SK: 'META',
    code,
    name: legacy.name,
    ownerPhone: null,
    ownerName: null,
    createdAt: Date.parse(legacy.createdAt) || Date.now(),
    legacy: true,
  };
  await db.put(trip, { onlyIfMissing: true }).catch((err) => {
    if (!db.isConditionFailed(err)) throw err;
  });
  return db.get(tripPK(code), 'META');
}

export async function createTrip({ name, owner }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    const now = Date.now();
    try {
      await db.put(
        { PK: tripPK(code), SK: 'META', code, name, ownerPhone: owner.phone, ownerName: owner.name, createdAt: now },
        { onlyIfMissing: true },
      );
    } catch (err) {
      if (db.isConditionFailed(err)) continue; // code taken
      throw err;
    }
    // The owner is a member too (shows in "my trips", splits expenses).
    await putMember(code, { phone: owner.phone, name: owner.name, status: 'approved', owner: true, requestedAt: now, decidedAt: now });
    return code;
  }
  throw new Error('Could not find a free trip code');
}

/** Everything stored under a trip: meta, members, expenses, payments. */
export async function tripItems(code) {
  const items = await db.query(tripPK(code));
  return {
    meta: items.find((i) => i.SK === 'META') ?? null,
    members: items.filter((i) => i.SK.startsWith('MEMBER#')),
    expenses: items.filter((i) => i.SK.startsWith('EXP#')),
    payments: items.filter((i) => i.SK.startsWith('PAY#')),
  };
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const memberSK = (phone) => `MEMBER#${phone}`;

function putMember(code, m) {
  return db.put({
    PK: tripPK(code),
    SK: memberSK(m.phone),
    GSI1PK: `USER#${m.phone}`,
    GSI1SK: `TRIP#${code}`,
    code,
    ...m,
  });
}

export const getMember = (code, phone) => db.get(tripPK(code), memberSK(phone));
export const getMembers = async (code) => db.query(tripPK(code), 'MEMBER#');

const MAX_PENDING_PER_TRIP = 50;

/** Resolves with { member, isNew } (isNew: worth notifying the owner). */
export function requestJoin(code, user) {
  return withLock(`member:${code}:${user.phone}`, async () => {
    const existing = await getMember(code, user.phone);
    if (existing?.status === 'approved' || existing?.status === 'pending') return { member: existing, isNew: false };
    const pending = (await getMembers(code)).filter((m) => m.status === 'pending').length;
    if (pending >= MAX_PENDING_PER_TRIP) {
      throw Object.assign(new Error('Too many people are waiting to join this event.'), { status: 429 });
    }
    const member = { phone: user.phone, name: user.name, status: 'pending', requestedAt: Date.now(), decidedAt: null };
    await putMember(code, member);
    return { member, isNew: true };
  });
}

/** status: approved | declined | removed. Resolves with the member or null. */
export async function setMemberStatus(code, phone, status, extra = {}) {
  return db.update(tripPK(code), memberSK(phone), { status, decidedAt: Date.now(), ...extra });
}

export const setMemberFields = (code, phone, fields) => db.update(tripPK(code), memberSK(phone), fields);

/** The user's role in a trip: admin | owner | member | pending | declined | removed | none. */
export function roleOf({ user, isAdmin, trip, member }) {
  if (isAdmin) return 'admin';
  if (!user) return 'none';
  if (trip.ownerPhone && trip.ownerPhone === user.phone) return 'owner';
  if (!member) return 'none';
  return member.status === 'approved' ? 'member' : member.status;
}

export const canView = (role) => role === 'admin' || role === 'owner' || role === 'member';
export const canManage = (role) => role === 'admin' || role === 'owner';

export const publicMember = (m) => ({
  phone: m.phone,
  name: m.name,
  status: m.status,
  owner: Boolean(m.owner),
  requestedAt: m.requestedAt,
  decidedAt: m.decidedAt ?? null,
});

/** Trips the user owns, joined or asked to join, newest first. */
export async function myTrips(phone) {
  const memberships = await db.query(`USER#${phone}`, 'TRIP#', { index: 'GSI1' });
  const trips = await Promise.all(
    memberships.map(async (m) => {
      const t = await db.get(tripPK(m.code), 'META');
      return t && { code: t.code, name: t.name, status: m.status, owner: Boolean(m.owner), createdAt: t.createdAt };
    }),
  );
  return trips.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}

// ---------------------------------------------------------------------------
// Requests to create a trip
// ---------------------------------------------------------------------------

const REQ_PK = 'REQUESTS';
const reqSK = (id) => `REQ#${id}`;

export async function listRequests() {
  const all = await db.query(REQ_PK, 'REQ#');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export const getRequest = (id) => db.get(REQ_PK, reqSK(id));

const MAX_PENDING_PER_USER = 3;
const MAX_PENDING_TOTAL = 30;

export async function createRequest({ tripName, user }) {
  const pending = (await listRequests()).filter((r) => r.status === 'pending');
  if (pending.filter((r) => r.phone === user.phone).length >= MAX_PENDING_PER_USER) {
    throw Object.assign(new Error('You already have events waiting for approval.'), { status: 429 });
  }
  if (pending.length >= MAX_PENDING_TOTAL) {
    throw Object.assign(new Error('Too many events are waiting for approval. Try again later.'), { status: 429 });
  }
  const id = crypto.randomBytes(6).toString('hex');
  const r = { PK: REQ_PK, SK: reqSK(id), id, tripName, phone: user.phone, name: user.name, status: 'pending', createdAt: Date.now() };
  await db.put(r);
  return r;
}

export const updateRequest = (id, fields) => db.update(REQ_PK, reqSK(id), fields);

/** Approve (creates the trip, owned by the requester) or decline. Safe to call twice. */
export function decideRequest(id, approve) {
  return withLock(`request:${id}`, async () => {
    const r = await getRequest(id);
    if (!r || r.status !== 'pending') return r;
    const changes = { status: approve ? 'approved' : 'declined', decidedAt: Date.now() };
    if (approve) changes.tripCode = await createTrip({ name: r.tripName, owner: { phone: r.phone, name: r.name } });
    return db.update(REQ_PK, reqSK(id), changes);
  });
}

export const publicRequest = ({ id, tripName, name, phone, status, createdAt, decidedAt, tripCode }) => ({
  id,
  tripName,
  name,
  phone,
  status,
  createdAt,
  decidedAt: decidedAt ?? null,
  tripCode: tripCode ?? null,
});
