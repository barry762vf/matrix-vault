import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * MVPTCH01 — Universal Streaming Binary Differential Patch Format
 *
 * Shared wire specification across Node.js (Windows PC) and Kotlin/Android (MV Mobile):
 * GZIP(
 *   "MVPTCH01" (8 bytes)
 *   + baseSha256 (32 bytes)
 *   + targetSha256 (32 bytes)
 *   + targetSize (uint64 BE, 8 bytes)
 *   + stream of opcodes:
 *       0x00 = OP_END
 *       0x01 = OP_COPY: int64 BE oldOffset + int32 BE length
 *       0x02 = OP_INSERT: int32 BE length + <length bytes>
 * )
 */

export const MV_PATCH_MAGIC = Buffer.from('MVPTCH01', 'ascii');
export const MV_PC_DELTA_FORMAT = 'MV-PC-DELTA-1';

const ANCHOR_LEN = 64;
const ANCHOR_STEP = 2048;
const MIN_COPY_LEN = 256;
const MAX_INSERT_CHUNK = 2 * 1024 * 1024;
const MAX_ZIP_HEADER_EXTRA = 256;

export interface PcDeltaFilePatch {
  relPath: string;
  mode: 'patch' | 'full' | 'unchanged';
  fromSha256: string;
  toSha256: string;
  toSize: number;
  patchBase64?: string;
}

export interface PcDeltaPackage {
  format: typeof MV_PC_DELTA_FORMAT;
  fromVersion: string;
  toVersion: string;
  createdAt: string;
  files: PcDeltaFilePatch[];
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex')));
    rs.on('error', reject);
  });
}

function fnv1a64(buf: Buffer, offset: number): bigint {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < ANCHOR_LEN; i++) {
    h ^= BigInt(buf[offset + i]);
    h = (h * prime) & mask;
  }
  return h;
}

function addAnchor(index: Map<bigint, number[]>, buf: Buffer, pos: number): void {
  if (pos < 0 || pos + ANCHOR_LEN > buf.length) return;
  const h = fnv1a64(buf, pos);
  const existing = index.get(h);
  if (existing) {
    if (existing.length < 4) existing.push(pos);
  } else {
    index.set(h, [pos]);
  }
}

function buildAnchorIndex(oldBuf: Buffer): Map<bigint, number[]> {
  const index = new Map<bigint, number[]>();
  const limit = oldBuf.length - ANCHOR_LEN;
  for (let pos = 0; pos <= limit; pos += ANCHOR_STEP) {
    addAnchor(index, oldBuf, pos);
  }
  // Index ZIP Local File Header payload starts (PK\x03\x04) so shifted APK assets always align!
  for (let pos = 0; pos + 30 + ANCHOR_LEN <= oldBuf.length; pos++) {
    if (
      oldBuf[pos] === 0x50 &&
      oldBuf[pos + 1] === 0x4b &&
      oldBuf[pos + 2] === 0x03 &&
      oldBuf[pos + 3] === 0x04
    ) {
      const nameLen = oldBuf.readUInt16LE(pos + 26);
      const extraLen = oldBuf.readUInt16LE(pos + 28);
      if (extraLen <= MAX_ZIP_HEADER_EXTRA) {
        const dataOffset = pos + 30 + nameLen + extraLen;
        addAnchor(index, oldBuf, dataOffset);
      }
      addAnchor(index, oldBuf, pos);
    }
  }
  return index;
}

function extendBackward(oldBuf: Buffer, oldPos: number, newBuf: Buffer, newPos: number, minNewPos: number): number {
  let back = 0;
  while (oldPos - back > 0 && newPos - back > minNewPos && oldBuf[oldPos - back - 1] === newBuf[newPos - back - 1]) {
    back++;
  }
  return back;
}

function extendForward(oldBuf: Buffer, oldPos: number, newBuf: Buffer, newPos: number): number {
  let fwd = 0;
  const maxFwd = Math.min(oldBuf.length - oldPos, newBuf.length - newPos);
  // Fast 8-byte comparison loop when possible
  while (fwd + 8 <= maxFwd) {
    if (
      oldBuf.readBigUInt64LE(oldPos + fwd) === newBuf.readBigUInt64LE(newPos + fwd)
    ) {
      fwd += 8;
    } else {
      break;
    }
  }
  while (fwd < maxFwd && oldBuf[oldPos + fwd] === newBuf[newPos + fwd]) {
    fwd++;
  }
  return fwd;
}

export function createBinaryPatch(oldBuf: Buffer, newBuf: Buffer): Buffer {
  const baseHash = crypto.createHash('sha256').update(oldBuf).digest();
  const targetHash = crypto.createHash('sha256').update(newBuf).digest();

  const header = Buffer.allocUnsafe(80);
  MV_PATCH_MAGIC.copy(header, 0);
  baseHash.copy(header, 8);
  targetHash.copy(header, 40);
  header.writeBigInt64BE(BigInt(newBuf.length), 72);

  const chunks: Buffer[] = [header];
  const index = buildAnchorIndex(oldBuf);

  let insertStart = 0;
  let newPos = 0;

  const flushInsert = (endPos: number) => {
    while (insertStart < endPos) {
      const len = Math.min(MAX_INSERT_CHUNK, endPos - insertStart);
      const opHdr = Buffer.allocUnsafe(5);
      opHdr.writeUInt8(0x02, 0);
      opHdr.writeInt32BE(len, 1);
      chunks.push(opHdr, newBuf.subarray(insertStart, insertStart + len));
      insertStart += len;
    }
  };

  const emitCopy = (oldOffset: number, length: number) => {
    const op = Buffer.allocUnsafe(13);
    op.writeUInt8(0x01, 0);
    op.writeBigInt64BE(BigInt(oldOffset), 1);
    op.writeInt32BE(length, 9);
    chunks.push(op);
  };

  while (newPos + MIN_COPY_LEN <= newBuf.length) {
    let bestOldPos = -1;
    let bestMatchLen = 0;
    let bestNewStart = newPos;

    // 1. Check exact same offset first (fast path when offsets didn't shift)
    if (newPos + ANCHOR_LEN <= oldBuf.length) {
      let same = true;
      for (let i = 0; i < ANCHOR_LEN; i++) {
        if (oldBuf[newPos + i] !== newBuf[newPos + i]) {
          same = false;
          break;
        }
      }
      if (same) {
        const fwd = extendForward(oldBuf, newPos, newBuf, newPos);
        if (fwd >= MIN_COPY_LEN) {
          bestOldPos = newPos;
          bestNewStart = newPos;
          bestMatchLen = fwd;
        }
      }
    }

    // 2. Anchor lookup for shifted blocks (ZIP entries, moved code chunks)
    if (bestMatchLen < MIN_COPY_LEN) {
      const h = fnv1a64(newBuf, newPos);
      const cands = index.get(h);
      if (cands) {
        for (const cand of cands) {
          const back = extendBackward(oldBuf, cand, newBuf, newPos, insertStart);
          const fwd = extendForward(oldBuf, cand, newBuf, newPos);
          const total = back + fwd;
          if (total > bestMatchLen) {
            bestMatchLen = total;
            bestOldPos = cand - back;
            bestNewStart = newPos - back;
          }
        }
      }
    }

    if (bestMatchLen >= MIN_COPY_LEN && bestOldPos >= 0) {
      flushInsert(bestNewStart);
      // Split copies safely at <= 1 GB if needed (practically single op)
      emitCopy(bestOldPos, bestMatchLen);
      newPos = bestNewStart + bestMatchLen;
      insertStart = newPos;
    } else {
      newPos += 128;
    }
  }

  flushInsert(newBuf.length);
  chunks.push(Buffer.from([0x00])); // OP_END

  const rawPatch = Buffer.concat(chunks);
  return zlib.gzipSync(rawPatch, { level: 9 });
}

export async function applyBinaryPatch(
  baseFilePath: string,
  patchBuffer: Buffer,
  outFilePath: string,
  expectedTargetSha256?: string
): Promise<{ bytesWritten: number; sha256: string }> {
  const raw = zlib.gunzipSync(patchBuffer);
  if (raw.length < 80 || !raw.subarray(0, 8).equals(MV_PATCH_MAGIC)) {
    throw new Error('Invalid MVPTCH01 binary delta header');
  }

  const expectedBaseSha = raw.subarray(8, 40).toString('hex');
  const expectedPatchTargetSha = raw.subarray(40, 72).toString('hex');
  const targetSize = Number(raw.readBigInt64BE(72));

  const actualBaseSha = await sha256File(baseFilePath);
  if (actualBaseSha.toLowerCase() !== expectedBaseSha.toLowerCase()) {
    throw new Error('Installed base file hash does not match delta patch base');
  }

  const baseFd = fs.openSync(baseFilePath, 'r');
  const outFd = fs.openSync(outFilePath, 'w');
  const outHash = crypto.createHash('sha256');
  const copyBuf = Buffer.allocUnsafe(256 * 1024);

  let pos = 80;
  let bytesWritten = 0;

  try {
    while (pos < raw.length) {
      const op = raw.readUInt8(pos++);
      if (op === 0x00) {
        break;
      } else if (op === 0x01) {
        if (pos + 12 > raw.length) throw new Error('Truncated OP_COPY');
        const oldOffset = Number(raw.readBigInt64BE(pos));
        const len = raw.readInt32BE(pos + 8);
        pos += 12;

        let remaining = len;
        let curOff = oldOffset;
        while (remaining > 0) {
          const toRead = Math.min(remaining, copyBuf.length);
          const n = fs.readSync(baseFd, copyBuf, 0, toRead, curOff);
          if (n <= 0) throw new Error('Unexpected EOF reading base file');
          const slice = copyBuf.subarray(0, n);
          fs.writeSync(outFd, slice);
          outHash.update(slice);
          curOff += n;
          bytesWritten += n;
          remaining -= n;
        }
      } else if (op === 0x02) {
        if (pos + 4 > raw.length) throw new Error('Truncated OP_INSERT');
        const len = raw.readInt32BE(pos);
        pos += 4;
        if (pos + len > raw.length) throw new Error('Truncated OP_INSERT payload');
        const slice = raw.subarray(pos, pos + len);
        fs.writeSync(outFd, slice);
        outHash.update(slice);
        pos += len;
        bytesWritten += len;
      } else {
        throw new Error(`Unknown binary delta opcode: ${op}`);
      }
    }
  } catch (err) {
    fs.closeSync(baseFd);
    fs.closeSync(outFd);
    fs.rmSync(outFilePath, { force: true });
    throw err;
  }

  fs.closeSync(baseFd);
  fs.closeSync(outFd);

  const actualTargetSha = outHash.digest('hex').toLowerCase();
  if (bytesWritten !== targetSize || actualTargetSha !== expectedPatchTargetSha.toLowerCase()) {
    fs.rmSync(outFilePath, { force: true });
    throw new Error('Patched file integrity verification failed (SHA-256 mismatch)');
  }
  if (expectedTargetSha256 && actualTargetSha !== expectedTargetSha256.toLowerCase()) {
    fs.rmSync(outFilePath, { force: true });
    throw new Error('Patched file SHA-256 does not match release checksum');
  }

  return { bytesWritten, sha256: actualTargetSha };
}
