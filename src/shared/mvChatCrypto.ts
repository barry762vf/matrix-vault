import crypto from 'node:crypto';
import type { VaultFolder, VaultItem } from './types';

/**
 * MV Secret Chat Protocol v1 (`MV-CHAT-1`) — 100% Offline, Forward-Secret E2EE
 * Wire-compatible between Windows Desktop (Node.js) and Android Mobile (Kotlin + Rust).
 *
 * 1. Ephemeral ECDH P-256 (secp256r1) handshake per Secret Chat session
 * 2. Root Key = HKDF-SHA256(ECDH_SharedSecret, salt, "MV-CHAT-v1:" + chatId)
 * 3. Directional Symmetric Ratchet:
 *    - chainKey_0(senderId) = HMAC-SHA256(rootKey, "CHAIN:" + senderId)
 *    - msgKey_n             = HMAC-SHA256(chainKey_n, "MSG:" + seq)
 *    - chainKey_{n+1}       = HMAC-SHA256(chainKey_n, "NEXT:" + seq)
 *    Old chain keys & message keys are zeroed immediately in RAM (Forward Secrecy!).
 * 4. Every message is sealed with AES-256-GCM + AAD ("MV-CHAT-MSG:" + chatId + ":" + seq + ":" + senderId)
 * 5. Visual 6-Digit Safety Code + 16-char Hex Identicon lets both people verify zero MITM!
 */

export interface MvChatKeyPair {
  privateKey: crypto.KeyObject;
  publicKeySpkiBase64: string;
}

export interface MvChatVaultSharePayload {
  folders: VaultFolder[];
  items: VaultItem[];
  blobs: Record<string, string>;
}

export interface MvChatVoicePayload {
  audioBase64: string;
  mimeType: string;
  durationSec: number;
}

export interface MvChatPhotoPayload {
  photoBase64: string;
  mimeType: string;
  caption?: string;
  viewOnce?: boolean;
}

export interface MvChatPlainMessage {
  msgId: string;
  kind: 'text' | 'vault-share' | 'burn-all' | 'voice' | 'photo' | 'typing' | 'read-ack';
  text?: string;
  ttlSec?: number;
  sentAt: string;
  vaultShare?: MvChatVaultSharePayload;
  voice?: MvChatVoicePayload;
  photo?: MvChatPhotoPayload;
  typing?: boolean;
  readUpToMsgId?: string;
}

export interface MvChatEncryptedPacket {
  protocol: 'MV-CHAT-1';
  chatId: string;
  senderId: string;
  seq: number;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

export function generateChatEcdhKeyPair(): MvChatKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  return { privateKey, publicKeySpkiBase64: spki.toString('base64') };
}

export function deriveChatRootKey(
  myPrivateKey: crypto.KeyObject,
  peerPubSpkiBase64: string,
  saltBase64: string,
  chatId: string
): Buffer {
  const peerPub = crypto.createPublicKey({
    key: Buffer.from(peerPubSpkiBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const shared = crypto.diffieHellman({ privateKey: myPrivateKey, publicKey: peerPub });
  const salt = Buffer.from(saltBase64, 'base64');
  const info = Buffer.from(`MV-CHAT-v1:${chatId}`, 'utf8');
  const derived = Buffer.from(crypto.hkdfSync('sha256', shared, salt, info, 32));
  shared.fill(0);
  return derived;
}

export function computeChatSafetyFingerprint(
  rootKey: Buffer,
  chatId: string
): { safetyCode: string; identiconHex: string } {
  const digest = crypto
    .createHash('sha256')
    .update(`MV-CHAT-SAFETY:${chatId}:`)
    .update(rootKey)
    .digest();
  const num = digest.readUInt32BE(0) % 1_000_000;
  const padded = String(num).padStart(6, '0');
  return {
    safetyCode: `${padded.slice(0, 3)}-${padded.slice(3, 6)}`,
    identiconHex: digest.subarray(4, 12).toString('hex').toUpperCase(),
  };
}

export function computeChatAuthTag(rootKey: Buffer, chatId: string, role: string): string {
  return crypto
    .createHmac('sha256', rootKey)
    .update(`MV-CHAT-AUTH:${chatId}:${role}`)
    .digest('base64');
}

export function verifyChatAuthTag(
  rootKey: Buffer,
  chatId: string,
  role: string,
  providedBase64: string
): boolean {
  const expected = Buffer.from(computeChatAuthTag(rootKey, chatId, role), 'base64');
  const provided = Buffer.from(providedBase64 || '', 'base64');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

export function deriveInitialChainKey(rootKey: Buffer, senderProfileId: string): Buffer {
  return crypto
    .createHmac('sha256', rootKey)
    .update(`CHAIN:${senderProfileId}`)
    .digest();
}

/**
 * Non-destructive ratchet step: derives (msgKey, nextChainKey) without mutating currentChainKey.
 * Callers MUST zero the old currentChainKey once transmission/decryption succeeds (forward secrecy).
 */
export function deriveChatRatchetStep(
  currentChainKey: Buffer,
  seq: number
): { msgKey: Buffer; nextChainKey: Buffer } {
  const msgKey = crypto
    .createHmac('sha256', currentChainKey)
    .update(`MSG:${seq}`)
    .digest();
  const nextChainKey = crypto
    .createHmac('sha256', currentChainKey)
    .update(`NEXT:${seq}`)
    .digest();
  return { msgKey, nextChainKey };
}

/**
 * Advances symmetric ratchet by 1 step and zeros the previous chain key in RAM!
 */
export function advanceChatRatchet(
  currentChainKey: Buffer,
  seq: number
): { msgKey: Buffer; nextChainKey: Buffer } {
  const step = deriveChatRatchetStep(currentChainKey, seq);
  currentChainKey.fill(0);
  return step;
}

export function encryptChatPacket(
  msgKey: Buffer,
  chatId: string,
  senderId: string,
  seq: number,
  payload: MvChatPlainMessage
): MvChatEncryptedPacket {
  const nonce = crypto.randomBytes(12);
  const aad = Buffer.from(`MV-CHAT-MSG:${chatId}:${seq}:${senderId}`, 'utf8');
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', msgKey, nonce);
    cipher.setAAD(aad);
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      protocol: 'MV-CHAT-1',
      chatId,
      senderId,
      seq,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: ct.toString('base64'),
    };
  } finally {
    plain.fill(0);
    msgKey.fill(0);
  }
}

export function decryptChatPacket(
  msgKey: Buffer,
  packet: MvChatEncryptedPacket
): MvChatPlainMessage {
  if (packet.protocol !== 'MV-CHAT-1') {
    msgKey.fill(0);
    throw new Error('Unsupported MV Secret Chat protocol');
  }
  const nonce = Buffer.from(packet.nonceBase64, 'base64');
  const tag = Buffer.from(packet.tagBase64, 'base64');
  const ct = Buffer.from(packet.ciphertextBase64, 'base64');
  const aad = Buffer.from(
    `MV-CHAT-MSG:${packet.chatId}:${packet.seq}:${packet.senderId}`,
    'utf8'
  );
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', msgKey, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
    const parsed = JSON.parse(plain.toString('utf8')) as MvChatPlainMessage;
    plain.fill(0);
    return parsed;
  } finally {
    msgKey.fill(0);
  }
}
