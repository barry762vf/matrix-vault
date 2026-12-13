import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VaultManager, checkSafeToRemovePath } from '../src/main/vault/vaultManager';
import { generateSecurePassword, generateTotp, scorePasswordStrength } from '../src/shared/totp';
import { hashFolderPin, hashFolderPinV1, verifyFolderPin } from '../src/shared/folderPin';
import { parsePasswordCsvToVaultItems } from '../src/shared/passwordCsv';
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
  shouldCompressDropBundle,
  verifyPairProof,
} from '../src/shared/mvDropCrypto';
import { migrateManifest } from '../src/shared/schema/migrations';
import { compareSemver, parseSha256Sums } from '../src/shared/updater';
import { applyBinaryPatch, createBinaryPatch, sha256File } from '../src/shared/binaryDelta';
import { encryptBufferToBlobFile, decryptBlobRange } from '../src/main/crypto/vaultCrypto';
import http from 'node:http';
import crypto from 'node:crypto';
import { MvDropServer } from '../src/main/sync/mvDropServer';
import { MvChatServer } from '../src/main/sync/mvChatServer';
import {
  advanceChatRatchet,
  computeChatSafetyFingerprint,
  decryptChatPacket,
  deriveChatRootKey,
  deriveInitialChainKey,
  encryptChatPacket,
  generateChatEcdhKeyPair,
} from '../src/shared/mvChatCrypto';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-vault-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('MV Zero-Knowledge Crypto, Vault Engine & Safe Move/Return', () => {
  it('encrypts vault so zero plaintext filenames, folder names, or secrets appear anywhere on disk', async () => {
    const root = await makeTempDir();
    const vaultDir = path.join(root, 'secret.mvault');
    const indexFile = path.join(root, 'index.json');
    const manager = new VaultManager(indexFile, 16384);

    const SECRET_FOLDER = 'TOP_SECRET_AGENT_DOSSIERS';
    const SECRET_FILE_NAME = 'classified_launch_codes.txt';
    const SECRET_CONTENT = 'SUPER_CONFIDENTIAL_PAYLOAD_9918273645';

    const created = await manager.createVault(vaultDir, 'OMEGA VAULT', 'MasterPass!2026', 'DecoyPass!2026');
    expect(created.role).toBe('primary');
    expect(created.hasDuressSlot).toBe(true);

    const sampleFile = path.join(root, SECRET_FILE_NAME);
    await fs.writeFile(sampleFile, SECRET_CONTENT, 'utf8');

    const manifest = manager.getManifest();
    manifest.folders.push({
      id: 'fld-secret',
      name: SECRET_FOLDER,
      parentId: null,
      icon: 'shield',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    manifest.items.push({
      id: 'itm-pwd-1',
      kind: 'password',
      folderId: 'fld-secret',
      title: 'Swiss Bank Login',
      tags: ['finance'],
      favorite: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      password: {
        service: 'Swiss Bank',
        username: 'neo_anderson',
        password: 'UltraSecretBankPassword!@#99',
        recoveryCodes: ['REC-1111-2222'],
        customFields: [],
      },
    });
    await manager.saveManifest(manifest);

    // Move + 3-pass shred original file
    const imported = await manager.importPaths([sampleFile], 'fld-secret', 'move-shred');
    expect(imported.importedItems).toHaveLength(1);
    expect(imported.shreddedCount).toBe(1);
    expect(imported.transactions).toHaveLength(1);
    expect(imported.transactions[0].action).toBe('MOVE_IN');

    // Original unencrypted file must be gone!
    await expect(fs.access(sampleFile)).rejects.toThrow();

    // Lock vault and scan EVERY single file on disk inside secret.mvault
    manager.lockVault();
    expect(manager.isUnlocked()).toBe(false);

    const scanDir = async (dir: string): Promise<string[]> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const results: string[] = [];
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) results.push(...(await scanDir(full)));
        else results.push(full);
      }
      return results;
    };

    const allDiskFiles = await scanDir(vaultDir);
    for (const f of allDiskFiles) {
      const raw = await fs.readFile(f);
      const asText = raw.toString('latin1');
      expect(asText).not.toContain(SECRET_FOLDER);
      expect(asText).not.toContain(SECRET_FILE_NAME);
      expect(asText).not.toContain(SECRET_CONTENT);
      expect(asText).not.toContain('UltraSecretBankPassword');
      expect(asText).not.toContain('Swiss Bank');
      expect(asText).not.toContain('OMEGA VAULT');
    }

    // Wrong password must fail
    await expect(manager.unlockVault(vaultDir, 'WrongPassword123')).rejects.toThrow(/ACCESS DENIED/);

    // Duress password must unlock an isolated decoy vault with zero primary items
    const duressRes = await manager.unlockVault(vaultDir, 'DecoyPass!2026');
    expect(duressRes.role).toBe('duress');
    expect(duressRes.manifest.items.some((i) => i.title === 'Swiss Bank Login')).toBe(false);
    expect(duressRes.manifest.folders.some((f) => f.name === SECRET_FOLDER)).toBe(false);

    // Primary password unlocks full real vault and decrypts file accurately in RAM
    const primaryRes = await manager.unlockVault(vaultDir, 'MasterPass!2026');
    expect(primaryRes.role).toBe('primary');
    const fileItem = primaryRes.manifest.items.find((i) => i.kind === 'file')!;
    const decryptedBuf = await manager.readBlobBuffer(fileItem.file!.blobId);
    expect(decryptedBuf.toString('utf8')).toBe(SECRET_CONTENT);

    // Integrity audit passes 100%
    const audit = await manager.runIntegrityAudit();
    expect(audit.corruptedBlobs).toHaveLength(0);
    expect(audit.missingBlobs).toHaveLength(0);
    expect(audit.verifiedBlobs).toBe(audit.totalReferencedBlobs);
  });

  it('safely moves a folder from PC into MV, logs the transaction, and returns it back to its exact original PC location', async () => {
    const root = await makeTempDir();
    const vaultDir = path.join(root, 'intake.mvault');
    const sourceFolder = path.join(root, 'MyCollegeNotes');
    await fs.mkdir(path.join(sourceFolder, 'Sub'), { recursive: true });
    const f1 = path.join(sourceFolder, 'lecture1.txt');
    const f2 = path.join(sourceFolder, 'Sub', 'sheet.csv');
    await fs.writeFile(f1, 'Lecture 1 secret notes', 'utf8');
    await fs.writeFile(f2, 'col1,col2\n1,2\n', 'utf8');

    const manager = new VaultManager(path.join(root, 'idx.json'), 16384);
    await manager.createVault(vaultDir, 'SAFE MOVE TEST', 'VaultPass#2026');

    // Safe Move entire folder from PC into MV
    const moved = await manager.importPaths([sourceFolder], null, 'move');
    expect(moved.importedItems).toHaveLength(2);
    expect(moved.removedOriginalsCount).toBe(2);
    expect(moved.transactions).toHaveLength(1);
    const txId = moved.transactions[0].id;

    // Originals should be cleanly removed after verification
    await expect(fs.access(f1)).rejects.toThrow();
    await expect(fs.access(f2)).rejects.toThrow();

    // Now click "Return to PC" from the Transaction Log!
    const returned = await manager.returnTransactionToOriginalPath(txId, false);
    expect(returned.restoredCount).toBe(2);
    expect(returned.errors).toHaveLength(0);

    // Verify exact contents restored at original paths
    expect(await fs.readFile(f1, 'utf8')).toBe('Lecture 1 secret notes');
    expect(await fs.readFile(f2, 'utf8')).toBe('col1,col2\n1,2\n');
  });

  it('blocks dangerous OS/system paths and active vault path from ever being removed', () => {
    expect(checkSafeToRemovePath('C:\\')).not.toBeNull();
    expect(checkSafeToRemovePath('C:\\Windows\\System32')).not.toBeNull();
    expect(checkSafeToRemovePath('C:\\Program Files')).not.toBeNull();
    expect(checkSafeToRemovePath(os.homedir())).not.toBeNull();
    expect(
      checkSafeToRemovePath('C:\\Users\\Test\\Vaults\\my.mvault\\blobs', 'C:\\Users\\Test\\Vaults\\my.mvault')
    ).not.toBeNull();
  });

  it('detects tampering on encrypted blob chunks and supports random-access byte ranges', async () => {
    const root = await makeTempDir();
    const blobPath = path.join(root, 'chunked.mvb');
    const mvk = crypto.randomBytes(32);
    const vaultId = 'vault-test-1';
    const blobId = 'blob-test-1';

    const payload = Buffer.from('0123456789ABCDEF'.repeat(250));
    await encryptBufferToBlobFile(payload, blobPath, mvk, vaultId, blobId, 1024);

    const slice = await decryptBlobRange(blobPath, mvk, vaultId, blobId, 900, 2200);
    expect(slice.data.equals(payload.subarray(900, 2201))).toBe(true);
    expect(slice.totalSize).toBe(payload.length);

    const tampered = await fs.readFile(blobPath);
    tampered[120] ^= 0x01;
    await fs.writeFile(blobPath, tampered);

    await expect(decryptBlobRange(blobPath, mvk, vaultId, blobId, 0, 500)).rejects.toThrow();
  });

  it('exports and restores portable 100% encrypted .mvbackup archives', async () => {
    const root = await makeTempDir();
    const vaultDir = path.join(root, 'orig.mvault');
    const restoreDir = path.join(root, 'restored.mvault');
    const backupZip = path.join(root, 'portable.mvbackup');
    const manager = new VaultManager(path.join(root, 'idx.json'), 16384);

    await manager.createVault(vaultDir, 'SYNC READY', 'SyncMaster#1');
    const manifest = manager.getManifest();
    manifest.items.push({
      id: 'note-1',
      kind: 'note',
      folderId: null,
      title: 'Android Sync Test',
      tags: ['sync'],
      favorite: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: { format: 'markdown', content: 'Portable encrypted knowledge!' },
    });
    await manager.saveManifest(manifest);

    const exported = await manager.exportEncryptedBackup(backupZip);
    expect(exported.blobCount).toBeGreaterThanOrEqual(1);
    manager.lockVault();

    await manager.importEncryptedBackup(backupZip, restoreDir);
    const unlocked = await manager.unlockVault(restoreDir, 'SyncMaster#1');
    expect(unlocked.manifest.items.find((i) => i.id === 'note-1')?.note?.content).toBe(
      'Portable encrypted knowledge!'
    );
  });

  it('generates RFC 6238 TOTP codes, secure passwords, and migrates manifests safely', () => {
    const totp = generateTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000, 30, 6);
    expect(totp?.code).toBe('287082');

    const pwd = generateSecurePassword({
      length: 24,
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
    });
    expect(pwd).toHaveLength(24);
    expect(scorePasswordStrength(pwd).score).toBeGreaterThanOrEqual(90);
    expect(scorePasswordStrength('password').label).toBe('CRITICAL');

    const migrated = migrateManifest({ name: 'Legacy Vault' });
    expect(migrated.schemaVersion).toBe(3);
    expect(Array.isArray(migrated.transactions)).toBe(true);
    expect(Array.isArray(migrated.recentItemIds)).toBe(true);
    expect(migrated.settings.screenShieldEnabled).toBe(true);
    expect(migrated.settings.activeThemeId).toBe('phosphor-green');
  });

  it('supports in-vault binary blob updates (e.g. saving edited Excel sheets encrypted in place)', async () => {
    const root = await makeTempDir();
    const vaultDir = path.join(root, 'excel.mvault');
    const srcCsv = path.join(root, 'budget.csv');
    await fs.writeFile(srcCsv, 'Item,Cost\nServer,100\n', 'utf8');

    const manager = new VaultManager(path.join(root, 'idx.json'), 16384);
    await manager.createVault(vaultDir, 'EDIT TEST', 'EditPass!2026');
    const imp = await manager.importPaths([srcCsv], null, 'copy');
    const itemId = imp.importedItems[0].id;

    const updatedBytes = new TextEncoder().encode('Item,Cost\nServer,100\nGPU,500\n');
    const updatedItem = await manager.updateFileBlobBytes(itemId, updatedBytes);
    expect(updatedItem.file?.size).toBe(updatedBytes.length);

    const decrypted = await manager.readBlobBuffer(updatedItem.file!.blobId);
    expect(decrypted.toString('utf8')).toBe('Item,Cost\nServer,100\nGPU,500\n');

    const audit = await manager.runIntegrityAudit();
    expect(audit.corruptedBlobs).toHaveLength(0);
    expect(audit.verifiedBlobs).toBe(audit.totalReferencedBlobs);
  });

  it('hashes and verifies per-folder PIN locks with domain-separated SHA-256', async () => {
    const h1 = await hashFolderPin('fld-secret-1', '7391');
    const h2 = await hashFolderPin('fld-secret-2', '7391');
    expect(h1).not.toBe(h2); // Domain-separated by folderId
    expect(await verifyFolderPin('fld-secret-1', '7391', h1)).toBe(true);
    expect(await verifyFolderPin('fld-secret-1', '0000', h1)).toBe(false);
    expect(await verifyFolderPin('fld-secret-2', '7391', h1)).toBe(false);
  });

  it('establishes mutually authenticated ECDH P-256 + Private Code MV Drop tunnel and rejects wrong codes or tampering', () => {
    const hostKeys = generateEphemeralEcdhKeyPair();
    const phoneKeys = generateEphemeralEcdhKeyPair();
    const pairingCode = generatePrivatePairingCode();
    const salt = crypto.randomBytes(16).toString('base64');
    const sessionId = 'drop-session-test-01';

    const hostKey = deriveDropSessionKey(
      hostKeys.privateKey,
      phoneKeys.publicKeySpkiBase64,
      pairingCode,
      salt
    );
    const phoneKey = deriveDropSessionKey(
      phoneKeys.privateKey,
      hostKeys.publicKeySpkiBase64,
      pairingCode,
      salt
    );
    const wrongCodeKey = deriveDropSessionKey(
      phoneKeys.privateKey,
      hostKeys.publicKeySpkiBase64,
      'WRONG-9999',
      salt
    );

    expect(hostKey.equals(phoneKey)).toBe(true);
    expect(hostKey.equals(wrongCodeKey)).toBe(false);
    expect(computeSafetyCode(hostKey, sessionId)).toBe(computeSafetyCode(phoneKey, sessionId));

    const phoneProof = computePairProof(phoneKey, sessionId, 'client');
    expect(verifyPairProof(hostKey, sessionId, 'client', phoneProof)).toBe(true);
    expect(verifyPairProof(wrongCodeKey, sessionId, 'client', phoneProof)).toBe(false);

    const envelope = encryptDropBundle(phoneKey, sessionId, {
      protocol: 'MV-DROP-1',
      senderDeviceName: 'Pixel-MV',
      sentAt: new Date().toISOString(),
      folders: [],
      items: [
        {
          id: 'itm-sync-1',
          kind: 'password',
          folderId: null,
          title: 'Phone Synced Login',
          tags: ['mobile'],
          favorite: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          password: {
            service: 'Proton',
            username: 'neo',
            password: 'EncryptedOverMvDrop!2026',
            recoveryCodes: [],
            customFields: [],
          },
        },
      ],
      blobs: {},
    });

    const decrypted = decryptDropBundle(hostKey, envelope);
    expect(decrypted.items[0].password?.password).toBe('EncryptedOverMvDrop!2026');
    expect(() => decryptDropBundle(wrongCodeKey, envelope)).toThrow();
  });

  it('compares GitHub Release semver tags and parses SHA256SUMS accurately', () => {
    expect(compareSemver('v1.1.0', '1.0.0')).toBe(1);
    expect(compareSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('v1.0.0', '1.2.0')).toBe(-1);

    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const parsed = parseSha256Sums(`${hashA}  MV-Setup-1.1.0.exe\n${hashB} *MV-Mobile-1.1.0.apk\n`);
    expect(parsed['MV-Setup-1.1.0.exe']).toBe(hashA);
    expect(parsed['MV-Mobile-1.1.0.apk']).toBe(hashB);
  });

  it('encrypts and decrypts air-gapped .mvdrop transfer files and rejects wrong codes', () => {
    const code = 'K9W4-M2P7';
    const fileData = encryptOfflineDropFile(code, {
      protocol: 'MV-DROP-1',
      senderDeviceName: 'MV-PC',
      sentAt: new Date().toISOString(),
      folders: [],
      items: [
        {
          id: 'itm-note-drop',
          kind: 'note',
          folderId: null,
          title: 'Secret Field Note',
          tags: ['offline'],
          favorite: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          note: {
            content: '- [ ] Verify Air-Gap',
            format: 'markdown',
          },
        },
      ],
      blobs: {},
    });

    expect(fileData.protocol).toBe('MV-DROP-FILE-1');
    const unlocked = decryptOfflineDropFile('k9w4 m2p7', fileData);
    expect(unlocked.items[0].note?.content).toBe('- [ ] Verify Air-Gap');
    expect(() => decryptOfflineDropFile('XXXX-9999', fileData)).toThrow();
  });

  it('creates compact MVPTCH01 binary delta patches, reconstructs bit-for-bit, and rejects wrong base/tampering', async () => {
    const dir = await makeTempDir();
    // Simulate a 2 MB multi-entry archive where only a 4 KB header changed and a 1.5 MB payload shifted!
    const fakeHeader1 = crypto.randomBytes(4096);
    const unchangedPayload = crypto.randomBytes(1_500_000);
    const tail = crypto.randomBytes(64_000);

    const zipMagic = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0x61, 0x62, 0x63, 0x64]);
    const oldBuf = Buffer.concat([fakeHeader1, zipMagic, unchangedPayload, tail]);
    const fakeHeader2 = crypto.randomBytes(8192); // shifted offset by +4096 bytes!
    const newBuf = Buffer.concat([fakeHeader2, zipMagic, unchangedPayload, tail]);

    const patch = createBinaryPatch(oldBuf, newBuf);
    // Patch must be dramatically smaller than the 1.5 MB target!
    expect(patch.length).toBeLessThan(30_000);

    const oldPath = path.join(dir, 'old.bin');
    const outPath = path.join(dir, 'reconstructed.bin');
    const expectedSha = crypto.createHash('sha256').update(newBuf).digest('hex');
    await fs.writeFile(oldPath, oldBuf);

    const res = await applyBinaryPatch(oldPath, patch, outPath, expectedSha);
    expect(res.sha256).toBe(expectedSha);
    expect(await sha256File(outPath)).toBe(expectedSha);

    // Wrong base file must throw cleanly
    const wrongBase = path.join(dir, 'wrong.bin');
    await fs.writeFile(wrongBase, crypto.randomBytes(1024));
    await expect(applyBinaryPatch(wrongBase, patch, outPath, expectedSha)).rejects.toThrow();
  });

  it('syncs bidirectionally over MV-RELAY-1 Blind Relay with zero plaintext exposure and rejects wrong Private Codes', async () => {
    // 1. Minimal in-memory Piping Server (matches GET + POST by path in RAM, captures wire traffic)
    type PendingPipe = {
      getRes?: http.ServerResponse;
      postBody?: Buffer;
      postRes?: http.ServerResponse;
    };
    const pipes = new Map<string, PendingPipe>();
    const capturedWirePayloads: string[] = [];

    const relayServer = http.createServer((req, res) => {
      const key = req.url || '/';
      let entry = pipes.get(key);
      if (!entry) {
        entry = {};
        pipes.set(key, entry);
      }

      if (req.method === 'GET') {
        if (entry.postBody && entry.postRes) {
          const body = entry.postBody;
          const postRes = entry.postRes;
          pipes.delete(key);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(body);
          postRes.writeHead(200, { 'Content-Type': 'text/plain' });
          postRes.end('OK');
        } else {
          entry.getRes = res;
          req.on('close', () => {
            if (pipes.get(key)?.getRes === res) pipes.delete(key);
          });
        }
        return;
      }

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const body = Buffer.concat(chunks);
          capturedWirePayloads.push(body.toString('utf8'));
          if (entry!.getRes) {
            const getRes = entry!.getRes;
            pipes.delete(key);
            getRes.writeHead(200, { 'Content-Type': 'application/json' });
            getRes.end(body);
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('OK');
          } else {
            entry!.postBody = body;
            entry!.postRes = res;
          }
        });
        return;
      }

      res.statusCode = 405;
      res.end();
    });

    await new Promise<void>((resolve) => relayServer.listen(0, '127.0.0.1', () => resolve()));
    const relayPort = (relayServer.address() as { port: number }).port;
    const relayUrl = `http://127.0.0.1:${relayPort}`;

    const root = await makeTempDir();
    const vaultDir = path.join(root, 'relay.mvault');
    const manager = new VaultManager(path.join(root, 'idx.json'), 16384);
    await manager.createVault(vaultDir, 'RELAY TEST', 'RelayMaster!2026');

    const manifest = manager.getManifest();
    manifest.items.push({
      id: 'itm-pc-secret-1',
      kind: 'note',
      folderId: null,
      title: 'PC_TopSecret_Plan',
      tags: ['pc'],
      favorite: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: { format: 'markdown', content: 'PC_Classified_Payload_777' },
    });
    await manager.saveManifest(manifest);

    const dropServer = new MvDropServer(manager, () => {});
    try {
      const session = await dropServer.startSession({
        includeCodeInQr: true,
        relayEnabled: true,
        relayUrl,
      });

      const qr = JSON.parse(session.qrPayload) as { r?: string; ru?: string; c?: string };
      expect(qr.r).toMatch(/^[a-f0-9]{32}$/);
      expect(qr.ru).toBe(relayUrl);
      expect(qr.c).toBe(session.pairingCode);

      const ch = qr.r!;

      // A. Wrong Private Code must be rejected cleanly at Step 3, keeping relay loop alive
      const badReqId = crypto.randomBytes(8).toString('hex');
      await fetch(`${relayUrl}/mv1-${ch}-knock`, {
        method: 'POST',
        body: JSON.stringify({ reqId: badReqId }),
      });
      const badHello = (await (await fetch(`${relayUrl}/mv1-${ch}-s1-hello-${badReqId}`)).json()) as {
        sessionId: string;
        hostPubSpkiBase64: string;
        sessionSaltBase64: string;
      };
      const badKp = generateEphemeralEcdhKeyPair();
      const badKey = deriveDropSessionKey(
        badKp.privateKey,
        badHello.hostPubSpkiBase64,
        'WRONG-CODE',
        badHello.sessionSaltBase64
      );
      await fetch(`${relayUrl}/mv1-${ch}-s2-pair-${badReqId}`, {
        method: 'POST',
        body: JSON.stringify({
          clientPubSpkiBase64: badKp.publicKeySpkiBase64,
          clientProofBase64: computePairProof(badKey, badHello.sessionId, 'client'),
          clientDeviceName: 'AttackerPhone',
        }),
      });
      const badAck = (await (await fetch(`${relayUrl}/mv1-${ch}-s3-ack-${badReqId}`)).json()) as {
        ok: boolean;
        error?: string;
      };
      expect(badAck.ok).toBe(false);
      expect(badAck.error).toContain('Invalid Private Pairing Code');

      // B. Valid Phone Bidirectional Sync over Blind Relay (Steps 0 -> 5)
      const reqId = crypto.randomBytes(8).toString('hex');
      await fetch(`${relayUrl}/mv1-${ch}-knock`, {
        method: 'POST',
        body: JSON.stringify({ reqId }),
      });
      const hello = (await (await fetch(`${relayUrl}/mv1-${ch}-s1-hello-${reqId}`)).json()) as {
        sessionId: string;
        hostPubSpkiBase64: string;
        sessionSaltBase64: string;
      };
      const phoneKp = generateEphemeralEcdhKeyPair();
      const phoneKey = deriveDropSessionKey(
        phoneKp.privateKey,
        hello.hostPubSpkiBase64,
        session.pairingCode,
        hello.sessionSaltBase64
      );
      await fetch(`${relayUrl}/mv1-${ch}-s2-pair-${reqId}`, {
        method: 'POST',
        body: JSON.stringify({
          clientPubSpkiBase64: phoneKp.publicKeySpkiBase64,
          clientProofBase64: computePairProof(phoneKey, hello.sessionId, 'client'),
          clientDeviceName: 'HONOR Magic V3',
        }),
      });
      const ack = (await (await fetch(`${relayUrl}/mv1-${ch}-s3-ack-${reqId}`)).json()) as {
        ok: boolean;
        hostProofBase64: string;
      };
      expect(ack.ok).toBe(true);
      expect(verifyPairProof(phoneKey, hello.sessionId, 'host', ack.hostProofBase64)).toBe(true);

      const phoneEnvelope = encryptDropBundle(phoneKey, hello.sessionId, {
        protocol: 'MV-DROP-1',
        senderDeviceName: 'HONOR Magic V3',
        sentAt: new Date().toISOString(),
        folders: [],
        items: [
          {
            id: 'itm-phone-secret-1',
            kind: 'password',
            folderId: null,
            title: 'Phone_Bank_Vault_2026',
            tags: ['mobile'],
            favorite: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            password: {
              service: 'Bank',
              username: 'alice',
              password: 'PhoneSuperSecret#99',
              recoveryCodes: [],
              customFields: [],
            },
          },
        ],
        blobs: {},
      });
      await fetch(`${relayUrl}/mv1-${ch}-s4-req-${reqId}`, {
        method: 'POST',
        body: JSON.stringify(phoneEnvelope),
      });

      const pcReplyEnvelope = await (await fetch(`${relayUrl}/mv1-${ch}-s5-res-${reqId}`)).json();
      const pcReply = decryptDropBundle(phoneKey, pcReplyEnvelope);

      // Verify true bidirectional sync!
      expect(pcReply.items.some((i) => i.title === 'PC_TopSecret_Plan')).toBe(true);
      expect(manager.getManifest().items.some((i) => i.title === 'Phone_Bank_Vault_2026')).toBe(true);

      // Zero-Knowledge Proof: Relay saw ZERO plaintext vault secrets or Private Pairing Code!
      const allWireText = capturedWirePayloads.join('\n');
      expect(allWireText).not.toContain('PC_TopSecret_Plan');
      expect(allWireText).not.toContain('PC_Classified_Payload_777');
      expect(allWireText).not.toContain('Phone_Bank_Vault_2026');
      expect(allWireText).not.toContain('PhoneSuperSecret#99');
      expect(allWireText).not.toContain(session.pairingCode);
    } finally {
      dropServer.stopSession();
      relayServer.close();
    }
  });

  it('compresses envelopes with gzip before AES-256-GCM, respects syncDirection, and skips unchanged items via Smart Diff in PC-to-PC sync', async () => {
    // 1. GZIP compression savings + backwards compatibility check
    const key = crypto.randomBytes(32);
    const bigNote = 'Matrix Vault Secret Knowledge Line 0123456789\n'.repeat(300);
    const compressedEnv = encryptDropBundle(
      key,
      'sid-gzip-1',
      {
        protocol: 'MV-DROP-1',
        senderDeviceName: 'PC-A',
        sentAt: new Date().toISOString(),
        folders: [],
        items: [
          {
            id: 'itm-big-note',
            kind: 'note',
            folderId: null,
            title: 'Long Note',
            tags: [],
            favorite: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            note: { format: 'markdown', content: bigNote },
          },
        ],
        blobs: {},
      },
      true
    );
    expect(compressedEnv.cmp).toBe('gzip');
    expect(Buffer.from(compressedEnv.ciphertextBase64, 'base64').length).toBeLessThan(
      bigNote.length * 0.25
    );
    const decoded = decryptDropBundle(key, compressedEnv);
    expect(decoded.items[0].note?.content).toBe(bigNote);

    const token = encodeMvSyncToken('{"v":2,"h":"127.0.0.1","p":45821}');
    expect(token.startsWith('MV1:')).toBe(true);
    expect(decodeMvSyncToken(token)).toBe('{"v":2,"h":"127.0.0.1","p":45821}');

    // 2. End-to-End PC-A <-> PC-B sync via MV1 Sync Token with direction enforcement + Smart Diff!
    const rootA = await makeTempDir();
    const rootB = await makeTempDir();
    const mgrA = new VaultManager(path.join(rootA, 'idx.json'), 16384);
    const mgrB = new VaultManager(path.join(rootB, 'idx.json'), 16384);
    await mgrA.createVault(path.join(rootA, 'a.mvault'), 'PC-A', 'PassA!2026');
    await mgrB.createVault(path.join(rootB, 'b.mvault'), 'PC-B', 'PassB!2026');

    const mA = mgrA.getManifest();
    mA.items.push({
      id: 'itm-only-a',
      kind: 'note',
      folderId: null,
      title: 'PC-A Exclusive',
      tags: [],
      favorite: false,
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
      note: { format: 'markdown', content: 'From PC A' },
    });
    await mgrA.saveManifest(mA);

    const mB = mgrB.getManifest();
    mB.items.push({
      id: 'itm-only-b',
      kind: 'note',
      folderId: null,
      title: 'PC-B Exclusive',
      tags: [],
      favorite: false,
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
      note: { format: 'markdown', content: 'From PC B' },
    });
    await mgrB.saveManifest(mB);

    const hostA = new MvDropServer(mgrA, () => {});
    const clientB = new MvDropServer(mgrB, () => {});
    try {
      // First sync: PC-A sets receive-only -> PC-A gets PC-B's item, PC-B receives NOTHING from PC-A!
      const sessionA = await hostA.startSession({
        includeCodeInQr: true,
        syncDirection: 'receive-only',
        relayEnabled: false,
      });

      const res1 = await clientB.syncWithPeer({
        tokenOrQr: sessionA.syncToken,
        direction: 'both',
      });
      expect(res1.sentItems).toBe(1);
      expect(res1.receivedItems).toBe(0);
      expect(mgrA.getManifest().items.some((i) => i.id === 'itm-only-b')).toBe(true);
      expect(mgrB.getManifest().items.some((i) => i.id === 'itm-only-a')).toBe(false);

      // Second sync: PC-A switches to 'both' -> Smart Diff sees PC-A already has 'itm-only-b',
      // so PC-B sends 0 items and receives ONLY 'itm-only-a'!
      await hostA.setQrOptions({ syncDirection: 'both' });
      const res2 = await clientB.syncWithPeer({
        tokenOrQr: hostA.getStatus()!.syncToken,
        direction: 'both',
      });
      expect(res2.sentItems).toBe(0);
      expect(res2.receivedItems).toBe(1);
      expect(mgrB.getManifest().items.some((i) => i.id === 'itm-only-a')).toBe(true);
    } finally {
      hostA.stopSession();
      clientB.stopSession();
    }
  });

  it('skips wasted GZIP on pre-compressed media blobs > 1 MB and derives deterministic trusted relay channels', () => {
    const mediaBlob = crypto.randomBytes(1200 * 1024).toString('base64');
    const mediaBundle = {
      protocol: 'MV-DROP-1' as const,
      senderDeviceName: 'PC-A',
      sentAt: new Date().toISOString(),
      folders: [],
      items: [
        {
          id: 'itm-video-1',
          kind: 'file' as const,
          folderId: null,
          title: 'clip.mp4',
          tags: [],
          favorite: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          file: {
            blobId: 'blob-vid-1',
            originalName: 'clip.mp4',
            extension: 'mp4',
            mimeType: 'video/mp4',
            size: 1200 * 1024,
            sha256: 'abc',
          },
        },
      ],
      blobs: { 'blob-vid-1': mediaBlob },
    };
    expect(shouldCompressDropBundle(mediaBundle)).toBe(false);

    const key = crypto.randomBytes(32);
    const env = encryptDropBundle(key, 'sid-media-1', mediaBundle, true);
    expect(env.cmp).toBe('none');
    const dec = decryptDropBundle(key, env);
    expect(dec.items[0].title).toBe('clip.mp4');

    const ch1 = deriveTrustedRelayChannel('test-trusted-key-base64==');
    const ch2 = deriveTrustedRelayChannel('test-trusted-key-base64==');
    expect(ch1).toMatch(/^[a-f0-9]{32}$/);
    expect(ch1).toBe(ch2);
  });

  it('exchanges encrypted TrustedSyncPeer grants and supports 1-tap re-sync without QR code until forgotten', async () => {
    const rootHost = await makeTempDir();
    const rootClient = await makeTempDir();
    const mgrHost = new VaultManager(path.join(rootHost, 'idx.json'), 16384);
    const mgrClient = new VaultManager(path.join(rootClient, 'idx.json'), 16384);
    await mgrHost.createVault(path.join(rootHost, 'host.mvault'), 'HOST-PC', 'HostPass!2026');
    await mgrClient.createVault(path.join(rootClient, 'client.mvault'), 'CLIENT-PC', 'ClientPass!2026');

    const host = new MvDropServer(mgrHost, () => {});
    const client = new MvDropServer(mgrClient, () => {});

    try {
      // 1. Initial QR/Token sync establishes encrypted TrustedSyncPeer grant on both sides
      const s1 = await host.startSession({ includeCodeInQr: true, relayEnabled: false });
      await client.syncWithPeer({ tokenOrQr: s1.syncToken, direction: 'both' });

      const clientPeers = mgrClient.getManifest().settings.trustedPeers || [];
      const hostPeers = mgrHost.getManifest().settings.trustedPeers || [];
      expect(clientPeers.length).toBe(1);
      expect(hostPeers.length).toBe(1);
      const savedPeerId = clientPeers[0].peerId;

      // Add a new item on Host and restart Host with a brand-new session & pairing code!
      const hm = mgrHost.getManifest();
      hm.items.push({
        id: 'itm-after-trust-1',
        kind: 'note',
        folderId: null,
        title: 'Synced Via 1-Tap Trust',
        tags: [],
        favorite: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        note: { format: 'markdown', content: 'Zero QR scan required!' },
      });
      await mgrHost.saveManifest(hm);

      const s2 = await host.startSession({ includeCodeInQr: true, relayEnabled: false });
      expect(s2.pairingCode).not.toBe(s1.pairingCode);

      // Update saved peer port/IP to match ephemeral test port on loopback
      const cm = mgrClient.getManifest();
      cm.settings.trustedPeers = (cm.settings.trustedPeers || []).map((p) =>
        p.peerId === savedPeerId ? { ...p, lastIps: ['127.0.0.1'], port: s2.port } : p
      );
      await mgrClient.saveManifest(cm);

      // 2. 1-Tap Trusted Re-Sync succeeds WITHOUT knowing s2.pairingCode!
      const trustedRes = await client.syncWithTrustedPeer({
        peerId: savedPeerId,
        direction: 'both',
      });
      expect(trustedRes.receivedItems).toBe(1);
      expect(mgrClient.getManifest().items.some((i) => i.id === 'itm-after-trust-1')).toBe(true);

      // 3. After Host forgets the trusted device, further 1-tap attempts MUST be rejected!
      await host.forgetTrustedPeer(savedPeerId);
      await expect(
        client.syncWithTrustedPeer({ peerId: savedPeerId, direction: 'both' })
      ).rejects.toThrow(/no longer trusted/i);
    } finally {
      host.stopSession();
      client.stopSession();
    }
  });

  it('runs end-to-end offline MV Secret Chat (ECDH P-256 + Forward-Secret Ratchet + Vault QuickShare + Mutual Burn)', async () => {
    // 1. Unit-verify forward-secret chain ratchet + AES-256-GCM tamper rejection
    const kpA = generateChatEcdhKeyPair();
    const kpB = generateChatEcdhKeyPair();
    const salt = crypto.randomBytes(16).toString('base64');
    const cid = 'chat-crypto-test';
    const rootA = deriveChatRootKey(kpA.privateKey, kpB.publicKeySpkiBase64, salt, cid);
    const rootB = deriveChatRootKey(kpB.privateKey, kpA.publicKeySpkiBase64, salt, cid);
    expect(rootA.equals(rootB)).toBe(true);
    expect(computeChatSafetyFingerprint(rootA, cid)).toEqual(computeChatSafetyFingerprint(rootB, cid));

    const sendChain = deriveInitialChainKey(rootA, 'alice');
    const recvChain = deriveInitialChainKey(rootB, 'alice');
    const s0 = advanceChatRatchet(sendChain, 0);
    // Verify old chain key was zeroed in RAM
    expect(sendChain.every((b) => b === 0)).toBe(true);
    const pkt0 = encryptChatPacket(s0.msgKey, cid, 'alice', 0, {
      msgId: 'm0',
      kind: 'text',
      text: 'Zero-cloud secret',
      sentAt: new Date().toISOString(),
    });
    const r0 = advanceChatRatchet(recvChain, 0);
    expect(decryptChatPacket(r0.msgKey, pkt0).text).toBe('Zero-cloud secret');

    // Tampering with seq/AAD must fail decryption
    const s1 = advanceChatRatchet(s0.nextChainKey, 1);
    const pkt1 = encryptChatPacket(s1.msgKey, cid, 'alice', 1, {
      msgId: 'm1',
      kind: 'text',
      text: 'Tamper check',
      sentAt: new Date().toISOString(),
    });
    const r1 = advanceChatRatchet(r0.nextChainKey, 1);
    expect(() => decryptChatPacket(r1.msgKey, { ...pkt1, seq: 99 })).toThrow();

    // 2. Full end-to-end PC <-> PC MvChatServer handshake, messaging, Vault QuickShare & Mutual Burn
    const rootDirA = await makeTempDir();
    const rootDirB = await makeTempDir();
    const mgrA = new VaultManager(path.join(rootDirA, 'idx.json'), 16384);
    const mgrB = new VaultManager(path.join(rootDirB, 'idx.json'), 16384);
    await mgrA.createVault(path.join(rootDirA, 'a.mvault'), 'ALICE', 'AlicePass!2026');
    await mgrB.createVault(path.join(rootDirB, 'b.mvault'), 'BOB', 'BobPass!2026');

    const mA = mgrA.getManifest();
    mA.items.push({
      id: 'itm-iqd-chat-1',
      kind: 'finance',
      folderId: null,
      title: 'Omar — Dinner Split',
      tags: ['iqd'],
      favorite: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      finance: {
        entryType: 'owed-to-me',
        counterparty: 'Omar',
        amount: 25000,
        currency: 'IQD',
        settled: false,
      },
    });
    await mgrA.saveManifest(mA);

    const chatA = new MvChatServer(mgrA, () => {});
    const chatB = new MvChatServer(mgrB, () => {});
    try {
      const stateA = await chatA.start();
      const stateB = await chatB.start();
      await chatA.updateProfile({ displayName: 'Alice', handle: '@alice' });
      await chatB.updateProfile({ displayName: 'Bob', handle: '@bob' });

      // Direct loopback discovery (works even in isolated test environments)
      const discoveredB = await chatA.discoverManualIp('127.0.0.1', stateB.port);
      expect(discoveredB.displayName).toBe('Bob');

      // Invite & Accept
      const pending = await chatA.startChatWithPeer(discoveredB.profileId);
      expect(pending.status).toBe('pending-outgoing');
      const incoming = chatB.getState().sessions.find((s) => s.chatId === pending.chatId);
      expect(incoming?.status).toBe('pending-incoming');

      const acceptedB = await chatB.acceptIncomingChat(pending.chatId);
      const activeA = chatA.getState().sessions.find((s) => s.chatId === pending.chatId)!;
      expect(acceptedB.status).toBe('active');
      expect(activeA.status).toBe('active');
      expect(activeA.safetyCode).toBe(acceptedB.safetyCode);
      expect(activeA.identiconHex).toBe(acceptedB.identiconHex);

      // Bidirectional ratcheted messages
      await chatA.sendTextMessage(pending.chatId, 'Hello Bob offline!', 60);
      await chatB.sendTextMessage(pending.chatId, 'Received Alice — verified!');
      const msgsA = chatA.getState().sessions[0].messages;
      const msgsB = chatB.getState().sessions[0].messages;
      expect(msgsB.some((m) => m.text === 'Hello Bob offline!' && m.expiresAtMs)).toBe(true);
      expect(msgsA.some((m) => m.text === 'Received Alice — verified!')).toBe(true);

      // Encrypted Vault QuickShare inside Secret Chat -> 1-tap Save to Vault
      await chatA.sendVaultItems(pending.chatId, ['itm-iqd-chat-1']);
      const shareMsg = chatB
        .getState()
        .sessions[0].messages.find((m) => m.kind === 'vault-share');
      expect(shareMsg?.vaultShareMeta?.itemCount).toBe(1);
      const saved = await chatB.saveSharedItemsToVault(pending.chatId, shareMsg!.msgId);
      expect(saved.savedCount).toBe(1);
      expect(mgrB.getManifest().items.some((i) => i.title === 'Omar — Dinner Split')).toBe(true);

      // Mutual Burn destroys the session on BOTH PCs immediately
      await chatA.burnChat(pending.chatId);
      expect(chatA.getState().sessions).toHaveLength(0);
      expect(chatB.getState().sessions).toHaveLength(0);
      expect(stateA.port).toBeGreaterThan(0);

      // 3. Regression test: Concurrent rapid sends + forged packet does NOT corrupt ratchet + Decline clears sender
      const pending2 = await chatA.startChatWithPeer(discoveredB.profileId);
      await chatB.acceptIncomingChat(pending2.chatId);

      // Send 3 messages concurrently (must serialize via per-session sendQueue without 409)
      await Promise.all([
        chatA.sendTextMessage(pending2.chatId, 'Rapid #1'),
        chatA.sendTextMessage(pending2.chatId, 'Rapid #2'),
        chatA.sendTextMessage(pending2.chatId, 'Rapid #3'),
      ]);
      const textsB = chatB.getState().sessions[0].messages.map((m) => m.text);
      expect(textsB).toEqual(['Rapid #1', 'Rapid #2', 'Rapid #3']);

      // Send a tampered/forged packet to B (seq=3) -> must be rejected AND NOT corrupt B's recvChainKey!
      const forgedRes = await fetch(`http://127.0.0.1:${stateB.port}/mv-chat/msg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol: 'MV-CHAT-1',
          chatId: pending2.chatId,
          senderId: chatA.getState().profile!.profileId,
          seq: 3,
          nonceBase64: crypto.randomBytes(12).toString('base64'),
          tagBase64: crypto.randomBytes(16).toString('base64'),
          ciphertextBase64: Buffer.from('corrupt').toString('base64'),
        }),
      });
      expect(forgedRes.status).toBe(403);

      // Legitimate next message (seq=3) MUST STILL decrypt cleanly after the forged attempt!
      await chatA.sendTextMessage(pending2.chatId, 'Still works after forged packet!');
      expect(
        chatB.getState().sessions[0].messages.some((m) => m.text === 'Still works after forged packet!')
      ).toBe(true);

      await chatA.burnChat(pending2.chatId);

      // 4. Regression test: Decline notifies sender immediately
      const pending3 = await chatA.startChatWithPeer(discoveredB.profileId);
      expect(chatA.getState().sessions).toHaveLength(1);
      chatB.declineChat(pending3.chatId);
      await new Promise((r) => setTimeout(r, 150));
      expect(chatA.getState().sessions).toHaveLength(0);
    } finally {
      chatA.stop();
      chatB.stop();
    }
  });

  it('hardens folder PIN locks to salted PBKDF2 v2 while preserving legacy v1 compatibility', async () => {
    const v2a = await hashFolderPin('fld-1', '4829');
    const v2b = await hashFolderPin('fld-1', '4829');
    expect(v2a.startsWith('v2:')).toBe(true);
    expect(v2a).not.toBe(v2b); // Unique random salt per hash
    expect(await verifyFolderPin('fld-1', '4829', v2a)).toBe(true);
    expect(await verifyFolderPin('fld-1', '9999', v2a)).toBe(false);
    expect(await verifyFolderPin('fld-2', '4829', v2a)).toBe(false);

    const legacyV1 = await hashFolderPinV1('fld-legacy', '1357');
    expect(legacyV1.length).toBe(64);
    expect(await verifyFolderPin('fld-legacy', '1357', legacyV1)).toBe(true);
    expect(await verifyFolderPin('fld-legacy', '0000', legacyV1)).toBe(false);
  });

  it('generates printable Emergency Recovery Keys that unlock the primary vault without breaking duress slots', async () => {
    const root = await makeTempDir();
    const vaultDir = path.join(root, 'recovery.mvault');
    const manager = new VaultManager(path.join(root, 'idx.json'), 16384);

    await manager.createVault(vaultDir, 'RECOVERY VAULT', 'RealMaster!2026', 'DecoyPass!2026');
    const manifest = manager.getManifest();
    manifest.items.push({
      id: 'sec-rec-1',
      kind: 'note',
      folderId: null,
      title: 'Top Secret Blueprint',
      tags: [],
      favorite: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: { format: 'plain', content: 'Must survive forgotten master password!' },
    });
    await manager.saveManifest(manifest);

    // Wrong master password must fail recovery generation
    await expect(manager.generateRecoveryKey('WrongPass')).rejects.toThrow();

    const { recoveryKey } = await manager.generateRecoveryKey('RealMaster!2026');
    expect(recoveryKey).toMatch(/^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
    manager.lockVault();

    // Unlock using ONLY the Emergency Recovery Key
    const recovered = await manager.unlockVault(vaultDir, recoveryKey);
    expect(recovered.role).toBe('primary');
    expect(recovered.manifest.items.some((i) => i.title === 'Top Secret Blueprint')).toBe(true);
    manager.lockVault();

    // Duress decoy slot still works cleanly
    const decoy = await manager.unlockVault(vaultDir, 'DecoyPass!2026');
    expect(decoy.role).toBe('duress');
    manager.lockVault();
  });

  it('imports Chrome and Bitwarden password CSV exports offline with TOTP extraction and deduplication', () => {
    const csv = [
      'name,url,username,password,note,totp',
      'GitHub,https://github.com/login,neo@matrix.dev,"Str0ng,Pass!1",Primary dev,otpauth://totp/GitHub?secret=JBSWY3DPEHPK3PXP',
      'Instagram,https://instagram.com,neo_ig,InstaPass!99,"Line 1 note",',
      'GitHub,https://github.com/login,neo@matrix.dev,"Str0ng,Pass!1",Duplicate row,',
    ].join('\n');

    const res = parsePasswordCsvToVaultItems(csv, []);
    expect(res.imported).toHaveLength(2);
    expect(res.skippedDuplicates).toBe(1);
    expect(res.imported[0].password?.password).toBe('Str0ng,Pass!1');
    expect(res.imported[0].password?.totpSecret).toBe('JBSWY3DPEHPK3PXP');
    expect(res.imported[0].password?.category).toBe('dev');
    expect(res.imported[1].password?.category).toBe('social');

    // Re-importing the exact same CSV skips all existing entries
    const second = parsePasswordCsvToVaultItems(csv, res.imported);
    expect(second.imported).toHaveLength(0);
    expect(second.skippedDuplicates).toBe(3);
  });

  it('delivers Chat 2.0 Voice Notes, View-Once RAM-burned Photos, Typing, Read Receipts & Verified Contacts', async () => {
    const root = await makeTempDir();
    const mgrA = new VaultManager(path.join(root, 'a-idx.json'), 16384);
    const mgrB = new VaultManager(path.join(root, 'b-idx.json'), 16384);
    await mgrA.createVault(path.join(root, 'a.mvault'), 'VAULT A', 'PassA!2026');
    await mgrB.createVault(path.join(root, 'b.mvault'), 'VAULT B', 'PassB!2026');

    const chatA = new MvChatServer(mgrA, () => {});
    const chatB = new MvChatServer(mgrB, () => {});
    try {
      const stateA = await chatA.start();
      const stateB = await chatB.start();
      expect(stateA.port).toBeGreaterThan(0);

      const peerB = await chatA.discoverManualIp('127.0.0.1', stateB.port);
      const pending = await chatA.startChatWithPeer(peerB.profileId);
      const accepted = await chatB.acceptIncomingChat(pending.chatId);

      // Verified Contact saved to encrypted manifest
      await chatA.setVerifiedContact(peerB.profileId, peerB.displayName, accepted.safetyCode, true);
      expect(chatA.getState().sessions[0].verifiedContact).toBe(true);

      // Encrypted Voice Note
      const fakeAudioB64 = Buffer.from('OggS-encrypted-voice-sample').toString('base64');
      await chatA.sendVoiceNote(pending.chatId, fakeAudioB64, 'audio/webm', 4);
      const voiceMsgB = chatB.getState().sessions[0].messages.find((m) => m.kind === 'voice');
      expect(voiceMsgB?.voiceMeta?.durationSec).toBe(4);
      expect(voiceMsgB?.voiceMeta?.dataUrl).toContain(fakeAudioB64);

      // View-Once Encrypted Photo -> revealed ONCE, then wiped from RAM forever!
      const fakeImgB64 = Buffer.from('JPEG-view-once-secret').toString('base64');
      await chatA.sendPhoto(pending.chatId, fakeImgB64, 'image/jpeg', 'Secret', true);
      const photoMsgB = chatB.getState().sessions[0].messages.find((m) => m.kind === 'photo');
      expect(photoMsgB?.photoMeta?.viewOnce).toBe(true);
      expect(photoMsgB?.photoMeta?.dataUrl).toBeUndefined();
      const firstReveal = chatB.revealViewOncePhoto(pending.chatId, photoMsgB!.msgId);
      expect(firstReveal?.dataUrl).toContain(fakeImgB64);
      // Second reveal MUST return null (already burned from RAM!)
      expect(chatB.revealViewOncePhoto(pending.chatId, photoMsgB!.msgId)).toBeNull();
      expect(
        chatB.getState().sessions[0].messages.find((m) => m.msgId === photoMsgB!.msgId)?.photoMeta
          ?.consumed
      ).toBe(true);

      // Read receipt already fired while B was visible -> A's outgoing message shows 'read'
      await new Promise((r) => setTimeout(r, 120));
      expect(chatA.getState().sessions[0].messages[0].deliveryStatus).toBe('read');

      await chatA.burnChat(pending.chatId);
    } finally {
      chatA.stop();
      chatB.stop();
    }
  });
});
