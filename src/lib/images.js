// Display-only JPG copies, made in the browser:
//   thumb   - small, for the grid (every image)
//   preview - full-size, for viewing HEIC photos (most browsers can't show HEIC)
// Originals are never touched: downloads, "save to gallery" and ZIPs use the
// original file at full quality.

const THUMB_MAX = 512; // px on the longest side; sharp on phone + desktop grids
const THUMB_QUALITY = 0.82;
const PREVIEW_MAX = 4096; // keeps full resolution for normal phone photos (4032×3024)
const PREVIEW_QUALITY = 0.92; // visually identical to the original on screen
const MAX_PARALLEL = 2; // decoding big photos is memory-hungry on phones

export const isHeicFile = (file) => /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]/i.test(file.type);

async function decode(blob, heic) {
  if (heic) {
    // Safari can decode HEIC itself; everyone else needs the HEIC decoder,
    // which is only downloaded the first time a HEIC photo shows up.
    try {
      return await createImageBitmap(blob);
    } catch {
      const { heicTo } = await import('heic-to');
      return heicTo({ blob, type: 'bitmap' });
    }
  }
  return createImageBitmap(blob);
}

function toCanvas(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

async function encode(bitmap, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const targetW = Math.max(1, Math.round(bitmap.width * scale));
  const targetH = Math.max(1, Math.round(bitmap.height * scale));

  // Shrink in halves first: one giant jump makes thumbnails look grainy.
  let source = bitmap;
  let w = bitmap.width;
  let h = bitmap.height;
  while (w / 2 >= targetW * 1.5) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    source = toCanvas(source, w, h);
  }
  const canvas = toCanvas(source, targetW, targetH);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode JPG'))), 'image/jpeg', quality),
  );
}

// Tiny limiter so we never decode more than MAX_PARALLEL photos at once.
let active = 0;
const waiting = [];
async function limited(fn) {
  if (active >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/** A receipt photo (any format, HEIC too) as a readable JPG, max 2000 px. Throws if unreadable. */
export function fileToJpeg(file, { maxSide = 2000, quality = 0.85 } = {}) {
  return limited(async () => {
    const bitmap = await decode(file, isHeicFile(file));
    try {
      return await encode(bitmap, maxSide, quality);
    } finally {
      bitmap.close?.();
    }
  });
}

/** Never throws: anything that fails just comes back as null. */
export function makeDerivatives(blob, { thumb = true, preview = false, heic = false } = {}) {
  return limited(async () => {
    const out = { thumb: null, preview: null };
    let bitmap;
    try {
      bitmap = await decode(blob, heic);
    } catch (err) {
      console.warn('Could not read image for preview', err);
      return out;
    }
    try {
      if (preview) out.preview = await encode(bitmap, PREVIEW_MAX, PREVIEW_QUALITY).catch(() => null);
      if (thumb) out.thumb = await encode(bitmap, THUMB_MAX, THUMB_QUALITY).catch(() => null);
    } finally {
      bitmap.close?.();
    }
    return out;
  });
}
