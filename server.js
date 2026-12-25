import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import archiver from 'archiver';
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3, BUCKET, listObjects } from './server/s3.js';
import * as db from './server/db.js';
import * as auth from './server/auth.js';
import * as trips from './server/trips.js';
import * as money from './server/expenses.js';
import { sign, verify, secretConfigured } from './server/sign.js';
import * as telegram from './server/telegram.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DEV = process.argv.includes('--dev');
// Where people reach the app; Render sets RENDER_EXTERNAL_URL automatically.
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(
  /\/$/,
  '',
);

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const VIEW_URL_TTL = 6 * 60 * 60; // seconds a photo link stays valid
const UPLOAD_URL_TTL = 15 * 60; // seconds an upload link stays valid
const ZIP_LINK_TTL = 10 * 60; // seconds a ZIP download link stays valid
const MAX_FILES_PER_REQUEST = 50;
const MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1 GB (long videos)
const MAX_DERIVATIVES_PER_REQUEST = 40;
const MAX_EXPENSES_PER_TRIP = 2000;

const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  'video/x-m4v': 'm4v',
};
const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_TYPE).map(([t, e]) => [e, t]));
TYPE_BY_EXT.jpeg = 'image/jpeg';
const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', '3gp', 'm4v']);
const HEIC_EXTS = new Set(['heic', 'heif']);

// ---------------------------------------------------------------------------
// Photo storage layout (S3)
//   trips/<CODE>/photos/<ts>.<rand>.<who>.<ext>  the original files, never modified
//   trips/<CODE>/thumbs/<photo id>.jpg           small JPG for the grid (all images)
//   trips/<CODE>/previews/<photo id>.jpg         full-size JPG for viewing (HEIC only)
//   trips/<CODE>/receipts/<id>.jpg               expense receipt photos
// <who> is the uploader's name in base64url, so any language survives.
// Trips, people and expenses live in DynamoDB (server/db.js).
// ---------------------------------------------------------------------------

const photosPrefix = (code) => `trips/${code}/photos/`;
const derivedPrefix = (code, kind) => `trips/${code}/${kind === 'thumb' ? 'thumbs' : 'previews'}/`;
const derivedKey = (code, kind, id) => `${derivedPrefix(code, kind)}${id}.jpg`;
const receiptPrefix = (code) => `trips/${code}/receipts/`;

function parsePhotoFile(file) {
  // <ts>.<rand>.<who>.<ext>  (<who> may be empty)
  const parts = file.split('.');
  if (parts.length !== 4) return null;
  const [ts, rand, who, ext] = parts;
  let uploader = '';
  try {
    uploader = Buffer.from(who, 'base64url').toString('utf8');
  } catch {
    /* ignore */
  }
  const e = ext.toLowerCase();
  return {
    id: file,
    uploader,
    uploadedAt: Number(ts) || null,
    ext: e,
    kind: VIDEO_EXTS.has(e) ? 'video' : 'image',
    heic: HEIC_EXTS.has(e),
    downloadName: `${ts}-${rand}.${e}`,
  };
}

function resolveType(file) {
  const ext = String(file.name ?? '').split('.').pop().toLowerCase();
  const type = String(file.type ?? '').toLowerCase();
  if (/^(image|video)\/[\w.+-]+$/.test(type)) {
    return { type, ext: EXT_BY_TYPE[type] ?? (/^[a-z0-9]{2,5}$/.test(ext) ? ext : 'bin') };
  }
  // Some browsers send an empty type (e.g. HEIC on Windows); fall back to the extension.
  if (TYPE_BY_EXT[ext]) return { type: TYPE_BY_EXT[ext], ext: ext === 'jpeg' ? 'jpg' : ext };
  return null;
}

async function listPhotos(code) {
  const prefix = photosPrefix(code);
  const photos = [];
  for (const obj of await listObjects(prefix)) {
    const info = parsePhotoFile(obj.Key.slice(prefix.length));
    if (info) photos.push({ ...info, key: obj.Key, size: obj.Size });
  }
  // Keys start with a timestamp, so S3's sort order is already upload order.
  return photos;
}

async function listDerivedIds(code, kind) {
  const prefix = derivedPrefix(code, kind);
  return new Set((await listObjects(prefix)).map((o) => o.Key.slice(prefix.length).replace(/\.jpg$/, '')));
}

// Sign against the start of the current hour so the same photo gets the same
// URL for an hour, which lets the browser cache images across refreshes.
function viewUrl(key) {
  const hour = 60 * 60 * 1000;
  const signingDate = new Date(Math.floor(Date.now() / hour) * hour);
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), {
    expiresIn: VIEW_URL_TTL,
    signingDate,
  });
}

function uploadUrl(key, contentType, { onlyIfMissing = false } = {}) {
  return getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
      ...(onlyIfMissing ? { IfNoneMatch: '*' } : {}),
    }),
    { expiresIn: UPLOAD_URL_TTL },
  );
}

const derivedUploadUrl = (code, kind, id, opts) => uploadUrl(derivedKey(code, kind, id), 'image/jpeg', opts);
const cleanText = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------------------
// App + small helpers
// ---------------------------------------------------------------------------

const app = express();
const httpServer = http.createServer(app);
app.set('trust proxy', 1); // Render sits behind a proxy; needed for real client IPs and https
app.use(express.json({ limit: '200kb' }));

// Requests that change something must come from this site (defence in depth on
// top of the SameSite cookie). Telegram's webhook is checked by its own secret.
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.path === '/telegram/webhook') return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) return res.status(403).json({ error: 'Bad origin.' });
    } catch {
      return res.status(403).json({ error: 'Bad origin.' });
    }
  }
  next();
});

app.use('/api', auth.attachUser);

// Tiny in-memory rate limiter (per IP), to stop someone spamming requests.
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const recent = (hits.get(req.ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return res.status(429).json({ error: 'Too many requests. Try again later.' });
    recent.push(now);
    hits.set(req.ip, recent);
    next();
  };
}

// Errors thrown with a .status become that response.
const handle = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    next(err);
  });

/**
 * Loads the trip and the caller's role. need: 'view' | 'manage'.
 * Answers 401 / 404 / 403 itself and resolves null when not allowed.
 */
async function loadTrip(req, res, need = 'view') {
  if (!req.user) {
    res.status(401).json({ error: 'Please log in.' });
    return null;
  }
  const code = trips.normalizeCode(req.params.code);
  const trip = code ? await trips.getTrip(code) : null;
  if (!trip) {
    res.status(404).json({ error: 'No event found with that code.' });
    return null;
  }
  const member = await trips.getMember(code, req.user.phone);
  const role = trips.roleOf({ user: req.user, isAdmin: req.isAdmin, trip, member });
  const allowed = need === 'manage' ? trips.canManage(role) : trips.canView(role);
  if (!allowed) {
    res.status(403).json({
      error: need === 'manage' ? 'Only the event owner can do that.' : 'You need to be approved to see this event.',
      status: role,
      tripName: trip.name,
      ownerName: trip.ownerName ?? null,
    });
    return null;
  }
  return { code, trip, role, member };
}

// Links in Telegram messages must be https, so only add them once deployed.
const linkButton = (text, url) => (PUBLIC_URL.startsWith('https://') ? [[{ text, url }]] : []);
const tripRequestLink = (id) => `${PUBLIC_URL}/approve/${id}?sig=${sign(`request:${id}`)}`;

// ---------------------------------------------------------------------------
// Approving things (shared by the app and the Telegram buttons)
// ---------------------------------------------------------------------------

async function decideTripRequest(id, approve) {
  const before = await trips.getRequest(id);
  const r = await trips.decideRequest(id, approve);
  if (r && before?.status === 'pending') {
    const who = telegram.escapeHtml(r.name);
    const what = telegram.escapeHtml(r.tripName);
    telegram.settle(
      r.tgMessageId,
      approve
        ? `✅ Approved: <b>${what}</b> for ${who}\nEvent code: <code>${r.tripCode}</code>`
        : `❌ Declined: <b>${what}</b> requested by ${who}`,
    );
  }
  return r;
}

async function decideMember(code, phone, status) {
  const trip = await trips.getTrip(code);
  if (!trip || trip.ownerPhone === phone) return null; // the owner can't be removed
  const member = await trips.setMemberStatus(code, phone, status);
  if (member?.tgMessageId) {
    const label = { approved: '✅ Approved', declined: '❌ Declined', removed: '🚫 Removed' }[status];
    telegram.settle(
      member.tgMessageId,
      `${label}: ${telegram.escapeHtml(member.name)} → <b>${telegram.escapeHtml(trip.name)}</b>`,
    );
  }
  return member;
}

// ---------------------------------------------------------------------------
// Routes: accounts
// ---------------------------------------------------------------------------

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: auth.publicUser(req.user), telegram: telegram.enabled });
});

app.post(
  '/api/auth/signup',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 10 }),
  handle(async (req, res) => {
    const phone = auth.normalizePhone(req.body?.phone);
    const name = cleanText(req.body?.name, 40);
    const password = req.body?.password;
    if (!phone) throw httpError(400, 'Enter a valid mobile number.');
    if (!name) throw httpError(400, 'Enter your name.');
    const problem = auth.passwordProblem(password);
    if (problem) throw httpError(400, problem);
    const user = await auth.createUser({ phone, name, password });
    await auth.startSession(res, req, phone);
    res.status(201).json({ user: auth.publicUser(user) });
  }),
);

app.post(
  '/api/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 30 }),
  handle(async (req, res) => {
    const phone = auth.normalizePhone(req.body?.phone);
    if (!phone || typeof req.body?.password !== 'string') throw httpError(400, 'Enter your mobile number and password.');
    const user = await auth.verifyLogin(phone, req.body.password);
    if (!user) throw httpError(401, 'Wrong mobile number or password.');
    await auth.startSession(res, req, phone);
    res.json({ user: auth.publicUser(user) });
  }),
);

app.post('/api/auth/logout', handle(async (req, res) => {
  await auth.endSession(req, res);
  res.json({ ok: true });
}));

app.post('/api/me', auth.requireUser, handle(async (req, res) => {
  const name = req.body?.name === undefined ? undefined : cleanText(req.body.name, 40);
  const upiId = req.body?.upiId === undefined ? undefined : cleanText(req.body.upiId, 100).replace(/\s/g, '');
  if (name === '') throw httpError(400, 'Name cannot be empty.');
  if (upiId !== undefined && !auth.validUpi(upiId)) throw httpError(400, 'That UPI ID looks wrong. It should look like name@okaxis.');
  const user = await auth.updateProfile(req.user.phone, { name, upiId });
  res.json({ user: auth.publicUser(user) });
}));

app.post('/api/me/password', auth.requireUser, rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }), handle(async (req, res) => {
  const ok = await auth.verifyLogin(req.user.phone, String(req.body?.current ?? ''));
  if (!ok) throw httpError(400, 'Your current password is wrong.');
  const problem = auth.passwordProblem(req.body?.next);
  if (problem) throw httpError(400, problem);
  await auth.setPassword(req.user.phone, req.body.next);
  await auth.startSession(res, req, req.user.phone); // stay logged in here; other devices are logged out
  res.json({ ok: true });
}));

// Your trips and your trip requests (home page)
app.get('/api/my-trips', auth.requireUser, handle(async (req, res) => {
  const [mine, requests] = await Promise.all([trips.myTrips(req.user.phone), trips.listRequests()]);
  res.set('Cache-Control', 'no-store');
  res.json({
    trips: mine,
    requests: requests
      .filter((r) => r.phone === req.user.phone && r.status !== 'approved')
      .slice(0, 10)
      .map(trips.publicRequest),
  });
}));

// ---------------------------------------------------------------------------
// Routes: trip requests, admin
// ---------------------------------------------------------------------------

// Admin creates a trip directly (and owns it)
app.post('/api/trips', auth.requireAdmin, handle(async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  if (!name) throw httpError(400, 'Give the event a name.');
  const code = await trips.createTrip({ name, owner: { phone: req.user.phone, name: req.user.name } });
  res.status(201).json({ code, name });
}));

// Everyone else asks the admin to create a trip
app.post('/api/trip-requests', auth.requireUser, rateLimit({ windowMs: 60 * 60 * 1000, max: 5 }), handle(async (req, res) => {
  const tripName = cleanText(req.body?.tripName, 80);
  if (!tripName) throw httpError(400, 'Enter an event name.');
  if (!auth.adminConfigured) throw httpError(503, 'This app has no admin set up yet.');
  const r = await trips.createRequest({ tripName, user: req.user });
  const messageId = await telegram.notify(
    `🆕 <b>New event request</b>\n${telegram.escapeHtml(r.name)} (${r.phone}) wants to start <b>${telegram.escapeHtml(tripName)}</b>`,
    [
      [
        { text: '✅ Approve', callback_data: `tr:a:${r.id}` },
        { text: '❌ Decline', callback_data: `tr:d:${r.id}` },
      ],
      ...linkButton('Open in Trip Paglus', tripRequestLink(r.id)),
    ],
  );
  if (messageId) await trips.updateRequest(r.id, { tgMessageId: messageId });
  res.status(201).json(trips.publicRequest(r));
}));

app.get('/api/trip-requests/:id', auth.requireUser, handle(async (req, res) => {
  const r = await trips.getRequest(String(req.params.id));
  if (!r || (r.phone !== req.user.phone && !req.isAdmin)) throw httpError(404, 'Request not found.');
  res.json(trips.publicRequest(r));
}));

app.get('/api/admin/requests', auth.requireAdmin, handle(async (req, res) => {
  const all = await trips.listRequests();
  res.json({ requests: all.slice(0, 50).map(trips.publicRequest) });
}));

// One request: for the admin, or anyone holding the signed link from Telegram
async function requestForApprover(req) {
  const id = String(req.params.id);
  const sig = req.query.sig ?? req.body?.sig;
  if (!req.isAdmin && !verify(`request:${id}`, sig)) throw httpError(403, 'This approval link is not valid.');
  const r = await trips.getRequest(id);
  if (!r) throw httpError(404, 'Request not found.');
  return r;
}

app.get('/api/admin/requests/:id', handle(async (req, res) => {
  res.json(trips.publicRequest(await requestForApprover(req)));
}));

app.post('/api/admin/requests/:id/decide', handle(async (req, res) => {
  const r = await requestForApprover(req);
  res.json(trips.publicRequest(await decideTripRequest(r.id, req.body?.approve === true)));
}));

// No OTP, so a forgotten password is reset by the admin: they get a temporary one to pass on.
app.post('/api/admin/reset-password', auth.requireAdmin, handle(async (req, res) => {
  const phone = auth.normalizePhone(req.body?.phone);
  if (!phone) throw httpError(400, 'Enter a valid mobile number.');
  const user = await auth.getUser(phone);
  if (!user) throw httpError(404, 'No account with that number.');
  const temp = crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8);
  await auth.setPassword(phone, temp);
  res.json({ name: user.name, phone, tempPassword: temp });
}));

// ---------------------------------------------------------------------------
// Routes: trips, members
// ---------------------------------------------------------------------------

app.get('/api/trips/:code', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code, trip, role } = found;
  const [photos, thumbs, previews, members] = await Promise.all([
    listPhotos(code),
    listDerivedIds(code, 'thumb'),
    listDerivedIds(code, 'preview'),
    trips.getMembers(code),
  ]);
  const withUrls = await Promise.all(
    photos.map(async ({ key, ...p }) => ({
      ...p,
      url: await viewUrl(key), // the original
      thumb: thumbs.has(p.id) ? await viewUrl(derivedKey(code, 'thumb', p.id)) : null,
      preview: previews.has(p.id) ? await viewUrl(derivedKey(code, 'preview', p.id)) : null,
    })),
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    code,
    name: trip.name,
    createdAt: trip.createdAt,
    ownerName: trip.ownerName ?? null,
    role,
    pendingCount: trips.canManage(role) ? members.filter((m) => m.status === 'pending').length : 0,
    memberCount: members.filter((m) => m.status === 'approved').length,
    photos: withUrls,
  });
}));

// ---------------------------------------------------------------------------
// Admin: delete photos, delete a whole event
// ---------------------------------------------------------------------------

/** Delete S3 objects, 1,000 per request (S3's limit). Throws if any fail. */
async function deleteKeys(keys) {
  for (let i = 0; i < keys.length; i += 1000) {
    const res = await s3.send(
      new DeleteObjectsCommand({
        Bucket: BUCKET,
        Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
      }),
    );
    if (res.Errors?.length) {
      throw new Error(`Could not delete ${res.Errors.length} file(s): ${res.Errors[0].Code} ${res.Errors[0].Message ?? ''}`);
    }
  }
}

// Remove photos added by mistake: the original plus its thumbnail and preview.
app.post('/api/trips/:code/photos/delete', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  if (!req.isAdmin) throw httpError(403, 'Only an admin can delete photos.');
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (ids.length === 0 || ids.length > 500) throw httpError(400, 'Pick 1 to 500 photos.');
  const { code } = found;
  const existing = new Set((await listPhotos(code)).map((p) => p.id));
  const toDelete = ids.filter((id) => existing.has(id));
  await deleteKeys(
    toDelete.flatMap((id) => [photosPrefix(code) + id, derivedKey(code, 'thumb', id), derivedKey(code, 'preview', id)]),
  );
  console.log(`Admin ${req.user.phone} deleted ${toDelete.length} photo(s) from ${code}`);
  res.json({ deleted: toDelete.length });
}));

// Delete an event for good: every file in S3 and every record in DynamoDB.
app.delete('/api/trips/:code', auth.requireAdmin, handle(async (req, res) => {
  const code = trips.normalizeCode(req.params.code);
  const trip = code ? await trips.getTrip(code) : null;
  if (!trip) throw httpError(404, 'No event found with that code.');
  if (trips.normalizeCode(req.body?.confirm) !== code) throw httpError(400, 'Type the event code to confirm.');

  // Files first (this includes any old trips/<CODE>/trip.json, which would
  // otherwise bring the event back), then the database records.
  const files = (await listObjects(`trips/${code}/`)).map((o) => o.Key);
  await deleteKeys(files);
  const items = await db.query(`TRIP#${code}`);
  for (let i = 0; i < items.length; i += 5) {
    await Promise.all(items.slice(i, i + 5).map((it) => db.remove(it.PK, it.SK)));
  }
  console.log(`Admin ${req.user.phone} deleted event ${code} "${trip.name}" (${files.length} files, ${items.length} records)`);
  res.json({ ok: true, files: files.length, records: items.length });
}));

// Ask to join a trip (admins are let straight in)
app.post('/api/trips/:code/join', auth.requireUser, rateLimit({ windowMs: 60 * 60 * 1000, max: 20 }), handle(async (req, res) => {
  const code = trips.normalizeCode(req.params.code);
  const trip = code ? await trips.getTrip(code) : null;
  if (!trip) throw httpError(404, 'No event found with that code.');
  const existing = await trips.getMember(code, req.user.phone);
  if (existing?.status === 'approved' || trip.ownerPhone === req.user.phone) return res.json({ status: 'approved' });

  const result = await trips.requestJoin(code, req.user);
  if (req.isAdmin) {
    await trips.setMemberStatus(code, req.user.phone, 'approved');
    return res.json({ status: 'approved' });
  }
  // You get a Telegram ping for trips you own (and old trips with no owner, which
  // only you can manage); other owners see requests in the app.
  const adminOwned = !trip.ownerPhone || auth.isAdminPhone(trip.ownerPhone);
  if (result.isNew && adminOwned) {
    const messageId = await telegram.notify(
      `🙋 <b>${telegram.escapeHtml(req.user.name)}</b> (${req.user.phone}) wants to join <b>${telegram.escapeHtml(trip.name)}</b>`,
      [
        [
          { text: '✅ Approve', callback_data: `jm:a:${code}:${req.user.phone}` },
          { text: '❌ Decline', callback_data: `jm:d:${code}:${req.user.phone}` },
        ],
      ],
    );
    if (messageId) await trips.setMemberFields(code, req.user.phone, { tgMessageId: messageId });
  }
  res.json({ status: result.member.status });
}));

app.get('/api/trips/:code/members', handle(async (req, res) => {
  const found = await loadTrip(req, res, 'manage');
  if (!found) return;
  const members = await trips.getMembers(found.code);
  res.json({ ownerName: found.trip.ownerName ?? null, members: members.map(trips.publicMember) });
}));

app.post('/api/trips/:code/members/:phone', handle(async (req, res) => {
  const found = await loadTrip(req, res, 'manage');
  if (!found) return;
  const status = req.body?.status;
  if (!['approved', 'declined', 'removed'].includes(status)) throw httpError(400, 'Unknown status.');
  const member = await decideMember(found.code, String(req.params.phone), status);
  if (!member) throw httpError(404, 'Person not found.');
  res.json({ member: trips.publicMember(member) });
}));

// ---------------------------------------------------------------------------
// Routes: photos
// ---------------------------------------------------------------------------

app.post('/api/trips/:code/uploads', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code } = found;

  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  if (files.length === 0) throw httpError(400, 'No files given.');
  if (files.length > MAX_FILES_PER_REQUEST) throw httpError(400, `At most ${MAX_FILES_PER_REQUEST} files per request.`);

  const whoPart = Buffer.from(req.user.name, 'utf8').toString('base64url');
  const now = Date.now();
  const uploads = [];
  for (const [i, file] of files.entries()) {
    const resolved = resolveType(file);
    if (!resolved) throw httpError(400, `"${file.name}" is not a photo or video.`);
    if (!(Number(file.size) > 0) || Number(file.size) > MAX_FILE_BYTES) {
      throw httpError(400, `"${file.name}" is empty or larger than 1 GB.`);
    }
    // now + i keeps the order the files were picked in
    const id = `${now + i}.${crypto.randomBytes(4).toString('hex')}.${whoPart}.${resolved.ext}`;
    uploads.push({
      id,
      url: await uploadUrl(photosPrefix(code) + id, resolved.type),
      contentType: resolved.type,
      thumbUrl: resolved.type.startsWith('image/') ? await derivedUploadUrl(code, 'thumb', id) : null,
      previewUrl: HEIC_EXTS.has(resolved.ext) ? await derivedUploadUrl(code, 'preview', id) : null,
    });
  }
  res.json({ uploads });
}));

// Fill in missing thumbs/previews; can never overwrite an existing one.
app.post('/api/trips/:code/derivatives', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code } = found;
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0 || items.length > MAX_DERIVATIVES_PER_REQUEST) {
    throw httpError(400, `Send 1 to ${MAX_DERIVATIVES_PER_REQUEST} items.`);
  }
  const photos = new Map((await listPhotos(code)).map((p) => [p.id, p]));
  const urls = [];
  for (const { id, kind } of items) {
    const photo = photos.get(id);
    if (!photo || photo.kind !== 'image') continue;
    if (kind !== 'thumb' && !(kind === 'preview' && photo.heic)) continue;
    urls.push({ id, kind, url: await derivedUploadUrl(code, kind, id, { onlyIfMissing: true }) });
  }
  res.json({ urls });
}));

// A short-lived link for the ZIP (a plain link download keeps working without JS)
app.post('/api/trips/:code/zip-link', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const exp = Math.floor(Date.now() / 1000) + ZIP_LINK_TTL;
  res.json({ url: `/api/trips/${found.code}/download.zip?exp=${exp}&sig=${sign(`zip:${found.code}:${exp}`)}` });
}));

app.get('/api/trips/:code/download.zip', handle(async (req, res) => {
  const code = trips.normalizeCode(req.params.code);
  const exp = Number(req.query.exp);
  if (!code || !(exp > Date.now() / 1000) || !verify(`zip:${code}:${exp}`, req.query.sig)) {
    return res.status(403).send('This download link has expired. Go back and tap ZIP again.');
  }
  const trip = await trips.getTrip(code);
  if (!trip) return res.status(404).send('Event not found.');
  const photos = await listPhotos(code);

  const safeName = trip.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || code;
  res.attachment(`${safeName}.zip`);
  const archive = archiver('zip', { store: true }); // photos are already compressed
  let aborted = false;
  res.on('close', () => {
    if (!res.writableFinished) {
      aborted = true;
      archive.abort();
    }
  });
  archive.on('error', (err) => {
    console.error('zip error', err);
    res.destroy(err);
  });
  archive.pipe(res);
  for (const p of photos) {
    if (aborted) return;
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: p.key }));
    await new Promise((resolve) => {
      archive.once('entry', resolve);
      archive.append(obj.Body, { name: p.downloadName });
    });
  }
  if (!aborted) await archive.finalize();
}));

// ---------------------------------------------------------------------------
// Routes: expenses (Splitwise)
// ---------------------------------------------------------------------------

const todayIso = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); // India date

/** Approved people in the trip, with current names and UPI IDs from their profiles. */
async function tripPeople(members) {
  const approved = members.filter((m) => m.status === 'approved');
  return Promise.all(
    approved.map(async (m) => {
      const u = await auth.getUser(m.phone);
      return { phone: m.phone, name: u?.name ?? m.name, upiId: u?.upiId ?? '', owner: Boolean(m.owner) };
    }),
  );
}

app.get('/api/trips/:code/expenses', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code, role } = found;
  const { members, expenses, payments } = await trips.tripItems(code);
  const people = await tripPeople(members);

  // People who left but still appear in old expenses keep their name.
  const names = Object.fromEntries(members.map((m) => [m.phone, m.name]));
  for (const p of people) names[p.phone] = p.name;

  const net = money.balances(expenses, payments);
  const byCategory = {};
  for (const e of expenses) byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amountPaise;

  const list = await Promise.all(
    expenses
      .sort((a, b) => (b.date === a.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date)))
      .map(async (e) => ({
        ...money.publicExpense(e),
        receiptUrl: e.receiptKey ? await viewUrl(e.receiptKey) : null,
      })),
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    me: req.user.phone,
    canManage: trips.canManage(role),
    people,
    names,
    categories: money.CATEGORIES,
    expenses: list,
    payments: payments.sort((a, b) => b.createdAt - a.createdAt).map(money.publicPayment),
    balances: net,
    suggestions: money.settleUp(net),
    byCategory,
    totalPaise: expenses.reduce((s, e) => s + e.amountPaise, 0),
  });
}));

// Upload link for a receipt photo (the browser converts it to JPG first)
app.post('/api/trips/:code/receipts', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const key = `${receiptPrefix(found.code)}${trips.newId()}.jpg`;
  res.json({ key, url: await uploadUrl(key, 'image/jpeg') });
}));

/** Validates an expense from the request body. existing: the expense being edited. */
async function readExpense(req, code, existing) {
  const b = req.body ?? {};
  const description = cleanText(b.description, 80);
  if (!description) throw httpError(400, 'What was it for?');
  const amountPaise = money.toPaise(b.amount);
  if (!amountPaise) throw httpError(400, 'Enter an amount.');

  const people = new Set((await trips.getMembers(code)).filter((m) => m.status === 'approved').map((m) => m.phone));
  // When editing, people who have since left can stay in it.
  if (existing) {
    people.add(existing.paidBy);
    Object.keys(existing.split).forEach((p) => people.add(p));
  }
  const paidBy = String(b.paidBy ?? '');
  if (!people.has(paidBy)) throw httpError(400, 'The person who paid must be in this event.');
  const splitType = money.SPLIT_TYPES.includes(b.splitType) ? b.splitType : 'equal';
  const split = money.computeSplit(amountPaise, splitType, b.splitInput, people);

  const category = money.CATEGORIES.includes(b.category) ? b.category : 'other';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') ? b.date : todayIso();
  let receiptKey = b.receiptKey ?? null;
  if (receiptKey && !(typeof receiptKey === 'string' && receiptKey.startsWith(receiptPrefix(code)) && /^[\w-]+\.jpg$/.test(receiptKey.slice(receiptPrefix(code).length)))) {
    throw httpError(400, 'Bad receipt.');
  }
  return { description, amountPaise, paidBy, splitType, splitInput: b.splitInput ?? null, split, category, date, receiptKey };
}

app.post('/api/trips/:code/expenses', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code } = found;
  const { expenses } = await trips.tripItems(code);
  if (expenses.length >= MAX_EXPENSES_PER_TRIP) throw httpError(400, 'This event has too many expenses.');
  const data = await readExpense(req, code);
  const id = trips.newId();
  const item = { PK: `TRIP#${code}`, SK: `EXP#${id}`, id, ...data, createdBy: req.user.phone, createdAt: Date.now() };
  await db.put(item);
  res.status(201).json({ expense: money.publicExpense(item) });
}));

async function loadExpense(found, id, user) {
  const e = await db.get(`TRIP#${found.code}`, `EXP#${id}`);
  if (!e) throw httpError(404, 'Expense not found.');
  const mayEdit = e.createdBy === user.phone || e.paidBy === user.phone || trips.canManage(found.role);
  if (!mayEdit) throw httpError(403, 'Only the person who added or paid it (or the event owner) can change this.');
  return e;
}

app.put('/api/trips/:code/expenses/:id', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const existing = await loadExpense(found, String(req.params.id), req.user);
  const data = await readExpense(req, found.code, existing);
  const updated = await db.update(existing.PK, existing.SK, { ...data, updatedAt: Date.now() });
  res.json({ expense: money.publicExpense(updated) });
}));

app.delete('/api/trips/:code/expenses/:id', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const e = await loadExpense(found, String(req.params.id), req.user);
  await db.remove(e.PK, e.SK);
  res.json({ ok: true });
}));

// Record a payment (settle up): from pays to
app.post('/api/trips/:code/payments', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code, role } = found;
  const { members, expenses, payments } = await trips.tripItems(code);
  const known = new Set([
    ...members.filter((m) => m.status === 'approved').map((m) => m.phone),
    ...Object.keys(money.balances(expenses, payments)),
  ]);
  const from = String(req.body?.from ?? '');
  const to = String(req.body?.to ?? '');
  const amountPaise = money.toPaise(req.body?.amount);
  if (!known.has(from) || !known.has(to) || from === to) throw httpError(400, 'Pick two different people in this event.');
  if (!amountPaise) throw httpError(400, 'Enter an amount.');
  if (req.user.phone !== from && req.user.phone !== to && !trips.canManage(role)) {
    throw httpError(403, 'You can only record payments you made or received.');
  }
  const method = ['upi', 'cash', 'other'].includes(req.body?.method) ? req.body.method : 'other';
  const id = trips.newId();
  const item = {
    PK: `TRIP#${code}`,
    SK: `PAY#${id}`,
    id,
    from,
    to,
    amountPaise,
    method,
    note: cleanText(req.body?.note, 80),
    createdBy: req.user.phone,
    createdAt: Date.now(),
  };
  await db.put(item);
  res.status(201).json({ payment: money.publicPayment(item) });
}));

app.delete('/api/trips/:code/payments/:id', handle(async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const p = await db.get(`TRIP#${found.code}`, `PAY#${String(req.params.id)}`);
  if (!p) throw httpError(404, 'Payment not found.');
  const me = req.user.phone;
  if (![p.createdBy, p.from, p.to].includes(me) && !trips.canManage(found.role)) {
    throw httpError(403, 'Only the people in this payment (or the event owner) can remove it.');
  }
  await db.remove(p.PK, p.SK);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Telegram: Approve / Decline buttons, and /start tells you your chat ID
// ---------------------------------------------------------------------------

const TELEGRAM_SECRET = sign('telegram-webhook');

app.post('/api/telegram/webhook', async (req, res) => {
  if (req.get('x-telegram-bot-api-secret-token') !== TELEGRAM_SECRET) return res.sendStatus(403);
  res.sendStatus(200); // answer Telegram right away; work continues below
  const update = req.body ?? {};
  try {
    if (update.message?.text?.startsWith('/start')) {
      await telegram.reply(
        update.message.chat.id,
        `👋 This is your Trip Paglus bot.\nYour chat ID is <code>${update.message.chat.id}</code>\n` +
          `Set it as <b>TELEGRAM_CHAT_ID</b> to get approval requests here.`,
      );
      return;
    }
    const q = update.callback_query;
    if (!q) return;
    if (!telegram.isAdminChat(q.from?.id)) {
      await telegram.answerButton(q.id, 'Only the admin can do this.');
      return;
    }
    const [kind, action, ...rest] = String(q.data ?? '').split(':');
    const approve = action === 'a';
    if (kind === 'tr') {
      const r = await decideTripRequest(rest[0], approve);
      await telegram.answerButton(q.id, r ? (r.status === 'approved' ? 'Approved ✅' : 'Declined') : 'Request not found');
    } else if (kind === 'jm') {
      const [code, phone] = rest;
      const m = await decideMember(code, phone, approve ? 'approved' : 'declined');
      await telegram.answerButton(q.id, m ? (approve ? 'Approved ✅' : 'Declined') : 'Request not found');
    }
  } catch (err) {
    console.error('telegram webhook', err);
  }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------------------------------------------------------------------------
// Frontend (React)
//   --dev : Vite runs inside this server, with hot reload, on the same port
//   else  : serve the production build from dist/ (run `npm run build` first)
// ---------------------------------------------------------------------------

if (DEV) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true, ws: { server: httpServer } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const dist = path.join(__dirname, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    console.error('No frontend build found. Run "npm run build" first, or use "npm run dev".');
    process.exit(1);
  }
  app.use(express.static(dist));
  app.get('/{*path}', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return res.destroy();
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

httpServer.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.error(`\nPort ${PORT} is already in use. Is Trip Paglus already running in another terminal?\n`);
  process.exit(1);
});

try {
  await db.ensureTable();
} catch (err) {
  console.error(
    `\nCould not open the DynamoDB table "${db.TABLE}": ${err.name}: ${err.message}\n` +
      'Check that the IAM user has the DynamoDB permissions from aws/iam-policy.json.\n',
  );
  process.exit(1);
}

httpServer.listen(PORT, async () => {
  console.log(`Trip Paglus running at http://localhost:${PORT}${DEV ? ' (dev mode)' : ''}`);
  if (!auth.adminConfigured) console.warn('⚠  ADMIN_PHONES is not set: nobody is admin, so nobody can approve new events.');
  if (!secretConfigured) console.warn('⚠  APP_SECRET is not set: approval/ZIP links stop working after each restart.');
  if (telegram.hasToken && PUBLIC_URL.startsWith('https://')) {
    const ok = await telegram.setWebhook(`${PUBLIC_URL}/api/telegram/webhook`, TELEGRAM_SECRET);
    console.log(ok ? 'Telegram buttons connected.' : 'Telegram webhook could not be set (see warning above).');
  } else if (telegram.hasToken) {
    console.log('Telegram: notifications will be sent; Approve buttons work once deployed on https.');
  }
});
