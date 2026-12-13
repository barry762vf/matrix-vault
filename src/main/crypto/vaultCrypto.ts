import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { EncryptedKeySlot, KeySlotPayload, ScryptParams } from '../../shared/types';

export const BLOB_MAGIC = Buffer.from('MVB1', 'ascii'); // 4 bytes
export const BLOB_HEADER_SIZE = 36; // 4 magic + 4 version + 4 chunkSize + 8 plaintextLen + 16 seed
export const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MB
export const CHUNK_IV_SIZE = 12;
export const CHUNK_TAG_SIZE = 16;
export const CHUNK_OVERHEAD = CHUNK_IV_SIZE + CHUNK_TAG_SIZE;
export const SLOT_PADDED_BYTES = 512;

export const DEFAULT_SCRYPT_N = 131072; // 2^17 (~128 MB RAM-hard)
export const DEFAULT_SCRYPT_R = 8;
export const DEFAULT_SCRYPT_P = 1;
export const KEY_LEN = 32; // AES-256

export function zeroBuffer(buf: Buffer | null | undefined): void {
  if (buf && Buffer.isBuffer(buf)) {
    buf.fill(0);
  }
}

export async function deriveKeyScrypt(password: string, params: ScryptParams): Promise<Buffer> {
  const salt = Buffer.from(params.saltBase64, 'base64');
  const maxmem = Math.max(256 * 1024 * 1024, params.N * params.r * 256);
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      Buffer.from(password, 'utf8'),
      salt,
      params.keyLen,
      { N: params.N, r: params.r, p: params.p, maxmem },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      }
    );
  });
}

export async function createEncryptedKeySlot(
  password: string,
  payload: KeySlotPayload,
  vaultId: string,
  scryptN = DEFAULT_SCRYPT_N,
  customSlotId?: string
): Promise<EncryptedKeySlot> {
  const slotId = customSlotId || crypto.randomUUID();
  const salt = crypto.randomBytes(32);
  const kdf: ScryptParams = {
    alg: 'scrypt',
    N: scryptN,
    r: DEFAULT_SCRYPT_R,
    p: DEFAULT_SCRYPT_P,
    keyLen: KEY_LEN,
    saltBase64: salt.toString('base64'),
  };

  const kek = await deriveKeyScrypt(password, kdf);
  try {
    const rawJson = Buffer.from(JSON.stringify(payload), 'utf8');
    if (rawJson.length > SLOT_PADDED_BYTES - 4) {
      throw new Error('Slot payload exceeds fixed padded size');
    }
    // Fixed-size padded plaintext so primary & duress slots are indistinguishable by size
    const padded = crypto.randomBytes(SLOT_PADDED_BYTES);
    padded.writeUInt32BE(rawJson.length, 0);
    rawJson.copy(padded, 4);

    const nonce = crypto.randomBytes(CHUNK_IV_SIZE);
    const cipher = crypto.createCipheriv('aes-256-gcm', kek, nonce);
    cipher.setAAD(Buffer.from(`MV-SLOT:${vaultId}:${slotId}`, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
    const tag = cipher.getAuthTag();
    zeroBuffer(padded);

    return {
      slotId,
      kdf,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: encrypted.toString('base64'),
    };
  } finally {
    zeroBuffer(kek);
  }
}

export async function tryDecryptKeySlot(
  password: string,
  slot: EncryptedKeySlot,
  vaultId: string
): Promise<KeySlotPayload | null> {
  const kek = await deriveKeyScrypt(password, slot.kdf);
  try {
    const nonce = Buffer.from(slot.nonceBase64, 'base64');
    const tag = Buffer.from(slot.tagBase64, 'base64');
    const ciphertext = Buffer.from(slot.ciphertextBase64, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, nonce);
    decipher.setAAD(Buffer.from(`MV-SLOT:${vaultId}:${slot.slotId}`, 'utf8'));
    decipher.setAuthTag(tag);
    const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const jsonLen = padded.readUInt32BE(0);
    if (jsonLen > SLOT_PADDED_BYTES - 4) {
      zeroBuffer(padded);
      return null;
    }
    const jsonText = padded.subarray(4, 4 + jsonLen).toString('utf8');
    zeroBuffer(padded);
    return JSON.parse(jsonText) as KeySlotPayload;
  } catch {
    return null;
  } finally {
    zeroBuffer(kek);
  }
}

export interface BlobHeaderInfo {
  version: number;
  chunkSize: number;
  plaintextLength: number;
  seed: Buffer;
  chunkCount: number;
}

function buildBlobHeader(chunkSize: number, plaintextLength: number, seed: Buffer): Buffer {
  const header = Buffer.alloc(BLOB_HEADER_SIZE);
  BLOB_MAGIC.copy(header, 0);
  header.writeUInt32BE(1, 4); // version 1
  header.writeUInt32BE(chunkSize, 8);
  header.writeBigUInt64BE(BigInt(plaintextLength), 12);
  seed.copy(header, 20, 0, 16);
  return header;
}

export function parseBlobHeader(headerBuf: Buffer): BlobHeaderInfo {
  if (headerBuf.length < BLOB_HEADER_SIZE) {
    throw new Error('Encrypted blob header truncated');
  }
  if (!headerBuf.subarray(0, 4).equals(BLOB_MAGIC)) {
    throw new Error('Invalid encrypted blob magic');
  }
  const version = headerBuf.readUInt32BE(4);
  if (version !== 1) {
    throw new Error(`Unsupported blob version: ${version}`);
  }
  const chunkSize = headerBuf.readUInt32BE(8);
  const plaintextLength = Number(headerBuf.readBigUInt64BE(12));
  const seed = Buffer.from(headerBuf.subarray(20, 36));
  const chunkCount = plaintextLength === 0 ? 1 : Math.ceil(plaintextLength / chunkSize);
  return { version, chunkSize, plaintextLength, seed, chunkCount };
}

function deriveBlobKey(mvk: Buffer, vaultId: string, blobId: string, seed: Buffer): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    mvk,
    seed,
    Buffer.from(`MV-BLOB:${vaultId}:${blobId}`, 'utf8'),
    KEY_LEN
  );
  return Buffer.from(derived);
}

function chunkAad(vaultId: string, blobId: string, chunkIndex: number): Buffer {
  return Buffer.from(`MV-CHUNK:${vaultId}:${blobId}:${chunkIndex}`, 'utf8');
}

export async function encryptBufferToBlobFile(
  plaintext: Buffer,
  destPath: string,
  mvk: Buffer,
  vaultId: string,
  blobId: string,
  chunkSize = DEFAULT_CHUNK_SIZE
): Promise<{ sha256: string; size: number }> {
  const seed = crypto.randomBytes(16);
  const blobKey = deriveBlobKey(mvk, vaultId, blobId, seed);
  const tmpPath = `${destPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const sha = crypto.createHash('sha256');
  sha.update(plaintext);

  const fh = await fs.open(tmpPath, 'w');
  try {
    const header = buildBlobHeader(chunkSize, plaintext.length, seed);
    await fh.write(header);

    const chunkCount = plaintext.length === 0 ? 1 : Math.ceil(plaintext.length / chunkSize);
    for (let i = 0; i < chunkCount; i++) {
      const start = i * chunkSize;
      const end = Math.min(plaintext.length, start + chunkSize);
      const plainChunk = plaintext.subarray(start, end);

      const iv = crypto.randomBytes(CHUNK_IV_SIZE);
      const cipher = crypto.createCipheriv('aes-256-gcm', blobKey, iv);
      cipher.setAAD(chunkAad(vaultId, blobId, i));
      const enc = Buffer.concat([cipher.update(plainChunk), cipher.final()]);
      const tag = cipher.getAuthTag();

      await fh.write(Buffer.concat([iv, tag, enc]));
    }
    await fh.sync();
  } catch (err) {
    await fh.close().catch(() => {});
    await fs.unlink(tmpPath).catch(() => {});
    zeroBuffer(blobKey);
    throw err;
  }

  await fh.close();
  zeroBuffer(blobKey);
  await fs.rename(tmpPath, destPath);
  return { sha256: sha.digest('hex'), size: plaintext.length };
}

export async function encryptFileToBlobFile(
  sourcePath: string,
  destPath: string,
  mvk: Buffer,
  vaultId: string,
  blobId: string,
  chunkSize = DEFAULT_CHUNK_SIZE
): Promise<{ sha256: string; size: number }> {
  const stat = await fs.stat(sourcePath);
  const totalSize = stat.size;
  const seed = crypto.randomBytes(16);
  const blobKey = deriveBlobKey(mvk, vaultId, blobId, seed);
  const tmpPath = `${destPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const sha = crypto.createHash('sha256');

  const srcFh = await fs.open(sourcePath, 'r');
  const dstFh = await fs.open(tmpPath, 'w');
  try {
    const header = buildBlobHeader(chunkSize, totalSize, seed);
    await dstFh.write(header);

    const chunkCount = totalSize === 0 ? 1 : Math.ceil(totalSize / chunkSize);
    const readBuf = Buffer.allocUnsafe(Math.min(chunkSize, Math.max(1, totalSize)));

    for (let i = 0; i < chunkCount; i++) {
      const expectedLen = totalSize === 0 ? 0 : Math.min(chunkSize, totalSize - i * chunkSize);
      let plainChunk: Buffer;
      if (expectedLen === 0) {
        plainChunk = Buffer.alloc(0);
      } else {
        let bytesReadTotal = 0;
        while (bytesReadTotal < expectedLen) {
          const { bytesRead } = await srcFh.read(
            readBuf,
            bytesReadTotal,
            expectedLen - bytesReadTotal,
            i * chunkSize + bytesReadTotal
          );
          if (bytesRead === 0) break;
          bytesReadTotal += bytesRead;
        }
        plainChunk = readBuf.subarray(0, bytesReadTotal);
      }

      sha.update(plainChunk);

      const iv = crypto.randomBytes(CHUNK_IV_SIZE);
      const cipher = crypto.createCipheriv('aes-256-gcm', blobKey, iv);
      cipher.setAAD(chunkAad(vaultId, blobId, i));
      const enc = Buffer.concat([cipher.update(plainChunk), cipher.final()]);
      const tag = cipher.getAuthTag();
      await dstFh.write(Buffer.concat([iv, tag, enc]));
    }
    zeroBuffer(readBuf);
    await dstFh.sync();
  } catch (err) {
    await srcFh.close().catch(() => {});
    await dstFh.close().catch(() => {});
    await fs.unlink(tmpPath).catch(() => {});
    zeroBuffer(blobKey);
    throw err;
  }

  await srcFh.close();
  await dstFh.close();
  zeroBuffer(blobKey);
  await fs.rename(tmpPath, destPath);
  return { sha256: sha.digest('hex'), size: totalSize };
}

async function readExact(fh: fs.FileHandle, length: number, position: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await fh.read(buf, offset, length - offset, position + offset);
    if (bytesRead === 0) {
      throw new Error('Unexpected EOF reading encrypted blob');
    }
    offset += bytesRead;
  }
  return buf;
}

export async function readBlobMetadata(blobPath: string): Promise<BlobHeaderInfo> {
  const fh = await fs.open(blobPath, 'r');
  try {
    const headerBuf = await readExact(fh, BLOB_HEADER_SIZE, 0);
    return parseBlobHeader(headerBuf);
  } finally {
    await fh.close();
  }
}

/**
 * Random-access authenticated decryption of an arbitrary plaintext byte range [start, endInclusive].
 * Enables zero-disk-temp video/audio streaming with O(1) timeline seeking!
 */
export async function decryptBlobRange(
  blobPath: string,
  mvk: Buffer,
  vaultId: string,
  blobId: string,
  start: number,
  endInclusive?: number
): Promise<{ data: Buffer; totalSize: number; start: number; end: number }> {
  const fh = await fs.open(blobPath, 'r');
  let blobKey: Buffer | null = null;
  try {
    const headerBuf = await readExact(fh, BLOB_HEADER_SIZE, 0);
    const info = parseBlobHeader(headerBuf);
    if (info.plaintextLength === 0) {
      return { data: Buffer.alloc(0), totalSize: 0, start: 0, end: 0 };
    }

    const clampedStart = Math.max(0, Math.min(start, info.plaintextLength - 1));
    const clampedEnd = Math.max(
      clampedStart,
      Math.min(endInclusive ?? info.plaintextLength - 1, info.plaintextLength - 1)
    );

    blobKey = deriveBlobKey(mvk, vaultId, blobId, info.seed);

    const firstChunk = Math.floor(clampedStart / info.chunkSize);
    const lastChunk = Math.floor(clampedEnd / info.chunkSize);
    const pieces: Buffer[] = [];

    for (let idx = firstChunk; idx <= lastChunk; idx++) {
      const plainChunkLen = Math.min(info.chunkSize, info.plaintextLength - idx * info.chunkSize);
      const encChunkLen = plainChunkLen + CHUNK_OVERHEAD;
      const fileOffset = BLOB_HEADER_SIZE + idx * (info.chunkSize + CHUNK_OVERHEAD);

      const raw = await readExact(fh, encChunkLen, fileOffset);
      const iv = raw.subarray(0, CHUNK_IV_SIZE);
      const tag = raw.subarray(CHUNK_IV_SIZE, CHUNK_OVERHEAD);
      const ciphertext = raw.subarray(CHUNK_OVERHEAD);

      const decipher = crypto.createDecipheriv('aes-256-gcm', blobKey, iv);
      decipher.setAAD(chunkAad(vaultId, blobId, idx));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

      const chunkGlobalStart = idx * info.chunkSize;
      const sliceStart = Math.max(0, clampedStart - chunkGlobalStart);
      const sliceEnd = Math.min(plain.length, clampedEnd - chunkGlobalStart + 1);
      pieces.push(Buffer.from(plain.subarray(sliceStart, sliceEnd)));
      zeroBuffer(plain);
    }

    return {
      data: Buffer.concat(pieces),
      totalSize: info.plaintextLength,
      start: clampedStart,
      end: clampedEnd,
    };
  } finally {
    zeroBuffer(blobKey);
    await fh.close();
  }
}

export async function decryptBlobFileToBuffer(
  blobPath: string,
  mvk: Buffer,
  vaultId: string,
  blobId: string
): Promise<Buffer> {
  const { data } = await decryptBlobRange(blobPath, mvk, vaultId, blobId, 0);
  return data;
}

export async function verifyBlobIntegrity(
  blobPath: string,
  mvk: Buffer,
  vaultId: string,
  blobId: string,
  expectedSha256?: string
): Promise<{ valid: boolean; chunksVerified: number; reason?: string }> {
  const fh = await fs.open(blobPath, 'r');
  let blobKey: Buffer | null = null;
  try {
    const headerBuf = await readExact(fh, BLOB_HEADER_SIZE, 0);
    const info = parseBlobHeader(headerBuf);
    blobKey = deriveBlobKey(mvk, vaultId, blobId, info.seed);
    const sha = expectedSha256 ? crypto.createHash('sha256') : null;

    for (let idx = 0; idx < info.chunkCount; idx++) {
      const plainChunkLen =
        info.plaintextLength === 0
          ? 0
          : Math.min(info.chunkSize, info.plaintextLength - idx * info.chunkSize);
      const encChunkLen = plainChunkLen + CHUNK_OVERHEAD;
      const fileOffset = BLOB_HEADER_SIZE + idx * (info.chunkSize + CHUNK_OVERHEAD);

      const raw = await readExact(fh, encChunkLen, fileOffset);
      const iv = raw.subarray(0, CHUNK_IV_SIZE);
      const tag = raw.subarray(CHUNK_IV_SIZE, CHUNK_OVERHEAD);
      const ciphertext = raw.subarray(CHUNK_OVERHEAD);

      const decipher = crypto.createDecipheriv('aes-256-gcm', blobKey, iv);
      decipher.setAAD(chunkAad(vaultId, blobId, idx));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      if (sha) sha.update(plain);
      zeroBuffer(plain);
    }

    if (sha && expectedSha256) {
      const actual = sha.digest('hex');
      if (actual !== expectedSha256) {
        return { valid: false, chunksVerified: info.chunkCount, reason: 'SHA-256 mismatch' };
      }
    }
    return { valid: true, chunksVerified: info.chunkCount };
  } catch (err) {
    return {
      valid: false,
      chunksVerified: 0,
      reason: err instanceof Error ? err.message : 'Authentication tag failed',
    };
  } finally {
    zeroBuffer(blobKey);
    await fh.close();
  }
}

/**
 * 3-pass cryptographic file shredder (Random -> Zero -> Random + fsync + obfuscated rename + unlink).
 */
export async function shredFileSecurely(filePath: string): Promise<void> {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) return;
  const size = stat.size;

  const fh = await fs.open(filePath, 'r+');
  try {
    const blockSize = 256 * 1024;
    const passes: Array<'random' | 'zero'> = ['random', 'zero', 'random'];
    for (const mode of passes) {
      let written = 0;
      while (written < size) {
        const len = Math.min(blockSize, size - written);
        const buf = mode === 'random' ? crypto.randomBytes(len) : Buffer.alloc(len, 0);
        await fh.write(buf, 0, len, written);
        written += len;
      }
      await fh.sync();
    }
  } finally {
    await fh.close();
  }

  const dir = path.dirname(filePath);
  const decoyName = path.join(dir, `${crypto.randomBytes(16).toString('hex')}.tmp`);
  try {
    await fs.rename(filePath, decoyName);
    await fs.unlink(decoyName);
  } catch {
    await fs.unlink(filePath);
  }
}
