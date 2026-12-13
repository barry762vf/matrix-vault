// Hardened offline salted PBKDF2-SHA256 (100,000 iterations) PIN hashing for per-folder locks.
// Wire format v2: "v2:<16-byte-salt-hex>:<32-byte-derived-hex>"
// Fully backward compatible with legacy v1 64-char SHA-256 hashes.

const PBKDF2_ITERATIONS = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashFolderPinV1(folderId: string, pin: string): Promise<string> {
  const input = new TextEncoder().encode(`MV-FOLDER-PIN:v1:${folderId}:${pin.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return bytesToHex(new Uint8Array(digest));
}

async function deriveFolderPinV2(folderId: string, pin: string, salt: Uint8Array): Promise<string> {
  const material = new TextEncoder().encode(`MV-FOLDER-PIN:v2:${folderId}:${pin.trim()}`);
  const baseKey = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashFolderPin(folderId: string, pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await deriveFolderPinV2(folderId, pin, salt);
  return `v2:${bytesToHex(salt)}:${derived}`;
}

export async function verifyFolderPin(
  folderId: string,
  pin: string,
  expectedHash: string
): Promise<boolean> {
  if (!expectedHash) return false;
  if (expectedHash.startsWith('v2:')) {
    const parts = expectedHash.split(':');
    if (parts.length !== 3) return false;
    const salt = hexToBytes(parts[1]);
    if (!salt || salt.length < 8) return false;
    const actual = await deriveFolderPinV2(folderId, pin, salt);
    return timingSafeHexEqual(actual, parts[2].toLowerCase());
  }
  // Legacy v1 compatibility for folders locked prior to v2.0.0
  const legacy = await hashFolderPinV1(folderId, pin);
  return timingSafeHexEqual(legacy, expectedHash.toLowerCase());
}
