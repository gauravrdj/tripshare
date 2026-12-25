// Signed links (Telegram "Open" links, ZIP downloads, the Telegram webhook secret).
import crypto from 'node:crypto';

const SECRET = process.env.APP_SECRET || process.env.ADMIN_KEY || '';
export const secretConfigured = SECRET.length >= 16;

// Without a configured secret, links still work but stop working after a restart.
const key = crypto
  .createHash('sha256')
  .update(`tripshare-signing:${SECRET || crypto.randomBytes(32).toString('hex')}`)
  .digest();

export const sign = (text) => crypto.createHmac('sha256', key).update(text).digest('base64url').slice(0, 32);

export function verify(text, sig) {
  const expected = Buffer.from(sign(text));
  const given = Buffer.from(String(sig ?? ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
