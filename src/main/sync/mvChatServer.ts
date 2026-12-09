import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import {
  advanceChatRatchet,
  computeChatAuthTag,
  computeChatSafetyFingerprint,
  decryptChatPacket,
  deriveChatRootKey,
  deriveInitialChainKey,
  encryptChatPacket,
  generateChatEcdhKeyPair,
  verifyChatAuthTag,
  type MvChatEncryptedPacket,
  type MvChatKeyPair,
  type MvChatPlainMessage,
  type MvChatVaultSharePayload,
} from '../../shared/mvChatCrypto';
import type { ChatProfile, VaultItem } from '../../shared/types';
import type { VaultManager } from '../vault/vaultManager';
import { getRankedLocalIpv4Addresses } from './mvDropServer';

export const MV_CHAT_DISCOVERY_PORT = 45823;

export interface NearbyChatPeer {
  profileId: string;
  displayName: string;
  handle: string;
  bio: string;
  avatarColor: string;
  deviceType: 'pc' | 'android';
  ip: string;
  port: number;
  lastSeenMs: number;
}

export interface ChatUiMessage {
  msgId: string;
  chatId: string;
  senderId: string;
  fromMe: boolean;
  kind: 'text' | 'vault-share';
  text?: string;
  sentAt: string;
  expiresAtMs?: number | null;
  vaultShareMeta?: {
    itemCount: number;
    titles: string[];
    saved?: boolean;
  };
}

export interface ChatSessionSnapshot {
  chatId: string;
  status: 'pending-outgoing' | 'pending-incoming' | 'active';
  peer: {
    profileId: string;
    displayName: string;
    handle: string;
    avatarColor: string;
    deviceType: 'pc' | 'android';
    ip: string;
    port: number;
  };
  safetyCode: string;
  identiconHex: string;
  defaultTtlSec: number;
  messages: ChatUiMessage[];
}

interface InternalChatSession {
  chatId: string;
  status: 'pending-outgoing' | 'pending-incoming' | 'active';
  peer: ChatSessionSnapshot['peer'];
  saltBase64: string;
  myKeyPair: MvChatKeyPair | null;
  peerPubSpkiBase64: string | null;
  sendChainKey: Buffer | null;
  recvChainKey: Buffer | null;
  sendSeq: number;
  recvSeq: number;
  safetyCode: string;
  identiconHex: string;
  defaultTtlSec: number;
  messages: ChatUiMessage[];
  pendingVaultShares: Map<string, MvChatVaultSharePayload>;
}

function readSmallJson(req: http.IncomingMessage, maxBytes = 120 * 1024 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Chat packet exceeds 120 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid chat frame'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Ultra-Light Offline Local-Range Secret Chat Server (`MV-CHAT-1`):
 * - Zero cloud servers, zero background drain when inactive.
 * - Starts UDP nearby radar (port 45823) + local HTTP peer endpoint ONLY when opened.
 * - All chat messages and ratchet keys live strictly in RAM and zeroize on burn or lock.
 */
export class MvChatServer {
  private httpServer: http.Server | null = null;
  private udpSocket: dgram.Socket | null = null;
  private beaconTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private port = 0;
  private active = false;
  private nearbyPeers = new Map<string, NearbyChatPeer>();
  private sessions = new Map<string, InternalChatSession>();

  constructor(
    private vaultManager: VaultManager,
    private onUpdate: () => void
  ) {}

  public ensureProfile(): ChatProfile {
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault to use Secret Chat');
    }
    const manifest = this.vaultManager.getManifest();
    if (manifest.settings.chatProfile?.profileId) {
      return manifest.settings.chatProfile;
    }
    const host = (os.hostname() || 'Operator').replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 20) || 'Operator';
    const handle = `@${host.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'operator'}`;
    const created: ChatProfile = {
      profileId: `usr-${crypto.randomBytes(6).toString('hex')}`,
      displayName: host,
      handle,
      bio: 'Available on local Wi-Fi',
      avatarColor: '#10e87a',
    };
    manifest.settings.chatProfile = created;
    void this.vaultManager.saveManifest(manifest);
    return created;
  }

  public async updateProfile(patch: Partial<ChatProfile>): Promise<ChatProfile> {
    const cur = this.ensureProfile();
    const cleanName = (patch.displayName ?? cur.displayName).trim().slice(0, 28) || cur.displayName;
    const rawHandle = (patch.handle ?? cur.handle).trim().replace(/^@+/, '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 20);
    const next: ChatProfile = {
      ...cur,
      displayName: cleanName,
      handle: `@${rawHandle || 'operator'}`,
      bio: (patch.bio ?? cur.bio ?? '').trim().slice(0, 60),
      avatarColor: patch.avatarColor || cur.avatarColor,
    };
    const manifest = this.vaultManager.getManifest();
    manifest.settings.chatProfile = next;
    await this.vaultManager.saveManifest(manifest);
    this.broadcastBeaconNow();
    this.onUpdate();
    return next;
  }

  public getState(): {
    active: boolean;
    localIp: string;
    port: number;
    profile: ChatProfile | null;
    nearbyPeers: NearbyChatPeer[];
    sessions: ChatSessionSnapshot[];
  } {
    const profile = this.vaultManager.isUnlocked() ? this.ensureProfile() : null;
    const now = Date.now();
    // Purge expired self-destruct messages
    for (const s of this.sessions.values()) {
      s.messages = s.messages.filter((m) => !m.expiresAtMs || m.expiresAtMs > now);
    }
    const ips = getRankedLocalIpv4Addresses();
    return {
      active: this.active,
      localIp: ips[0] || '127.0.0.1',
      port: this.port,
      profile,
      nearbyPeers: Array.from(this.nearbyPeers.values()).sort((a, b) =>
        a.displayName.localeCompare(b.displayName)
      ),
      sessions: Array.from(this.sessions.values()).map((s) => ({
        chatId: s.chatId,
        status: s.status,
        peer: s.peer,
        safetyCode: s.safetyCode,
        identiconHex: s.identiconHex,
        defaultTtlSec: s.defaultTtlSec,
        messages: s.messages,
      })),
    };
  }

  public async start(): Promise<ReturnType<MvChatServer['getState']>> {
    if (this.active && this.httpServer) return this.getState();
    this.ensureProfile();

    this.httpServer = http.createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      try {
        const remoteIp = (req.socket.remoteAddress || '').replace(/^::ffff:/, '') || '127.0.0.1';

        if (req.method === 'GET' && req.url === '/mv-chat/profile') {
          const p = this.ensureProfile();
          res.end(
            JSON.stringify({
              ok: true,
              profile: p,
              deviceType: 'pc',
              port: this.port,
            })
          );
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-chat/invite') {
          const body = await readSmallJson(req, 64 * 1024);
          const { chatId, saltBase64, senderPubSpkiBase64, senderProfile, senderPort, senderDeviceType } =
            body || {};
          if (!chatId || !saltBase64 || !senderPubSpkiBase64 || !senderProfile?.profileId) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Invalid invite' }));
            return;
          }
          const peer: ChatSessionSnapshot['peer'] = {
            profileId: String(senderProfile.profileId),
            displayName: String(senderProfile.displayName || 'Nearby User').slice(0, 32),
            handle: String(senderProfile.handle || '@user').slice(0, 24),
            avatarColor: String(senderProfile.avatarColor || '#10e87a'),
            deviceType: senderDeviceType === 'android' ? 'android' : 'pc',
            ip: remoteIp,
            port: Number(senderPort) || 0,
          };
          this.sessions.set(String(chatId), {
            chatId: String(chatId),
            status: 'pending-incoming',
            peer,
            saltBase64: String(saltBase64),
            myKeyPair: null,
            peerPubSpkiBase64: String(senderPubSpkiBase64),
            sendChainKey: null,
            recvChainKey: null,
            sendSeq: 0,
            recvSeq: 0,
            safetyCode: 'PENDING',
            identiconHex: '',
            defaultTtlSec: 0,
            messages: [],
            pendingVaultShares: new Map(),
          });
          this.onUpdate();
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-chat/accept') {
          const body = await readSmallJson(req, 64 * 1024);
          const { chatId, responderPubSpkiBase64, authTagBase64 } = body || {};
          const sess = this.sessions.get(String(chatId || ''));
          if (!sess || !sess.myKeyPair || !responderPubSpkiBase64) {
            res.statusCode = 404;
            res.end(JSON.stringify({ ok: false, error: 'Chat session not found' }));
            return;
          }
          const me = this.ensureProfile();
          const rootKey = deriveChatRootKey(
            sess.myKeyPair.privateKey,
            String(responderPubSpkiBase64),
            sess.saltBase64,
            sess.chatId
          );
          if (!verifyChatAuthTag(rootKey, sess.chatId, 'accept', String(authTagBase64 || ''))) {
            rootKey.fill(0);
            res.statusCode = 403;
            res.end(JSON.stringify({ ok: false, error: 'Cryptographic handshake mismatch' }));
            return;
          }
          const fp = computeChatSafetyFingerprint(rootKey, sess.chatId);
          sess.sendChainKey = deriveInitialChainKey(rootKey, me.profileId);
          sess.recvChainKey = deriveInitialChainKey(rootKey, sess.peer.profileId);
          rootKey.fill(0);
          sess.myKeyPair = null;
          sess.peerPubSpkiBase64 = null;
          sess.safetyCode = fp.safetyCode;
          sess.identiconHex = fp.identiconHex;
          sess.status = 'active';
          this.onUpdate();
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-chat/msg') {
          const packet = (await readSmallJson(req)) as MvChatEncryptedPacket;
          const sess = this.sessions.get(String(packet?.chatId || ''));
          if (!sess || sess.status !== 'active' || !sess.recvChainKey) {
            res.statusCode = 403;
            res.end(JSON.stringify({ ok: false, error: 'Secret chat is not active' }));
            return;
          }
          if (packet.senderId !== sess.peer.profileId || packet.seq !== sess.recvSeq) {
            res.statusCode = 409;
            res.end(JSON.stringify({ ok: false, error: 'Out-of-order or spoofed message sequence' }));
            return;
          }
          const { msgKey, nextChainKey } = advanceChatRatchet(sess.recvChainKey, packet.seq);
          let plain: MvChatPlainMessage;
          try {
            plain = decryptChatPacket(msgKey, packet);
          } catch {
            nextChainKey.fill(0);
            res.statusCode = 403;
            res.end(JSON.stringify({ ok: false, error: 'AES-GCM authentication failed' }));
            return;
          }
          sess.recvChainKey = nextChainKey;
          sess.recvSeq += 1;

          if (plain.kind === 'burn-all') {
            this.wipeSessionKeys(sess);
            this.sessions.delete(sess.chatId);
            this.onUpdate();
            res.end(JSON.stringify({ ok: true, burned: true }));
            return;
          }

          const ttl = plain.ttlSec && plain.ttlSec > 0 ? plain.ttlSec : 0;
          const uiMsg: ChatUiMessage = {
            msgId: plain.msgId || crypto.randomBytes(6).toString('hex'),
            chatId: sess.chatId,
            senderId: packet.senderId,
            fromMe: false,
            kind: plain.kind === 'vault-share' ? 'vault-share' : 'text',
            text: plain.text,
            sentAt: plain.sentAt || new Date().toISOString(),
            expiresAtMs: ttl > 0 ? Date.now() + ttl * 1000 : null,
          };

          if (plain.kind === 'vault-share' && plain.vaultShare) {
            sess.pendingVaultShares.set(uiMsg.msgId, plain.vaultShare);
            uiMsg.vaultShareMeta = {
              itemCount: plain.vaultShare.items.length,
              titles: plain.vaultShare.items.slice(0, 4).map((i) => i.title),
              saved: false,
            };
          }

          sess.messages = [...sess.messages, uiMsg].slice(-120);
          this.onUpdate();
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      } catch (err) {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Chat error' }));
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once('error', reject);
      this.httpServer!.listen(0, '0.0.0.0', () => resolve());
    });
    const addr = this.httpServer.address();
    this.port = typeof addr === 'object' && addr ? addr.port : 0;
    this.active = true;

    this.startUdpDiscovery();
    this.pruneTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, p] of this.nearbyPeers) {
        if (now - p.lastSeenMs > 12_000) {
          this.nearbyPeers.delete(id);
          changed = true;
        }
      }
      for (const s of this.sessions.values()) {
        const before = s.messages.length;
        s.messages = s.messages.filter((m) => !m.expiresAtMs || m.expiresAtMs > now);
        if (s.messages.length !== before) changed = true;
      }
      if (changed) this.onUpdate();
    }, 2000);

    this.onUpdate();
    return this.getState();
  }

  private startUdpDiscovery(): void {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udpSocket = sock;
      sock.on('error', () => {
        // Non-fatal if another local instance holds port 45823
      });
      sock.on('message', (msg, rinfo) => {
        try {
          const obj = JSON.parse(msg.toString('utf8'));
          if (obj?.p !== 'MV-CHAT-1' || !obj.id || !obj.port) return;
          const me = this.vaultManager.isUnlocked() ? this.ensureProfile() : null;
          if (me && obj.id === me.profileId) return;
          const ip = rinfo.address;
          const prev = this.nearbyPeers.get(String(obj.id));
          this.nearbyPeers.set(String(obj.id), {
            profileId: String(obj.id),
            displayName: String(obj.n || 'MV User').slice(0, 32),
            handle: String(obj.h || '@user').slice(0, 24),
            bio: String(obj.bio || '').slice(0, 60),
            avatarColor: String(obj.c || '#10e87a'),
            deviceType: obj.d === 'android' ? 'android' : 'pc',
            ip,
            port: Number(obj.port),
            lastSeenMs: Date.now(),
          });
          if (!prev || prev.ip !== ip || prev.port !== Number(obj.port) || prev.displayName !== obj.n) {
            this.onUpdate();
          }
        } catch {
          // Ignore malformed UDP traffic
        }
      });
      sock.bind(MV_CHAT_DISCOVERY_PORT, () => {
        try {
          sock.setBroadcast(true);
        } catch {
          // Ignore
        }
        this.broadcastBeaconNow();
      });
      // Gentle 3.5s beacon ONLY while Secret Chat is active
      this.beaconTimer = setInterval(() => this.broadcastBeaconNow(), 3500);
    } catch {
      // Manual IP connect still works even if UDP is restricted
    }
  }

  private broadcastBeaconNow(): void {
    if (!this.udpSocket || !this.active || !this.vaultManager.isUnlocked()) return;
    try {
      const me = this.ensureProfile();
      const payload = Buffer.from(
        JSON.stringify({
          p: 'MV-CHAT-1',
          id: me.profileId,
          n: me.displayName,
          h: me.handle,
          c: me.avatarColor,
          bio: me.bio || '',
          d: 'pc',
          port: this.port,
        }),
        'utf8'
      );
      this.udpSocket.send(payload, MV_CHAT_DISCOVERY_PORT, '255.255.255.255');
    } catch {
      // Ignore broadcast errors on isolated interfaces
    }
  }

  /** Connect manually by local IP:port if a router blocks UDP broadcast */
  public async discoverManualIp(ip: string, port: number): Promise<NearbyChatPeer> {
    const cleanIp = ip.trim();
    const res = await fetch(`http://${cleanIp}:${port}/mv-chat/profile`);
    if (!res.ok) throw new Error('Could not reach MV Secret Chat on that IP/port');
    const data = (await res.json()) as {
      ok?: boolean;
      profile?: ChatProfile;
      deviceType?: 'pc' | 'android';
      port?: number;
    };
    if (!data.ok || !data.profile?.profileId) throw new Error('Invalid peer profile response');
    const peer: NearbyChatPeer = {
      profileId: data.profile.profileId,
      displayName: data.profile.displayName,
      handle: data.profile.handle,
      bio: data.profile.bio || '',
      avatarColor: data.profile.avatarColor || '#10e87a',
      deviceType: data.deviceType === 'android' ? 'android' : 'pc',
      ip: cleanIp,
      port: data.port || port,
      lastSeenMs: Date.now(),
    };
    this.nearbyPeers.set(peer.profileId, peer);
    this.onUpdate();
    return peer;
  }

  /** Step 1: Invite a nearby person to an offline Forward-Secret Chat */
  public async startChatWithPeer(peerId: string): Promise<ChatSessionSnapshot> {
    if (!this.active) await this.start();
    const peer = this.nearbyPeers.get(peerId);
    if (!peer) throw new Error('Person is no longer in local range');
    const me = this.ensureProfile();

    // Reuse existing active chat with same person if present
    for (const s of this.sessions.values()) {
      if (s.peer.profileId === peerId && s.status === 'active') {
        return this.getState().sessions.find((x) => x.chatId === s.chatId)!;
      }
    }

    const chatId = crypto.randomBytes(8).toString('hex');
    const saltBase64 = crypto.randomBytes(16).toString('base64');
    const kp = generateChatEcdhKeyPair();

    const sess: InternalChatSession = {
      chatId,
      status: 'pending-outgoing',
      peer: {
        profileId: peer.profileId,
        displayName: peer.displayName,
        handle: peer.handle,
        avatarColor: peer.avatarColor,
        deviceType: peer.deviceType,
        ip: peer.ip,
        port: peer.port,
      },
      saltBase64,
      myKeyPair: kp,
      peerPubSpkiBase64: null,
      sendChainKey: null,
      recvChainKey: null,
      sendSeq: 0,
      recvSeq: 0,
      safetyCode: 'WAITING',
      identiconHex: '',
      defaultTtlSec: 0,
      messages: [],
      pendingVaultShares: new Map(),
    };
    this.sessions.set(chatId, sess);

    const res = await fetch(`http://${peer.ip}:${peer.port}/mv-chat/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId,
        saltBase64,
        senderPubSpkiBase64: kp.publicKeySpkiBase64,
        senderProfile: me,
        senderPort: this.port,
        senderDeviceType: 'pc',
      }),
    });
    if (!res.ok) {
      this.sessions.delete(chatId);
      throw new Error('Could not deliver Secret Chat request to peer');
    }

    this.onUpdate();
    return this.getState().sessions.find((x) => x.chatId === chatId)!;
  }

  /** Step 2: Receiver accepts incoming Secret Chat & completes ECDH + Ratchet setup */
  public async acceptIncomingChat(chatId: string): Promise<ChatSessionSnapshot> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'pending-incoming' || !sess.peerPubSpkiBase64) {
      throw new Error('Incoming chat invite not found');
    }
    const me = this.ensureProfile();
    const kp = generateChatEcdhKeyPair();
    const rootKey = deriveChatRootKey(
      kp.privateKey,
      sess.peerPubSpkiBase64,
      sess.saltBase64,
      sess.chatId
    );
    const authTagBase64 = computeChatAuthTag(rootKey, sess.chatId, 'accept');
    const fp = computeChatSafetyFingerprint(rootKey, sess.chatId);

    const res = await fetch(`http://${sess.peer.ip}:${sess.peer.port}/mv-chat/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: sess.chatId,
        responderPubSpkiBase64: kp.publicKeySpkiBase64,
        authTagBase64,
      }),
    });
    if (!res.ok) {
      rootKey.fill(0);
      throw new Error('Could not confirm Secret Chat with sender');
    }

    sess.sendChainKey = deriveInitialChainKey(rootKey, me.profileId);
    sess.recvChainKey = deriveInitialChainKey(rootKey, sess.peer.profileId);
    rootKey.fill(0);
    sess.peerPubSpkiBase64 = null;
    sess.safetyCode = fp.safetyCode;
    sess.identiconHex = fp.identiconHex;
    sess.status = 'active';
    this.onUpdate();
    return this.getState().sessions.find((x) => x.chatId === chatId)!;
  }

  public declineChat(chatId: string): void {
    const sess = this.sessions.get(chatId);
    if (sess) {
      this.wipeSessionKeys(sess);
      this.sessions.delete(chatId);
      this.onUpdate();
    }
  }

  public setDefaultTtl(chatId: string, ttlSec: number): void {
    const sess = this.sessions.get(chatId);
    if (!sess) return;
    sess.defaultTtlSec = Math.max(0, Math.min(3600, ttlSec));
    this.onUpdate();
  }

  /** Send a forward-secret AES-256-GCM encrypted text message */
  public async sendTextMessage(chatId: string, text: string, ttlSec?: number): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      throw new Error('Secret chat is not active');
    }
    const me = this.ensureProfile();
    const effectiveTtl = ttlSec ?? sess.defaultTtlSec;
    const msgId = crypto.randomBytes(6).toString('hex');
    const sentAt = new Date().toISOString();
    const seq = sess.sendSeq;
    const { msgKey, nextChainKey } = advanceChatRatchet(sess.sendChainKey, seq);

    const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
      msgId,
      kind: 'text',
      text: clean,
      ttlSec: effectiveTtl,
      sentAt,
    });

    const res = await fetch(`http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
    });
    if (!res.ok) {
      nextChainKey.fill(0);
      throw new Error('Peer is out of range or closed Secret Chat');
    }

    sess.sendChainKey = nextChainKey;
    sess.sendSeq += 1;
    sess.messages = [
      ...sess.messages,
      {
        msgId,
        chatId: sess.chatId,
        senderId: me.profileId,
        fromMe: true,
        kind: 'text' as const,
        text: clean,
        sentAt,
        expiresAtMs: effectiveTtl > 0 ? Date.now() + effectiveTtl * 1000 : null,
      },
    ].slice(-120);
    this.onUpdate();
  }

  /** QuickShare encrypted vault items (files, photos, passwords, notes, money) directly inside Secret Chat! */
  public async sendVaultItems(chatId: string, itemIds: string[]): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      throw new Error('Secret chat is not active');
    }
    const me = this.ensureProfile();
    const manifest = this.vaultManager.getManifest();
    const idSet = new Set(itemIds);
    const items = manifest.items.filter((i) => !i.deletedAt && idSet.has(i.id));
    if (items.length === 0) throw new Error('Select at least one vault item to share');

    const blobs: Record<string, string> = {};
    for (const it of items) {
      if (it.kind === 'file' && it.file?.blobId && !blobs[it.file.blobId]) {
        if ((it.file.size || 0) <= 60 * 1024 * 1024) {
          const buf = await this.vaultManager.readBlobBuffer(it.file.blobId);
          blobs[it.file.blobId] = buf.toString('base64');
          buf.fill(0);
        }
      }
      if (it.kind === 'person' && it.person?.avatarBlobId && !blobs[it.person.avatarBlobId]) {
        const buf = await this.vaultManager.readBlobBuffer(it.person.avatarBlobId);
        blobs[it.person.avatarBlobId] = buf.toString('base64');
        buf.fill(0);
      }
    }

    const msgId = crypto.randomBytes(6).toString('hex');
    const sentAt = new Date().toISOString();
    const seq = sess.sendSeq;
    const { msgKey, nextChainKey } = advanceChatRatchet(sess.sendChainKey, seq);

    const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
      msgId,
      kind: 'vault-share',
      text: `Shared ${items.length} encrypted vault item${items.length === 1 ? '' : 's'}`,
      sentAt,
      vaultShare: { folders: [], items, blobs },
    });

    const res = await fetch(`http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
    });
    if (!res.ok) {
      nextChainKey.fill(0);
      throw new Error('Could not deliver encrypted vault share');
    }

    sess.sendChainKey = nextChainKey;
    sess.sendSeq += 1;
    sess.messages = [
      ...sess.messages,
      {
        msgId,
        chatId: sess.chatId,
        senderId: me.profileId,
        fromMe: true,
        kind: 'vault-share' as const,
        text: `Shared ${items.length} encrypted item${items.length === 1 ? '' : 's'}`,
        sentAt,
        vaultShareMeta: {
          itemCount: items.length,
          titles: items.slice(0, 4).map((i) => i.title),
          saved: true,
        },
      },
    ].slice(-120);
    this.onUpdate();
  }

  /** Save a Vault Share received inside Secret Chat directly into the user's encrypted vault */
  public async saveSharedItemsToVault(
    chatId: string,
    msgId: string
  ): Promise<{ savedCount: number; manifest: ReturnType<VaultManager['getManifest']> }> {
    const sess = this.sessions.get(chatId);
    const share = sess?.pendingVaultShares.get(msgId);
    if (!sess || !share) throw new Error('Shared payload already saved or expired');

    const manifest = this.vaultManager.getManifest();
    const byId = new Map<string, VaultItem>(manifest.items.map((i) => [i.id, i]));
    const added: VaultItem[] = [];
    let savedCount = 0;

    for (const incoming of share.items) {
      const nextItem: VaultItem = {
        ...incoming,
        id: byId.has(incoming.id) ? `shr-${crypto.randomBytes(6).toString('hex')}` : incoming.id,
        deletedAt: null,
        updatedAt: new Date().toISOString(),
      };
      if (nextItem.kind === 'file' && nextItem.file && share.blobs[nextItem.file.blobId]) {
        const raw = Buffer.from(share.blobs[nextItem.file.blobId], 'base64');
        const stored = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.file = {
          ...nextItem.file,
          blobId: stored.blobId,
          size: stored.size,
          sha256: stored.sha256,
        };
      }
      added.push(nextItem);
      savedCount += 1;
    }

    manifest.items = [...added, ...manifest.items];
    await this.vaultManager.saveManifest(manifest);
    sess.pendingVaultShares.delete(msgId);
    sess.messages = sess.messages.map((m) =>
      m.msgId === msgId && m.vaultShareMeta
        ? { ...m, vaultShareMeta: { ...m.vaultShareMeta, saved: true } }
        : m
    );
    this.onUpdate();
    return { savedCount, manifest: this.vaultManager.getManifest() };
  }

  /** Mutual Burn: sends encrypted burn-all command to peer & wipes all RAM ratchet keys */
  public async burnChat(chatId: string): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess) return;
    if (sess.status === 'active' && sess.sendChainKey) {
      try {
        const me = this.ensureProfile();
        const { msgKey, nextChainKey } = advanceChatRatchet(sess.sendChainKey, sess.sendSeq);
        const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, sess.sendSeq, {
          msgId: crypto.randomBytes(6).toString('hex'),
          kind: 'burn-all',
          sentAt: new Date().toISOString(),
        });
        nextChainKey.fill(0);
        await fetch(`http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(packet),
        }).catch(() => {});
      } catch {
        // Always burn local copy regardless of peer reachability
      }
    }
    this.wipeSessionKeys(sess);
    this.sessions.delete(chatId);
    this.onUpdate();
  }

  private wipeSessionKeys(sess: InternalChatSession): void {
    sess.sendChainKey?.fill(0);
    sess.recvChainKey?.fill(0);
    sess.sendChainKey = null;
    sess.recvChainKey = null;
    sess.myKeyPair = null;
    sess.messages = [];
    sess.pendingVaultShares.clear();
  }

  public stop(): void {
    this.active = false;
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.udpSocket) {
      try {
        this.udpSocket.close();
      } catch {
        // Ignore
      }
      this.udpSocket = null;
    }
    if (this.httpServer) {
      try {
        this.httpServer.close();
      } catch {
        // Ignore
      }
      this.httpServer = null;
    }
    for (const s of this.sessions.values()) {
      this.wipeSessionKeys(s);
    }
    this.sessions.clear();
    this.nearbyPeers.clear();
    this.port = 0;
  }
}
