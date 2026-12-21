import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import archiver from 'archiver';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { AWS_REGION, S3_BUCKET, S3_ENDPOINT } = process.env;
const PORT = Number(process.env.PORT) || 3000;

if (!AWS_REGION || !S3_BUCKET) {
  console.error('Missing AWS_REGION or S3_BUCKET. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

// S3_ENDPOINT is optional; only set it to test against a local S3-compatible server.
const s3 = new S3Client({
  region: AWS_REGION,
  ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT, forcePathStyle: true } : {}),
});

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// No I, L, O, 0, 1 so codes are easy to read out loud and type.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

const VIEW_URL_TTL = 6 * 60 * 60; // seconds a photo link stays valid
const UPLOAD_URL_TTL = 15 * 60; // seconds an upload link stays valid
const MAX_FILES_PER_REQUEST = 50;
const MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1 GB (long videos)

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
const MAX_DERIVATIVES_PER_REQUEST = 40;

// ---------------------------------------------------------------------------
// S3 layout
//   trips/<CODE>/trip.json                       { name, createdAt }
//   trips/<CODE>/photos/<ts>.<rand>.<who>.<ext>  the original files, never modified
//   trips/<CODE>/thumbs/<photo id>.jpg           small JPG for the grid (all images)
//   trips/<CODE>/previews/<photo id>.jpg         full-size JPG for viewing (HEIC only,
//                                                 since most browsers can't show HEIC)
// <who> is the uploader's name in base64url, so any language survives.
// Thumbs/previews are made in the browser and are only for display; downloads,
// "save to gallery" and the ZIP always use the original.
// ---------------------------------------------------------------------------

const tripKey = (code) => `trips/${code}/trip.json`;
const photosPrefix = (code) => `trips/${code}/photos/`;
const derivedPrefix = (code, kind) => `trips/${code}/${kind === 'thumb' ? 'thumbs' : 'previews'}/`;
const derivedKey = (code, kind, id) => `${derivedPrefix(code, kind)}${id}.jpg`;

function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

function normalizeCode(raw) {
  const code = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(code) ? code : null;
}

function encodeUploader(name) {
  return Buffer.from(name, 'utf8').toString('base64url');
}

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
  const ext_ = ext.toLowerCase();
  return {
    id: file,
    uploader,
    uploadedAt: Number(ts) || null,
    ext: ext_,
    kind: VIDEO_EXTS.has(ext_) ? 'video' : 'image',
    heic: HEIC_EXTS.has(ext_),
    downloadName: `${ts}-${rand}.${ext_}`,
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

async function getTrip(code) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: tripKey(code) }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) return null;
    throw err;
  }
}

async function listObjects(prefix) {
  const objects = [];
  let ContinuationToken;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix: prefix, ContinuationToken }),
    );
    objects.push(...(page.Contents ?? []));
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return objects;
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
  return new Set(
    (await listObjects(prefix)).map((o) => o.Key.slice(prefix.length).replace(/\.jpg$/, '')),
  );
}

// Presigned PUT for a thumb/preview JPG. With onlyIfMissing, S3 refuses to
// overwrite one that already exists (used when filling in missing ones later).
function derivedUploadUrl(code, kind, id, { onlyIfMissing = false } = {}) {
  return getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: derivedKey(code, kind, id),
      ContentType: 'image/jpeg',
      ...(onlyIfMissing ? { IfNoneMatch: '*' } : {}),
    }),
    { expiresIn: UPLOAD_URL_TTL },
  );
}

// Sign against the start of the current hour so the same photo gets the same
// URL for an hour, which lets the browser cache images across refreshes.
function viewUrl(key) {
  const hour = 60 * 60 * 1000;
  const signingDate = new Date(Math.floor(Date.now() / hour) * hour);
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), {
    expiresIn: VIEW_URL_TTL,
    signingDate,
  });
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const DEV = process.argv.includes('--dev');

const app = express();
const httpServer = http.createServer(app);
app.use(express.json({ limit: '200kb' }));

async function loadTripOr404(req, res) {
  const code = normalizeCode(req.params.code);
  const trip = code ? await getTrip(code) : null;
  if (!trip) {
    res.status(404).json({ error: 'No trip found with that code.' });
    return null;
  }
  return { code, trip };
}

// Create a trip
app.post('/api/trips', async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Give the trip a name.' });

  const body = JSON.stringify({ name, createdAt: new Date().toISOString() });
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: tripKey(code),
          Body: body,
          ContentType: 'application/json',
          IfNoneMatch: '*', // never overwrite an existing trip if a code collides
        }),
      );
      return res.status(201).json({ code, name });
    } catch (err) {
      const status = err.$metadata?.httpStatusCode;
      if (status === 412 || status === 409) continue; // code taken, try another
      throw err;
    }
  }
  res.status(503).json({ error: 'Could not create a trip right now. Try again.' });
});

// Trip details + photo list with short-lived view URLs
app.get('/api/trips/:code', async (req, res) => {
  const found = await loadTripOr404(req, res);
  if (!found) return;
  const { code, trip } = found;
  const [photos, thumbs, previews] = await Promise.all([
    listPhotos(code),
    listDerivedIds(code, 'thumb'),
    listDerivedIds(code, 'preview'),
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
  res.json({ code, name: trip.name, createdAt: trip.createdAt, photos: withUrls });
});

// Ask for upload URLs; the browser then PUTs each file straight to S3
app.post('/api/trips/:code/uploads', async (req, res) => {
  const found = await loadTripOr404(req, res);
  if (!found) return;
  const { code } = found;

  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  if (files.length === 0) return res.status(400).json({ error: 'No files given.' });
  if (files.length > MAX_FILES_PER_REQUEST) {
    return res.status(400).json({ error: `At most ${MAX_FILES_PER_REQUEST} files per request.` });
  }

  const uploader = String(req.body?.uploader ?? '').trim().slice(0, 40);
  const who = encodeUploader(uploader);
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
    const id = `${now + i}.${rand}.${who}.${resolved.ext}`;
    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({ Bucket: S3_BUCKET, Key: photosPrefix(code) + id, ContentType: resolved.type }),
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
// feature existed, or an upload that stopped halfway). Any viewer's browser can
// fill these in; it can never overwrite an existing one.
app.post('/api/trips/:code/derivatives', async (req, res) => {
  const found = await loadTripOr404(req, res);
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

// Everything as one ZIP (handy on laptops)
app.get('/api/trips/:code/download.zip', async (req, res) => {
  const found = await loadTripOr404(req, res);
  if (!found) return;
  const { code, trip } = found;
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
    const obj = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: p.key }));
    await new Promise((resolve) => {
      archive.once('entry', resolve);
      archive.append(obj.Body, { name: p.downloadName });
    });
  }
  if (!aborted) await archive.finalize();
});

// For the host's health checks (Render)
app.get('/api/health', (req, res) => res.json({ ok: true }));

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

httpServer.listen(PORT, () => {
  console.log(`TripShare running at http://localhost:${PORT}${DEV ? ' (dev mode)' : ''}`);
});
