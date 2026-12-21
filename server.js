import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import archiver from 'archiver';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3, BUCKET, listObjects } from './server/s3.js';
import * as access from './server/access.js';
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
// Photo storage layout
//   trips/<CODE>/photos/<ts>.<rand>.<who>.<ext>  the original files, never modified
//   trips/<CODE>/thumbs/<photo id>.jpg           small JPG for the grid (all images)
//   trips/<CODE>/previews/<photo id>.jpg         full-size JPG for viewing (HEIC only,
//                                                 since most browsers can't show HEIC)
// <who> is the uploader's name in base64url, so any language survives.
// Thumbs/previews are made in the browser and are only for display; downloads,
// "save to gallery" and the ZIP always use the original.
// (Trip info, members and approvals: see server/access.js.)
// ---------------------------------------------------------------------------

const photosPrefix = (code) => `trips/${code}/photos/`;
const derivedPrefix = (code, kind) => `trips/${code}/${kind === 'thumb' ? 'thumbs' : 'previews'}/`;
const derivedKey = (code, kind, id) => `${derivedPrefix(code, kind)}${id}.jpg`;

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

// Photo ids that already have a thumb (or preview).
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

// Presigned PUT for a thumb/preview JPG. With onlyIfMissing, S3 refuses to
// overwrite one that already exists (used when filling in missing ones later).
function derivedUploadUrl(code, kind, id, { onlyIfMissing = false } = {}) {
  return getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: derivedKey(code, kind, id),
      ContentType: 'image/jpeg',
      ...(onlyIfMissing ? { IfNoneMatch: '*' } : {}),
    }),
    { expiresIn: UPLOAD_URL_TTL },
  );
}

const cleanName = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// ---------------------------------------------------------------------------
// App + small helpers
// ---------------------------------------------------------------------------

const app = express();
const httpServer = http.createServer(app);
app.set('trust proxy', 1); // Render sits behind a proxy; needed for real client IPs
app.use(express.json({ limit: '200kb' }));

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

function requireAdmin(req, res, next) {
  if (access.isAdmin(req)) return next();
  res.status(403).json({ error: 'Admins only.' });
}

function requireDevice(req, res, next) {
  req.deviceHash = access.deviceHash(req);
  if (req.deviceHash) return next();
  res.status(400).json({ error: 'Missing device key. Reload the page.' });
}

/**
 * Loads the trip and checks the caller's role. need: 'view' | 'manage'.
 * On failure it answers (404/403 with the caller's status) and resolves null.
 */
async function loadTrip(req, res, need = 'view') {
  const code = access.normalizeCode(req.params.code);
  const trip = code ? await access.getTrip(code) : null;
  if (!trip) {
    res.status(404).json({ error: 'No trip found with that code.' });
    return null;
  }
  const who = await access.roleIn(req, code, trip);
  const allowed = need === 'manage' ? access.canManage(who.role) : access.canView(who.role);
  if (!allowed) {
    res.status(403).json({
      error: need === 'manage' ? 'Only the trip owner can do that.' : 'You need to be approved to see this trip.',
      status: who.role,
      tripName: trip.name,
      ownerName: trip.owner?.name ?? null,
    });
    return null;
  }
  return { code, trip, who };
}

// Links in Telegram messages must be https, so only add them once deployed.
const linkButton = (text, url) => (PUBLIC_URL.startsWith('https://') ? [[{ text, url }]] : []);
const tripRequestLink = (id) => `${PUBLIC_URL}/approve/${id}?sig=${access.sign(`request:${id}`)}`;

// ---------------------------------------------------------------------------
// Approving things (shared by the app and the Telegram buttons)
// ---------------------------------------------------------------------------

async function decideTripRequest(id, approve) {
  const before = await access.getRequest(id);
  const r = await access.decideRequest(id, approve);
  if (r && before?.status === 'pending') {
    const who = telegram.escapeHtml(r.name);
    const what = telegram.escapeHtml(r.tripName);
    telegram.settle(
      r.tgMessageId,
      approve
        ? `✅ Approved: <b>${what}</b> for ${who}\nTrip code: <code>${r.tripCode}</code>`
        : `❌ Declined: <b>${what}</b> requested by ${who}`,
    );
  }
  return r;
}

async function decideMember(code, memberId, status) {
  const member = await access.setMemberStatus(code, memberId, status);
  if (member?.tgMessageId) {
    const trip = await access.getTrip(code);
    const who = telegram.escapeHtml(member.name);
    const where = telegram.escapeHtml(trip?.name);
    const label = { approved: '✅ Approved', declined: '❌ Declined', removed: '🚫 Removed' }[status];
    telegram.settle(member.tgMessageId, `${label}: ${who} → <b>${where}</b>`);
  }
  return member;
}

// ---------------------------------------------------------------------------
// Routes: who am I, trip requests, admin
// ---------------------------------------------------------------------------

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Called once when the app opens: agrees on this device's key and (re)sets the
// year-long cookie. If the page lost its saved key (Safari's 7-day wipe, etc.),
// the cookie still has it, so friends stay approved and owners stay owners.
app.post('/api/device', (req, res) => {
  const fromCookie = access.readCookie(req, access.DEVICE_COOKIE);
  const fromPage = req.get('x-device-key');
  const key = access.validDeviceKey(fromCookie)
    ? fromCookie // the older identity wins
    : access.validDeviceKey(fromPage)
      ? fromPage
      : access.newDeviceKey();
  res.cookie(access.DEVICE_COOKIE, key, {
    httpOnly: true, // page scripts can't read it
    secure: req.secure, // https only once deployed
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: '/',
  });
  res.set('Cache-Control', 'no-store');
  res.json({ deviceKey: key });
});

app.get('/api/me', (req, res) => {
  res.json({ admin: access.isAdmin(req), telegram: telegram.enabled });
});

// Admin creates a trip directly
app.post('/api/trips', requireAdmin, async (req, res) => {
  const name = cleanName(req.body?.name, 80);
  if (!name) return res.status(400).json({ error: 'Give the trip a name.' });
  const owner = { hash: access.deviceHash(req), name: cleanName(req.body?.ownerName, 40) || 'Admin' };
  const code = await access.createTrip({ name, owner, adminOwned: true });
  res.status(201).json({ code, name });
});

// Anyone else asks the admin to create a trip
app.post(
  '/api/trip-requests',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 5 }),
  requireDevice,
  async (req, res) => {
    const tripName = cleanName(req.body?.tripName, 80);
    const name = cleanName(req.body?.name, 40);
    if (!tripName || !name) return res.status(400).json({ error: 'Enter a trip name and your name.' });
    if (!access.adminConfigured) return res.status(503).json({ error: 'This app has no admin set up yet.' });

    let r;
    try {
      r = await access.createRequest({ tripName, name, hash: req.deviceHash });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
    const messageId = await telegram.notify(
      `🆕 <b>New trip request</b>\n${telegram.escapeHtml(name)} wants to start <b>${telegram.escapeHtml(tripName)}</b>`,
      [
        [
          { text: '✅ Approve', callback_data: `tr:a:${r.id}` },
          { text: '❌ Decline', callback_data: `tr:d:${r.id}` },
        ],
        ...linkButton('Open in TripShare', tripRequestLink(r.id)),
      ],
    );
    if (messageId) await access.updateRequest(r.id, { tgMessageId: messageId });
    res.status(201).json(access.publicRequest(r));
  },
);

// The requester checks on their request
app.get('/api/trip-requests/:id', async (req, res) => {
  const r = await access.getRequest(String(req.params.id));
  if (!r || (r.hash !== access.deviceHash(req) && !access.isAdmin(req))) {
    return res.status(404).json({ error: 'Request not found.' });
  }
  res.json(access.publicRequest(r));
});

app.get('/api/admin/requests', requireAdmin, async (req, res) => {
  const all = await access.listRequests();
  res.json({ requests: all.slice(0, 50).map(access.publicRequest) });
});

// A single request: for the admin, or anyone holding the signed link from Telegram
async function requestForApprover(req, res) {
  const id = String(req.params.id);
  const sig = req.query.sig ?? req.body?.sig;
  if (!access.isAdmin(req) && !access.verify(`request:${id}`, sig)) {
    res.status(403).json({ error: 'This approval link is not valid.' });
    return null;
  }
  const r = await access.getRequest(id);
  if (!r) res.status(404).json({ error: 'Request not found.' });
  return r;
}

app.get('/api/admin/requests/:id', async (req, res) => {
  const r = await requestForApprover(req, res);
  if (r) res.json(access.publicRequest(r));
});

app.post('/api/admin/requests/:id/decide', async (req, res) => {
  const r = await requestForApprover(req, res);
  if (!r) return;
  const decided = await decideTripRequest(r.id, req.body?.approve === true);
  res.json(access.publicRequest(decided));
});

// ---------------------------------------------------------------------------
// Routes: trips, members
// ---------------------------------------------------------------------------

// Trip details + photo list with short-lived view URLs (approved people only)
app.get('/api/trips/:code', async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code, trip, who } = found;
  const [photos, thumbs, previews, members] = await Promise.all([
    listPhotos(code),
    listDerivedIds(code, 'thumb'),
    listDerivedIds(code, 'preview'),
    access.getMembers(code),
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
    ownerName: trip.owner?.name ?? null,
    role: who.role,
    myName: who.name ?? null,
    pendingCount: access.canManage(who.role) ? members.filter((m) => m.status === 'pending').length : 0,
    photos: withUrls,
  });
});

// Ask to join a trip
app.post(
  '/api/trips/:code/join',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 20 }),
  requireDevice,
  async (req, res) => {
    const code = access.normalizeCode(req.params.code);
    const trip = code ? await access.getTrip(code) : null;
    if (!trip) return res.status(404).json({ error: 'No trip found with that code.' });
    const who = await access.roleIn(req, code, trip);
    if (access.canView(who.role)) return res.json({ status: 'approved' });

    const name = cleanName(req.body?.name, 40);
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    let result;
    try {
      result = await access.requestJoin(code, req.deviceHash, name);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
    // You get a Telegram ping for trips you own (and old trips made before owners
    // existed, which only you can manage); other owners see requests in the app.
    if (result.isNew && (trip.adminOwned || !trip.owner)) {
      const { member } = result;
      const messageId = await telegram.notify(
        `🙋 <b>${telegram.escapeHtml(name)}</b> wants to join <b>${telegram.escapeHtml(trip.name)}</b>`,
        [
          [
            { text: '✅ Approve', callback_data: `jm:a:${code}:${member.id}` },
            { text: '❌ Decline', callback_data: `jm:d:${code}:${member.id}` },
          ],
        ],
      );
      if (messageId) await access.setMemberStatus(code, member.id, 'pending', { tgMessageId: messageId, decidedAt: null });
    }
    res.json({ status: result.member.status });
  },
);

// Owner: see who's in / waiting
app.get('/api/trips/:code/members', async (req, res) => {
  const found = await loadTrip(req, res, 'manage');
  if (!found) return;
  const members = await access.getMembers(found.code);
  res.json({ ownerName: found.trip.owner?.name ?? null, members: members.map(access.publicMember) });
});

// Owner: approve / decline / remove someone
app.post('/api/trips/:code/members/:id', async (req, res) => {
  const found = await loadTrip(req, res, 'manage');
  if (!found) return;
  const status = req.body?.status;
  if (!['approved', 'declined', 'removed'].includes(status)) {
    return res.status(400).json({ error: 'Unknown status.' });
  }
  const member = await decideMember(found.code, String(req.params.id), status);
  if (!member) return res.status(404).json({ error: 'Person not found.' });
  res.json({ member: access.publicMember(member) });
});

// ---------------------------------------------------------------------------
// Routes: photos
// ---------------------------------------------------------------------------

// Ask for upload URLs; the browser then PUTs each file straight to S3
app.post('/api/trips/:code/uploads', async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code, who } = found;

  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  if (files.length === 0) return res.status(400).json({ error: 'No files given.' });
  if (files.length > MAX_FILES_PER_REQUEST) {
    return res.status(400).json({ error: `At most ${MAX_FILES_PER_REQUEST} files per request.` });
  }

  // Use the approved name, so nobody can post as someone else.
  const uploader = who.name || cleanName(req.body?.uploader, 40);
  const whoPart = Buffer.from(uploader, 'utf8').toString('base64url');
  const now = Date.now();

  const uploads = [];
  for (const [i, file] of files.entries()) {
    const resolved = resolveType(file);
    if (!resolved) {
      return res.status(400).json({ error: `"${file.name}" is not a photo or video.` });
    }
    if (!(Number(file.size) > 0) || Number(file.size) > MAX_FILE_BYTES) {
      return res.status(400).json({ error: `"${file.name}" is empty or larger than 1 GB.` });
    }
    // now + i keeps the order the files were picked in
    const rand = crypto.randomBytes(4).toString('hex');
    const id = `${now + i}.${rand}.${whoPart}.${resolved.ext}`;
    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({ Bucket: BUCKET, Key: photosPrefix(code) + id, ContentType: resolved.type }),
      { expiresIn: UPLOAD_URL_TTL },
    );
    const isImage = resolved.type.startsWith('image/');
    const isHeic = HEIC_EXTS.has(resolved.ext);
    uploads.push({
      id,
      url,
      contentType: resolved.type,
      thumbUrl: isImage ? await derivedUploadUrl(code, 'thumb', id) : null,
      previewUrl: isHeic ? await derivedUploadUrl(code, 'preview', id) : null,
    });
  }
  res.json({ uploads });
});

// Upload URLs for thumbs/previews that are missing (photos added before this
// feature existed, or an upload that stopped halfway). Any member's browser can
// fill these in; it can never overwrite an existing one.
app.post('/api/trips/:code/derivatives', async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const { code } = found;

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0 || items.length > MAX_DERIVATIVES_PER_REQUEST) {
    return res.status(400).json({ error: `Send 1 to ${MAX_DERIVATIVES_PER_REQUEST} items.` });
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
});

// A short-lived link for the ZIP (a plain link can't send the device key header)
app.post('/api/trips/:code/zip-link', async (req, res) => {
  const found = await loadTrip(req, res);
  if (!found) return;
  const exp = Math.floor(Date.now() / 1000) + ZIP_LINK_TTL;
  const sig = access.sign(`zip:${found.code}:${exp}`);
  res.json({ url: `/api/trips/${found.code}/download.zip?exp=${exp}&sig=${sig}` });
});

// Everything as one ZIP (handy on laptops)
app.get('/api/trips/:code/download.zip', async (req, res) => {
  const code = access.normalizeCode(req.params.code);
  const exp = Number(req.query.exp);
  if (!code || !(exp > Date.now() / 1000) || !access.verify(`zip:${code}:${exp}`, req.query.sig)) {
    return res.status(403).send('This download link has expired. Go back and tap ZIP again.');
  }
  const trip = await access.getTrip(code);
  if (!trip) return res.status(404).send('Trip not found.');
  const photos = await listPhotos(code);

  const safeName = trip.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || code;
  res.attachment(`${safeName}.zip`);

  // Photos and videos are already compressed; "store" skips wasted CPU.
  const archive = archiver('zip', { store: true });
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

  // One photo at a time so we never hold dozens of S3 connections open.
  for (const p of photos) {
    if (aborted) return;
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: p.key }));
    await new Promise((resolve) => {
      archive.once('entry', resolve);
      archive.append(obj.Body, { name: p.downloadName });
    });
  }
  if (!aborted) await archive.finalize();
});

// ---------------------------------------------------------------------------
// Telegram: Approve / Decline buttons, and /start tells you your chat ID
// ---------------------------------------------------------------------------

const TELEGRAM_SECRET = access.sign('telegram-webhook');

app.post('/api/telegram/webhook', async (req, res) => {
  if (req.get('x-telegram-bot-api-secret-token') !== TELEGRAM_SECRET) return res.sendStatus(403);
  res.sendStatus(200); // answer Telegram right away; work continues below
  const update = req.body ?? {};

  try {
    if (update.message?.text?.startsWith('/start')) {
      await telegram.reply(
        update.message.chat.id,
        `👋 This is your TripShare bot.\nYour chat ID is <code>${update.message.chat.id}</code>\n` +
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
      const [code, memberId] = rest;
      const m = await decideMember(code, memberId, approve ? 'approved' : 'declined');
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
// Any non-API path (e.g. /t/ABCD2345) gets the app's index.html.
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
  console.error(`\nPort ${PORT} is already in use. Is TripShare already running in another terminal?\n`);
  process.exit(1);
});

httpServer.listen(PORT, async () => {
  console.log(`TripShare running at http://localhost:${PORT}${DEV ? ' (dev mode)' : ''}`);
  if (!access.adminConfigured) {
    console.warn('⚠  ADMIN_KEY is not set (or shorter than 16 characters): nobody can approve new trips.');
  }
  if (telegram.hasToken && PUBLIC_URL.startsWith('https://')) {
    const ok = await telegram.setWebhook(`${PUBLIC_URL}/api/telegram/webhook`, TELEGRAM_SECRET);
    console.log(ok ? 'Telegram buttons connected.' : 'Telegram webhook could not be set (see warning above).');
  } else if (telegram.hasToken) {
    console.log('Telegram: notifications will be sent; Approve buttons work once deployed on https.');
  }
});
