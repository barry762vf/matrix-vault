// Pure offline RFC 6238 TOTP (SHA-1) + Password Generator & Strength Scorer
// Zero external dependencies so it works identically in Node, Electron renderer, and future Android port.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeBase32(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

// Pure JS SHA-1 (RFC 3174) for synchronous offline HMAC-SHA1 TOTP
function sha1(message: Uint8Array): Uint8Array {
  const ml = message.length * 8;
  const paddedLen = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(ml / 0x100000000), false);
  view.setUint32(paddedLen - 4, ml >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      const val = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = ((val << 1) | (val >>> 31)) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = ((b << 30) | (b >>> 2)) >>> 0;
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

function hmacSha1(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const blockSize = 64;
  let k = key.length > blockSize ? sha1(key) : key;
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(k);

  const oKeyPad = new Uint8Array(blockSize + 20);
  const iKeyPad = new Uint8Array(blockSize + msg.length);

  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }
  iKeyPad.set(msg, blockSize);
  const innerHash = sha1(iKeyPad);
  oKeyPad.set(innerHash, blockSize);
  return sha1(oKeyPad);
}

export function generateTotp(
  secretBase32: string,
  timestampMs = Date.now(),
  periodSec = 30,
  digits = 6
): { code: string; remainingSec: number; periodSec: number } | null {
  const key = decodeBase32(secretBase32);
  if (key.length === 0) return null;

  const epochSec = Math.floor(timestampMs / 1000);
  const counter = Math.floor(epochSec / periodSec);
  const remainingSec = periodSec - (epochSec % periodSec);

  const counterBytes = new Uint8Array(8);
  const view = new DataView(counterBytes.buffer);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const digest = hmacSha1(key, counterBytes);
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  const mod = 10 ** digits;
  const code = String(binary % mod).padStart(digits, '0');
  return { code, remainingSec, periodSec };
}

export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
}

function getRandomBytes(count: number): Uint8Array {
  const buf = new Uint8Array(count);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < count; i++) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return buf;
}

export function generateSecurePassword(options: PasswordGenOptions): string {
  const pools: string[] = [];
  if (options.uppercase) pools.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
  if (options.lowercase) pools.push('abcdefghijkmnopqrstuvwxyz');
  if (options.numbers) pools.push('23456789');
  if (options.symbols) pools.push('!@#$%^&*()-_=+[]{}|;:,.<>?');

  if (pools.length === 0) pools.push('abcdefghijkmnopqrstuvwxyz23456789');
  const all = pools.join('');
  const length = Math.max(8, Math.min(128, options.length));

  const chars: string[] = [];
  // Guarantee at least one char from each selected pool
  for (const pool of pools) {
    const r = getRandomBytes(4);
    const num = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
    chars.push(pool[num % pool.length]);
  }
  while (chars.length < length) {
    const r = getRandomBytes(4);
    const num = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
    chars.push(all[num % all.length]);
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const r = getRandomBytes(4);
    const num = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
    const j = num % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const COMMON_WEAK = new Set([
  'password',
  '123456',
  '12345678',
  'qwerty',
  'admin',
  'letmein',
  'welcome',
  'matrix',
  '000000',
  'iloveyou',
]);

export function scorePasswordStrength(password: string): {
  score: number; // 0..100
  label: 'CRITICAL' | 'WEAK' | 'FAIR' | 'STRONG' | 'FORTRESS';
  issues: string[];
} {
  const issues: string[] = [];
  if (!password) {
    return { score: 0, label: 'CRITICAL', issues: ['Empty password'] };
  }

  let charsetSize = 0;
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);

  if (hasLower) charsetSize += 26;
  if (hasUpper) charsetSize += 26;
  if (hasDigit) charsetSize += 10;
  if (hasSymbol) charsetSize += 32;

  if (password.length < 10) issues.push('Shorter than 10 characters');
  if (!hasUpper || !hasLower) issues.push('Missing mixed uppercase/lowercase');
  if (!hasDigit) issues.push('No numbers');
  if (!hasSymbol) issues.push('No symbols');
  if (COMMON_WEAK.has(password.toLowerCase())) issues.push('Matches common breached password');
  if (/(.)\1{3,}/.test(password)) issues.push('Contains long repeated characters');

  const entropy = password.length * Math.log2(Math.max(2, charsetSize));
  let score = Math.min(100, Math.round((entropy / 90) * 100));
  if (COMMON_WEAK.has(password.toLowerCase())) score = Math.min(score, 10);
  if (password.length < 8) score = Math.min(score, 30);

  let label: 'CRITICAL' | 'WEAK' | 'FAIR' | 'STRONG' | 'FORTRESS' = 'FORTRESS';
  if (score < 25) label = 'CRITICAL';
  else if (score < 50) label = 'WEAK';
  else if (score < 70) label = 'FAIR';
  else if (score < 90) label = 'STRONG';

  return { score, label, issues };
}
