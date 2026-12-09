import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import QRCode from 'qrcode';
import {
  computePairProof,
  computeSafetyCode,
  decodeMvSyncToken,
  decryptDropBundle,
  decryptOfflineDropFile,
  deriveDropSessionKey,
  deriveTrustedRelayChannel,
  encodeMvSyncToken,
  encryptDropBundle,
  encryptOfflineDropFile,
  generateEphemeralEcdhKeyPair,
  generatePrivatePairingCode,
  type MvDropEncryptedEnvelope,
  type MvDropInventoryEntry,
  type MvDropKeyPair,
  type MvDropOfflineFile,
  type MvDropPayloadBundle,
  type MvDropSyncDirection,
  type MvDropTrustedGrant,
  verifyPairProof,
} from '../../shared/mvDropCrypto';
import type { TrustedSyncPeer, VaultFolder, VaultItem } from '../../shared/types';
import type { VaultManager } from '../vault/vaultManager';

export const MV_DROP_DEFAULT_PORT = 45821;
export const MV_DROP_DISCOVERY_PORT = 45822;
export const MV_DROP_DEFAULT_RELAY = 'https://ppng.io';

export interface MvDropSessionInfo {
  active: boolean;
  sessionId: string;
  deviceName: string;
  pairingCode: string;
  includeCodeInQr: boolean;
  autoApproveSync: boolean;
  syncDirection: MvDropSyncDirection;
  askBeforeReceiving: boolean;
  hostIp: string;
  allLocalIps: string[];
  port: number;
  btActive: boolean;
  btMac: string | null;
  btChannel: number | null;
  btError: string | null;
  usbBridgeActive: boolean;
  relayEnabled: boolean;
  relayActive: boolean;
  relayUrl: string;
  relayChannelId: string | null;
  relayError: string | null;
  qrSvgDataUrl: string;
  qrPayload: string;
  syncToken: string;
  expiresAt: string;
  stagedItemCount: number;
  lastSyncSummary: {
    peerName: string;
    safetyCode: string;
    receivedItems: number;
    sentItems: number;
    pendingApproval?: number;
    via?: string;
    syncedAt: string;
  } | null;
  pairedPeer: {
    deviceName: string;
    safetyCode: string;
    pairedAt: string;
  } | null;
}

export interface IncomingDropOffer {
  offerId: string;
  senderDeviceName: string;
  safetyCode: string;
  receivedAt: string;
  itemCount: number;
  folderCount: number;
  totalBytes: number;
  summary: {
    files: number;
    passwords: number;
    people: number;
    notes: number;
    other: number;
  };
  titles: string[];
}

interface StoredIncomingOffer {
  meta: IncomingDropOffer;
  bundle: MvDropPayloadBundle;
}

/**
 * Smart LAN/Wi-Fi IPv4 selector:
 * Prioritizes real Wi-Fi / WLAN / Hotspot / physical Ethernet adapters and demotes
 * VirtualBox (192.168.56.*), VMware (VMnet*), Hyper-V (vEthernet), WSL, Docker, and APIPA (169.254.*).
 */
export function getRankedLocalIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const scored: Array<{ ip: string; score: number }> = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      const ip = addr.address;
      if (ip.startsWith('169.254.') || ip.startsWith('127.')) continue;

      let score = 50;
      const lowName = name.toLowerCase();

      // Strongly prefer Wi-Fi / Wireless / Hotspot adapters
      if (/(wi-?fi|wlan|wireless|hotspot|local area connection\*)/i.test(lowName)) {
        score += 40;
      } else if (/^ethernet$/i.test(name.trim()) || /^eth\d/i.test(lowName)) {
        score += 20;
      }

      // Strongly demote known virtual / hypervisor / VPN adapters
      if (/(vmware|vmnet|virtualbox|vbox|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|hamachi|radmin|nordlynx|wireguard|openvpn)/i.test(lowName)) {
        score -= 80;
      }
      // VirtualBox Host-Only almost always uses 192.168.56.x even when named "Ethernet 2"
      if (ip.startsWith('192.168.56.') || ip.startsWith('192.168.145.') || ip.startsWith('192.168.110.')) {
        score -= 70;
      }
      // Standard private home/hotspot ranges get a slight boost
      if (ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) {
        score += 10;
      }

      scored.push({ ip, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const unique = Array.from(new Set(scored.map((s) => s.ip)));
  return unique.length > 0 ? unique : ['127.0.0.1'];
}

function readJsonBody(req: http.IncomingMessage, maxBytes = 260 * 1024 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Transfer exceeds 260 MB encrypted frame limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid encrypted JSON frame'));
      }
    });
    req.on('error', reject);
  });
}

export class MvDropServer {
  private server: http.Server | null = null;
  private discoverySocket: dgram.Socket | null = null;
  private sessionId = '';
  private pairingCode = '';
  private includeCodeInQr = true;
  private autoApproveSync = true;
  private syncDirection: MvDropSyncDirection = 'both';
  private askBeforeReceiving = false;
  private peerDirection: MvDropSyncDirection = 'both';
  private peerInventoryMap = new Map<string, string>();
  private sessionSaltBase64 = '';
  private keyPair: MvDropKeyPair | null = null;
  private sessionKey: Buffer | null = null;
  private pairedPeer: { deviceName: string; safetyCode: string; pairedAt: string } | null = null;
  private activeTrustedPeerId: string | null = null;
  private lastSyncSummary: MvDropSessionInfo['lastSyncSummary'] = null;
  private failedAttempts = 0;
  private port = 0;
  private hostIp = '127.0.0.1';
  private allLocalIps: string[] = [];
  private btProcess: ChildProcess | null = null;
  private btActive = false;
  private btMac: string | null = null;
  private btChannel: number | null = null;
  private btError: string | null = null;
  private usbBridgeActive = false;
  private relayEnabled = true;
  private relayActive = false;
  private relayUrl = MV_DROP_DEFAULT_RELAY;
  private relayChannelId: string | null = null;
  private relayError: string | null = null;
  private relayAbort: AbortController | null = null;
  private relayLoopToken = 0;
  private qrSvgDataUrl = '';
  private qrPayload = '';
  private syncToken = '';
  private expiresAt = '';
  private expiryTimer: NodeJS.Timeout | null = null;
  private stagedBundle: MvDropPayloadBundle | null = null;
  private pendingOffers = new Map<string, StoredIncomingOffer>();

  constructor(
    private vaultManager: VaultManager,
    private onEvent: (event: string, payload?: unknown) => void
  ) {}

  public getStatus(): MvDropSessionInfo | null {
    if (!this.server) return null;
    return {
      active: true,
      sessionId: this.sessionId,
      deviceName: os.hostname() || 'MV-PC',
      pairingCode: this.pairingCode,
      includeCodeInQr: this.includeCodeInQr,
      autoApproveSync: this.autoApproveSync,
      syncDirection: this.syncDirection,
      askBeforeReceiving: this.askBeforeReceiving,
      hostIp: this.hostIp,
      allLocalIps: this.allLocalIps,
      port: this.port,
      btActive: this.btActive,
      btMac: this.btMac,
      btChannel: this.btChannel,
      btError: this.btError,
      usbBridgeActive: this.usbBridgeActive,
      relayEnabled: this.relayEnabled,
      relayActive: this.relayActive,
      relayUrl: this.relayUrl,
      relayChannelId: this.relayChannelId,
      relayError: this.relayError,
      qrSvgDataUrl: this.qrSvgDataUrl,
      qrPayload: this.qrPayload,
      syncToken: this.syncToken,
      expiresAt: this.expiresAt,
      stagedItemCount: this.stagedBundle?.items.length || 0,
      lastSyncSummary: this.lastSyncSummary,
      pairedPeer: this.pairedPeer,
    };
  }

  public listPendingOffers(): IncomingDropOffer[] {
    return Array.from(this.pendingOffers.values()).map((o) => o.meta);
  }

  private resolveBtBridgeExe(): string | null {
    if (process.platform !== 'win32') return null;
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'mv-bt-bridge.exe') : '',
      path.join(process.cwd(), 'build', 'mv-bt-bridge.exe'),
      path.join(__dirname, '..', '..', '..', 'build', 'mv-bt-bridge.exe'),
    ].filter(Boolean);
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  private async startBluetoothBridge(localPort: number): Promise<void> {
    this.stopBluetoothBridge();
    const exe = this.resolveBtBridgeExe();
    if (!exe) {
      this.btActive = false;
      this.btError = 'Bluetooth bridge binary not found';
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      try {
        const proc = spawn(exe, [String(localPort)], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
        this.btProcess = proc;

        let buf = '';
        proc.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const nl = buf.indexOf('\n');
          if (nl >= 0 && !settled) {
            const line = buf.slice(0, nl).trim();
            try {
              const info = JSON.parse(line) as {
                ready?: boolean;
                btMac?: string;
                channel?: number;
                error?: string;
              };
              if (info.ready) {
                this.btActive = true;
                this.btMac = info.btMac || null;
                this.btChannel = info.channel ?? null;
                this.btError = null;
              } else {
                this.btActive = false;
                this.btError = info.error || 'Bluetooth RFCOMM unavailable';
              }
            } catch {
              this.btActive = false;
              this.btError = 'Unexpected Bluetooth bridge output';
            }
            done();
          }
        });

        proc.on('exit', () => {
          if (this.btProcess === proc) {
            this.btProcess = null;
            this.btActive = false;
          }
          done();
        });

        proc.on('error', (err) => {
          this.btActive = false;
          this.btError = err.message;
          done();
        });

        setTimeout(() => {
          if (!settled) {
            this.btError = 'Bluetooth bridge startup timed out';
            done();
          }
        }, 2500);
      } catch (err) {
        this.btActive = false;
        this.btError = err instanceof Error ? err.message : 'Bluetooth failed';
        done();
      }
    });
  }

  private stopBluetoothBridge(): void {
    if (this.btProcess) {
      try {
        this.btProcess.kill();
      } catch {
        // Ignore kill error
      }
      this.btProcess = null;
    }
    this.btActive = false;
    this.btMac = null;
    this.btChannel = null;
    this.btError = null;
  }

  /**
   * Opens the official Windows Defender Firewall settings panel (never spawns hidden PowerShell/netsh
   * commands that trigger antivirus firewall-tampering heuristics!).
   * Note: MV's Zero-Knowledge Encrypted Blind Relay works without changing any firewall rule.
   */
  public async ensureWindowsFirewallRule(): Promise<{ ok: boolean; message: string }> {
    if (process.platform !== 'win32') {
      return { ok: true, message: 'No Windows Firewall change needed on this OS.' };
    }
    const activePort = this.port || MV_DROP_DEFAULT_PORT;
    return new Promise((resolve) => {
      execFile('control.exe', ['/name', 'Microsoft.WindowsFirewall'], (err) => {
        if (err) {
          resolve({
            ok: false,
            message: `Encrypted Blind Relay already works without Firewall changes! For direct local Wi-Fi, allow MV.exe (TCP ${activePort}) in Windows Security.`,
          });
        } else {
          resolve({
            ok: true,
            message: `Opened Windows Firewall settings. Tip: MV's Encrypted Relay already syncs safely without opening any port (TCP ${activePort} is only needed for offline LAN-only mode).`,
          });
        }
      });
    });
  }

  /**
   * USB Cable Direct Bridge (`adb reverse tcp:<port> tcp:<port>`):
   * Lets a USB-plugged Android phone sync at 100+ MB/s via 127.0.0.1:<port> with zero Wi-Fi & zero Bluetooth!
   */
  public async startUsbCableBridge(): Promise<{ ok: boolean; message: string }> {
    const activePort = this.port || MV_DROP_DEFAULT_PORT;
    const localAppData = process.env.LOCALAPPDATA || '';
    const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
    const adbCandidates = [
      androidHome ? path.join(androidHome, 'platform-tools', 'adb.exe') : '',
      localAppData ? path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe') : '',
      'adb',
    ].filter(Boolean);

    const adbExe =
      adbCandidates.find((c) => c !== 'adb' && fs.existsSync(c)) || 'adb';

    return new Promise((resolve) => {
      execFile(adbExe, ['reverse', `tcp:${activePort}`, `tcp:${activePort}`], (err, _out, stderr) => {
        if (err) {
          this.usbBridgeActive = false;
          const detail = (stderr || err.message || '').trim();
          resolve({
            ok: false,
            message: detail.includes('no devices')
              ? 'No Android phone detected on USB. Plug in USB cable & enable USB Debugging, or use Bluetooth QuickShare!'
              : `USB Bridge unavailable (${detail || 'adb not found'}). Use Bluetooth QuickShare or Wi-Fi instead!`,
          });
        } else {
          this.usbBridgeActive = true;
          this.onEvent('mv-drop:usb-ready', { port: activePort });
          resolve({
            ok: true,
            message: `USB Direct Bridge active on port ${activePort}! Tap Scan PC QR or Sync on your phone now.`,
          });
        }
      });
    });
  }

  /** Export selected or all vault items to an air-gapped Private-Code-encrypted `.mvdrop` file */
  public async exportEncryptedDropFile(
    savePath: string,
    pairingCode: string,
    itemIds: string[],
    folderIds: string[]
  ): Promise<{ savedPath: string; itemCount: number; folderCount: number; bytes: number }> {
    if (!this.vaultManager.isUnlocked()) throw new Error('Unlock your vault first.');
    const manifest = this.vaultManager.getManifest();
    const useItems =
      itemIds.length > 0 || folderIds.length > 0
        ? itemIds
        : manifest.items.filter((i) => !i.deletedAt).map((i) => i.id);
    const useFolders =
      itemIds.length > 0 || folderIds.length > 0
        ? folderIds
        : manifest.folders.filter((f) => !f.deletedAt).map((f) => f.id);

    const bundle = await this.buildBundleFromVault(useItems, useFolders);
    const encrypted = encryptOfflineDropFile(pairingCode, bundle);
    const json = JSON.stringify(encrypted);
    await fs.promises.writeFile(savePath, json, 'utf8');
    return {
      savedPath: savePath,
      itemCount: bundle.items.length,
      folderCount: bundle.folders.length,
      bytes: Buffer.byteLength(json, 'utf8'),
    };
  }

  /** Import and merge a Private-Code-encrypted `.mvdrop` file into this vault */
  public async importEncryptedDropFile(
    filePath: string,
    pairingCode: string
  ): Promise<{ importedItems: number }> {
    if (!this.vaultManager.isUnlocked()) throw new Error('Unlock your vault first.');
    const raw = await fs.promises.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as MvDropOfflineFile;
    const bundle = decryptOfflineDropFile(pairingCode, parsed);
    const importedItems = await this.mergeBundleIntoVault(bundle);
    return { importedItems };
  }

  private async rebuildQr(): Promise<void> {
    const deviceName = os.hostname() || 'MV-PC';
    // v2 compact QR carries ALL ranked LAN IPs + Bluetooth RFCOMM MAC so phone auto-selects USB / Wi-Fi / Bluetooth!
    const payloadObj: Record<string, unknown> = {
      v: 2,
      h: this.hostIp,
      ips: this.allLocalIps.slice(0, 6),
      p: this.port,
      s: this.sessionId,
      d: deviceName,
    };
    if (this.btActive && this.btMac) {
      payloadObj.bt = this.btMac;
      if (this.btChannel != null) {
        payloadObj.btCh = this.btChannel;
      }
    }
    if (this.relayEnabled && this.relayChannelId) {
      payloadObj.r = this.relayChannelId;
      payloadObj.ru = this.relayUrl;
    }
    if (this.includeCodeInQr) {
      payloadObj.c = this.pairingCode;
    }
    this.qrPayload = JSON.stringify(payloadObj);
    this.syncToken = encodeMvSyncToken(this.qrPayload);
    this.qrSvgDataUrl = await QRCode.toDataURL(this.qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#10e87a', light: '#07110d' },
    });
  }

  private normalizeRelayUrl(raw?: string): string {
    const trimmed = (raw || MV_DROP_DEFAULT_RELAY).trim().replace(/\/+$/, '');
    if (
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://127.0.0.1') ||
      trimmed.startsWith('http://localhost')
    ) {
      return trimmed;
    }
    return MV_DROP_DEFAULT_RELAY;
  }

  public async setQrOptions(opts: {
    includeCodeInQr?: boolean;
    autoApproveSync?: boolean;
    syncDirection?: MvDropSyncDirection;
    askBeforeReceiving?: boolean;
    preferredIp?: string;
    relayEnabled?: boolean;
    relayUrl?: string;
  }): Promise<MvDropSessionInfo | null> {
    if (!this.server) return null;
    if (typeof opts.includeCodeInQr === 'boolean') this.includeCodeInQr = opts.includeCodeInQr;
    if (typeof opts.autoApproveSync === 'boolean') this.autoApproveSync = opts.autoApproveSync;
    if (opts.syncDirection) this.syncDirection = opts.syncDirection;
    if (typeof opts.askBeforeReceiving === 'boolean') {
      this.askBeforeReceiving = opts.askBeforeReceiving;
    }
    if (opts.preferredIp && this.allLocalIps.includes(opts.preferredIp)) {
      this.hostIp = opts.preferredIp;
      this.allLocalIps = [
        opts.preferredIp,
        ...this.allLocalIps.filter((ip) => ip !== opts.preferredIp),
      ];
    }

    const relayChanged =
      typeof opts.relayEnabled === 'boolean' || typeof opts.relayUrl === 'string';
    if (typeof opts.relayEnabled === 'boolean') this.relayEnabled = opts.relayEnabled;
    if (typeof opts.relayUrl === 'string') this.relayUrl = this.normalizeRelayUrl(opts.relayUrl);

    if (relayChanged) {
      this.stopRelayLoop();
      if (this.relayEnabled) {
        if (!this.relayChannelId) {
          this.relayChannelId = crypto.randomBytes(16).toString('hex');
        }
        this.startRelayLoop(os.hostname() || 'MV-PC');
      }
    }

    await this.rebuildQr();
    return this.getStatus();
  }

  private buildHelloPayload(deviceName: string): Record<string, unknown> {
    return {
      protocol: 'MV-DROP-1',
      capabilities: ['sync-v2', 'push', 'pull', 'relay-v1', 'gzip', 'diff-v2'],
      sessionId: this.sessionId,
      deviceName,
      hostDirection: this.syncDirection,
      hostPubSpkiBase64: this.keyPair!.publicKeySpkiBase64,
      sessionSaltBase64: this.sessionSaltBase64,
      hasStagedPull: Boolean(this.stagedBundle),
      stagedItemCount: this.stagedBundle?.items.length || 0,
    };
  }

  private handlePairPayload(body: {
    clientPubSpkiBase64?: string;
    clientProofBase64?: string;
    clientDeviceName?: string;
    clientDirection?: MvDropSyncDirection;
    clientInventory?: MvDropInventoryEntry[];
    trustedPeerId?: string;
  }): { status: number; body: Record<string, unknown> } {
    if (this.failedAttempts >= 5) {
      return {
        status: 429,
        body: { ok: false, error: 'Too many failed code attempts. Restart session.' },
      };
    }
    const {
      clientPubSpkiBase64,
      clientProofBase64,
      clientDeviceName,
      clientDirection,
      clientInventory,
      trustedPeerId,
    } = body || {};
    if (!clientPubSpkiBase64 || !clientProofBase64) {
      return { status: 400, body: { ok: false, error: 'Missing ECDH handshake fields' } };
    }

    let secretToUse = this.pairingCode;
    let matchedPeerId: string | null = null;
    if (trustedPeerId) {
      const peers = this.vaultManager.getManifest().settings.trustedPeers || [];
      const trusted = peers.find((p) => p.peerId === trustedPeerId);
      if (!trusted) {
        this.failedAttempts += 1;
        return {
          status: 403,
          body: { ok: false, error: 'Device is no longer trusted — scan a fresh QR code.' },
        };
      }
      secretToUse = trusted.trustedKeyBase64;
      matchedPeerId = trusted.peerId;
    }

    const derivedKey = deriveDropSessionKey(
      this.keyPair!.privateKey,
      clientPubSpkiBase64,
      secretToUse,
      this.sessionSaltBase64
    );

    const valid = verifyPairProof(derivedKey, this.sessionId, 'client', clientProofBase64);
    if (!valid) {
      derivedKey.fill(0);
      this.failedAttempts += 1;
      return {
        status: 403,
        body: {
          ok: false,
          error: trustedPeerId
            ? 'Trusted device key mismatch — scan a fresh QR code.'
            : 'Invalid Private Pairing Code',
        },
      };
    }

    if (this.sessionKey) this.sessionKey.fill(0);
    this.sessionKey = derivedKey;
    this.activeTrustedPeerId = matchedPeerId;
    const safetyCode = computeSafetyCode(derivedKey, this.sessionId);
    this.pairedPeer = {
      deviceName: String(clientDeviceName || 'MV Device').slice(0, 60),
      safetyCode,
      pairedAt: new Date().toISOString(),
    };

    const resolvedClientDir: MvDropSyncDirection =
      clientDirection === 'send-only' || clientDirection === 'receive-only'
        ? clientDirection
        : 'both';
    this.peerDirection = resolvedClientDir;
    this.peerInventoryMap = new Map<string, string>();
    if (Array.isArray(clientInventory)) {
      for (const entry of clientInventory) {
        if (entry?.id) {
          this.peerInventoryMap.set(String(entry.id), String(entry.updatedAt || ''));
        }
      }
    }

    const effectiveHostCanReceive =
      this.syncDirection !== 'send-only' && resolvedClientDir !== 'receive-only';
    const effectiveHostCanSend =
      this.syncDirection !== 'receive-only' && resolvedClientDir !== 'send-only';

    // Smart Diff: Tell the connecting device ONLY the item IDs this PC is missing or has an older copy of!
    let needItemIds: string[] | undefined;
    if (Array.isArray(clientInventory)) {
      if (!effectiveHostCanReceive) {
        needItemIds = [];
      } else {
        const localItems = new Map(
          this.vaultManager
            .getManifest()
            .items.filter((it) => !it.deletedAt)
            .map((it) => [it.id, it.updatedAt || ''])
        );
        needItemIds = [];
        for (const entry of clientInventory) {
          if (!entry?.id) continue;
          const localUpdated = localItems.get(entry.id);
          if (!localUpdated || (entry.updatedAt || '') > localUpdated) {
            needItemIds.push(entry.id);
          }
        }
      }
    }

    this.onEvent('mv-drop:paired', this.pairedPeer);
    this.onEvent('mv-drop:transfer-state', {
      phase: 'handshaking',
      peerName: this.pairedPeer.deviceName,
      direction: this.syncDirection,
    });

    return {
      status: 200,
      body: {
        ok: true,
        hostProofBase64: computePairProof(derivedKey, this.sessionId, 'host'),
        safetyCode,
        hostDirection: this.syncDirection,
        effectiveClientSend: effectiveHostCanReceive,
        effectiveClientReceive: effectiveHostCanSend,
        ...(needItemIds !== undefined ? { needItemIds } : {}),
        hasStagedPull: Boolean(this.stagedBundle),
        stagedItemCount: this.stagedBundle?.items.length || 0,
      },
    };
  }

  private queueIncomingOffer(bundle: MvDropPayloadBundle): IncomingDropOffer {
    const offerId = `drop-${crypto.randomBytes(6).toString('hex')}`;
    const totalBytes = Object.values(bundle.blobs || {}).reduce(
      (acc, b64) => acc + Math.floor((b64.length * 3) / 4),
      0
    );
    const summary = {
      files: bundle.items.filter((i) => i.kind === 'file').length,
      passwords: bundle.items.filter((i) => i.kind === 'password').length,
      people: bundle.items.filter((i) => i.kind === 'person').length,
      notes: bundle.items.filter((i) => i.kind === 'note').length,
      other: bundle.items.filter((i) => !['file', 'password', 'person', 'note'].includes(i.kind))
        .length,
    };
    const meta: IncomingDropOffer = {
      offerId,
      senderDeviceName: bundle.senderDeviceName || this.pairedPeer?.deviceName || 'MV Device',
      safetyCode: this.pairedPeer?.safetyCode || '000-000',
      receivedAt: new Date().toISOString(),
      itemCount: bundle.items.length,
      folderCount: bundle.folders.length,
      totalBytes,
      summary,
      titles: bundle.items.slice(0, 6).map((i) => i.title),
    };
    this.pendingOffers.set(offerId, { meta, bundle });
    this.onEvent('mv-drop:incoming', meta);
    return meta;
  }

  private async handleSyncEnvelope(
    envelope: MvDropEncryptedEnvelope,
    deviceName: string,
    viaLabel = 'Encrypted Link'
  ): Promise<MvDropEncryptedEnvelope> {
    if (!this.sessionKey || !this.pairedPeer) {
      throw new Error('Device must pair with Private Code first');
    }
    const peerName = this.pairedPeer.deviceName;
    this.onEvent('mv-drop:transfer-state', { phase: 'receiving', peerName });

    const phoneBundle = decryptDropBundle(this.sessionKey, envelope);

    const peerKnownItems = new Map<string, string>(this.peerInventoryMap);
    for (const pit of phoneBundle.items || []) {
      const prev = peerKnownItems.get(pit.id) || '';
      if ((pit.updatedAt || '') >= prev) {
        peerKnownItems.set(pit.id, pit.updatedAt || '');
      }
    }

    const effectiveHostCanReceive =
      this.syncDirection !== 'send-only' && this.peerDirection !== 'receive-only';
    const effectiveHostCanSend =
      this.syncDirection !== 'receive-only' && this.peerDirection !== 'send-only';

    // 1. Receive Peer -> PC (respecting Host direction + Ask-Before-Receiving consent!)
    let receivedCount = 0;
    let pendingApproval = 0;
    if (effectiveHostCanReceive && (phoneBundle.items?.length || 0) > 0) {
      if (this.askBeforeReceiving) {
        this.queueIncomingOffer(phoneBundle);
        pendingApproval = phoneBundle.items.length;
      } else {
        receivedCount = await this.mergeBundleIntoVault(phoneBundle);
      }
    }

    // 2. Build PC -> Peer delta (ONLY if both sides allow PC to give!)
    let activeFolders: VaultFolder[] = [];
    let pcItemsForPeer: VaultItem[] = [];
    const blobs: Record<string, string> = {};

    if (effectiveHostCanSend) {
      this.onEvent('mv-drop:transfer-state', {
        phase: 'sending',
        peerName,
        receivedItems: receivedCount,
      });
      const manifest = this.vaultManager.getManifest();
      activeFolders = manifest.folders.filter((f) => !f.deletedAt);
      pcItemsForPeer = manifest.items.filter((it) => {
        if (it.deletedAt) return false;
        const peerUpdated = peerKnownItems.get(it.id);
        if (peerUpdated === undefined) return true;
        return (it.updatedAt || '') > peerUpdated;
      });

      for (const it of pcItemsForPeer) {
        if (it.kind === 'file' && it.file?.blobId && !blobs[it.file.blobId]) {
          if ((it.file.size || 0) <= 100 * 1024 * 1024) {
            const buf = await this.vaultManager.readBlobBuffer(it.file.blobId);
            blobs[it.file.blobId] = buf.toString('base64');
            buf.fill(0);
          }
        }
        if (
          it.kind === 'person' &&
          it.person?.avatarBlobId &&
          !blobs[it.person.avatarBlobId]
        ) {
          const buf = await this.vaultManager.readBlobBuffer(it.person.avatarBlobId);
          blobs[it.person.avatarBlobId] = buf.toString('base64');
          buf.fill(0);
        }
      }
    }

    // Mint or refresh an encrypted 1-tap Trusted Device grant inside this AES-256-GCM reply!
    const trustedGrant = await this.upsertTrustedPeerForHost(
      phoneBundle.senderDeviceName || this.pairedPeer.deviceName,
      deviceName
    );

    const replyBundle: MvDropPayloadBundle = {
      protocol: 'MV-DROP-1',
      senderDeviceName: deviceName,
      sentAt: new Date().toISOString(),
      folders: pcItemsForPeer.length > 0 ? activeFolders : [],
      items: pcItemsForPeer,
      blobs,
      ...(trustedGrant ? { trustedGrant } : {}),
    };

    const replyEnvelope = encryptDropBundle(this.sessionKey, this.sessionId, replyBundle, true);
    this.lastSyncSummary = {
      peerName: phoneBundle.senderDeviceName || this.pairedPeer.deviceName,
      safetyCode: this.pairedPeer.safetyCode,
      receivedItems: receivedCount,
      sentItems: pcItemsForPeer.length,
      pendingApproval,
      via: viaLabel,
      syncedAt: new Date().toISOString(),
    };
    this.onEvent('mv-drop:transfer-state', {
      phase: 'done',
      peerName: this.lastSyncSummary.peerName,
      receivedItems: receivedCount,
      sentItems: pcItemsForPeer.length,
      pendingApproval,
    });
    this.onEvent('mv-drop:synced', {
      ...this.lastSyncSummary,
      manifest: this.vaultManager.getManifest(),
    });
    return replyEnvelope;
  }

  private async relayFetchText(
    url: string,
    method: 'GET' | 'POST',
    parentSignal: AbortSignal,
    timeoutMs: number,
    jsonBody?: unknown
  ): Promise<string> {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const init: RequestInit = {
        method,
        signal: controller.signal,
        headers: {
          'Cache-Control': 'no-cache',
        },
      };
      if (method === 'POST') {
        const buf = Buffer.from(JSON.stringify(jsonBody ?? {}), 'utf8');
        init.body = buf;
        init.headers = {
          'Content-Type': 'application/json',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-cache',
        };
      }
      const res = await fetch(url, init);
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Relay HTTP ${res.status}`);
      }
      return text;
    } finally {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }

  /**
   * Zero-Knowledge Encrypted Blind Relay Loop (`MV-RELAY-1`):
   * Uses outbound-only HTTPS 443 over a stateless RAM-only Piping Server (`https://ppng.io` by default)
   * so QR Sync succeeds through Kaspersky Firewall, Windows Firewall, mesh AP isolation, and 4G/5G.
   *
   * Zero-Knowledge Guarantee:
   * - Relay NEVER receives the Private Pairing Code, ECDH private keys, or session keys.
   * - All vault payloads (`s4-req` / `s5-res`) are strictly AES-256-GCM encrypted envelopes
   *   authenticated by mutual HMAC-SHA256 proof BEFORE vault data is ever transmitted.
   */
  private async upsertTrustedPeerForHost(
    peerName: string,
    hostDeviceName: string
  ): Promise<MvDropTrustedGrant | undefined> {
    if (!this.vaultManager.isUnlocked()) return undefined;
    const manifest = this.vaultManager.getManifest();
    const peers = [...(manifest.settings.trustedPeers || [])];
    const now = new Date().toISOString();
    const existing = this.activeTrustedPeerId
      ? peers.find((p) => p.peerId === this.activeTrustedPeerId)
      : peers.find((p) => p.deviceName === peerName);

    const peerId = existing?.peerId || `peer-${crypto.randomBytes(6).toString('hex')}`;
    const trustedKeyBase64 = existing?.trustedKeyBase64 || crypto.randomBytes(32).toString('base64');
    const updatedPeer: TrustedSyncPeer = {
      peerId,
      deviceName: peerName.slice(0, 60),
      trustedKeyBase64,
      lastIps: existing?.lastIps || [],
      port: existing?.port || MV_DROP_DEFAULT_PORT,
      btMac: existing?.btMac || null,
      relayUrl: this.relayUrl,
      pairedAt: existing?.pairedAt || now,
      lastSyncedAt: now,
    };

    const nextPeers = [updatedPeer, ...peers.filter((p) => p.peerId !== peerId)].slice(0, 8);
    manifest.settings.trustedPeers = nextPeers;
    await this.vaultManager.saveManifest(manifest);

    return {
      peerId,
      deviceName: hostDeviceName,
      trustedKeyBase64,
      ips: this.allLocalIps,
      port: this.port,
      btMac: this.btMac,
      relayUrl: this.relayUrl,
    };
  }

  private async saveTrustedGrantFromHost(grant: MvDropTrustedGrant): Promise<void> {
    if (!this.vaultManager.isUnlocked() || !grant?.peerId || !grant?.trustedKeyBase64) return;
    const manifest = this.vaultManager.getManifest();
    const peers = [...(manifest.settings.trustedPeers || [])];
    const now = new Date().toISOString();
    const prev = peers.find((p) => p.peerId === grant.peerId);
    const updated: TrustedSyncPeer = {
      peerId: grant.peerId,
      deviceName: String(grant.deviceName || 'MV Device').slice(0, 60),
      trustedKeyBase64: grant.trustedKeyBase64,
      lastIps: Array.isArray(grant.ips) ? grant.ips : prev?.lastIps || [],
      port: grant.port && grant.port > 0 ? grant.port : prev?.port || MV_DROP_DEFAULT_PORT,
      btMac: grant.btMac ?? prev?.btMac ?? null,
      relayUrl: grant.relayUrl || prev?.relayUrl || MV_DROP_DEFAULT_RELAY,
      pairedAt: prev?.pairedAt || now,
      lastSyncedAt: now,
    };
    manifest.settings.trustedPeers = [
      updated,
      ...peers.filter((p) => p.peerId !== grant.peerId),
    ].slice(0, 8);
    await this.vaultManager.saveManifest(manifest);
  }

  public async forgetTrustedPeer(peerId: string): Promise<ReturnType<VaultManager['getManifest']>> {
    if (!this.vaultManager.isUnlocked()) throw new Error('Vault is locked');
    const manifest = this.vaultManager.getManifest();
    manifest.settings.trustedPeers = (manifest.settings.trustedPeers || []).filter(
      (p) => p.peerId !== peerId
    );
    await this.vaultManager.saveManifest(manifest);
    return this.vaultManager.getManifest();
  }

  private spawnRelayChannelLoop(
    ch: string,
    deviceName: string,
    abort: AbortController,
    loopToken: number,
    isPrimary: boolean
  ): void {
    const base = this.relayUrl;
    const sleepAbortable = (ms: number) =>
      new Promise<void>((resolve) => {
        if (abort.signal.aborted) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          abort.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          resolve();
        };
        abort.signal.addEventListener('abort', onAbort, { once: true });
      });

    void (async () => {
      while (
        !abort.signal.aborted &&
        this.relayLoopToken === loopToken &&
        this.server &&
        this.relayEnabled
      ) {
        try {
          const knockRaw = await this.relayFetchText(
            `${base}/mv1-${ch}-knock`,
            'GET',
            abort.signal,
            120_000
          );
          if (abort.signal.aborted || this.relayLoopToken !== loopToken) break;
          if (isPrimary) {
            this.relayActive = true;
            this.relayError = null;
          }

          let knockObj: { reqId?: string } = {};
          try {
            knockObj = JSON.parse(knockRaw || '{}');
          } catch {
            continue;
          }
          const reqId = String(knockObj.reqId || '').trim();
          if (!/^[a-fA-F0-9]{8,40}$/.test(reqId)) continue;

          await this.relayFetchText(
            `${base}/mv1-${ch}-s1-hello-${reqId}`,
            'POST',
            abort.signal,
            30_000,
            this.buildHelloPayload(deviceName)
          );

          const pairRaw = await this.relayFetchText(
            `${base}/mv1-${ch}-s2-pair-${reqId}`,
            'GET',
            abort.signal,
            30_000
          );
          const pairBody = JSON.parse(pairRaw || '{}') as {
            clientPubSpkiBase64?: string;
            clientProofBase64?: string;
            clientDeviceName?: string;
            clientDirection?: MvDropSyncDirection;
            clientInventory?: MvDropInventoryEntry[];
            trustedPeerId?: string;
          };

          const pairRes = this.handlePairPayload(pairBody);
          await this.relayFetchText(
            `${base}/mv1-${ch}-s3-ack-${reqId}`,
            'POST',
            abort.signal,
            30_000,
            pairRes.body
          );
          if (!pairRes.body.ok) {
            continue;
          }

          const envRaw = await this.relayFetchText(
            `${base}/mv1-${ch}-s4-req-${reqId}`,
            'GET',
            abort.signal,
            90_000
          );
          const envelope = JSON.parse(envRaw) as MvDropEncryptedEnvelope;

          const replyEnvelope = await this.handleSyncEnvelope(
            envelope,
            deviceName,
            isPrimary ? 'Encrypted Relay' : 'Trusted 1-Tap Relay'
          );
          await this.relayFetchText(
            `${base}/mv1-${ch}-s5-res-${reqId}`,
            'POST',
            abort.signal,
            90_000,
            replyEnvelope
          );
        } catch (err) {
          if (abort.signal.aborted || this.relayLoopToken !== loopToken) break;
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          if (!isTimeout) {
            if (isPrimary) {
              this.relayError =
                err instanceof Error ? err.message : 'Relay connection interrupted';
            }
            await sleepAbortable(1800);
          }
        }
      }
      if (isPrimary && this.relayLoopToken === loopToken) {
        this.relayActive = false;
      }
    })();
  }

  private startRelayLoop(deviceName: string): void {
    this.stopRelayLoop();
    if (!this.relayEnabled || !this.relayChannelId) return;

    const abort = new AbortController();
    this.relayAbort = abort;
    const loopToken = ++this.relayLoopToken;
    this.relayActive = true;
    this.relayError = null;

    // 1. Primary one-time QR relay channel
    this.spawnRelayChannelLoop(this.relayChannelId, deviceName, abort, loopToken, true);

    // 2. Quiet deterministic trusted-peer relay channels (max 5) for 1-Tap Re-Sync without QR!
    const trustedPeers = (this.vaultManager.getManifest().settings.trustedPeers || []).slice(0, 5);
    for (const peer of trustedPeers) {
      if (!peer.trustedKeyBase64) continue;
      const tCh = deriveTrustedRelayChannel(peer.trustedKeyBase64);
      if (tCh && tCh !== this.relayChannelId) {
        this.spawnRelayChannelLoop(tCh, deviceName, abort, loopToken, false);
      }
    }
  }

  private stopRelayLoop(): void {
    this.relayLoopToken += 1;
    if (this.relayAbort) {
      try {
        this.relayAbort.abort();
      } catch {
        // Ignore abort errors
      }
      this.relayAbort = null;
    }
    this.relayActive = false;
    this.relayError = null;
  }

  public async startSession(options?: {
    includeCodeInQr?: boolean;
    autoApproveSync?: boolean;
    syncDirection?: MvDropSyncDirection;
    askBeforeReceiving?: boolean;
    relayEnabled?: boolean;
    relayUrl?: string;
  }): Promise<MvDropSessionInfo> {
    this.stopSession();
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault before starting MV Drop.');
    }

    this.includeCodeInQr = options?.includeCodeInQr ?? true;
    this.autoApproveSync = options?.autoApproveSync ?? true;
    this.syncDirection = options?.syncDirection ?? 'both';
    this.askBeforeReceiving = options?.askBeforeReceiving ?? false;
    this.peerDirection = 'both';
    this.peerInventoryMap = new Map();
    this.relayEnabled = options?.relayEnabled ?? true;
    this.relayUrl = this.normalizeRelayUrl(options?.relayUrl);
    this.relayChannelId = this.relayEnabled ? crypto.randomBytes(16).toString('hex') : null;
    this.relayError = null;
    this.sessionId = crypto.randomBytes(12).toString('hex');
    this.pairingCode = generatePrivatePairingCode();
    this.sessionSaltBase64 = crypto.randomBytes(16).toString('base64');
    this.keyPair = generateEphemeralEcdhKeyPair();
    this.sessionKey = null;
    this.pairedPeer = null;
    this.lastSyncSummary = null;
    this.failedAttempts = 0;
    this.stagedBundle = null;

    const deviceName = os.hostname() || 'MV-PC';
    this.allLocalIps = getRankedLocalIpv4Addresses();
    this.hostIp = this.allLocalIps[0];

    this.server = http.createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      try {
        if (req.method === 'GET' && req.url === '/mv-drop/ping') {
          res.end(JSON.stringify({ ok: true, protocol: 'MV-DROP-2', sessionId: this.sessionId }));
          return;
        }

        if (req.method === 'GET' && req.url === '/mv-drop/hello') {
          res.end(JSON.stringify(this.buildHelloPayload(deviceName)));
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-drop/pair') {
          const body = await readJsonBody(req, 64 * 1024);
          const pairRes = this.handlePairPayload(body);
          res.statusCode = pairRes.status;
          res.end(JSON.stringify(pairRes.body));
          return;
        }

        // TRUE BIDIRECTIONAL AUTO-SYNC: Phone sends its encrypted vault snapshot ->
        // PC merges missing/newer items from Phone -> PC replies with missing/newer items from PC!
        if (req.method === 'POST' && req.url === '/mv-drop/sync') {
          if (!this.sessionKey || !this.pairedPeer) {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Device must pair with Private Code first' }));
            return;
          }
          const envelope = (await readJsonBody(req)) as MvDropEncryptedEnvelope;
          const replyEnvelope = await this.handleSyncEnvelope(envelope, deviceName);
          res.end(JSON.stringify(replyEnvelope));
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-drop/push') {
          if (!this.sessionKey || !this.pairedPeer) {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Device must pair with Private Code first' }));
            return;
          }
          const envelope = (await readJsonBody(req)) as MvDropEncryptedEnvelope;
          const bundle = decryptDropBundle(this.sessionKey, envelope);

          const offerId = `drop-${crypto.randomBytes(6).toString('hex')}`;
          const totalBytes = Object.values(bundle.blobs || {}).reduce(
            (acc, b64) => acc + Math.floor((b64.length * 3) / 4),
            0
          );
          const summary = {
            files: bundle.items.filter((i) => i.kind === 'file').length,
            passwords: bundle.items.filter((i) => i.kind === 'password').length,
            people: bundle.items.filter((i) => i.kind === 'person').length,
            notes: bundle.items.filter((i) => i.kind === 'note').length,
            other: bundle.items.filter(
              (i) => !['file', 'password', 'person', 'note'].includes(i.kind)
            ).length,
          };

          const meta: IncomingDropOffer = {
            offerId,
            senderDeviceName: bundle.senderDeviceName || this.pairedPeer.deviceName,
            safetyCode: this.pairedPeer.safetyCode,
            receivedAt: new Date().toISOString(),
            itemCount: bundle.items.length,
            folderCount: bundle.folders.length,
            totalBytes,
            summary,
            titles: bundle.items.slice(0, 6).map((i) => i.title),
          };
          this.pendingOffers.set(offerId, { meta, bundle });
          this.onEvent('mv-drop:incoming', meta);

          res.end(JSON.stringify({ ok: true, offerId, status: 'awaiting-user-approval' }));
          return;
        }

        if (req.method === 'GET' && req.url === '/mv-drop/pull') {
          if (!this.sessionKey || !this.pairedPeer) {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Device must pair with Private Code first' }));
            return;
          }
          const bundleToSend =
            this.stagedBundle ||
            (await this.buildBundleFromVault(
              this.vaultManager
                .getManifest()
                .items.filter((i) => !i.deletedAt)
                .map((i) => i.id),
              this.vaultManager
                .getManifest()
                .folders.filter((f) => !f.deletedAt)
                .map((f) => f.id)
            ));
          const envelope = encryptDropBundle(this.sessionKey, this.sessionId, bundleToSend);
          res.end(JSON.stringify(envelope));
          this.onEvent('mv-drop:pulled', {
            peer: this.pairedPeer.deviceName,
            count: bundleToSend.items.length,
          });
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'Not found' }));
      } catch (err) {
        res.statusCode = 400;
        res.end(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Encrypted drop failed' })
        );
      }
    });

    // Prefer fixed port 45821 (matches Firewall & USB ADB rules), fallback to random ephemeral port
    const bindServer = (listenPort: number) =>
      new Promise<void>((resolve, reject) => {
        const onErr = (err: Error) => reject(err);
        this.server!.once('error', onErr);
        this.server!.listen(listenPort, '0.0.0.0', () => {
          this.server!.removeListener('error', onErr);
          resolve();
        });
      });

    try {
      await bindServer(MV_DROP_DEFAULT_PORT);
    } catch {
      await bindServer(0);
    }

    const address = this.server.address();
    this.port = typeof address === 'object' && address ? address.port : 0;

    // Launch Native Windows Bluetooth RFCOMM QuickShare bridge (zero Wi-Fi needed!)
    await this.startBluetoothBridge(this.port);
    this.startUdpDiscoveryResponder(deviceName);
    if (this.relayEnabled) {
      this.startRelayLoop(deviceName);
    }
    await this.rebuildQr();

    const expDate = new Date(Date.now() + 15 * 60 * 1000);
    this.expiresAt = expDate.toISOString();
    this.expiryTimer = setTimeout(() => {
      this.stopSession();
      this.onEvent('mv-drop:expired');
    }, 15 * 60 * 1000);

    return this.getStatus()!;
  }

  /** Idempotent LWW (last-write-wins) O(1) Map merge by item.id + updatedAt so repeated Auto-Syncs never duplicate or shift indices! */
  private async mergeBundleIntoVault(bundle: MvDropPayloadBundle): Promise<number> {
    if (!this.vaultManager.isUnlocked()) throw new Error('Vault is locked');
    const manifest = this.vaultManager.getManifest();
    const now = new Date().toISOString();
    let changedCount = 0;

    const existingFolderMap = new Map(manifest.folders.map((f) => [f.id, f]));
    for (const f of bundle.folders || []) {
      if (!existingFolderMap.has(f.id)) {
        manifest.folders.push({
          ...f,
          createdAt: f.createdAt || now,
          updatedAt: f.updatedAt || now,
          deletedAt: null,
        });
        existingFolderMap.set(f.id, f);
      }
    }

    const itemById = new Map<string, VaultItem>(manifest.items.map((it) => [it.id, it]));
    const addedAtFront: VaultItem[] = [];

    for (const incoming of bundle.items || []) {
      const cur = itemById.get(incoming.id);
      if (cur && (incoming.updatedAt || '') <= (cur.updatedAt || '')) {
        continue; // PC copy is same or newer
      }

      const nextItem: VaultItem = { ...incoming, deletedAt: null };
      if (nextItem.kind === 'file' && nextItem.file && bundle.blobs?.[nextItem.file.blobId]) {
        const raw = Buffer.from(bundle.blobs[nextItem.file.blobId], 'base64');
        const saved = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.file = {
          ...nextItem.file,
          blobId: saved.blobId,
          size: saved.size,
          sha256: saved.sha256,
        };
      }
      if (
        nextItem.kind === 'person' &&
        nextItem.person?.avatarBlobId &&
        bundle.blobs?.[nextItem.person.avatarBlobId]
      ) {
        const raw = Buffer.from(bundle.blobs[nextItem.person.avatarBlobId], 'base64');
        const saved = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.person = { ...nextItem.person, avatarBlobId: saved.blobId };
      }

      if (cur) {
        itemById.set(nextItem.id, nextItem);
      } else {
        itemById.set(nextItem.id, nextItem);
        addedAtFront.push(nextItem);
      }
      changedCount += 1;
    }

    if (changedCount > 0 || (bundle.folders?.length || 0) > 0) {
      const updatedExisting = manifest.items.map((it) => itemById.get(it.id) || it);
      manifest.items = [...addedAtFront, ...updatedExisting];
      await this.vaultManager.saveManifest(manifest);
    }
    return changedCount;
  }

  /**
   * Universal PC Client Sync (PC <-> PC and PC <-> Phone!):
   * Accepts a compact `MV1:...` Sync Token or QR JSON payload, tries Local LAN first (1.3s),
   * then automatically uses Zero-Knowledge Encrypted Blind Relay (HTTPS 443) with GZIP + Smart Diff!
   */
  public async syncWithPeer(args: {
    tokenOrQr: string;
    pairingCodeOverride?: string;
    direction?: MvDropSyncDirection;
  }): Promise<{
    peerDeviceName: string;
    connectedVia: string;
    safetyCode: string;
    sentItems: number;
    receivedItems: number;
    manifest: ReturnType<VaultManager['getManifest']>;
  }> {
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault before syncing.');
    }

    let parsed: {
      h?: string;
      ips?: string[];
      p?: number;
      c?: string;
      r?: string;
      ru?: string;
      d?: string;
    };
    try {
      const decoded = decodeMvSyncToken(args.tokenOrQr);
      parsed = JSON.parse(decoded);
    } catch {
      throw new Error('Invalid Sync Code or QR text. Copy the full Sync Code from the other device.');
    }

    const pairingCode = (args.pairingCodeOverride || parsed.c || '').trim();
    if (pairingCode.replace(/[^A-Za-z0-9]/g, '').length < 4) {
      throw new Error('Enter the 8-character Private Pairing Code shown on the other device.');
    }

    const direction: MvDropSyncDirection = args.direction || 'both';
    const candidateIps = Array.from(
      new Set([parsed.h, ...(Array.isArray(parsed.ips) ? parsed.ips : [])].filter(Boolean) as string[])
    );
    const port = parsed.p && parsed.p > 0 ? parsed.p : MV_DROP_DEFAULT_PORT;
    const myName = os.hostname() || 'MV-PC';
    const myManifest = this.vaultManager.getManifest();
    const myActiveItems = myManifest.items.filter((i) => !i.deletedAt);
    const myInventory: MvDropInventoryEntry[] = myActiveItems.map((i) => ({
      id: i.id,
      updatedAt: i.updatedAt || '',
    }));

    const buildDiffBundle = async (needIds?: string[]): Promise<MvDropPayloadBundle> => {
      const needSet = needIds ? new Set(needIds) : null;
      const itemsToSend = needSet
        ? myActiveItems.filter((it) => needSet.has(it.id))
        : myActiveItems;
      const blobs: Record<string, string> = {};
      for (const it of itemsToSend) {
        if (it.kind === 'file' && it.file?.blobId && !blobs[it.file.blobId]) {
          if ((it.file.size || 0) <= 100 * 1024 * 1024) {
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
      return {
        protocol: 'MV-DROP-1',
        senderDeviceName: myName,
        sentAt: new Date().toISOString(),
        folders: itemsToSend.length > 0 ? myManifest.folders.filter((f) => !f.deletedAt) : [],
        items: itemsToSend,
        blobs,
      };
    };

    const runClientFlow = async (
      viaLabel: string,
      exchange: {
        getHello: () => Promise<{
          sessionId: string;
          deviceName?: string;
          hostPubSpkiBase64: string;
          sessionSaltBase64: string;
        }>;
        sendPair: (body: Record<string, unknown>) => Promise<{
          ok?: boolean;
          error?: string;
          hostProofBase64?: string;
          needItemIds?: string[];
          effectiveClientSend?: boolean;
          effectiveClientReceive?: boolean;
        }>;
        sendSync: (env: MvDropEncryptedEnvelope) => Promise<MvDropEncryptedEnvelope>;
      }
    ) => {
      this.onEvent('mv-drop:transfer-state', {
        phase: 'handshaking',
        peerName: parsed.d || 'Peer Device',
      });
      const hello = await exchange.getHello();
      const peerName = hello.deviceName || parsed.d || 'MV Device';
      const kp = generateEphemeralEcdhKeyPair();
      const key = deriveDropSessionKey(
        kp.privateKey,
        hello.hostPubSpkiBase64,
        pairingCode,
        hello.sessionSaltBase64
      );
      try {
        const pairRes = await exchange.sendPair({
          clientPubSpkiBase64: kp.publicKeySpkiBase64,
          clientProofBase64: computePairProof(key, hello.sessionId, 'client'),
          clientDeviceName: myName,
          clientDirection: direction,
          clientInventory: myInventory,
        });
        if (!pairRes.ok || !pairRes.hostProofBase64) {
          throw new Error(pairRes.error || 'Private Pairing Code rejected');
        }
        if (!verifyPairProof(key, hello.sessionId, 'host', pairRes.hostProofBase64)) {
          throw new Error('Peer device failed cryptographic verification!');
        }

        const allowSend =
          direction !== 'receive-only' && pairRes.effectiveClientSend !== false;
        const allowReceive =
          direction !== 'send-only' && pairRes.effectiveClientReceive !== false;

        this.onEvent('mv-drop:transfer-state', { phase: 'sending', peerName });
        const outBundle = allowSend
          ? await buildDiffBundle(pairRes.needItemIds)
          : {
              protocol: 'MV-DROP-1' as const,
              senderDeviceName: myName,
              sentAt: new Date().toISOString(),
              folders: [],
              items: [],
              blobs: {},
            };
        const reqEnv = encryptDropBundle(key, hello.sessionId, outBundle, true);

        this.onEvent('mv-drop:transfer-state', { phase: 'receiving', peerName });
        const replyEnv = await exchange.sendSync(reqEnv);
        const replyBundle = decryptDropBundle(key, replyEnv);
        const receivedCount =
          allowReceive && (replyBundle.items?.length || 0) > 0
            ? await this.mergeBundleIntoVault(replyBundle)
            : 0;
        if (replyBundle.trustedGrant) {
          await this.saveTrustedGrantFromHost(replyBundle.trustedGrant);
        }
        const safetyCode = computeSafetyCode(key, hello.sessionId);

        this.lastSyncSummary = {
          peerName,
          safetyCode,
          receivedItems: receivedCount,
          sentItems: outBundle.items.length,
          via: viaLabel,
          syncedAt: new Date().toISOString(),
        };
        this.onEvent('mv-drop:transfer-state', {
          phase: 'done',
          peerName,
          receivedItems: receivedCount,
          sentItems: outBundle.items.length,
        });
        this.onEvent('mv-drop:synced', {
          ...this.lastSyncSummary,
          manifest: this.vaultManager.getManifest(),
        });

        return {
          peerDeviceName: peerName,
          connectedVia: viaLabel,
          safetyCode,
          sentItems: outBundle.items.length,
          receivedItems: receivedCount,
          manifest: this.vaultManager.getManifest(),
        };
      } finally {
        key.fill(0);
      }
    };

    // Layer 1: Race local LAN IPs (1.3s fast probe)
    let reachableIp: string | null = null;
    if (candidateIps.length > 0) {
      try {
        reachableIp = await Promise.any(
          candidateIps.map(async (ip) => {
            const ac = new AbortController();
            const t = setTimeout(() => ac.abort(), 1300);
            try {
              const res = await fetch(`http://${ip}:${port}/mv-drop/ping`, { signal: ac.signal });
              if (!res.ok) throw new Error('not ok');
              return ip;
            } finally {
              clearTimeout(t);
            }
          })
        );
      } catch {
        reachableIp = null;
      }
    }

    if (reachableIp) {
      const base = `http://${reachableIp}:${port}`;
      return runClientFlow(`Local Wi-Fi (${reachableIp})`, {
        getHello: async () => (await fetch(`${base}/mv-drop/hello`)).json(),
        sendPair: async (body) =>
          (
            await fetch(`${base}/mv-drop/pair`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            })
          ).json(),
        sendSync: async (env) =>
          (
            await fetch(`${base}/mv-drop/sync`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(env),
            })
          ).json(),
      });
    }

    // Layer 2: Zero-Knowledge Encrypted Blind Relay (HTTPS 443 — bypasses Firewalls, Kaspersky & different networks!)
    if (parsed.r && /^[a-fA-F0-9]{16,64}$/.test(parsed.r)) {
      const base = this.normalizeRelayUrl(parsed.ru);
      const ch = parsed.r;
      const reqId = crypto.randomBytes(8).toString('hex');
      const ac = new AbortController();
      await this.relayFetchText(`${base}/mv1-${ch}-knock`, 'POST', ac.signal, 25_000, { reqId });
      return runClientFlow('Encrypted Relay (E2EE)', {
        getHello: async () =>
          JSON.parse(
            await this.relayFetchText(`${base}/mv1-${ch}-s1-hello-${reqId}`, 'GET', ac.signal, 30_000)
          ),
        sendPair: async (body) => {
          await this.relayFetchText(
            `${base}/mv1-${ch}-s2-pair-${reqId}`,
            'POST',
            ac.signal,
            30_000,
            body
          );
          return JSON.parse(
            await this.relayFetchText(`${base}/mv1-${ch}-s3-ack-${reqId}`, 'GET', ac.signal, 30_000)
          );
        },
        sendSync: async (env) => {
          await this.relayFetchText(
            `${base}/mv1-${ch}-s4-req-${reqId}`,
            'POST',
            ac.signal,
            90_000,
            env
          );
          return JSON.parse(
            await this.relayFetchText(`${base}/mv1-${ch}-s5-res-${reqId}`, 'GET', ac.signal, 90_000)
          );
        },
      });
    }

    throw new Error(
      'Could not connect to the other device. Make sure Sync is open on both devices and try copying a fresh Sync Code.'
    );
  }

  /**
   * 1-Tap Trusted Re-Sync (Zero QR Scan!):
   * Authenticates directly with a previously paired peer's 256-bit trustedKey over Local LAN or deterministic Blind Relay.
   */
  public async syncWithTrustedPeer(args: {
    peerId: string;
    direction?: MvDropSyncDirection;
  }): Promise<{
    peerDeviceName: string;
    connectedVia: string;
    safetyCode: string;
    sentItems: number;
    receivedItems: number;
    manifest: ReturnType<VaultManager['getManifest']>;
  }> {
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault before syncing.');
    }
    const myManifest = this.vaultManager.getManifest();
    const peer = (myManifest.settings.trustedPeers || []).find((p) => p.peerId === args.peerId);
    if (!peer) {
      throw new Error('Trusted device not found — scan a fresh QR code to pair again.');
    }

    const direction: MvDropSyncDirection = args.direction || 'both';
    const myName = os.hostname() || 'MV-PC';
    const myActiveItems = myManifest.items.filter((i) => !i.deletedAt);
    const myInventory: MvDropInventoryEntry[] = myActiveItems.map((i) => ({
      id: i.id,
      updatedAt: i.updatedAt || '',
    }));

    const buildDiffBundle = async (needIds?: string[]): Promise<MvDropPayloadBundle> => {
      const needSet = needIds ? new Set(needIds) : null;
      const itemsToSend = needSet
        ? myActiveItems.filter((it) => needSet.has(it.id))
        : myActiveItems;
      const blobs: Record<string, string> = {};
      for (const it of itemsToSend) {
        if (it.kind === 'file' && it.file?.blobId && !blobs[it.file.blobId]) {
          if ((it.file.size || 0) <= 100 * 1024 * 1024) {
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
      return {
        protocol: 'MV-DROP-1',
        senderDeviceName: myName,
        sentAt: new Date().toISOString(),
        folders: itemsToSend.length > 0 ? myManifest.folders.filter((f) => !f.deletedAt) : [],
        items: itemsToSend,
        blobs,
      };
    };

    const runTrustedFlow = async (
      viaLabel: string,
      exchange: {
        getHello: () => Promise<{
          sessionId: string;
          deviceName?: string;
          hostPubSpkiBase64: string;
          sessionSaltBase64: string;
        }>;
        sendPair: (body: Record<string, unknown>) => Promise<{
          ok?: boolean;
          error?: string;
          hostProofBase64?: string;
          needItemIds?: string[];
          effectiveClientSend?: boolean;
          effectiveClientReceive?: boolean;
        }>;
        sendSync: (env: MvDropEncryptedEnvelope) => Promise<MvDropEncryptedEnvelope>;
      }
    ) => {
      this.onEvent('mv-drop:transfer-state', { phase: 'handshaking', peerName: peer.deviceName });
      const hello = await exchange.getHello();
      const peerName = hello.deviceName || peer.deviceName;
      const kp = generateEphemeralEcdhKeyPair();
      const key = deriveDropSessionKey(
        kp.privateKey,
        hello.hostPubSpkiBase64,
        peer.trustedKeyBase64,
        hello.sessionSaltBase64
      );
      try {
        const pairRes = await exchange.sendPair({
          clientPubSpkiBase64: kp.publicKeySpkiBase64,
          clientProofBase64: computePairProof(key, hello.sessionId, 'client'),
          clientDeviceName: myName,
          clientDirection: direction,
          clientInventory: myInventory,
          trustedPeerId: peer.peerId,
        });
        if (!pairRes.ok || !pairRes.hostProofBase64) {
          throw new Error(pairRes.error || 'Trusted device rejected handshake');
        }
        if (!verifyPairProof(key, hello.sessionId, 'host', pairRes.hostProofBase64)) {
          throw new Error('Peer device failed cryptographic verification!');
        }

        const allowSend = direction !== 'receive-only' && pairRes.effectiveClientSend !== false;
        const allowReceive = direction !== 'send-only' && pairRes.effectiveClientReceive !== false;
        this.onEvent('mv-drop:transfer-state', { phase: 'sending', peerName });
        const outBundle = allowSend
          ? await buildDiffBundle(pairRes.needItemIds)
          : {
              protocol: 'MV-DROP-1' as const,
              senderDeviceName: myName,
              sentAt: new Date().toISOString(),
              folders: [],
              items: [],
              blobs: {},
            };
        const reqEnv = encryptDropBundle(key, hello.sessionId, outBundle, true);

        this.onEvent('mv-drop:transfer-state', { phase: 'receiving', peerName });
        const replyEnv = await exchange.sendSync(reqEnv);
        const replyBundle = decryptDropBundle(key, replyEnv);
        const receivedCount =
          allowReceive && (replyBundle.items?.length || 0) > 0
            ? await this.mergeBundleIntoVault(replyBundle)
            : 0;
        if (replyBundle.trustedGrant) {
          await this.saveTrustedGrantFromHost(replyBundle.trustedGrant);
        }
        const safetyCode = computeSafetyCode(key, hello.sessionId);

        this.lastSyncSummary = {
          peerName,
          safetyCode,
          receivedItems: receivedCount,
          sentItems: outBundle.items.length,
          via: viaLabel,
          syncedAt: new Date().toISOString(),
        };
        this.onEvent('mv-drop:transfer-state', {
          phase: 'done',
          peerName,
          receivedItems: receivedCount,
          sentItems: outBundle.items.length,
        });
        this.onEvent('mv-drop:synced', {
          ...this.lastSyncSummary,
          manifest: this.vaultManager.getManifest(),
        });

        return {
          peerDeviceName: peerName,
          connectedVia: viaLabel,
          safetyCode,
          sentItems: outBundle.items.length,
          receivedItems: receivedCount,
          manifest: this.vaultManager.getManifest(),
        };
      } finally {
        key.fill(0);
      }
    };

    // Layer 1: Race saved LAN IPs
    const candidateIps = peer.lastIps || [];
    const port = peer.port || MV_DROP_DEFAULT_PORT;
    let reachableIp: string | null = null;
    if (candidateIps.length > 0) {
      try {
        reachableIp = await Promise.any(
          candidateIps.map(async (ip) => {
            const ac = new AbortController();
            const t = setTimeout(() => ac.abort(), 1300);
            try {
              const res = await fetch(`http://${ip}:${port}/mv-drop/ping`, { signal: ac.signal });
              if (!res.ok) throw new Error('not ok');
              return ip;
            } finally {
              clearTimeout(t);
            }
          })
        );
      } catch {
        reachableIp = null;
      }
    }

    if (reachableIp) {
      const base = `http://${reachableIp}:${port}`;
      return runTrustedFlow(`Trusted Wi-Fi (${reachableIp})`, {
        getHello: async () => (await fetch(`${base}/mv-drop/hello`)).json(),
        sendPair: async (body) =>
          (
            await fetch(`${base}/mv-drop/pair`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            })
          ).json(),
        sendSync: async (env) =>
          (
            await fetch(`${base}/mv-drop/sync`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(env),
            })
          ).json(),
      });
    }

    // Layer 2: Deterministic Trusted Blind Relay channel
    const base = this.normalizeRelayUrl(peer.relayUrl);
    const ch = deriveTrustedRelayChannel(peer.trustedKeyBase64);
    const reqId = crypto.randomBytes(8).toString('hex');
    const ac = new AbortController();
    await this.relayFetchText(`${base}/mv1-${ch}-knock`, 'POST', ac.signal, 18_000, { reqId });
    return runTrustedFlow('Trusted Relay (E2EE)', {
      getHello: async () =>
        JSON.parse(
          await this.relayFetchText(`${base}/mv1-${ch}-s1-hello-${reqId}`, 'GET', ac.signal, 25_000)
        ),
      sendPair: async (body) => {
        await this.relayFetchText(`${base}/mv1-${ch}-s2-pair-${reqId}`, 'POST', ac.signal, 25_000, body);
        return JSON.parse(
          await this.relayFetchText(`${base}/mv1-${ch}-s3-ack-${reqId}`, 'GET', ac.signal, 25_000)
        );
      },
      sendSync: async (env) => {
        await this.relayFetchText(`${base}/mv1-${ch}-s4-req-${reqId}`, 'POST', ac.signal, 90_000, env);
        return JSON.parse(
          await this.relayFetchText(`${base}/mv1-${ch}-s5-res-${reqId}`, 'GET', ac.signal, 90_000)
        );
      },
    });
  }

  public async stageItemsForPhonePull(
    itemIds: string[],
    folderIds: string[]
  ): Promise<{ itemCount: number; folderCount: number; totalBytes: number }> {
    const bundle = await this.buildBundleFromVault(itemIds, folderIds);
    this.stagedBundle = bundle;
    const totalBytes = Object.values(bundle.blobs).reduce(
      (acc, b64) => acc + Math.floor((b64.length * 3) / 4),
      0
    );
    return { itemCount: bundle.items.length, folderCount: bundle.folders.length, totalBytes };
  }

  public async sendItemsDirectlyToPeer(args: {
    host: string;
    port: number;
    pairingCode: string;
    itemIds: string[];
    folderIds: string[];
  }): Promise<{ safetyCode: string; itemCount: number; peerDeviceName: string }> {
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault first.');
    }
    const baseUrl = `http://${args.host.trim()}:${args.port}`;
    const helloRes = await fetch(`${baseUrl}/mv-drop/hello`);
    if (!helloRes.ok) throw new Error('Could not reach peer device. Check Wi-Fi / Hotspot / IP.');
    const hello = (await helloRes.json()) as {
      sessionId: string;
      deviceName: string;
      hostPubSpkiBase64: string;
      sessionSaltBase64: string;
    };

    const clientKeys = generateEphemeralEcdhKeyPair();
    const derivedKey = deriveDropSessionKey(
      clientKeys.privateKey,
      hello.hostPubSpkiBase64,
      args.pairingCode,
      hello.sessionSaltBase64
    );

    try {
      const clientProof = computePairProof(derivedKey, hello.sessionId, 'client');
      const pairRes = await fetch(`${baseUrl}/mv-drop/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientPubSpkiBase64: clientKeys.publicKeySpkiBase64,
          clientProofBase64: clientProof,
          clientDeviceName: os.hostname() || 'MV-PC',
        }),
      });
      const pairData = (await pairRes.json()) as {
        ok?: boolean;
        error?: string;
        hostProofBase64?: string;
        safetyCode?: string;
      };
      if (!pairRes.ok || !pairData.ok || !pairData.hostProofBase64) {
        throw new Error(pairData.error || 'Private Pairing Code rejected by phone');
      }
      if (!verifyPairProof(derivedKey, hello.sessionId, 'host', pairData.hostProofBase64)) {
        throw new Error('Peer device failed cryptographic authentication!');
      }

      const bundle = await this.buildBundleFromVault(args.itemIds, args.folderIds);
      const envelope = encryptDropBundle(derivedKey, hello.sessionId, bundle);

      const pushRes = await fetch(`${baseUrl}/mv-drop/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope),
      });
      if (!pushRes.ok) {
        const err = (await pushRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Encrypted transfer rejected');
      }

      return {
        safetyCode: computeSafetyCode(derivedKey, hello.sessionId),
        itemCount: bundle.items.length,
        peerDeviceName: hello.deviceName || 'MV Mobile',
      };
    } finally {
      derivedKey.fill(0);
    }
  }

  public async acceptIncomingOffer(
    offerId: string,
    targetFolderId: string | null
  ): Promise<{ importedItems: number; importedFolders: number }> {
    const stored = this.pendingOffers.get(offerId);
    if (!stored) throw new Error('Drop offer no longer available');
    if (!this.vaultManager.isUnlocked()) throw new Error('Vault is locked');

    const { bundle } = stored;
    const manifest = this.vaultManager.getManifest();
    const now = new Date().toISOString();

    const folderIdMap = new Map<string, string>();
    const newFolders: VaultFolder[] = [];
    for (const f of bundle.folders || []) {
      const nextId = `fld-${crypto.randomUUID().slice(0, 10)}`;
      folderIdMap.set(f.id, nextId);
      newFolders.push({
        ...f,
        id: nextId,
        parentId: f.parentId ? folderIdMap.get(f.parentId) ?? targetFolderId : targetFolderId,
        createdAt: f.createdAt || now,
        updatedAt: now,
        deletedAt: null,
      });
    }

    const newItems: VaultItem[] = [];
    for (const it of bundle.items || []) {
      const nextItem: VaultItem = {
        ...it,
        id: `itm-${crypto.randomUUID().slice(0, 12)}`,
        folderId: it.folderId ? folderIdMap.get(it.folderId) ?? targetFolderId : targetFolderId,
        updatedAt: now,
        deletedAt: null,
      };

      if (nextItem.kind === 'file' && nextItem.file && bundle.blobs[nextItem.file.blobId]) {
        const raw = Buffer.from(bundle.blobs[nextItem.file.blobId], 'base64');
        const saved = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.file = {
          ...nextItem.file,
          blobId: saved.blobId,
          size: saved.size,
          sha256: saved.sha256,
        };
      }

      if (
        nextItem.kind === 'person' &&
        nextItem.person?.avatarBlobId &&
        bundle.blobs[nextItem.person.avatarBlobId]
      ) {
        const raw = Buffer.from(bundle.blobs[nextItem.person.avatarBlobId], 'base64');
        const saved = await this.vaultManager.storeRawBufferAsBlob(raw);
        raw.fill(0);
        nextItem.person = { ...nextItem.person, avatarBlobId: saved.blobId };
      }

      newItems.push(nextItem);
    }

    manifest.folders.push(...newFolders);
    manifest.items.unshift(...newItems);
    await this.vaultManager.saveManifest(manifest);

    this.pendingOffers.delete(offerId);
    return { importedItems: newItems.length, importedFolders: newFolders.length };
  }

  public declineIncomingOffer(offerId: string): void {
    this.pendingOffers.delete(offerId);
  }

  /** Zero-knowledge UDP LAN Nearby PC Discovery responder (never exposes pairing code). */
  private startUdpDiscoveryResponder(deviceName: string): void {
    this.stopUdpDiscoveryResponder();
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.discoverySocket = sock;
      sock.on('error', () => {
        // Ignore bind conflicts cleanly
      });
      sock.on('message', (msg, rinfo) => {
        if (msg.toString('utf8').trim() !== 'MV-DISCOVER-V1') return;
        const reply = JSON.stringify({
          v: 2,
          d: deviceName,
          h: this.hostIp,
          ips: this.allLocalIps.slice(0, 6),
          p: this.port,
          bt: this.btActive ? this.btMac : null,
          btCh: this.btActive ? this.btChannel : null,
          s: this.sessionId,
        });
        const buf = Buffer.from(reply, 'utf8');
        sock.send(buf, 0, buf.length, rinfo.port, rinfo.address, () => {});
      });
      sock.bind(MV_DROP_DISCOVERY_PORT, '0.0.0.0');
    } catch {
      // Optional LAN discovery
    }
  }

  private stopUdpDiscoveryResponder(): void {
    if (this.discoverySocket) {
      try {
        this.discoverySocket.close();
      } catch {
        // Ignore close error
      }
      this.discoverySocket = null;
    }
  }

  public stopSession(): void {
    this.stopRelayLoop();
    this.relayChannelId = null;
    this.stopUdpDiscoveryResponder();
    this.stopBluetoothBridge();
    this.usbBridgeActive = false;
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // Ignore close error
      }
      this.server = null;
    }
    if (this.sessionKey) {
      this.sessionKey.fill(0);
      this.sessionKey = null;
    }
    this.keyPair = null;
    this.pairedPeer = null;
    this.activeTrustedPeerId = null;
    this.stagedBundle = null;
    this.pendingOffers.clear();
    this.peerInventoryMap.clear();
    this.qrSvgDataUrl = '';
  }

  private async buildBundleFromVault(
    itemIds: string[],
    folderIds: string[]
  ): Promise<MvDropPayloadBundle> {
    const manifest = this.vaultManager.getManifest();
    const folderIdSet = new Set(folderIds);

    let grew = true;
    while (grew) {
      grew = false;
      for (const f of manifest.folders) {
        if (!f.deletedAt && f.parentId && folderIdSet.has(f.parentId) && !folderIdSet.has(f.id)) {
          folderIdSet.add(f.id);
          grew = true;
        }
      }
    }

    const selectedFolders = manifest.folders.filter((f) => !f.deletedAt && folderIdSet.has(f.id));
    const itemIdSet = new Set(itemIds);
    const selectedItems = manifest.items.filter(
      (i) => !i.deletedAt && (itemIdSet.has(i.id) || (i.folderId && folderIdSet.has(i.folderId)))
    );

    const blobs: Record<string, string> = {};
    for (const it of selectedItems) {
      if (it.kind === 'file' && it.file?.blobId && !blobs[it.file.blobId]) {
        const buf = await this.vaultManager.readBlobBuffer(it.file.blobId);
        blobs[it.file.blobId] = buf.toString('base64');
        buf.fill(0);
      }
      if (
        it.kind === 'person' &&
        it.person?.avatarBlobId &&
        !blobs[it.person.avatarBlobId]
      ) {
        const buf = await this.vaultManager.readBlobBuffer(it.person.avatarBlobId);
        blobs[it.person.avatarBlobId] = buf.toString('base64');
        buf.fill(0);
      }
    }

    return {
      protocol: 'MV-DROP-1',
      senderDeviceName: os.hostname() || 'MV-PC',
      sentAt: new Date().toISOString(),
      folders: selectedFolders,
      items: selectedItems,
      blobs,
    };
  }
}
