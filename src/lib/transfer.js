// Uploading to and downloading from S3 via the presigned URLs the server hands out.
import { api, chunk, runPool, sleep, isTouch } from './utils.js';
import { makeDerivatives } from './images.js';

const UPLOAD_BATCH = 20; // files per "give me upload URLs" request (server max 50)
const PARALLEL = 4; // simultaneous transfers
const SHARE_BATCH_COUNT = 20; // files per share sheet (phones choke on huge shares)
const SHARE_BATCH_BYTES = 200 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

function putWithProgress(url, file, contentType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage returned ${xhr.status}`));
    xhr.onerror = () => reject(new Error('Network error'));
    xhr.send(file);
  });
}

// PUT a generated JPG. 412 = someone else already made it, which is fine.
async function putJpg(url, blob, headers = {}) {
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...headers }, body: blob });
  if (!res.ok && res.status !== 412) throw new Error(`Storage returned ${res.status}`);
}

/**
 * Upload files to a trip.
 *   onProgress({ done, failed, total, bytesSent, bytesTotal })  - overall
 *   onItem(index, patch)  - per file; patch has some of:
 *       status: 'preparing' | 'uploading' | 'done' | 'failed'
 *       progress (0..1), thumb (object URL of the new thumbnail), error
 * Resolves with { done, failed, lastError }.
 */
export async function uploadFiles(code, files, uploader, { onProgress, onItem } = {}) {
  const total = files.length;
  const bytesTotal = files.reduce((s, f) => s + f.size, 0);
  const sent = new Array(total).fill(0);
  let done = 0;
  let failed = 0;
  let lastError = '';
  const report = () =>
    onProgress?.({ done, failed, total, bytesTotal, bytesSent: sent.reduce((a, b) => a + b, 0) });
  const item = (i, patch) => onItem?.(i, patch);
  report();

  for (const [b, batch] of chunk(files, UPLOAD_BATCH).entries()) {
    const offset = b * UPLOAD_BATCH;
    let uploads;
    try {
      ({ uploads } = await api(`/api/trips/${code}/uploads`, {
        method: 'POST',
        body: { uploader, files: batch.map((f) => ({ name: f.name, type: f.type, size: f.size })) },
      }));
    } catch (err) {
      failed += batch.length;
      lastError = err.message;
      batch.forEach((f, i) => {
        sent[offset + i] = f.size;
        item(offset + i, { status: 'failed', error: err.message });
      });
      report();
      continue;
    }

    await runPool(
      batch.map((file, i) => async () => {
        const index = offset + i;
        const up = uploads[i];
        try {
          // Thumbnail first, so the tile shows the actual photo while it uploads.
          item(index, { status: 'preparing' });
          const made =
            up.thumbUrl || up.previewUrl
              ? await makeDerivatives(file, { thumb: !!up.thumbUrl, preview: !!up.previewUrl, heic: !!up.previewUrl })
              : {};
          if (made.thumb) item(index, { thumb: URL.createObjectURL(made.thumb) });

          item(index, { status: 'uploading', progress: 0 });
          await putWithProgress(up.url, file, up.contentType, (n) => {
            sent[index] = n;
            item(index, { progress: n / file.size });
            report();
          });
          // Display copies: failures are fine, a missing one gets filled in later.
          await Promise.all([
            made.thumb && putJpg(up.thumbUrl, made.thumb).catch(() => {}),
            made.preview && putJpg(up.previewUrl, made.preview).catch(() => {}),
          ]);
          done++;
          item(index, { status: 'done', progress: 1 });
        } catch (err) {
          failed++;
          lastError = err.message;
          item(index, { status: 'failed', error: err.message });
        }
        sent[index] = file.size;
        report();
      }),
      PARALLEL,
    );
  }
  return { done, failed, lastError };
}

// ---------------------------------------------------------------------------
// Fill in missing thumbs/previews (photos added before this existed, or an
// upload that stopped halfway). Runs quietly in the background, once per photo.
// ---------------------------------------------------------------------------

const attempted = new Set();
const RECENT_MS = 2 * 60 * 1000; // give the uploader's own browser time to make them first

export function needsDerivatives(p) {
  return p.kind === 'image' && (!p.thumb || (p.heic && !p.preview));
}

/** Resolves with how many JPGs were made. */
export async function fillMissingDerivatives(code, photos) {
  const todo = photos.filter(
    (p) => needsDerivatives(p) && !attempted.has(`${code}/${p.id}`) && Date.now() - (p.uploadedAt ?? 0) > RECENT_MS,
  );
  todo.forEach((p) => attempted.add(`${code}/${p.id}`));
  let made = 0;

  for (const group of chunk(todo, 10)) {
    const items = group.flatMap((p) => [
      ...(p.thumb ? [] : [{ id: p.id, kind: 'thumb' }]),
      ...(p.heic && !p.preview ? [{ id: p.id, kind: 'preview' }] : []),
    ]);
    let urls;
    try {
      ({ urls } = await api(`/api/trips/${code}/derivatives`, { method: 'POST', body: { items } }));
    } catch {
      continue;
    }
    // One photo at a time: this is background work, keep it light.
    for (const p of group) {
      const mine = urls.filter((u) => u.id === p.id);
      if (mine.length === 0) continue;
      try {
        const res = await fetch(p.url, { cache: 'no-store' });
        if (!res.ok) continue;
        const kinds = new Set(mine.map((u) => u.kind));
        const out = await makeDerivatives(await res.blob(), {
          thumb: kinds.has('thumb'),
          preview: kinds.has('preview'),
          heic: p.heic,
        });
        for (const u of mine) {
          if (!out[u.kind]) continue;
          await putJpg(u.url, out[u.kind], { 'If-None-Match': '*' });
          made++;
        }
      } catch {
        /* try again next visit */
      }
    }
  }
  return made;
}

// ---------------------------------------------------------------------------
// Download / save to gallery
// ---------------------------------------------------------------------------

// Phones that can hand files to the share sheet ("Save Images" → gallery).
export function canShareFiles() {
  if (!isTouch || !navigator.canShare) return false;
  try {
    return navigator.canShare({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] });
  } catch {
    return false;
  }
}

export async function fetchFile(photo) {
  // no-store: a thumbnail cached without CORS headers would otherwise break this fetch
  const res = await fetch(photo.url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  return new File([blob], photo.downloadName, { type: blob.type });
}

export function fetchFiles(photos, onEach) {
  return runPool(
    photos.map((p) => async () => {
      const f = await fetchFile(p);
      onEach?.();
      return f;
    }),
    PARALLEL,
  );
}

export function makeShareBatches(list) {
  const batches = [];
  let current = [];
  let bytes = 0;
  for (const p of list) {
    if (current.length && (current.length >= SHARE_BATCH_COUNT || bytes + p.size > SHARE_BATCH_BYTES)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(p);
    bytes += p.size;
  }
  if (current.length) batches.push(current);
  return batches;
}

// Plain browser downloads, one after another (laptops, or as a fallback).
export async function downloadFiles(list, onProgress) {
  let ok = 0;
  let failed = 0;
  for (const p of list) {
    onProgress?.({ ok, failed, total: list.length });
    try {
      const file = await fetchFile(p);
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = p.downloadName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      ok++;
      await sleep(300); // browsers drop rapid-fire downloads
    } catch {
      failed++;
    }
  }
  onProgress?.({ ok, failed, total: list.length });
  return { ok, failed };
}
