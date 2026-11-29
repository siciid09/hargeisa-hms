// 6-digit authenticator codes (RFC 6238: HMAC-SHA1, 30-second steps), like a phone app makes them.
// Used by the live tests to sign in TEST- accounts that have the authenticator switched on.
import { createHmac } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(text) {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

export function totp(secret, at = Date.now()) {
  const counter = Math.floor(at / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

/** A code with at least `minSeconds` left in its 30-second window (waits for the next one if needed). */
export async function freshTotp(secret, minSeconds = 8) {
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  if (left < minSeconds) await new Promise((done) => setTimeout(done, (left + 1) * 1000));
  return totp(secret);
}
