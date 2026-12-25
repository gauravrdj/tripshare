// Accounts: phone number + password. Admins are the phone numbers in ADMIN_PHONES.
// Logging in creates a session: a random token kept in an HttpOnly cookie; the
// table only stores its SHA-256 hash.

import crypto from 'node:crypto';
import { promisify } from 'node:util';
import * as db from './db.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = 'ts_session';
const SESSION_DAYS = 180;
const MIN_PASSWORD = 6;

// ---------------------------------------------------------------------------
// Phone numbers → one standard form (+<country><number>). 10 digits = India.
// ---------------------------------------------------------------------------

export function normalizePhone(raw) {
  let s = String(raw ?? '').replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^0\d{10}$/.test(s)) s = s.slice(1); // 09876543210
  if (/^[6-9]\d{9}$/.test(s)) return `+91${s}`; // Indian mobile
  if (/^91[6-9]\d{9}$/.test(s)) return `+${s}`;
  if (/^\+\d{8,15}$/.test(s)) return s;
  return null;
}

const ADMIN_PHONES = new Set(
  String(process.env.ADMIN_PHONES ?? '')
    .split(',')
    .map(normalizePhone)
    .filter(Boolean),
);
export const adminConfigured = ADMIN_PHONES.size > 0;
export const isAdminPhone = (phone) => ADMIN_PHONES.has(phone);

// ---------------------------------------------------------------------------
// Passwords (scrypt, built into Node)
// ---------------------------------------------------------------------------

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

async function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored ?? '').split('$');
  if (kind !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters.`;
  }
  if (password.length > 200) return 'Password is too long.';
  return null;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

const userKey = (phone) => ({ PK: `USER#${phone}`, SK: 'PROFILE' });
const VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
export const validUpi = (upi) => !upi || VPA_RE.test(upi);

export const publicUser = (u) =>
  u && { phone: u.phone, name: u.name, upiId: u.upiId ?? '', admin: isAdminPhone(u.phone) };

export async function getUser(phone) {
  const { PK, SK } = userKey(phone);
  return db.get(PK, SK);
}

/** Resolves with the user, or throws { status: 409 } if the phone is taken. */
export async function createUser({ phone, name, password }) {
  const user = {
    ...userKey(phone),
    phone,
    name,
    passwordHash: await hashPassword(password),
    upiId: '',
    createdAt: Date.now(),
    passwordChangedAt: Date.now(),
  };
  try {
    await db.put(user, { onlyIfMissing: true });
  } catch (err) {
    if (db.isConditionFailed(err)) {
      throw Object.assign(new Error('An account with this phone number already exists. Log in instead.'), {
        status: 409,
      });
    }
    throw err;
  }
  return user;
}

export async function updateProfile(phone, { name, upiId }) {
  const { PK, SK } = userKey(phone);
  const user = await db.update(PK, SK, { name, upiId });
  forgetCachedUser(phone);
  return user;
}

/** Changes the password and logs out every other session of this user. */
export async function setPassword(phone, password) {
  const { PK, SK } = userKey(phone);
  const user = await db.update(PK, SK, {
    passwordHash: await hashPassword(password),
    passwordChangedAt: Date.now(),
  });
  forgetCachedUser(phone);
  return user;
}

// Slow down password guessing: 5 wrong tries on a number → wait 15 minutes.
const failures = new Map();
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

export async function verifyLogin(phone, password) {
  const f = failures.get(phone);
  if (f && f.count >= MAX_FAILURES && Date.now() - f.last < LOCK_MS) {
    throw Object.assign(new Error('Too many wrong passwords. Try again in 15 minutes.'), { status: 429 });
  }
  const user = await getUser(phone);
  const ok = user ? await checkPassword(password, user.passwordHash) : false;
  if (!ok) {
    failures.set(phone, { count: (f?.count ?? 0) + 1, last: Date.now() });
    return null;
  }
  failures.delete(phone);
  return user;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sessionKey = (hash) => ({ PK: `SESSION#${hash}`, SK: 'SESSION' });

// Recently seen sessions/users, so every request isn't two database reads.
// (One server instance, as on Render's free plan.)
const cache = new Map(); // token hash -> { user, session, at }
const CACHE_MS = 60 * 1000;
function forgetCachedUser(phone) {
  for (const [k, v] of cache) if (v.user.phone === phone) cache.delete(k);
}

export async function startSession(res, req, phone) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.put({
    ...sessionKey(sha(token)),
    phone,
    createdAt: now,
    expiresAt: Math.floor(now / 1000) + SESSION_DAYS * 24 * 60 * 60, // seconds, for TTL
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: req.secure,
    sameSite: 'lax',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function readCookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export async function endSession(req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) {
    const hash = sha(token);
    cache.delete(hash);
    const { PK, SK } = sessionKey(hash);
    await db.remove(PK, SK).catch(() => {});
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** The logged-in user for this request, or null. */
export async function currentUser(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const hash = sha(token);
  const hit = cache.get(hash);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.user;

  const { PK, SK } = sessionKey(hash);
  const session = await db.get(PK, SK);
  if (!session || session.expiresAt * 1000 < Date.now()) return null;
  const user = await getUser(session.phone);
  // A password change logs out older sessions.
  if (!user || (user.passwordChangedAt ?? 0) > session.createdAt) {
    await db.remove(PK, SK).catch(() => {});
    return null;
  }
  cache.set(hash, { user, at: Date.now() });
  return user;
}

/** Express middleware: sets req.user (or null). */
export function attachUser(req, res, next) {
  currentUser(req)
    .then((user) => {
      req.user = user;
      req.isAdmin = Boolean(user && isAdminPhone(user.phone));
      next();
    })
    .catch(next);
}

export function requireUser(req, res, next) {
  if (req.user) return next();
  res.status(401).json({ error: 'Please log in.' });
}

export function requireAdmin(req, res, next) {
  if (req.isAdmin) return next();
  res.status(403).json({ error: 'Admins only.' });
}
