import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import QRCode from 'qrcode';
import {
  computeChatAuthTag,
  computeChatSafetyFingerprint,
  decryptChatPacket,
  deriveChatRatchetStep,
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
  unreadCount: number;
  messages: ChatUiMessage[];
}

interface OutboxFrame {
  id: string;
  endpoint: '/mv-chat/invite' | '/mv-chat/accept' | '/mv-chat/decline' | '/mv-chat/msg';
  body: unknown;
  createdAtMs: number;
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
  unreadCount: number;
  messages: ChatUiMessage[];
  pendingVaultShares: Map<string, MvChatVaultSharePayload>;
  sendQueue: Promise<void>;
  recvQueue: Promise<void>;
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

function computeDirectedBroadcastAddresses(): string[] {
  const targets = new Set<string>(['255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (/vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|tailscale|zerotier/i.test(name)) {
      continue;
    }
    for (const addr of list || []) {
      if (addr.family !== 'IPv4' || addr.internal || !addr.netmask) continue;
      const ipParts = addr.address.split('.').map(Number);
      const maskParts = addr.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((p, idx) => (p | (~maskParts[idx] & 255)) & 255).join('.');
        targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

/**
 * Hardened Offline Local-Range Secret Chat Server (`MV-CHAT-1`):
 * - Multi-interface directed subnet broadcast so Windows virtual NICs never swallow beacons.
 * - Non-destructive forward-secret ratchet + per-session async mutexes (zero corruption on retry).
 * - Reverse Outbox Pull Queue (`GET /mv-chat/pull`) so Secret Chat works 100% offline even when
 *   Windows Firewall / Kaspersky blocks inbound connections to the PC!
 * - Zero cloud servers, zero background drain when inactive.
 */
export class MvChatServer {
  private httpServer: http.Server | null = null;
  private udpSocket: dgram.Socket | null = null;
  private beaconTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private pullTimer: NodeJS.Timeout | null = null;
  private pulling = false;
  private port = 0;
  private active = false;
  private radarVisible = true;
  private qrDataUrl = '';
  private lastNotice: { id: number; text: string } | null = null;
  private noticeSeq = 0;
  private nearbyPeers = new Map<string, NearbyChatPeer>();
  private sessions = new Map<string, InternalChatSession>();
  private outboxByPeer = new Map<string, OutboxFrame[]>();

  constructor(
    private vaultManager: VaultManager,
    private onUpdate: () => void
  ) {}

  private pushNotice(text: string): void {
    this.noticeSeq += 1;
    this.lastNotice = { id: this.noticeSeq, text };
  }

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
    radarVisible: boolean;
    localIp: string;
    port: number;
    connectCode: string;
    qrDataUrl: string;
    totalUnread: number;
    lastNotice: { id: number; text: string } | null;
    profile: ChatProfile | null;
    nearbyPeers: NearbyChatPeer[];
    sessions: ChatSessionSnapshot[];
  } {
    const profile = this.vaultManager.isUnlocked() ? this.ensureProfile() : null;
    const now = Date.now();
    for (const s of this.sessions.values()) {
      s.messages = s.messages.filter((m) => !m.expiresAtMs || m.expiresAtMs > now);
    }
    const ips = getRankedLocalIpv4Addresses();
    const localIp = ips[0] || '127.0.0.1';
    const connectCode = this.active && this.port > 0 ? `MVCHAT:${localIp}:${this.port}` : '';
    let totalUnread = 0;
    const sessionSnapshots = Array.from(this.sessions.values()).map((s) => {
      totalUnread += s.unreadCount + (s.status === 'pending-incoming' ? 1 : 0);
      return {
        chatId: s.chatId,
        status: s.status,
        peer: s.peer,
        safetyCode: s.safetyCode,
        identiconHex: s.identiconHex,
        defaultTtlSec: s.defaultTtlSec,
        unreadCount: s.unreadCount,
        messages: s.messages,
      };
    });
    return {
      active: this.active,
      radarVisible: this.radarVisible,
      localIp,
      port: this.port,
      connectCode,
      qrDataUrl: this.qrDataUrl,
      totalUnread,
      lastNotice: this.lastNotice,
      profile,
      nearbyPeers: Array.from(this.nearbyPeers.values()).sort((a, b) =>
        a.displayName.localeCompare(b.displayName)
      ),
      sessions: sessionSnapshots,
    };
  }

  /** Pause UDP radar when user switches tabs; shut down completely only if zero chats are open. */
  public setRadarVisible(visible: boolean): void {
    this.radarVisible = visible;
    if (!visible && this.sessions.size === 0) {
      this.stop();
      return;
    }
    if (visible && this.active) {
      this.broadcastBeaconNow();
    }
    this.onUpdate();
  }

  public markChatRead(chatId: string): void {
    const sess = this.sessions.get(chatId);
    if (sess && sess.unreadCount > 0) {
      sess.unreadCount = 0;
      this.onUpdate();
    }
  }

  public async start(): Promise<ReturnType<MvChatServer['getState']>> {
    this.radarVisible = true;
    if (this.active && this.httpServer) {
      this.broadcastBeaconNow();
      this.onUpdate();
      return this.getState();
    }
    this.ensureProfile();

    this.httpServer = http.createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      try {
        const remoteIp = (req.socket.remoteAddress || '').replace(/^::ffff:/, '') || '127.0.0.1';
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');

        if (req.method === 'GET' && urlObj.pathname === '/mv-chat/profile') {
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

        if (req.method === 'GET' && urlObj.pathname === '/mv-chat/pull') {
          const forProfileId = urlObj.searchParams.get('forProfileId') || '';
          const frames = this.drainOutbox(forProfileId);
          res.end(JSON.stringify({ ok: true, frames }));
          return;
        }

        if (req.method === 'POST' && urlObj.pathname === '/mv-chat/invite') {
          const body = await readSmallJson(req, 64 * 1024);
          const result = this.handleIncomingInvite(body, remoteIp);
          res.statusCode = result.status;
          res.end(JSON.stringify(result.payload));
          return;
        }

        if (req.method === 'POST' && urlObj.pathname === '/mv-chat/accept') {
          const body = await readSmallJson(req, 64 * 1024);
          const result = this.handleIncomingAccept(body);
          res.statusCode = result.status;
          res.end(JSON.stringify(result.payload));
          return;
        }

        if (req.method === 'POST' && urlObj.pathname === '/mv-chat/decline') {
          const body = await readSmallJson(req, 32 * 1024);
          this.handleIncomingDecline(body);
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (req.method === 'POST' && urlObj.pathname === '/mv-chat/msg') {
          const packet = (await readSmallJson(req)) as MvChatEncryptedPacket;
          const result = await this.handleIncomingPacket(packet);
          res.statusCode = result.status;
          res.end(JSON.stringify(result.payload));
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

    const localIp = getRankedLocalIpv4Addresses()[0] || '127.0.0.1';
    try {
      this.qrDataUrl = await QRCode.toDataURL(`MVCHAT:${localIp}:${this.port}`, {
        width: 200,
        margin: 1,
        color: { dark: '#10e87a', light: '#060c09' },
      });
    } catch {
      this.qrDataUrl = '';
    }

    this.startUdpDiscovery();
    this.pruneTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, p] of this.nearbyPeers) {
        if (now - p.lastSeenMs > 18_000) {
          this.nearbyPeers.delete(id);
          changed = true;
        }
      }
      for (const s of this.sessions.values()) {
        const before = s.messages.length;
        s.messages = s.messages.filter((m) => !m.expiresAtMs || m.expiresAtMs > now);
        if (s.messages.length !== before) changed = true;
      }
      for (const [pid, frames] of this.outboxByPeer) {
        const fresh = frames.filter((f) => now - f.createdAtMs < 90_000);
        if (fresh.length === 0) this.outboxByPeer.delete(pid);
        else this.outboxByPeer.set(pid, fresh);
      }
      if (changed) this.onUpdate();
    }, 2000);

    // Lightweight reverse-pull timer (1.1s) so inbound Windows Firewall NEVER blocks replies!
    this.pullTimer = setInterval(() => {
      void this.pullFromReachablePeers();
    }, 1100);

    this.onUpdate();
    return this.getState();
  }

  private enqueueOutbox(peerProfileId: string, endpoint: OutboxFrame['endpoint'], body: unknown): void {
    const list = this.outboxByPeer.get(peerProfileId) || [];
    list.push({
      id: crypto.randomBytes(6).toString('hex'),
      endpoint,
      body,
      createdAtMs: Date.now(),
    });
    this.outboxByPeer.set(peerProfileId, list.slice(-64));
  }

  private drainOutbox(forProfileId: string): OutboxFrame[] {
    if (!forProfileId) return [];
    const frames = this.outboxByPeer.get(forProfileId);
    if (!frames || frames.length === 0) return [];
    this.outboxByPeer.delete(forProfileId);
    return frames;
  }

  private async pullFromReachablePeers(): Promise<void> {
    if (!this.active || this.pulling || !this.vaultManager.isUnlocked()) return;
    const me = this.ensureProfile();

    // Only poll peers we have a session with (or visible nearby peers when radar is open)
    const targets = new Map<string, { ip: string; port: number }>();
    for (const s of this.sessions.values()) {
      if (s.peer.ip && s.peer.port > 0) {
        targets.set(s.peer.profileId, { ip: s.peer.ip, port: s.peer.port });
      }
    }
    if (this.radarVisible) {
      for (const p of this.nearbyPeers.values()) {
        if (p.ip && p.port > 0 && !targets.has(p.profileId)) {
          targets.set(p.profileId, { ip: p.ip, port: p.port });
        }
      }
    }
    if (targets.size === 0) return;

    this.pulling = true;
    try {
      await Promise.all(
        Array.from(targets.values()).map(async ({ ip, port }) => {
          try {
            const res = await fetch(
              `http://${ip}:${port}/mv-chat/pull?forProfileId=${encodeURIComponent(me.profileId)}`,
              { signal: AbortSignal.timeout(1800) }
            );
            if (!res.ok) return;
            const data = (await res.json()) as { ok?: boolean; frames?: OutboxFrame[] };
            if (!data.ok || !Array.isArray(data.frames) || data.frames.length === 0) return;
            for (const frame of data.frames) {
              if (frame.endpoint === '/mv-chat/invite') {
                this.handleIncomingInvite(frame.body, ip);
              } else if (frame.endpoint === '/mv-chat/accept') {
                this.handleIncomingAccept(frame.body);
              } else if (frame.endpoint === '/mv-chat/decline') {
                this.handleIncomingDecline(frame.body);
              } else if (frame.endpoint === '/mv-chat/msg') {
                await this.handleIncomingPacket(frame.body as MvChatEncryptedPacket);
              }
            }
          } catch {
            // Peer temporarily unreachable — ignore cleanly
          }
        })
      );
    } finally {
      this.pulling = false;
    }
  }

  private handleIncomingInvite(
    body: any,
    remoteIp: string
  ): { status: number; payload: Record<string, unknown> } {
    const { chatId, saltBase64, senderPubSpkiBase64, senderProfile, senderPort, senderDeviceType } =
      body || {};
    if (!chatId || !saltBase64 || !senderPubSpkiBase64 || !senderProfile?.profileId) {
      return { status: 400, payload: { ok: false, error: 'Invalid invite' } };
    }
    const existing = this.sessions.get(String(chatId));
    if (existing) {
      return { status: 200, payload: { ok: true } };
    }
    const knownPeer = this.nearbyPeers.get(String(senderProfile.profileId));
    const resolvedPort = Number(senderPort) || knownPeer?.port || 0;
    const peer: ChatSessionSnapshot['peer'] = {
      profileId: String(senderProfile.profileId),
      displayName: String(senderProfile.displayName || 'Nearby User').slice(0, 32),
      handle: String(senderProfile.handle || '@user').slice(0, 24),
      avatarColor: String(senderProfile.avatarColor || '#10e87a'),
      deviceType: senderDeviceType === 'android' ? 'android' : 'pc',
      ip: remoteIp || knownPeer?.ip || '127.0.0.1',
      port: resolvedPort,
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
      unreadCount: 0,
      messages: [],
      pendingVaultShares: new Map(),
      sendQueue: Promise.resolve(),
      recvQueue: Promise.resolve(),
    });
    this.pushNotice(`${peer.displayName} invited you to a Secret Chat`);
    this.onUpdate();
    return { status: 200, payload: { ok: true } };
  }

  private handleIncomingAccept(body: any): { status: number; payload: Record<string, unknown> } {
    const { chatId, responderPubSpkiBase64, authTagBase64 } = body || {};
    const sess = this.sessions.get(String(chatId || ''));
    if (!sess) {
      return { status: 404, payload: { ok: false, error: 'Chat session not found' } };
    }
    if (sess.status === 'active') {
      return { status: 200, payload: { ok: true } };
    }
    if (!sess.myKeyPair || !responderPubSpkiBase64) {
      return { status: 400, payload: { ok: false, error: 'Handshake state invalid' } };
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
      return { status: 403, payload: { ok: false, error: 'Cryptographic handshake mismatch' } };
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
    this.pushNotice(`${sess.peer.displayName} accepted Secret Chat (${fp.safetyCode})`);
    this.onUpdate();
    return { status: 200, payload: { ok: true } };
  }

  private handleIncomingDecline(body: any): void {
    const chatId = String(body?.chatId || '');
    const sess = this.sessions.get(chatId);
    if (!sess) return;
    const name = sess.peer.displayName;
    this.wipeSessionKeys(sess);
    this.sessions.delete(chatId);
    this.pushNotice(`${name} declined Secret Chat`);
    this.onUpdate();
  }

  private handleIncomingPacket(
    packet: MvChatEncryptedPacket
  ): Promise<{ status: number; payload: Record<string, unknown> }> {
    const sess = this.sessions.get(String(packet?.chatId || ''));
    if (!sess || sess.status !== 'active') {
      return Promise.resolve({
        status: 403,
        payload: { ok: false, error: 'Secret chat is not active' },
      });
    }
    // Serialize per-session decryption so concurrent packets never race recvSeq!
    const run = sess.recvQueue.then((): { status: number; payload: Record<string, unknown> } => {
      if (!sess.recvChainKey || sess.status !== 'active') {
        return { status: 403, payload: { ok: false, error: 'Secret chat closed' } };
      }
      if (packet.senderId !== sess.peer.profileId || packet.seq !== sess.recvSeq) {
        return {
          status: 409,
          payload: { ok: false, error: 'Out-of-order or spoofed message sequence' },
        };
      }
      // Non-destructive ratchet step: ONLY zero old key AFTER AES-GCM authenticates!
      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.recvChainKey, packet.seq);
      let plain: MvChatPlainMessage;
      try {
        plain = decryptChatPacket(msgKey, packet);
      } catch {
        nextChainKey.fill(0);
        return { status: 403, payload: { ok: false, error: 'AES-GCM authentication failed' } };
      }

      sess.recvChainKey.fill(0);
      sess.recvChainKey = nextChainKey;
      sess.recvSeq += 1;

      if (plain.kind === 'burn-all') {
        const peerName = sess.peer.displayName;
        this.wipeSessionKeys(sess);
        this.sessions.delete(sess.chatId);
        this.pushNotice(`${peerName} burned the Secret Chat — keys wiped`);
        this.onUpdate();
        return { status: 200, payload: { ok: true, burned: true } };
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
      if (!this.radarVisible) {
        sess.unreadCount += 1;
      }
      this.onUpdate();
      return { status: 200, payload: { ok: true } };
    });
    sess.recvQueue = run.then(() => undefined).catch(() => undefined);
    return run;
  }

  private async deliverToPeer(
    peer: { profileId: string; ip: string; port: number },
    endpoint: OutboxFrame['endpoint'],
    body: unknown,
    timeoutMs: number,
    allowOutboxFallback: boolean
  ): Promise<'direct' | 'queued'> {
    if (peer.ip && peer.port > 0) {
      try {
        const res = await fetch(`http://${peer.ip}:${peer.port}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return 'direct';
      } catch {
        // Fall through to reverse outbox queue if allowed
      }
    }
    if (allowOutboxFallback) {
      this.enqueueOutbox(peer.profileId, endpoint, body);
      return 'queued';
    }
    throw new Error('Could not reach peer — check Wi-Fi or allow Windows Firewall');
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
          const port = Number(obj.port);
          const pid = String(obj.id);
          const prev = this.nearbyPeers.get(pid);
          this.nearbyPeers.set(pid, {
            profileId: pid,
            displayName: String(obj.n || 'MV User').slice(0, 32),
            handle: String(obj.h || '@user').slice(0, 24),
            bio: String(obj.bio || '').slice(0, 60),
            avatarColor: String(obj.c || '#10e87a'),
            deviceType: obj.d === 'android' ? 'android' : 'pc',
            ip,
            port,
            lastSeenMs: Date.now(),
          });
          // Keep existing session peer IP/port refreshed if peer restarted
          for (const s of this.sessions.values()) {
            if (s.peer.profileId === pid) {
              s.peer.ip = ip;
              s.peer.port = port;
            }
          }
          if (!prev || prev.ip !== ip || prev.port !== port || prev.displayName !== obj.n) {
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
      this.beaconTimer = setInterval(() => {
        if (this.radarVisible) this.broadcastBeaconNow();
      }, 3000);
    } catch {
      // Manual IP / QR connect still works even if UDP is restricted
    }
  }

  private broadcastBeaconNow(): void {
    if (!this.udpSocket || !this.active || !this.vaultManager.isUnlocked() || this.port <= 0) return;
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
      for (const bcast of computeDirectedBroadcastAddresses()) {
        try {
          this.udpSocket.send(payload, MV_CHAT_DISCOVERY_PORT, bcast);
        } catch {
          // Ignore individual interface errors
        }
      }
    } catch {
      // Ignore broadcast errors on isolated interfaces
    }
  }

  /** Connect manually by local IP:port or `MVCHAT:ip:port` code */
  public async discoverManualIp(ipOrCode: string, portArg?: number): Promise<NearbyChatPeer> {
    let cleanIp = ipOrCode.trim();
    let port = portArg || 0;
    if (cleanIp.toUpperCase().startsWith('MVCHAT:')) {
      const parts = cleanIp.slice(7).split(':');
      cleanIp = (parts[0] || '').trim();
      port = Number(parts[1] || 0);
    } else if (cleanIp.includes(':') && !port) {
      const parts = cleanIp.split(':');
      cleanIp = (parts[0] || '').trim();
      port = Number(parts[1] || 0);
    }
    if (!cleanIp || !port) throw new Error('Enter IP:port (example 192.168.1.24:51234)');

    const res = await fetch(`http://${cleanIp}:${port}/mv-chat/profile`, {
      signal: AbortSignal.timeout(4500),
    });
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

    // Reuse existing active or pending chat with same person if present
    for (const s of this.sessions.values()) {
      if (s.peer.profileId === peerId) {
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
      unreadCount: 0,
      messages: [],
      pendingVaultShares: new Map(),
      sendQueue: Promise.resolve(),
      recvQueue: Promise.resolve(),
    };
    this.sessions.set(chatId, sess);

    const inviteBody = {
      chatId,
      saltBase64,
      senderPubSpkiBase64: kp.publicKeySpkiBase64,
      senderProfile: me,
      senderPort: this.port,
      senderDeviceType: 'pc',
    };

    try {
      await this.deliverToPeer(sess.peer, '/mv-chat/invite', inviteBody, 4500, true);
    } catch (err) {
      this.sessions.delete(chatId);
      throw err;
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

    const acceptBody = {
      chatId: sess.chatId,
      responderPubSpkiBase64: kp.publicKeySpkiBase64,
      authTagBase64,
    };

    // Direct push first; if Windows Firewall blocks inbound on peer, queue in reverse outbox!
    await this.deliverToPeer(sess.peer, '/mv-chat/accept', acceptBody, 4000, true);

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
    if (!sess) return;
    const peer = sess.peer;
    void this.deliverToPeer(peer, '/mv-chat/decline', { chatId }, 2500, true).catch(() => {});
    this.wipeSessionKeys(sess);
    this.sessions.delete(chatId);
    this.onUpdate();
  }

  public setDefaultTtl(chatId: string, ttlSec: number): void {
    const sess = this.sessions.get(chatId);
    if (!sess) return;
    sess.defaultTtlSec = Math.max(0, Math.min(3600, ttlSec));
    this.onUpdate();
  }

  /** Send a forward-secret AES-256-GCM encrypted text message (serialized + non-corrupting) */
  public sendTextMessage(chatId: string, text: string, ttlSec?: number): Promise<void> {
    const clean = text.trim();
    if (!clean) return Promise.resolve();
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      return Promise.reject(new Error('Secret chat is not active'));
    }

    const op = sess.sendQueue.then(async () => {
      if (!sess.sendChainKey || sess.status !== 'active') {
        throw new Error('Secret chat is no longer active');
      }
      const me = this.ensureProfile();
      const effectiveTtl = ttlSec ?? sess.defaultTtlSec;
      const msgId = crypto.randomBytes(6).toString('hex');
      const sentAt = new Date().toISOString();
      const seq = sess.sendSeq;

      // Non-destructive ratchet step: old key stays intact until delivery is committed!
      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);
      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
        msgId,
        kind: 'text',
        text: clean,
        ttlSec: effectiveTtl,
        sentAt,
      });

      try {
        await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 4500, true);
      } catch (err) {
        nextChainKey.fill(0);
        throw err;
      }

      sess.sendChainKey.fill(0);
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
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
  }

  /** QuickShare encrypted vault items directly inside Secret Chat! */
  public sendVaultItems(chatId: string, itemIds: string[]): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      return Promise.reject(new Error('Secret chat is not active'));
    }

    const op = sess.sendQueue.then(async () => {
      if (!sess.sendChainKey || sess.status !== 'active') {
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
      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);

      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
        msgId,
        kind: 'vault-share',
        text: `Shared ${items.length} encrypted vault item${items.length === 1 ? '' : 's'}`,
        sentAt,
        vaultShare: { folders: [], items, blobs },
      });

      try {
        await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 30_000, true);
      } catch (err) {
        nextChainKey.fill(0);
        throw err;
      }

      sess.sendChainKey.fill(0);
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
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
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
        folderId: null, // Place cleanly in root so it's immediately visible!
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
      if (
        nextItem.kind === 'person' &&
        nextItem.person?.avatarBlobId &&
        share.blobs[nextItem.person.avatarBlobId]
      ) {
        const raw = Buffer.from(share.blobs[nextItem.person.avatarBlobId], 'base64');
        const stored = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.person = { ...nextItem.person, avatarBlobId: stored.blobId };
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

  /** Mutual Burn: sends encrypted burn-all command to peer (or queues it) & wipes all RAM ratchet keys */
  public async burnChat(chatId: string): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess) return;
    if (sess.status === 'active' && sess.sendChainKey) {
      try {
        const me = this.ensureProfile();
        const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, sess.sendSeq);
        const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, sess.sendSeq, {
          msgId: crypto.randomBytes(6).toString('hex'),
          kind: 'burn-all',
          sentAt: new Date().toISOString(),
        });
        nextChainKey.fill(0);
        await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 2500, true).catch(() => {});
      } catch {
        // Always burn local copy regardless of peer reachability
      }
    } else if (sess.status === 'pending-outgoing') {
      await this.deliverToPeer(sess.peer, '/mv-chat/decline', { chatId }, 2000, true).catch(() => {});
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
    this.radarVisible = false;
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.pullTimer) {
      clearInterval(this.pullTimer);
      this.pullTimer = null;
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
    this.outboxByPeer.clear();
    this.port = 0;
    this.qrDataUrl = '';
  }
}
