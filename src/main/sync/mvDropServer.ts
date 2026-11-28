import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import QRCode from 'qrcode';
import {
  computePairProof,
  computeSafetyCode,
  decryptDropBundle,
  deriveDropSessionKey,
  encryptDropBundle,
  generateEphemeralEcdhKeyPair,
  generatePrivatePairingCode,
  type MvDropEncryptedEnvelope,
  type MvDropKeyPair,
  type MvDropPayloadBundle,
  verifyPairProof,
} from '../../shared/mvDropCrypto';
import type { VaultFolder, VaultItem } from '../../shared/types';
import type { VaultManager } from '../vault/vaultManager';

export interface MvDropSessionInfo {
  active: boolean;
  sessionId: string;
  deviceName: string;
  pairingCode: string;
  hostIp: string;
  allLocalIps: string[];
  port: number;
  qrSvgDataUrl: string;
  qrPayload: string;
  expiresAt: string;
  stagedItemCount: number;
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

function getLocalIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const preferred: string[] = [];
  const secondary: string[] = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (/vEthernet|VirtualBox|VMware|WSL|Loopback/i.test(name)) {
        secondary.push(addr.address);
      } else {
        preferred.push(addr.address);
      }
    }
  }
  const all = [...preferred, ...secondary];
  return all.length > 0 ? all : ['127.0.0.1'];
}

function readJsonBody(req: http.IncomingMessage, maxBytes = 150 * 1024 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Transfer exceeds 150 MB single-drop limit'));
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
  private sessionId = '';
  private pairingCode = '';
  private sessionSaltBase64 = '';
  private keyPair: MvDropKeyPair | null = null;
  private sessionKey: Buffer | null = null;
  private pairedPeer: { deviceName: string; safetyCode: string; pairedAt: string } | null = null;
  private failedAttempts = 0;
  private port = 0;
  private hostIp = '127.0.0.1';
  private allLocalIps: string[] = [];
  private qrSvgDataUrl = '';
  private qrPayload = '';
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
      hostIp: this.hostIp,
      allLocalIps: this.allLocalIps,
      port: this.port,
      qrSvgDataUrl: this.qrSvgDataUrl,
      qrPayload: this.qrPayload,
      expiresAt: this.expiresAt,
      stagedItemCount: this.stagedBundle?.items.length || 0,
      pairedPeer: this.pairedPeer,
    };
  }

  public listPendingOffers(): IncomingDropOffer[] {
    return Array.from(this.pendingOffers.values()).map((o) => o.meta);
  }

  public async startSession(): Promise<MvDropSessionInfo> {
    this.stopSession();
    if (!this.vaultManager.isUnlocked()) {
      throw new Error('Unlock your vault before starting MV Drop.');
    }

    this.sessionId = crypto.randomBytes(12).toString('hex');
    this.pairingCode = generatePrivatePairingCode();
    this.sessionSaltBase64 = crypto.randomBytes(16).toString('base64');
    this.keyPair = generateEphemeralEcdhKeyPair();
    this.sessionKey = null;
    this.pairedPeer = null;
    this.failedAttempts = 0;
    this.stagedBundle = null;

    const deviceName = os.hostname() || 'MV-PC';
    this.allLocalIps = getLocalIpv4Addresses();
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
        if (req.method === 'GET' && req.url === '/mv-drop/hello') {
          res.end(
            JSON.stringify({
              protocol: 'MV-DROP-1',
              sessionId: this.sessionId,
              deviceName,
              hostPubSpkiBase64: this.keyPair!.publicKeySpkiBase64,
              sessionSaltBase64: this.sessionSaltBase64,
              hasStagedPull: Boolean(this.stagedBundle),
              stagedItemCount: this.stagedBundle?.items.length || 0,
            })
          );
          return;
        }

        if (req.method === 'POST' && req.url === '/mv-drop/pair') {
          if (this.failedAttempts >= 5) {
            res.statusCode = 429;
            res.end(JSON.stringify({ error: 'Too many failed code attempts. Restart session.' }));
            return;
          }
          const body = await readJsonBody(req, 64 * 1024);
          const { clientPubSpkiBase64, clientProofBase64, clientDeviceName } = body || {};
          if (!clientPubSpkiBase64 || !clientProofBase64) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Missing ECDH handshake fields' }));
            return;
          }

          const derivedKey = deriveDropSessionKey(
            this.keyPair!.privateKey,
            clientPubSpkiBase64,
            this.pairingCode,
            this.sessionSaltBase64
          );

          const valid = verifyPairProof(derivedKey, this.sessionId, 'client', clientProofBase64);
          if (!valid) {
            derivedKey.fill(0);
            this.failedAttempts += 1;
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Invalid Private Pairing Code' }));
            return;
          }

          if (this.sessionKey) this.sessionKey.fill(0);
          this.sessionKey = derivedKey;
          const safetyCode = computeSafetyCode(derivedKey, this.sessionId);
          this.pairedPeer = {
            deviceName: String(clientDeviceName || 'MV Mobile').slice(0, 60),
            safetyCode,
            pairedAt: new Date().toISOString(),
          };
          this.onEvent('mv-drop:paired', this.pairedPeer);

          res.end(
            JSON.stringify({
              ok: true,
              hostProofBase64: computePairProof(derivedKey, this.sessionId, 'host'),
              safetyCode,
              hasStagedPull: Boolean(this.stagedBundle),
              stagedItemCount: this.stagedBundle?.items.length || 0,
            })
          );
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
          if (!this.stagedBundle) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'No items staged for transfer on PC' }));
            return;
          }
          const envelope = encryptDropBundle(this.sessionKey, this.sessionId, this.stagedBundle);
          res.end(JSON.stringify(envelope));
          this.onEvent('mv-drop:pulled', {
            peer: this.pairedPeer.deviceName,
            count: this.stagedBundle.items.length,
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

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '0.0.0.0', () => resolve());
    });

    const address = this.server.address();
    this.port = typeof address === 'object' && address ? address.port : 0;

    // QR carries endpoint discovery ONLY — Private Pairing Code stays out-of-band!
    this.qrPayload = JSON.stringify({
      v: 1,
      h: this.hostIp,
      ips: this.allLocalIps,
      p: this.port,
      s: this.sessionId,
      d: deviceName,
    });
    this.qrSvgDataUrl = await QRCode.toDataURL(this.qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 220,
      color: { dark: '#10e87a', light: '#07110d' },
    });

    const expDate = new Date(Date.now() + 10 * 60 * 1000);
    this.expiresAt = expDate.toISOString();
    this.expiryTimer = setTimeout(() => {
      this.stopSession();
      this.onEvent('mv-drop:expired');
    }, 10 * 60 * 1000);

    return this.getStatus()!;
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

  public stopSession(): void {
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
    this.stagedBundle = null;
    this.pendingOffers.clear();
  }

  private async buildBundleFromVault(
    itemIds: string[],
    folderIds: string[]
  ): Promise<MvDropPayloadBundle> {
    const manifest = this.vaultManager.getManifest();
    const folderIdSet = new Set(folderIds);

    // Include descendant folders automatically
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
