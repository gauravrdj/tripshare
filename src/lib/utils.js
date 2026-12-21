// Small helpers shared across the app.

// This browser's private key. The server only keeps a hash of it and uses it to
// recognise "the same phone" (owner / approved member) without accounts.
export function deviceKey() {
  let key = localStorage.getItem(DEVICE_KEY);
  if (!key) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(DEVICE_KEY, key);
  }
  return key;
}

/**
 * Run once before the app starts: the server keeps this device's key in a
 * year-long cookie too, and hands it back if the browser lost its saved copy.
 */
export async function syncDeviceKey() {
  const local = localStorage.getItem(DEVICE_KEY);
  try {
    const res = await fetch('/api/device', {
      method: 'POST',
      headers: local ? { 'X-Device-Key': local } : {},
      signal: AbortSignal.timeout(8000),
    });
    const { deviceKey: key } = await res.json();
    if (key) localStorage.setItem(DEVICE_KEY, key);
  } catch {
    deviceKey(); // offline or server waking up: carry on with the local key
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const adminKey = storage.getAdminKey();
  const res = await fetch(path, {
    method,
    headers: {
      'X-Device-Key': deviceKey(),
      ...(adminKey ? { 'X-Admin-Key': adminKey } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const normalizeCode = (raw) => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// Run async tasks with at most `limit` in flight. Never throws.
export async function runPool(tasks, limit) {
  const results = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      try {
        results[i] = { ok: true, value: await tasks[i]() };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

export function formatBytes(n) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function timeAgo(ms) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

// Same name → same colour, everywhere. Full class names so Tailwind keeps them.
const AVATAR_COLORS = [
  'bg-rose-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-sky-500',
  'bg-violet-500',
  'bg-teal-500',
  'bg-orange-500',
  'bg-fuchsia-500',
  'bg-indigo-500',
  'bg-lime-600',
];
export function colorFor(name = '') {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export const initials = (name = '') =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => [...w][0] ?? '')
    .join('')
    .toUpperCase() || '?';

export const isTouch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

// ---- localStorage ----
const NAME_KEY = 'tripshare:name';
const TRIPS_KEY = 'tripshare:trips';
const DEVICE_KEY = 'tripshare:device';
const ADMIN_KEY = 'tripshare:admin';
const REQUESTS_KEY = 'tripshare:requests';

const readJson = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

export const storage = {
  getAdminKey: () => localStorage.getItem(ADMIN_KEY) || '',
  setAdminKey: (key) => localStorage.setItem(ADMIN_KEY, key),
  clearAdminKey: () => localStorage.removeItem(ADMIN_KEY),
  // Trip requests this device has sent: [{ id, tripName }]
  getRequests: () => readJson(REQUESTS_KEY, []),
  addRequest(r) {
    localStorage.setItem(REQUESTS_KEY, JSON.stringify([r, ...storage.getRequests()].slice(0, 10)));
  },
  removeRequest(id) {
    localStorage.setItem(REQUESTS_KEY, JSON.stringify(storage.getRequests().filter((r) => r.id !== id)));
  },
  getName: () => localStorage.getItem(NAME_KEY) || '',
  setName: (name) => localStorage.setItem(NAME_KEY, name),
  getTrips: () => readJson(TRIPS_KEY, []),
  rememberTrip(code, name, count) {
    const list = storage.getTrips().filter((t) => t.code !== code);
    list.unshift({ code, name, count, visitedAt: Date.now() });
    localStorage.setItem(TRIPS_KEY, JSON.stringify(list.slice(0, 20)));
  },
  forgetTrip(code) {
    localStorage.setItem(TRIPS_KEY, JSON.stringify(storage.getTrips().filter((t) => t.code !== code)));
  },
};
