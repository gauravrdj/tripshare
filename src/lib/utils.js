// Small helpers shared across the app.

// Calls the backend. Login is a cookie, so nothing to attach here.
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    if (res.status === 401) window.dispatchEvent(new Event('tripshare:logged-out'));
    throw err;
  }
  return data;
}

// ---- money (all amounts are whole paise) ----
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
export const rupees = (paise) => inr.format(Math.round(paise) / 100).replace(/\.00$/, '');
export const toRupeeInput = (paise) => String(Math.round(paise) / 100);

// UPI payment details as a query string: payee, name, amount, note.
function upiQuery({ upiId, name, paise, note }) {
  const p = new URLSearchParams({ pa: upiId, pn: name, am: (paise / 100).toFixed(2), cu: 'INR', tn: note.slice(0, 50) });
  // Spaces as %20 and a plain "@" in the UPI ID: the form UPI apps expect.
  return p.toString().replace(/\+/g, '%20').replace(/%40/g, '@');
}

// Generic UPI link: the phone opens its default UPI app, or asks which one.
export const upiLink = (details) => `upi://pay?${upiQuery(details)}`;

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in globalThis);

// Links that open one specific app, so a default like WhatsApp can't take over.
// Android: an intent link pinned to the app's package (opens the Play Store if
// it isn't installed). iPhone: each app's own link scheme.
const UPI_APPS = [
  { id: 'gpay', label: 'Google Pay', pkg: 'com.google.android.apps.nbu.paisa.user', ios: 'gpay://upi/pay' },
  { id: 'phonepe', label: 'PhonePe', pkg: 'com.phonepe.app', ios: 'phonepe://pay' },
  { id: 'paytm', label: 'Paytm', pkg: 'net.one97.paytm', ios: 'paytmmp://pay' },
];

export function upiAppLinks(details) {
  const q = upiQuery(details);
  return UPI_APPS.map((app) => ({
    ...app,
    href: isAndroid ? `intent://pay?${q}#Intent;scheme=upi;package=${app.pkg};end` : isIOS ? `${app.ios}?${q}` : `upi://pay?${q}`,
  }));
}

// Shows a phone number as +91 98765 43210
export function prettyPhone(phone = '') {
  const m = phone.match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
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

// ---- localStorage (only remembers where to go after logging in) ----
export const storage = {
  getNext: () => sessionStorage.getItem('tripshare:next') || '/',
  setNext: (path) => sessionStorage.setItem('tripshare:next', path),
  clearNext: () => sessionStorage.removeItem('tripshare:next'),
};
