import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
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

export interface RawBluetoothDevice {
  name: string;
  mac: string;
  connected: boolean;
  paired: boolean;
}

export interface NearbyChatPeer {
  profileId: string;
  displayName: string;
  handle: string;
  bio: string;
  avatarColor: string;
  deviceType: 'pc' | 'android';
  transport: 'bluetooth' | 'wifi';
  btMac?: string;
  ip: string;
  port: number;
  lastSeenMs: number;
}

export interface ChatUiMessage {
  msgId: string;
  chatId: string;
  senderId: string;
  fromMe: boolean;
  kind: 'text' | 'vault-share' | 'voice' | 'photo';
  text?: string;
  sentAt: string;
  expiresAtMs?: number | null;
  deliveryStatus?: 'sent' | 'delivered' | 'read';
  vaultShareMeta?: {
    itemCount: number;
    titles: string[];
    saved?: boolean;
  };
  voiceMeta?: {
    dataUrl: string;
    durationSec: number;
  };
  photoMeta?: {
    mimeType: string;
    caption?: string;
    viewOnce: boolean;
    consumed?: boolean;
    dataUrl?: string;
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
    transport: 'bluetooth' | 'wifi';
    btMac?: string;
    ip: string;
    port: number;
  };
  safetyCode: string;
  identiconHex: string;
  defaultTtlSec: number;
  unreadCount: number;
  peerTyping: boolean;
  verifiedContact: boolean;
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
  peerTypingUntilMs: number;
  lastTypingSentMs: number;
  messages: ChatUiMessage[];
  pendingVaultShares: Map<string, MvChatVaultSharePayload>;
  pendingViewOncePhotos: Map<string, string>;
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

function resolveBtBridgeExe(): string | null {
  if (process.platform !== 'win32') return null;
  const candidates = [
    path.join(process.resourcesPath || '', 'mv-bt-bridge.exe'),
    path.join(process.cwd(), 'build', 'mv-bt-bridge.exe'),
    path.join(__dirname, '..', '..', 'build', 'mv-bt-bridge.exe'),
    path.join(__dirname, '..', 'build', 'mv-bt-bridge.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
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

function isLikelyPeripheralName(name: string): boolean {
  return /\b(mouse|keyboard|airpods|buds|earbuds|headset|headphone|speaker|watch|band|controller|gamepad|tv|soundbar|car|jbl|sony wh|bose)\b/i.test(
    name
  );
}

/**
 * Bluetooth-First Offline Secret Chat Server (`MV-CHAT-1`):
 * - Primary transport: Native Windows Bluetooth RFCOMM (`mv-bt-bridge.exe`, UUID `a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1102`)
 *   for 100% zero-Wi-Fi, zero-router nearby search, texting, and encrypted Vault QuickShare!
 * - Automatic backup: Local Wi-Fi LAN + Reverse Outbox Pull Queue + QR Connect (`MVCHAT:ip:port:btMac`).
 * - Forward-secret ECDH P-256 + HKDF-SHA256 + per-message Symmetric Ratchet + AES-256-GCM.
 */
export class MvChatServer {
  private httpServer: http.Server | null = null;
  private udpSocket: dgram.Socket | null = null;
  private btProcess: ChildProcess | null = null;
  private btDaemonProc: ChildProcess | null = null;
  private btDaemonReady = false;
  private btDaemonBuf = '';
  private btDaemonSeq = 0;
  private btDaemonPending = new Map<
    string,
    {
      resolve: (v: { status: number; body: Buffer }) => void;
      reject: (e: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private beaconTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private pullTimer: NodeJS.Timeout | null = null;
  private pulling = false;
  private port = 0;
  private active = false;
  private radarVisible = true;
  private btActive = false;
  private btMac = '';
  private btError: string | null = null;
  private btScanning = false;
  private btDevices: RawBluetoothDevice[] = [];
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
      bio: 'Available over Bluetooth',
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
    btActive: boolean;
    btMac: string;
    btError: string | null;
    btScanning: boolean;
    btDevices: RawBluetoothDevice[];
    localIp: string;
    port: number;
    connectCode: string;
    qrDataUrl: string;
    totalUnread: number;
    verifiedPeerIds: string[];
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
    const connectCode =
      this.active && (this.btMac || this.port > 0)
        ? `MVCHAT:${localIp}:${this.port}:${this.btMac}`
        : '';
    let totalUnread = 0;
    const verifiedMap = this.vaultManager.isUnlocked()
      ? this.vaultManager.getManifest().settings.verifiedChatPeers || {}
      : {};
    const sessionSnapshots = Array.from(this.sessions.values()).map((s) => {
      totalUnread += s.unreadCount + (s.status === 'pending-incoming' ? 1 : 0);
      const rec = verifiedMap[s.peer.profileId];
      return {
        chatId: s.chatId,
        status: s.status,
        peer: s.peer,
        safetyCode: s.safetyCode,
        identiconHex: s.identiconHex,
        defaultTtlSec: s.defaultTtlSec,
        unreadCount: s.unreadCount,
        peerTyping: s.peerTypingUntilMs > now,
        verifiedContact: Boolean(rec && (!s.safetyCode || rec.safetyCode === s.safetyCode || s.safetyCode === 'WAITING' || s.safetyCode === 'PENDING')),
        messages: s.messages,
      };
    });
    return {
      active: this.active,
      radarVisible: this.radarVisible,
      btActive: this.btActive,
      btMac: this.btMac,
      btError: this.btError,
      btScanning: this.btScanning,
      btDevices: this.btDevices,
      localIp,
      port: this.port,
      connectCode,
      qrDataUrl: this.qrDataUrl,
      totalUnread,
      verifiedPeerIds: Object.keys(verifiedMap),
      lastNotice: this.lastNotice,
      profile,
      nearbyPeers: Array.from(this.nearbyPeers.values()).sort((a, b) => {
        if (a.transport !== b.transport) return a.transport === 'bluetooth' ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      }),
      sessions: sessionSnapshots,
    };
  }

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
    if (!sess) return;
    const hadUnread = sess.unreadCount > 0;
    if (hadUnread) {
      sess.unreadCount = 0;
      this.onUpdate();
    }
    const lastPeerMsg = [...sess.messages].reverse().find((m) => !m.fromMe);
    if (hadUnread && lastPeerMsg && sess.status === 'active' && sess.sendChainKey) {
      void this.sendControlPacket(chatId, {
        msgId: crypto.randomBytes(6).toString('hex'),
        kind: 'read-ack',
        readUpToMsgId: lastPeerMsg.msgId,
        sentAt: new Date().toISOString(),
      });
    }
  }

  public async setVerifiedContact(
    peerId: string,
    displayName: string,
    safetyCode: string,
    verified: boolean
  ): Promise<void> {
    if (!this.vaultManager.isUnlocked()) return;
    const manifest = this.vaultManager.getManifest();
    const map = { ...(manifest.settings.verifiedChatPeers || {}) };
    if (verified) {
      map[peerId] = { displayName, safetyCode, verifiedAt: new Date().toISOString() };
      this.pushNotice(`Verified contact ${displayName} (${safetyCode})`);
    } else {
      delete map[peerId];
      this.pushNotice(`Removed verification for ${displayName}`);
    }
    manifest.settings.verifiedChatPeers = map;
    await this.vaultManager.saveManifest(manifest);
    this.onUpdate();
  }

  private async refreshQr(): Promise<void> {
    const localIp = getRankedLocalIpv4Addresses()[0] || '127.0.0.1';
    const payload = `MVCHAT:${localIp}:${this.port}:${this.btMac}`;
    try {
      this.qrDataUrl = await QRCode.toDataURL(payload, {
        width: 200,
        margin: 1,
        color: { dark: '#10e87a', light: '#060c09' },
      });
    } catch {
      this.qrDataUrl = '';
    }
  }

  private async startBluetoothServer(): Promise<void> {
    const exe = resolveBtBridgeExe();
    if (!exe) {
      this.btActive = false;
      this.btError = 'Windows Bluetooth bridge unavailable';
      return;
    }
    if (this.btProcess) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = setTimeout(done, 2600);
      try {
        const proc = spawn(exe, ['--chat-server', String(this.port)], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.btProcess = proc;
        let buf = '';
        proc.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const nl = buf.indexOf('\n');
          if (nl >= 0) {
            const line = buf.slice(0, nl).trim();
            try {
              const info = JSON.parse(line);
              if (info.ready) {
                this.btActive = true;
                this.btMac = String(info.btMac || '').toUpperCase();
                this.btError = null;
              } else {
                this.btActive = false;
                this.btError = String(info.error || 'Turn Bluetooth ON in Windows Settings');
              }
            } catch {
              // Ignore non-JSON lines
            }
            clearTimeout(timer);
            done();
          }
        });
        proc.on('exit', () => {
          if (this.btProcess === proc) {
            this.btProcess = null;
            this.btActive = false;
          }
          clearTimeout(timer);
          done();
        });
        proc.on('error', () => {
          this.btActive = false;
          this.btError = 'Could not launch Bluetooth bridge';
          clearTimeout(timer);
          done();
        });
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  /** Starts persistent `mv-bt-bridge.exe --daemon` for zero-spawn Bluetooth RPC & scans! */
  private async ensureBluetoothDaemon(): Promise<boolean> {
    if (this.btDaemonProc && this.btDaemonReady) return true;
    const exe = resolveBtBridgeExe();
    if (!exe) return false;
    if (this.btDaemonProc) {
      try {
        this.btDaemonProc.kill();
      } catch {}
      this.btDaemonProc = null;
      this.btDaemonReady = false;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };
      const timer = setTimeout(() => done(false), 2000);
      try {
        const proc = spawn(exe, ['--daemon'], {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        this.btDaemonProc = proc;
        this.btDaemonBuf = '';
        proc.stdout?.on('data', (chunk: Buffer) => {
          this.btDaemonBuf += chunk.toString('utf8');
          let nl = this.btDaemonBuf.indexOf('\n');
          while (nl >= 0) {
            const line = this.btDaemonBuf.slice(0, nl).trim();
            this.btDaemonBuf = this.btDaemonBuf.slice(nl + 1);
            if (!this.btDaemonReady && line.startsWith('{')) {
              try {
                const info = JSON.parse(line);
                this.btDaemonReady = Boolean(info.ready);
                clearTimeout(timer);
                done(this.btDaemonReady);
              } catch {
                clearTimeout(timer);
                done(false);
              }
            } else if (line.startsWith('RESP ') || line.startsWith('ERR ')) {
              const firstSp = line.indexOf(' ');
              const secondSp = line.indexOf(' ', firstSp + 1);
              if (secondSp > firstSp) {
                const kind = line.slice(0, firstSp);
                const reqId = line.slice(firstSp + 1, secondSp);
                const rest = line.slice(secondSp + 1);
                const pending = this.btDaemonPending.get(reqId);
                if (pending) {
                  this.btDaemonPending.delete(reqId);
                  clearTimeout(pending.timer);
                  if (kind === 'ERR') {
                    pending.reject(new Error(rest || 'Bluetooth RPC error'));
                  } else {
                    const thirdSp = rest.indexOf(' ');
                    const status = Number(thirdSp >= 0 ? rest.slice(0, thirdSp) : rest) || 500;
                    const b64 = thirdSp >= 0 ? rest.slice(thirdSp + 1) : '';
                    pending.resolve({ status, body: b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0) });
                  }
                }
              }
            }
            nl = this.btDaemonBuf.indexOf('\n');
          }
        });
        proc.on('exit', () => {
          if (this.btDaemonProc === proc) {
            this.btDaemonProc = null;
            this.btDaemonReady = false;
            for (const [id, p] of this.btDaemonPending) {
              clearTimeout(p.timer);
              p.reject(new Error('Bluetooth daemon exited'));
              this.btDaemonPending.delete(id);
            }
          }
          clearTimeout(timer);
          done(false);
        });
        proc.on('error', () => {
          clearTimeout(timer);
          done(false);
        });
      } catch {
        clearTimeout(timer);
        done(false);
      }
    });
  }

  private sendDaemonCommand(
    cmdLine: string,
    reqId: string,
    timeoutMs: number
  ): Promise<{ status: number; body: Buffer }> {
    return new Promise((resolve, reject) => {
      if (!this.btDaemonProc || !this.btDaemonReady || !this.btDaemonProc.stdin?.writable) {
        reject(new Error('Bluetooth daemon unavailable'));
        return;
      }
      const timer = setTimeout(() => {
        this.btDaemonPending.delete(reqId);
        reject(new Error('Bluetooth request timed out'));
      }, timeoutMs + 2500);
      this.btDaemonPending.set(reqId, { resolve, reject, timer });
      try {
        this.btDaemonProc.stdin.write(`${cmdLine}\n`, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.btDaemonPending.delete(reqId);
        reject(err instanceof Error ? err : new Error('Bluetooth daemon write failed'));
      }
    });
  }

  /** Execute an outbound Bluetooth RFCOMM RPC call via persistent daemon (zero spawn overhead!) */
  private async callBluetoothPeer(
    btMac: string,
    method: 'GET' | 'POST',
    endpoint: string,
    body?: unknown,
    timeoutMs = 5000
  ): Promise<{ status: number; json: any }> {
    if (await this.ensureBluetoothDaemon()) {
      const reqId = `c${++this.btDaemonSeq}`;
      const bodyB64 =
        body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8').toString('base64') : '-';
      const { status, body: rawBuf } = await this.sendDaemonCommand(
        `CALL ${reqId} ${btMac} ${method} ${endpoint} ${timeoutMs} ${bodyB64}`,
        reqId,
        timeoutMs
      );
      const rawText = rawBuf.toString('utf8').trim();
      let json: any = {};
      try {
        json = rawText ? JSON.parse(rawText) : {};
      } catch {
        json = {};
      }
      return { status, json };
    }
    const exe = resolveBtBridgeExe();
    if (!exe) throw new Error('Bluetooth bridge unavailable');
    return new Promise((resolve, reject) => {
      const proc = spawn(exe, ['--call', btMac, method, endpoint, String(timeoutMs)], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const outChunks: Buffer[] = [];
      let errText = '';
      const killTimer = setTimeout(() => {
        try {
          proc.kill();
        } catch {}
        reject(new Error('Bluetooth request timed out'));
      }, timeoutMs + 2500);

      proc.stdout?.on('data', (c: Buffer) => outChunks.push(c));
      proc.stderr?.on('data', (c: Buffer) => {
        errText += c.toString('utf8');
      });
      proc.on('error', (e) => {
        clearTimeout(killTimer);
        reject(e);
      });
      proc.on('close', (code) => {
        clearTimeout(killTimer);
        if (code !== 0) {
          reject(new Error(errText.trim() || `Bluetooth connect failed (code ${code})`));
          return;
        }
        const full = Buffer.concat(outChunks).toString('utf8');
        const nl = full.indexOf('\n');
        if (nl < 0) {
          reject(new Error('Malformed Bluetooth response'));
          return;
        }
        const status = Number(full.slice(0, nl).trim()) || 500;
        const rawBody = full.slice(nl + 1).trim();
        let json: any = {};
        try {
          json = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          json = {};
        }
        resolve({ status, json });
      });

      const payload = body !== undefined ? JSON.stringify(body) : '';
      proc.stdin?.end(payload, 'utf8');
    });
  }

  /** Probe a specific Bluetooth MAC for an active MV Secret Chat instance */
  public async probeBluetoothMac(btMac: string): Promise<NearbyChatPeer> {
    if (!this.active) await this.start();
    const cleanMac = btMac.trim().toUpperCase();
    const { status, json } = await this.callBluetoothPeer(cleanMac, 'GET', '/mv-chat/profile', undefined, 5000);
    if (status < 200 || status >= 300 || !json?.ok || !json?.profile?.profileId) {
      throw new Error('MV Secret Chat is not open on that Bluetooth device');
    }
    const me = this.ensureProfile();
    if (json.profile.profileId === me.profileId) {
      throw new Error('That is this device');
    }
    const peer: NearbyChatPeer = {
      profileId: String(json.profile.profileId),
      displayName: String(json.profile.displayName || 'MV Device').slice(0, 32),
      handle: String(json.profile.handle || '@user').slice(0, 24),
      bio: String(json.profile.bio || '').slice(0, 60),
      avatarColor: String(json.profile.avatarColor || '#10e87a'),
      deviceType: json.deviceType === 'android' ? 'android' : 'pc',
      transport: 'bluetooth',
      btMac: cleanMac,
      ip: String(json.localIp || ''),
      port: Number(json.port) || 0,
      lastSeenMs: Date.now(),
    };
    this.nearbyPeers.set(peer.profileId, peer);
    for (const s of this.sessions.values()) {
      if (s.peer.profileId === peer.profileId) {
        s.peer.btMac = cleanMac;
        s.peer.transport = 'bluetooth';
      }
    }
    this.onUpdate();
    return peer;
  }

  /** Scan nearby Windows Bluetooth devices & automatically discover MV Secret Chat peers */
  public async scanBluetooth(deepInquiry = false): Promise<{
    devices: RawBluetoothDevice[];
    foundPeers: number;
  }> {
    const exe = resolveBtBridgeExe();
    if (!exe) return { devices: [], foundPeers: 0 };
    if (this.btScanning) {
      return { devices: this.btDevices, foundPeers: this.nearbyPeers.size };
    }
    this.btScanning = true;
    this.onUpdate();

    try {
      let devices: RawBluetoothDevice[] = [];
      if (await this.ensureBluetoothDaemon()) {
        try {
          const reqId = `s${++this.btDaemonSeq}`;
          const { body } = await this.sendDaemonCommand(
            `SCAN ${reqId} ${deepInquiry ? '1' : '0'}`,
            reqId,
            deepInquiry ? 12_000 : 5000
          );
          const parsed = JSON.parse(body.toString('utf8').trim());
          if (Array.isArray(parsed)) devices = parsed;
        } catch {
          devices = [];
        }
      } else {
        devices = await new Promise<RawBluetoothDevice[]>((resolve) => {
          const args = deepInquiry ? ['--scan', '--inquiry'] : ['--scan'];
          const proc = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
          let out = '';
          const timer = setTimeout(() => {
            try {
              proc.kill();
            } catch {}
            resolve([]);
          }, deepInquiry ? 12_000 : 5000);
          proc.stdout?.on('data', (c: Buffer) => {
            out += c.toString('utf8');
          });
          proc.on('close', () => {
            clearTimeout(timer);
            try {
              const parsed = JSON.parse(out.trim());
              resolve(Array.isArray(parsed) ? parsed : []);
            } catch {
              resolve([]);
            }
          });
          proc.on('error', () => {
            clearTimeout(timer);
            resolve([]);
          });
        });
      }

      this.btDevices = devices.filter((d) => d.mac && d.mac.toUpperCase() !== this.btMac);
      this.onUpdate();

      // Probe likely phones/tablets/PCs (skip mice/headsets) in small concurrency batches
      const candidates = this.btDevices
        .filter((d) => !isLikelyPeripheralName(d.name))
        .slice(0, 8);

      let found = 0;
      const batchSize = 3;
      for (let i = 0; i < candidates.length; i += batchSize) {
        if (!this.active) break;
        const batch = candidates.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (dev) => {
            try {
              await this.probeBluetoothMac(dev.mac);
              found += 1;
            } catch {
              // Device isn't currently running MV Secret Chat
            }
          })
        );
      }

      return { devices: this.btDevices, foundPeers: found };
    } finally {
      this.btScanning = false;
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
        const btMacHeader = String(req.headers['x-mv-bt-mac'] || '').trim().toUpperCase();
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');

        if (req.method === 'GET' && urlObj.pathname === '/mv-chat/profile') {
          const p = this.ensureProfile();
          const localIp = getRankedLocalIpv4Addresses()[0] || '127.0.0.1';
          res.end(
            JSON.stringify({
              ok: true,
              profile: p,
              deviceType: 'pc',
              btMac: this.btMac,
              localIp,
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
          const result = this.handleIncomingInvite(body, remoteIp, btMacHeader);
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

    // Start Bluetooth RFCOMM server first (primary zero-Wi-Fi transport!)
    await this.startBluetoothServer();
    await this.refreshQr();
    this.startUdpDiscovery();

    // Auto-run a fast non-blocking Bluetooth paired-device check right on open
    if (this.btActive) {
      void this.scanBluetooth(false);
    }

    this.pruneTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, p] of this.nearbyPeers) {
        // Keep Bluetooth peers around longer (60s) since BT scanning is on-demand
        const maxAge = p.transport === 'bluetooth' ? 60_000 : 18_000;
        if (now - p.lastSeenMs > maxAge) {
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

    this.pullTimer = setInterval(() => {
      void this.pullFromReachablePeers();
    }, 1500);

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

    const targets = new Map<string, { ip: string; port: number; btMac?: string; transport: 'bluetooth' | 'wifi' }>();
    for (const s of this.sessions.values()) {
      targets.set(s.peer.profileId, {
        ip: s.peer.ip,
        port: s.peer.port,
        btMac: s.peer.btMac,
        transport: s.peer.transport,
      });
    }
    if (this.radarVisible) {
      for (const p of this.nearbyPeers.values()) {
        if (!targets.has(p.profileId) && p.transport === 'wifi' && p.ip && p.port > 0) {
          targets.set(p.profileId, { ip: p.ip, port: p.port, transport: 'wifi' });
        }
      }
    }
    if (targets.size === 0) return;

    this.pulling = true;
    try {
      await Promise.all(
        Array.from(targets.values()).map(async (t) => {
          try {
            let frames: OutboxFrame[] = [];
            if (t.transport === 'bluetooth' && t.btMac) {
              const res = await this.callBluetoothPeer(
                t.btMac,
                'GET',
                `/mv-chat/pull?forProfileId=${encodeURIComponent(me.profileId)}`,
                undefined,
                2500
              );
              if (res.status >= 200 && res.status < 300 && Array.isArray(res.json?.frames)) {
                frames = res.json.frames;
              }
            } else if (t.ip && t.port > 0) {
              const res = await fetch(
                `http://${t.ip}:${t.port}/mv-chat/pull?forProfileId=${encodeURIComponent(me.profileId)}`,
                { signal: AbortSignal.timeout(1800) }
              );
              if (res.ok) {
                const data = (await res.json()) as { ok?: boolean; frames?: OutboxFrame[] };
                if (data.ok && Array.isArray(data.frames)) frames = data.frames;
              }
            }
            for (const frame of frames) {
              if (frame.endpoint === '/mv-chat/invite') {
                this.handleIncomingInvite(frame.body, t.ip, t.btMac || '');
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
    remoteIp: string,
    btMacHeader: string
  ): { status: number; payload: Record<string, unknown> } {
    const {
      chatId,
      saltBase64,
      senderPubSpkiBase64,
      senderProfile,
      senderPort,
      senderDeviceType,
      senderBtMac,
    } = body || {};
    if (!chatId || !saltBase64 || !senderPubSpkiBase64 || !senderProfile?.profileId) {
      return { status: 400, payload: { ok: false, error: 'Invalid invite' } };
    }
    if (this.sessions.has(String(chatId))) {
      return { status: 200, payload: { ok: true } };
    }
    const knownPeer = this.nearbyPeers.get(String(senderProfile.profileId));
    const resolvedBtMac = (btMacHeader || String(senderBtMac || '') || knownPeer?.btMac || '')
      .trim()
      .toUpperCase();
    const isBt = Boolean(btMacHeader || (resolvedBtMac && !Number(senderPort)));
    const resolvedPort = Number(senderPort) || knownPeer?.port || 0;
    const peer: ChatSessionSnapshot['peer'] = {
      profileId: String(senderProfile.profileId),
      displayName: String(senderProfile.displayName || 'Nearby User').slice(0, 32),
      handle: String(senderProfile.handle || '@user').slice(0, 24),
      avatarColor: String(senderProfile.avatarColor || '#10e87a'),
      deviceType: senderDeviceType === 'android' ? 'android' : 'pc',
      transport: isBt || Boolean(resolvedBtMac) ? 'bluetooth' : 'wifi',
      btMac: resolvedBtMac || undefined,
      ip: !btMacHeader ? remoteIp : knownPeer?.ip || '',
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
      peerTypingUntilMs: 0,
      lastTypingSentMs: 0,
      messages: [],
      pendingVaultShares: new Map(),
      pendingViewOncePhotos: new Map(),
      sendQueue: Promise.resolve(),
      recvQueue: Promise.resolve(),
    });
    this.pushNotice(
      `${peer.displayName} invited you over ${peer.transport === 'bluetooth' ? 'Bluetooth' : 'Wi-Fi'}`
    );
    this.onUpdate();
    return { status: 200, payload: { ok: true } };
  }

  private handleIncomingAccept(body: any): { status: number; payload: Record<string, unknown> } {
    const { chatId, responderPubSpkiBase64, authTagBase64 } = body || {};
    const sess = this.sessions.get(String(chatId || ''));
    if (!sess) return { status: 404, payload: { ok: false, error: 'Chat session not found' } };
    if (sess.status === 'active') return { status: 200, payload: { ok: true } };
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
    const run = sess.recvQueue.then((): { status: number; payload: Record<string, unknown> } => {
      if (!sess.recvChainKey || sess.status !== 'active') {
        return { status: 403, payload: { ok: false, error: 'Secret chat closed' } };
      }
      if (packet.senderId !== sess.peer.profileId || packet.seq !== sess.recvSeq) {
        return { status: 409, payload: { ok: false, error: 'Out-of-order or spoofed sequence' } };
      }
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

      if (plain.kind === 'typing') {
        sess.peerTypingUntilMs = plain.typing !== false ? Date.now() + 4500 : 0;
        this.onUpdate();
        return { status: 200, payload: { ok: true } };
      }

      if (plain.kind === 'read-ack') {
        let changed = false;
        sess.messages = sess.messages.map((m) => {
          if (m.fromMe && m.deliveryStatus !== 'read') {
            changed = true;
            return { ...m, deliveryStatus: 'read' as const };
          }
          return m;
        });
        if (changed) this.onUpdate();
        return { status: 200, payload: { ok: true } };
      }

      // Clear typing indicator once peer sends an actual message
      sess.peerTypingUntilMs = 0;

      const ttl = plain.ttlSec && plain.ttlSec > 0 ? plain.ttlSec : 0;
      const msgId = plain.msgId || crypto.randomBytes(6).toString('hex');
      const uiKind: ChatUiMessage['kind'] =
        plain.kind === 'vault-share'
          ? 'vault-share'
          : plain.kind === 'voice'
            ? 'voice'
            : plain.kind === 'photo'
              ? 'photo'
              : 'text';

      const uiMsg: ChatUiMessage = {
        msgId,
        chatId: sess.chatId,
        senderId: packet.senderId,
        fromMe: false,
        kind: uiKind,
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

      if (plain.kind === 'voice' && plain.voice?.audioBase64) {
        const mime = plain.voice.mimeType || 'audio/webm';
        uiMsg.voiceMeta = {
          dataUrl: `data:${mime};base64,${plain.voice.audioBase64}`,
          durationSec: Math.max(1, Math.round(plain.voice.durationSec || 1)),
        };
      }

      if (plain.kind === 'photo' && plain.photo?.photoBase64) {
        const mime = plain.photo.mimeType || 'image/jpeg';
        const dataUrl = `data:${mime};base64,${plain.photo.photoBase64}`;
        const viewOnce = Boolean(plain.photo.viewOnce);
        if (viewOnce) {
          sess.pendingViewOncePhotos.set(uiMsg.msgId, dataUrl);
          uiMsg.photoMeta = {
            mimeType: mime,
            caption: plain.photo.caption,
            viewOnce: true,
            consumed: false,
          };
        } else {
          uiMsg.photoMeta = {
            mimeType: mime,
            caption: plain.photo.caption,
            viewOnce: false,
            consumed: false,
            dataUrl,
          };
        }
      }

      sess.messages = [...sess.messages, uiMsg].slice(-120);
      if (!this.radarVisible) {
        sess.unreadCount += 1;
      } else {
        // User is viewing Secret Chat — send encrypted read receipt
        void this.sendControlPacket(sess.chatId, {
          msgId: crypto.randomBytes(6).toString('hex'),
          kind: 'read-ack',
          readUpToMsgId: uiMsg.msgId,
          sentAt: new Date().toISOString(),
        });
      }
      this.onUpdate();
      return { status: 200, payload: { ok: true } };
    });
    sess.recvQueue = run.then(() => undefined).catch(() => undefined);
    return run;
  }

  /** Bluetooth-first delivery with automatic Wi-Fi & reverse-outbox fallback! */
  private async deliverToPeer(
    peer: ChatSessionSnapshot['peer'],
    endpoint: OutboxFrame['endpoint'],
    body: unknown,
    timeoutMs: number,
    allowOutboxFallback: boolean
  ): Promise<'bluetooth' | 'wifi' | 'queued'> {
    // 1. Primary: Bluetooth RFCOMM (zero Wi-Fi!)
    if (peer.btMac) {
      try {
        const res = await this.callBluetoothPeer(peer.btMac, 'POST', endpoint, body, timeoutMs);
        if (res.status >= 200 && res.status < 300) return 'bluetooth';
      } catch {
        // Fall back to Wi-Fi LAN if available
      }
    }
    // 2. Backup: Direct Wi-Fi LAN HTTP
    if (peer.ip && peer.port > 0) {
      try {
        const res = await fetch(`http://${peer.ip}:${peer.port}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return 'wifi';
      } catch {
        // Fall through to reverse outbox
      }
    }
    if (allowOutboxFallback) {
      this.enqueueOutbox(peer.profileId, endpoint, body);
      return 'queued';
    }
    throw new Error('Could not reach peer over Bluetooth or Wi-Fi');
  }

  private startUdpDiscovery(): void {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udpSocket = sock;
      sock.on('error', () => {});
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
          const btMac = String(obj.bt || prev?.btMac || '').toUpperCase() || undefined;
          this.nearbyPeers.set(pid, {
            profileId: pid,
            displayName: String(obj.n || 'MV User').slice(0, 32),
            handle: String(obj.h || '@user').slice(0, 24),
            bio: String(obj.bio || '').slice(0, 60),
            avatarColor: String(obj.c || '#10e87a'),
            deviceType: obj.d === 'android' ? 'android' : 'pc',
            transport: prev?.transport === 'bluetooth' ? 'bluetooth' : 'wifi',
            btMac,
            ip,
            port,
            lastSeenMs: Date.now(),
          });
          for (const s of this.sessions.values()) {
            if (s.peer.profileId === pid) {
              s.peer.ip = ip;
              s.peer.port = port;
              if (btMac && !s.peer.btMac) s.peer.btMac = btMac;
            }
          }
          if (!prev || prev.ip !== ip || prev.port !== port || prev.displayName !== obj.n) {
            this.onUpdate();
          }
        } catch {}
      });
      sock.bind(MV_CHAT_DISCOVERY_PORT, () => {
        try {
          sock.setBroadcast(true);
        } catch {}
        this.broadcastBeaconNow();
      });
      this.beaconTimer = setInterval(() => {
        if (this.radarVisible) this.broadcastBeaconNow();
      }, 3000);
    } catch {}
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
          bt: this.btMac,
          port: this.port,
        }),
        'utf8'
      );
      for (const bcast of computeDirectedBroadcastAddresses()) {
        try {
          this.udpSocket.send(payload, MV_CHAT_DISCOVERY_PORT, bcast);
        } catch {}
      }
    } catch {}
  }

  /** Connect manually by Bluetooth MAC, IP:port, or `MVCHAT:ip:port:btMac` code */
  public async discoverManualIp(ipOrCode: string, portArg?: number): Promise<NearbyChatPeer> {
    let raw = ipOrCode.trim();
    // Direct Bluetooth MAC check (AA:BB:CC:DD:EE:FF)
    if (/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/.test(raw)) {
      return this.probeBluetoothMac(raw);
    }

    let cleanIp = raw;
    let port = portArg || 0;
    let btMac = '';
    if (raw.toUpperCase().startsWith('MVCHAT:')) {
      const rest = raw.slice(7);
      const firstColon = rest.indexOf(':');
      const secondColon = firstColon >= 0 ? rest.indexOf(':', firstColon + 1) : -1;
      cleanIp = firstColon >= 0 ? rest.slice(0, firstColon).trim() : '';
      port =
        firstColon >= 0
          ? Number(secondColon >= 0 ? rest.slice(firstColon + 1, secondColon) : rest.slice(firstColon + 1)) || 0
          : 0;
      btMac = secondColon >= 0 ? rest.slice(secondColon + 1).trim().toUpperCase() : '';
    } else if (raw.includes(':') && !port) {
      const parts = raw.split(':');
      cleanIp = (parts[0] || '').trim();
      port = Number(parts[1] || 0);
    }

    // Try Bluetooth MAC first if present in MVCHAT code!
    if (btMac && /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(btMac)) {
      try {
        return await this.probeBluetoothMac(btMac);
      } catch {
        // Fall through to Wi-Fi IP if available
      }
    }

    if (!cleanIp || !port) throw new Error('Enter Bluetooth MAC or IP:port');

    const res = await fetch(`http://${cleanIp}:${port}/mv-chat/profile`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) throw new Error('Could not reach MV Secret Chat on that address');
    const data = (await res.json()) as {
      ok?: boolean;
      profile?: ChatProfile;
      deviceType?: 'pc' | 'android';
      btMac?: string;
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
      transport: 'wifi',
      btMac: data.btMac || btMac || undefined,
      ip: cleanIp,
      port: data.port || port,
      lastSeenMs: Date.now(),
    };
    this.nearbyPeers.set(peer.profileId, peer);
    this.onUpdate();
    return peer;
  }

  public async startChatWithPeer(peerId: string): Promise<ChatSessionSnapshot> {
    if (!this.active) await this.start();
    const peer = this.nearbyPeers.get(peerId);
    if (!peer) throw new Error('Person is no longer in local range');
    const me = this.ensureProfile();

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
        transport: peer.transport,
        btMac: peer.btMac,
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
      peerTypingUntilMs: 0,
      lastTypingSentMs: 0,
      messages: [],
      pendingVaultShares: new Map(),
      pendingViewOncePhotos: new Map(),
      sendQueue: Promise.resolve(),
      recvQueue: Promise.resolve(),
    };
    this.sessions.set(chatId, sess);

    const inviteBody = {
      chatId,
      saltBase64,
      senderPubSpkiBase64: kp.publicKeySpkiBase64,
      senderProfile: me,
      senderBtMac: this.btMac,
      senderPort: this.port,
      senderDeviceType: 'pc',
    };

    try {
      await this.deliverToPeer(sess.peer, '/mv-chat/invite', inviteBody, 5500, true);
    } catch (err) {
      this.sessions.delete(chatId);
      throw err;
    }

    this.onUpdate();
    return this.getState().sessions.find((x) => x.chatId === chatId)!;
  }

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

    await this.deliverToPeer(sess.peer, '/mv-chat/accept', acceptBody, 5000, true);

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

      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);
      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
        msgId,
        kind: 'text',
        text: clean,
        ttlSec: effectiveTtl,
        sentAt,
      });

      let via: 'bluetooth' | 'wifi' | 'queued';
      try {
        via = await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 5500, true);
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
          deliveryStatus: via === 'queued' ? ('sent' as const) : ('delivered' as const),
          expiresAtMs: effectiveTtl > 0 ? Date.now() + effectiveTtl * 1000 : null,
        },
      ].slice(-120);
      this.onUpdate();
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
  }

  private sendControlPacket(chatId: string, payload: MvChatPlainMessage): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) return Promise.resolve();
    const op = sess.sendQueue.then(async () => {
      if (!sess.sendChainKey || sess.status !== 'active') return;
      const me = this.ensureProfile();
      const seq = sess.sendSeq;
      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);
      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, payload);
      try {
        await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 2500, false);
        sess.sendChainKey.fill(0);
        sess.sendChainKey = nextChainKey;
        sess.sendSeq += 1;
      } catch {
        nextChainKey.fill(0);
      }
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
  }

  public sendTyping(chatId: string): void {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active') return;
    const now = Date.now();
    if (now - sess.lastTypingSentMs < 2600) return;
    sess.lastTypingSentMs = now;
    void this.sendControlPacket(chatId, {
      msgId: crypto.randomBytes(6).toString('hex'),
      kind: 'typing',
      typing: true,
      sentAt: new Date().toISOString(),
    });
  }

  public sendVoiceNote(
    chatId: string,
    audioBase64: string,
    mimeType: string,
    durationSec: number
  ): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      return Promise.reject(new Error('Secret chat is not active'));
    }
    if (!audioBase64 || audioBase64.length > 16 * 1024 * 1024) {
      return Promise.reject(new Error('Voice note is empty or exceeds 12 MB limit'));
    }
    const op = sess.sendQueue.then(async () => {
      if (!sess.sendChainKey || sess.status !== 'active') throw new Error('Chat inactive');
      const me = this.ensureProfile();
      const effectiveTtl = sess.defaultTtlSec;
      const msgId = crypto.randomBytes(6).toString('hex');
      const sentAt = new Date().toISOString();
      const seq = sess.sendSeq;
      const cleanMime = mimeType || 'audio/webm';
      const dur = Math.max(1, Math.round(durationSec || 1));

      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);
      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
        msgId,
        kind: 'voice',
        text: `Encrypted Voice Note (${dur}s)`,
        ttlSec: effectiveTtl,
        sentAt,
        voice: { audioBase64, mimeType: cleanMime, durationSec: dur },
      });

      let via: 'bluetooth' | 'wifi' | 'queued';
      try {
        via = await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 20_000, true);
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
          kind: 'voice' as const,
          text: `Voice Note (${dur}s)`,
          sentAt,
          deliveryStatus: via === 'queued' ? ('sent' as const) : ('delivered' as const),
          expiresAtMs: effectiveTtl > 0 ? Date.now() + effectiveTtl * 1000 : null,
          voiceMeta: { dataUrl: `data:${cleanMime};base64,${audioBase64}`, durationSec: dur },
        },
      ].slice(-120);
      this.onUpdate();
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
  }

  public sendPhoto(
    chatId: string,
    photoBase64: string,
    mimeType: string,
    caption: string | undefined,
    viewOnce: boolean
  ): Promise<void> {
    const sess = this.sessions.get(chatId);
    if (!sess || sess.status !== 'active' || !sess.sendChainKey) {
      return Promise.reject(new Error('Secret chat is not active'));
    }
    if (!photoBase64 || photoBase64.length > 24 * 1024 * 1024) {
      return Promise.reject(new Error('Photo is empty or exceeds 18 MB limit'));
    }
    const op = sess.sendQueue.then(async () => {
      if (!sess.sendChainKey || sess.status !== 'active') throw new Error('Chat inactive');
      const me = this.ensureProfile();
      const effectiveTtl = sess.defaultTtlSec;
      const msgId = crypto.randomBytes(6).toString('hex');
      const sentAt = new Date().toISOString();
      const seq = sess.sendSeq;
      const cleanMime = mimeType || 'image/jpeg';

      const { msgKey, nextChainKey } = deriveChatRatchetStep(sess.sendChainKey, seq);
      const packet = encryptChatPacket(msgKey, sess.chatId, me.profileId, seq, {
        msgId,
        kind: 'photo',
        text: viewOnce ? 'View-Once Encrypted Photo' : caption || 'Encrypted Photo',
        ttlSec: effectiveTtl,
        sentAt,
        photo: { photoBase64, mimeType: cleanMime, caption, viewOnce },
      });

      let via: 'bluetooth' | 'wifi' | 'queued';
      try {
        via = await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 25_000, true);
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
          kind: 'photo' as const,
          text: viewOnce ? 'View-Once Photo' : caption || 'Photo',
          sentAt,
          deliveryStatus: via === 'queued' ? ('sent' as const) : ('delivered' as const),
          expiresAtMs: effectiveTtl > 0 ? Date.now() + effectiveTtl * 1000 : null,
          photoMeta: {
            mimeType: cleanMime,
            caption,
            viewOnce,
            consumed: false,
            dataUrl: viewOnce ? undefined : `data:${cleanMime};base64,${photoBase64}`,
          },
        },
      ].slice(-120);
      this.onUpdate();
    });
    sess.sendQueue = op.catch(() => undefined);
    return op;
  }

  /** Returns a View-Once photo dataUrl ONCE, then immediately destroys it from RAM! */
  public revealViewOncePhoto(chatId: string, msgId: string): { dataUrl: string } | null {
    const sess = this.sessions.get(chatId);
    if (!sess) return null;
    const dataUrl = sess.pendingViewOncePhotos.get(msgId);
    if (!dataUrl) return null;
    sess.pendingViewOncePhotos.delete(msgId);
    sess.messages = sess.messages.map((m) =>
      m.msgId === msgId && m.photoMeta
        ? { ...m, photoMeta: { ...m.photoMeta, consumed: true, dataUrl: undefined } }
        : m
    );
    this.onUpdate();
    return { dataUrl };
  }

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

      let via: 'bluetooth' | 'wifi' | 'queued';
      try {
        via = await this.deliverToPeer(sess.peer, '/mv-chat/msg', packet, 45_000, true);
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
          deliveryStatus: via === 'queued' ? ('sent' as const) : ('delivered' as const),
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
        folderId: null,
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
      } catch {}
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
    sess.pendingViewOncePhotos.clear();
  }

  public stop(): void {
    this.active = false;
    this.radarVisible = false;
    this.btActive = false;
    this.btScanning = false;
    this.btDaemonReady = false;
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
    if (this.btProcess) {
      try {
        this.btProcess.kill();
      } catch {}
      this.btProcess = null;
    }
    if (this.btDaemonProc) {
      try {
        this.btDaemonProc.stdin?.write('QUIT\n');
        this.btDaemonProc.kill();
      } catch {}
      this.btDaemonProc = null;
    }
    for (const [id, p] of this.btDaemonPending) {
      clearTimeout(p.timer);
      p.reject(new Error('Chat stopped'));
      this.btDaemonPending.delete(id);
    }
    if (this.udpSocket) {
      try {
        this.udpSocket.close();
      } catch {}
      this.udpSocket = null;
    }
    if (this.httpServer) {
      try {
        this.httpServer.close();
      } catch {}
      this.httpServer = null;
    }
    for (const s of this.sessions.values()) {
      this.wipeSessionKeys(s);
    }
    this.sessions.clear();
    this.nearbyPeers.clear();
    this.outboxByPeer.clear();
    this.btDevices = [];
    this.port = 0;
    this.btMac = '';
    this.qrDataUrl = '';
  }
}
