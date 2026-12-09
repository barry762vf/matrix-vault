import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { VaultFolder, VaultItem } from './types';

/**
 * MV Drop Protocol v1 — Zero-Knowledge End-to-End Encrypted Device-to-Device Transfer
 *
 * Compatible with BOTH Node.js (MV Desktop) and Android Kotlin/JVM (MV Mobile):
 * 1. Ephemeral ECDH P-256 (secp256r1) keypair per session (SPKI DER Base64)
 * 2. One-Time Private Pairing Code (8 chars, 40-bit CSPRNG, formatted XXXX-XXXX)
 * 3. Session Key = HKDF-SHA256(ECDH_Secret, sessionSalt, "MV-DROP-v1:" + cleanCode)
 * 4. Mutual Auth Proof = HMAC-SHA256(sessionKey, "MV-PAIR-PROOF:" + sessionId + ":" + role)
 * 5. Visual 6-Digit Safety Code = SHA-256("MV-SAFETY:" + sessionId + ":" + hex(sessionKey))
 * 6. Payload Envelope encrypted with AES-256-GCM + AAD ("MV-DROP-ENVELOPE:" + sessionId)
 */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface MvDropKeyPair {
  privateKey: crypto.KeyObject;
  publicKeySpkiBase64: string;
}

export type MvDropSyncDirection = 'both' | 'send-only' | 'receive-only';

export interface MvDropInventoryEntry {
  id: string;
  updatedAt: string;
}

export interface MvDropEncryptedEnvelope {
  protocol: 'MV-DROP-1';
  sessionId: string;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
  /** Optional lossless compression applied BEFORE AES-256-GCM encryption ('gzip' | 'none') */
  cmp?: 'gzip' | 'none';
  /** Uncompressed byte length (for UI savings telemetry only) */
  rawBytes?: number;
}

export function encodeMvSyncToken(qrJson: string): string {
  const b64url = Buffer.from(qrJson, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `MV1:${b64url}`;
}

export function decodeMvSyncToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith('MV1:')) {
    const body = trimmed.slice(4).trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = body.length % 4 === 0 ? '' : '='.repeat(4 - (body.length % 4));
    return Buffer.from(body + pad, 'base64').toString('utf8');
  }
  return trimmed;
}

const PRECOMPRESSED_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'avif',
  'mp4', 'mov', 'mkv', 'webm', 'avi',
  'mp3', 'aac', 'm4a', 'ogg', 'opus', 'flac',
  'zip', 'gz', 'bz2', 'xz', '7z', 'rar', 'apk',
  'pdf', 'docx', 'xlsx', 'pptx',
]);

export interface MvDropTrustedGrant {
  peerId: string;
  deviceName: string;
  trustedKeyBase64: string;
  ips?: string[];
  port?: number;
  btMac?: string | null;
  relayUrl?: string;
}

export interface MvDropPayloadBundle {
  protocol: 'MV-DROP-1';
  senderDeviceName: string;
  sentAt: string;
  folders: VaultFolder[];
  items: VaultItem[];
  /** Map of blobId -> base64 raw file bytes (decrypted in RAM inside encrypted tunnel only) */
  blobs: Record<string, string>;
  /** Optional encrypted 1-tap trusted-device grant exchanged inside AES-256-GCM tunnel only */
  trustedGrant?: MvDropTrustedGrant;
}

/** Deterministic blind relay channel ID derived from a 256-bit trustedKey (zero plaintext key exposure). */
export function deriveTrustedRelayChannel(trustedKeyBase64: string): string {
  return crypto
    .createHash('sha256')
    .update(`MV-TRUST-CH:${trustedKeyBase64.trim()}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Smart compression heuristic: skips wasted GZIP CPU cycles when a sync bundle is dominated
 * by large already-compressed media/archives (> 1 MB), while still compressing text/JSON/notes 70-85%.
 */
export function shouldCompressDropBundle(bundle: MvDropPayloadBundle): boolean {
  let totalBlobBytes = 0;
  let precompressedBlobBytes = 0;
  for (const item of bundle.items || []) {
    if (item.kind === 'file' && item.file?.blobId && bundle.blobs?.[item.file.blobId]) {
      const sz = item.file.size || Math.floor((bundle.blobs[item.file.blobId].length * 3) / 4);
      totalBlobBytes += sz;
      const ext = (item.file.extension || '').toLowerCase().replace(/^\./, '');
      if (PRECOMPRESSED_EXTENSIONS.has(ext)) {
        precompressedBlobBytes += sz;
      }
    }
  }
  if (totalBlobBytes >= 1024 * 1024 && precompressedBlobBytes / totalBlobBytes >= 0.75) {
    return false;
  }
  return true;
}

export function normalizePairingCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generatePrivatePairingCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function generateEphemeralEcdhKeyPair(): MvDropKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  return {
    privateKey,
    publicKeySpkiBase64: spki.toString('base64'),
  };
}

export function deriveDropSessionKey(
  myPrivateKey: crypto.KeyObject,
  peerPublicKeySpkiBase64: string,
  pairingCode: string,
  sessionSaltBase64: string
): Buffer {
  const peerPub = crypto.createPublicKey({
    key: Buffer.from(peerPublicKeySpkiBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const sharedSecret = crypto.diffieHellman({
    privateKey: myPrivateKey,
    publicKey: peerPub,
  });

  const cleanCode = normalizePairingCode(pairingCode);
  const salt = Buffer.from(sessionSaltBase64, 'base64');
  const info = Buffer.from(`MV-DROP-v1:${cleanCode}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', sharedSecret, salt, info, 32);
  sharedSecret.fill(0);
  return Buffer.from(derived);
}

export function computePairProof(
  sessionKey: Buffer,
  sessionId: string,
  role: 'host' | 'client'
): string {
  return crypto
    .createHmac('sha256', sessionKey)
    .update(`MV-PAIR-PROOF:${sessionId}:${role}`)
    .digest('base64');
}

export function verifyPairProof(
  sessionKey: Buffer,
  sessionId: string,
  role: 'host' | 'client',
  providedBase64: string
): boolean {
  const expected = Buffer.from(computePairProof(sessionKey, sessionId, role), 'base64');
  const provided = Buffer.from(providedBase64 || '', 'base64');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

export function computeSafetyCode(sessionKey: Buffer, sessionId: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`MV-SAFETY:${sessionId}:`)
    .update(sessionKey)
    .digest();
  const num = digest.readUInt32BE(0) % 1_000_000;
  const padded = String(num).padStart(6, '0');
  return `${padded.slice(0, 3)}-${padded.slice(3, 6)}`;
}

export function encryptDropBundle(
  sessionKey: Buffer,
  sessionId: string,
  bundle: MvDropPayloadBundle,
  enableCompression = true
): MvDropEncryptedEnvelope {
  const nonce = crypto.randomBytes(12);
  const aad = Buffer.from(`MV-DROP-ENVELOPE:${sessionId}`, 'utf8');
  const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, nonce);
  cipher.setAAD(aad);
  const rawPlain = Buffer.from(JSON.stringify(bundle), 'utf8');
  let payloadToEncrypt = rawPlain;
  let cmp: 'gzip' | 'none' = 'none';

  const allowGzip = enableCompression && shouldCompressDropBundle(bundle);
  if (allowGzip && rawPlain.length >= 128) {
    const zipped = zlib.gzipSync(rawPlain, { level: 6 });
    if (zipped.length < rawPlain.length) {
      payloadToEncrypt = zipped;
      cmp = 'gzip';
    }
  }

  const encrypted = Buffer.concat([cipher.update(payloadToEncrypt), cipher.final()]);
  const tag = cipher.getAuthTag();
  rawPlain.fill(0);
  if (payloadToEncrypt !== rawPlain) payloadToEncrypt.fill(0);

  return {
    protocol: 'MV-DROP-1',
    sessionId,
    nonceBase64: nonce.toString('base64'),
    tagBase64: tag.toString('base64'),
    ciphertextBase64: encrypted.toString('base64'),
    cmp,
    rawBytes: rawPlain.length,
  };
}

export function decryptDropBundle(
  sessionKey: Buffer,
  envelope: MvDropEncryptedEnvelope
): MvDropPayloadBundle {
  if (envelope.protocol !== 'MV-DROP-1') {
    throw new Error('Unsupported MV Drop protocol version');
  }
  const nonce = Buffer.from(envelope.nonceBase64, 'base64');
  const tag = Buffer.from(envelope.tagBase64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const aad = Buffer.from(`MV-DROP-ENVELOPE:${envelope.sessionId}`, 'utf8');

  const decipher = crypto.createDecipheriv('aes-256-gcm', sessionKey, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plain =
    envelope.cmp === 'gzip' ? zlib.gunzipSync(decrypted) : decrypted;
  const parsed = JSON.parse(plain.toString('utf8')) as MvDropPayloadBundle;
  decrypted.fill(0);
  if (plain !== decrypted) plain.fill(0);
  return parsed;
}

export interface MvDropOfflineFile {
  protocol: 'MV-DROP-FILE-1';
  saltBase64: string;
  iterations: number;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

/**
 * Air-gapped offline `.mvdrop` encrypted transfer file (PBKDF2-SHA256 + AES-256-GCM).
 * 100% compatible with MV Mobile's Rust crypto core so users can share via Quick Share, USB, or Nearby Share.
 */
export function encryptOfflineDropFile(
  pairingCode: string,
  bundle: MvDropPayloadBundle
): MvDropOfflineFile {
  const cleanCode = normalizePairingCode(pairingCode);
  if (cleanCode.length < 4) {
    throw new Error('Private Transfer Code must be at least 4 characters');
  }
  const salt = crypto.randomBytes(16);
  const iterations = 120_000;
  const key = crypto.pbkdf2Sync(cleanCode, salt, iterations, 32, 'sha256');
  const nonce = crypto.randomBytes(12);
  const aad = Buffer.from('MV-DROP-FILE-1', 'utf8');
  const plain = Buffer.from(JSON.stringify(bundle), 'utf8');
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      protocol: 'MV-DROP-FILE-1',
      saltBase64: salt.toString('base64'),
      iterations,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: encrypted.toString('base64'),
    };
  } finally {
    key.fill(0);
    plain.fill(0);
  }
}

export function decryptOfflineDropFile(
  pairingCode: string,
  fileData: MvDropOfflineFile
): MvDropPayloadBundle {
  if (fileData.protocol !== 'MV-DROP-FILE-1') {
    throw new Error('Not a valid MV Drop encrypted transfer file');
  }
  const cleanCode = normalizePairingCode(pairingCode);
  const salt = Buffer.from(fileData.saltBase64, 'base64');
  const iterations = Math.max(10_000, Math.min(600_000, fileData.iterations || 120_000));
  const key = crypto.pbkdf2Sync(cleanCode, salt, iterations, 32, 'sha256');
  const nonce = Buffer.from(fileData.nonceBase64, 'base64');
  const tag = Buffer.from(fileData.tagBase64, 'base64');
  const ciphertext = Buffer.from(fileData.ciphertextBase64, 'base64');
  const aad = Buffer.from('MV-DROP-FILE-1', 'utf8');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(plain.toString('utf8')) as MvDropPayloadBundle;
    plain.fill(0);
    return parsed;
  } catch {
    throw new Error('Wrong Private Transfer Code or corrupted .mvdrop file');
  } finally {
    key.fill(0);
  }
}
