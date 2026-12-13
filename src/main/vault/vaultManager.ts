import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import type {
  ImportResult,
  ImportTransferMode,
  IntegrityAuditReport,
  KnownVaultEntry,
  ReturnToPcResult,
  UnlockResult,
  VaultFolder,
  VaultHeader,
  VaultItem,
  VaultManifest,
  VaultRole,
  VaultTransaction,
} from '../../shared/types';
import {
  CURRENT_SCHEMA_VERSION,
  createInitialManifest,
  migrateManifest,
} from '../../shared/schema/migrations';
import { scorePasswordStrength } from '../../shared/totp';
import {
  DEFAULT_SCRYPT_N,
  KEY_LEN,
  createEncryptedKeySlot,
  decryptBlobFileToBuffer,
  decryptBlobRange,
  encryptBufferToBlobFile,
  encryptFileToBlobFile,
  readBlobMetadata,
  shredFileSecurely,
  tryDecryptKeySlot,
  verifyBlobIntegrity,
  zeroBuffer,
} from '../crypto/vaultCrypto';

const HEADER_FILE = 'vault.header.json';
const BLOBS_DIR = 'blobs';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  js: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  py: 'text/x-python',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  xml: 'application/xml',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  zip: 'application/zip',
};

export function guessMimeType(ext: string): string {
  const clean = ext.toLowerCase().replace(/^\./, '');
  return MIME_BY_EXT[clean] || 'application/octet-stream';
}

/**
 * Hard-coded device safety guardrail:
 * Prevents Move/Remove from ever touching Windows system directories, drive roots,
 * the user's home root, or the active encrypted vault itself.
 */
export function checkSafeToRemovePath(targetPath: string, activeVaultPath?: string): string | null {
  const resolved = path.resolve(targetPath);
  const normalized = resolved.replace(/[\\/]+$/, '').toLowerCase();
  const parsed = path.parse(resolved);

  // Never allow drive root (e.g. C:\ or /)
  if (resolved === parsed.root || normalized.length <= 3) {
    return 'Refused: cannot move/remove a drive root.';
  }

  // Never allow touching the active vault directory or its parents/children
  if (activeVaultPath) {
    const normVault = path.resolve(activeVaultPath).replace(/[\\/]+$/, '').toLowerCase();
    if (
      normalized === normVault ||
      normalized.startsWith(`${normVault}${path.sep}`) ||
      normVault.startsWith(`${normalized}${path.sep}`)
    ) {
      return 'Refused: cannot move/remove the active MV vault directory itself.';
    }
  }

  // Protect user home root & top-level shell folders themselves (allow files/subfolders inside them!)
  const home = path.resolve(os.homedir()).replace(/[\\/]+$/, '').toLowerCase();
  const exactProtectedDirs = new Set([
    'c:\\users',
    home,
    path.join(home, 'desktop'),
    path.join(home, 'documents'),
    path.join(home, 'downloads'),
    path.join(home, 'pictures'),
    path.join(home, 'videos'),
    path.join(home, 'music'),
    path.join(home, 'appdata'),
  ]);
  if (exactProtectedDirs.has(normalized) || home.startsWith(`${normalized}${path.sep}`)) {
    return 'Refused: cannot move/remove a top-level Windows user folder itself (select files or a subfolder inside it).';
  }

  // Block OS & system directories AND anything inside them
  const prefixProtectedRoots = [
    process.env.WINDIR,
    process.env.SYSTEMROOT,
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
    process.env.PROGRAMDATA,
    'C:\\Windows',
    'C:\\Program Files',
    'C:\\Program Files (x86)',
    'C:\\ProgramData',
  ]
    .filter((p): p is string => Boolean(p))
    .map((p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase());

  for (const sysRoot of prefixProtectedRoots) {
    if (normalized === sysRoot || normalized.startsWith(`${sysRoot}${path.sep}`)) {
      return `Refused: "${resolved}" is inside a protected Windows system directory.`;
    }
  }

  return null;
}

async function resolveNonClobberingPath(destPath: string): Promise<string> {
  try {
    await fs.access(destPath);
    const dir = path.dirname(destPath);
    const ext = path.extname(destPath);
    const base = path.basename(destPath, ext);
    for (let n = 1; n <= 999; n++) {
      const candidate = path.join(dir, `${base} (restored ${n})${ext}`);
      try {
        await fs.access(candidate);
      } catch {
        return candidate;
      }
    }
    return path.join(dir, `${base}-${Date.now()}${ext}`);
  } catch {
    return destPath;
  }
}

interface ActiveSession {
  vaultPath: string;
  header: VaultHeader;
  role: VaultRole;
  mvk: Buffer;
  manifestBlobId: string;
  manifest: VaultManifest;
}

export class VaultManager {
  private session: ActiveSession | null = null;
  private indexFilePath: string;
  private scryptN: number;

  constructor(indexFilePath: string, scryptN = DEFAULT_SCRYPT_N) {
    this.indexFilePath = indexFilePath;
    this.scryptN = scryptN;
  }

  public isUnlocked(): boolean {
    return this.session !== null;
  }

  public getSessionInfo(): { vaultPath: string; role: VaultRole; vaultId: string } | null {
    if (!this.session) return null;
    return {
      vaultPath: this.session.vaultPath,
      role: this.session.role,
      vaultId: this.session.header.vaultId,
    };
  }

  public getManifest(): VaultManifest {
    if (!this.session) throw new Error('Vault is locked');
    return this.session.manifest;
  }

  public async listKnownVaults(): Promise<KnownVaultEntry[]> {
    try {
      const raw = await fs.readFile(this.indexFilePath, 'utf8');
      const entries = JSON.parse(raw) as KnownVaultEntry[];
      const valid: KnownVaultEntry[] = [];
      for (const entry of entries) {
        try {
          await fs.access(path.join(entry.path, HEADER_FILE));
          valid.push(entry);
        } catch {
          // Skip missing paths
        }
      }
      return valid;
    } catch {
      return [];
    }
  }

  public async registerKnownVault(vaultPath: string, label: string): Promise<void> {
    const resolved = path.resolve(vaultPath);
    const list = await this.listKnownVaults();
    const now = new Date().toISOString();
    const existing = list.find((v) => path.resolve(v.path).toLowerCase() === resolved.toLowerCase());
    if (existing) {
      existing.label = label || existing.label;
      existing.lastOpenedAt = now;
    } else {
      list.unshift({
        id: crypto.randomUUID(),
        label: label || path.basename(resolved),
        path: resolved,
        lastOpenedAt: now,
      });
    }
    await fs.mkdir(path.dirname(this.indexFilePath), { recursive: true });
    await fs.writeFile(this.indexFilePath, JSON.stringify(list, null, 2), 'utf8');
  }

  public async removeKnownVault(vaultPath: string): Promise<void> {
    const resolved = path.resolve(vaultPath).toLowerCase();
    const list = await this.listKnownVaults();
    const filtered = list.filter((v) => path.resolve(v.path).toLowerCase() !== resolved);
    await fs.mkdir(path.dirname(this.indexFilePath), { recursive: true });
    await fs.writeFile(this.indexFilePath, JSON.stringify(filtered, null, 2), 'utf8');
  }

  private blobPath(vaultPath: string, blobId: string): string {
    return path.join(vaultPath, BLOBS_DIR, `${blobId}.mvb`);
  }

  public async createVault(
    vaultDirPath: string,
    vaultName: string,
    masterPassword: string,
    duressPassword?: string
  ): Promise<UnlockResult> {
    if (!masterPassword || masterPassword.length < 4) {
      throw new Error('Master password must be at least 4 characters');
    }
    if (duressPassword && duressPassword === masterPassword) {
      throw new Error('Duress password must be different from master password');
    }

    const resolvedDir = path.resolve(vaultDirPath);
    await fs.mkdir(path.join(resolvedDir, BLOBS_DIR), { recursive: true });

    const vaultId = crypto.randomUUID();
    const now = new Date().toISOString();

    const primaryMvk = crypto.randomBytes(KEY_LEN);
    const primaryManifestBlobId = crypto.randomUUID();
    const primaryManifest = createInitialManifest(vaultId, vaultName.trim() || 'MV VAULT');

    const primarySlot = await createEncryptedKeySlot(
      masterPassword,
      {
        mvkBase64: primaryMvk.toString('base64'),
        manifestBlobId: primaryManifestBlobId,
        role: 'primary',
      },
      vaultId,
      this.scryptN
    );

    await encryptBufferToBlobFile(
      Buffer.from(JSON.stringify(primaryManifest), 'utf8'),
      this.blobPath(resolvedDir, primaryManifestBlobId),
      primaryMvk,
      vaultId,
      primaryManifestBlobId
    );

    const slots = [primarySlot];

    if (duressPassword && duressPassword.length >= 4) {
      const duressMvk = crypto.randomBytes(KEY_LEN);
      const duressManifestBlobId = crypto.randomUUID();
      const decoyManifest = createInitialManifest(vaultId, 'WORKSPACE NOTES');
      decoyManifest.items.push({
        id: crypto.randomUUID(),
        kind: 'note',
        folderId: 'fld-docs',
        title: 'Weekly Shopping & Tasks',
        tags: ['personal'],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        note: {
          format: 'markdown',
          content: '# Tasks\n- Groceries\n- Car oil change\n- Backup photos\n',
        },
      });

      const duressSlot = await createEncryptedKeySlot(
        duressPassword,
        {
          mvkBase64: duressMvk.toString('base64'),
          manifestBlobId: duressManifestBlobId,
          role: 'duress',
        },
        vaultId,
        this.scryptN
      );

      await encryptBufferToBlobFile(
        Buffer.from(JSON.stringify(decoyManifest), 'utf8'),
        this.blobPath(resolvedDir, duressManifestBlobId),
        duressMvk,
        vaultId,
        duressManifestBlobId
      );
      zeroBuffer(duressMvk);
      slots.push(duressSlot);
    }

    const header: VaultHeader = {
      format: 'MV-VAULT',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      vaultId,
      createdAt: now,
      updatedAt: now,
      slots,
    };

    await fs.writeFile(
      path.join(resolvedDir, HEADER_FILE),
      JSON.stringify(header, null, 2),
      'utf8'
    );

    this.lockVault();
    this.session = {
      vaultPath: resolvedDir,
      header,
      role: 'primary',
      mvk: primaryMvk,
      manifestBlobId: primaryManifestBlobId,
      manifest: primaryManifest,
    };

    await this.registerKnownVault(resolvedDir, vaultName.trim() || path.basename(resolvedDir));

    return {
      vaultPath: resolvedDir,
      role: 'primary',
      manifest: primaryManifest,
      hasDuressSlot: header.slots.length > 1,
    };
  }

  public async unlockVault(vaultDirPath: string, password: string): Promise<UnlockResult> {
    const resolvedDir = path.resolve(vaultDirPath);
    const headerRaw = await fs.readFile(path.join(resolvedDir, HEADER_FILE), 'utf8');
    const header = JSON.parse(headerRaw) as VaultHeader;
    if (header.format !== 'MV-VAULT' || !Array.isArray(header.slots)) {
      throw new Error('Not a valid MV encrypted vault');
    }

    let matchedPayload = null;
    for (const slot of header.slots) {
      const attempt = await tryDecryptKeySlot(password, slot, header.vaultId);
      if (attempt) {
        matchedPayload = attempt;
        break;
      }
    }

    if (!matchedPayload) {
      throw new Error('ACCESS DENIED // INVALID MASTER KEY');
    }

    const mvk = Buffer.from(matchedPayload.mvkBase64, 'base64');
    const manifestBuf = await decryptBlobFileToBuffer(
      this.blobPath(resolvedDir, matchedPayload.manifestBlobId),
      mvk,
      header.vaultId,
      matchedPayload.manifestBlobId
    );
    const parsed = JSON.parse(manifestBuf.toString('utf8'));
    zeroBuffer(manifestBuf);

    const manifest = migrateManifest(parsed);

    this.lockVault();
    this.session = {
      vaultPath: resolvedDir,
      header,
      role: matchedPayload.role,
      mvk,
      manifestBlobId: matchedPayload.manifestBlobId,
      manifest,
    };

    await this.registerKnownVault(resolvedDir, path.basename(resolvedDir));

    return {
      vaultPath: resolvedDir,
      role: matchedPayload.role,
      manifest,
      hasDuressSlot: header.slots.length > 1,
    };
  }

  public lockVault(): void {
    if (this.session) {
      zeroBuffer(this.session.mvk);
      this.session = null;
    }
  }

  public async saveManifest(updatedManifest?: VaultManifest): Promise<VaultManifest> {
    if (!this.session) throw new Error('Vault is locked');
    if (updatedManifest) {
      this.session.manifest = {
        ...updatedManifest,
        vaultId: this.session.header.vaultId,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
      };
    } else {
      this.session.manifest.updatedAt = new Date().toISOString();
    }

    const payload = Buffer.from(JSON.stringify(this.session.manifest), 'utf8');
    try {
      await encryptBufferToBlobFile(
        payload,
        this.blobPath(this.session.vaultPath, this.session.manifestBlobId),
        this.session.mvk,
        this.session.header.vaultId,
        this.session.manifestBlobId
      );
    } finally {
      zeroBuffer(payload);
    }
    return this.session.manifest;
  }

  /**
   * Safe Copy or Verified Move-From-PC (encrypt -> full AES-GCM + SHA-256 verification ->
   * guardrail check -> remove/shred original -> record encrypted Transaction Ledger entry).
   */
  public async importPaths(
    inputPaths: string[],
    targetFolderId: string | null,
    mode: ImportTransferMode = 'copy'
  ): Promise<ImportResult> {
    if (!this.session) throw new Error('Vault is locked');

    const wantsRemove = mode === 'move' || mode === 'move-shred';
    const wantsShred = mode === 'move-shred';

    const importedItems: VaultItem[] = [];
    const createdFolders: VaultFolder[] = [];
    const transactions: VaultTransaction[] = [];
    const errors: string[] = [];
    let removedOriginalsCount = 0;
    let shreddedCount = 0;

    for (const rawInputPath of inputPaths) {
      const topPath = path.resolve(rawInputPath);
      try {
        const topStat = await fs.stat(topPath);

        if (wantsRemove) {
          const unsafeReason = checkSafeToRemovePath(topPath, this.session.vaultPath);
          if (unsafeReason) {
            errors.push(`${path.basename(topPath)}: ${unsafeReason}`);
            continue;
          }
        }

        const batchItemIds: string[] = [];
        let batchBytes = 0;
        let topCreatedFolderId: string | null = null;
        let allVerified = true;
        const verifiedFilesToRemove: string[] = [];
        const dirsToCleanup: string[] = [];

        const walk = async (p: string, currentFolderId: string | null, isTop: boolean): Promise<void> => {
          const st = await fs.stat(p);
          if (st.isDirectory()) {
            const now = new Date().toISOString();
            const newFolder: VaultFolder = {
              id: `fld-${crypto.randomUUID().slice(0, 12)}`,
              name: path.basename(p),
              parentId: currentFolderId,
              icon: 'folder',
              originalSourcePath: p,
              createdAt: now,
              updatedAt: now,
            };
            this.session!.manifest.folders.push(newFolder);
            createdFolders.push(newFolder);
            if (isTop) topCreatedFolderId = newFolder.id;

            const entries = await fs.readdir(p);
            for (const entry of entries) {
              await walk(path.join(p, entry), newFolder.id, false);
            }
            if (wantsRemove) {
              dirsToCleanup.push(p);
            }
            return;
          }

          if (st.isFile()) {
            const blobId = crypto.randomUUID();
            const destBlobPath = this.blobPath(this.session!.vaultPath, blobId);
            const { sha256, size } = await encryptFileToBlobFile(
              p,
              destBlobPath,
              this.session!.mvk,
              this.session!.header.vaultId,
              blobId
            );

            // ALWAYS verify encrypted blob before committing a Move or Shred!
            let blobVerified = true;
            if (wantsRemove) {
              const check = await verifyBlobIntegrity(
                destBlobPath,
                this.session!.mvk,
                this.session!.header.vaultId,
                blobId,
                sha256
              );
              blobVerified = check.valid;
              if (!check.valid) {
                allVerified = false;
                errors.push(`Safety abort for ${path.basename(p)}: ${check.reason || 'verification failed'}`);
              }
            }

            const originalName = path.basename(p);
            const extension = path.extname(originalName).replace(/^\./, '').toLowerCase();
            const now = new Date().toISOString();

            const item: VaultItem = {
              id: `itm-${crypto.randomUUID().slice(0, 12)}`,
              kind: 'file',
              folderId: currentFolderId,
              title: originalName,
              tags: extension ? [extension] : [],
              favorite: false,
              createdAt: now,
              updatedAt: now,
              file: {
                blobId,
                originalName,
                extension,
                mimeType: guessMimeType(extension),
                size,
                sha256,
                originalSourcePath: p,
                removedFromSource: false,
              },
            };
            this.session!.manifest.items.unshift(item);
            importedItems.push(item);
            batchItemIds.push(item.id);
            batchBytes += size;

            if (wantsRemove && blobVerified) {
              verifiedFilesToRemove.push(p);
            }
          }
        };

        await walk(topPath, targetFolderId, true);

        // Persist encrypted manifest FIRST before touching ANY original file on PC!
        await this.saveManifest();

        // Only after manifest is safely synced to disk AND every blob verified, remove originals
        if (wantsRemove && allVerified) {
          for (const srcFile of verifiedFilesToRemove) {
            try {
              if (wantsShred) {
                await shredFileSecurely(srcFile);
                shreddedCount++;
              } else {
                await fs.unlink(srcFile);
              }
              removedOriginalsCount++;
              const matchItem = this.session.manifest.items.find(
                (i) => i.file?.originalSourcePath === srcFile && batchItemIds.includes(i.id)
              );
              if (matchItem?.file) matchItem.file.removedFromSource = true;
            } catch (err) {
              errors.push(
                `Could not remove original ${path.basename(srcFile)}: ${
                  err instanceof Error ? err.message : String(err)
                }`
              );
            }
          }
          // Remove now-empty source directories bottom-up safely
          for (const d of dirsToCleanup) {
            await fs.rmdir(d).catch(() => {});
          }
        }

        const tx: VaultTransaction = {
          id: `tx-${crypto.randomUUID().slice(0, 12)}`,
          timestamp: new Date().toISOString(),
          action: wantsRemove ? 'MOVE_IN' : 'COPY_IN',
          targetType: topStat.isDirectory() ? 'folder' : 'file',
          title: path.basename(topPath),
          sourcePath: topPath,
          itemIds: batchItemIds,
          folderId: topCreatedFolderId ?? targetFolderId,
          totalFiles: batchItemIds.length,
          totalBytes: batchBytes,
          sha256:
            batchItemIds.length === 1
              ? this.session.manifest.items.find((i) => i.id === batchItemIds[0])?.file?.sha256
              : undefined,
          verified: allVerified,
          returnedAt: null,
          notes: wantsShred
            ? 'Encrypted, SHA-256 verified, and 3-pass shredded original'
            : wantsRemove
              ? 'Encrypted, SHA-256 verified, and moved from PC'
              : 'Encrypted copy imported (original kept on PC)',
        };
        this.session.manifest.transactions.unshift(tx);
        transactions.push(tx);
      } catch (err) {
        errors.push(`${path.basename(topPath)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    await this.saveManifest();
    return {
      importedItems,
      createdFolders,
      removedOriginalsCount,
      shreddedCount,
      transactions,
      errors,
    };
  }

  /**
   * Decrypts and restores a file right back to its recorded original PC path
   * (with SHA-256 verification and non-clobbering protection).
   */
  public async returnItemToOriginalPath(
    itemId: string,
    removeFromVault = false
  ): Promise<ReturnToPcResult> {
    if (!this.session) throw new Error('Vault is locked');
    const item = this.session.manifest.items.find((i) => i.id === itemId);
    if (!item || !item.file || !item.file.originalSourcePath) {
      throw new Error('This item does not have a recorded original PC path.');
    }

    const destPath = await resolveNonClobberingPath(item.file.originalSourcePath);
    await fs.mkdir(path.dirname(destPath), { recursive: true });

    const buf = await this.readBlobBuffer(item.file.blobId);
    try {
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
      if (item.file.sha256 && actualSha !== item.file.sha256) {
        throw new Error('Integrity check failed: SHA-256 mismatch before restore');
      }
      await fs.writeFile(destPath, buf);
    } finally {
      zeroBuffer(buf);
    }

    const now = new Date().toISOString();
    this.session.manifest.transactions.unshift({
      id: `tx-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: now,
      action: 'RETURN_TO_PC',
      targetType: 'file',
      title: item.title,
      sourcePath: destPath,
      itemIds: [item.id],
      folderId: item.folderId,
      totalFiles: 1,
      totalBytes: item.file.size,
      sha256: item.file.sha256,
      verified: true,
      notes: removeFromVault
        ? 'Restored to original PC location & removed from vault'
        : 'Restored to original PC location (encrypted copy kept in vault)',
    });

    if (removeFromVault) {
      await this.permanentlyDeleteItem(item.id);
    } else {
      item.file.removedFromSource = false;
      await this.saveManifest();
    }

    return {
      restoredCount: 1,
      restoredPaths: [destPath],
      removedFromVault: removeFromVault,
      errors: [],
    };
  }

  /**
   * Restores every file from a logged Move/Copy transaction back to its original PC location(s).
   */
  public async returnTransactionToOriginalPath(
    transactionId: string,
    removeFromVault = false
  ): Promise<ReturnToPcResult> {
    if (!this.session) throw new Error('Vault is locked');
    const tx = this.session.manifest.transactions.find((t) => t.id === transactionId);
    if (!tx) throw new Error('Transaction not found');

    const restoredPaths: string[] = [];
    const errors: string[] = [];
    let restoredBytes = 0;

    for (const itemId of [...tx.itemIds]) {
      const item = this.session.manifest.items.find((i) => i.id === itemId);
      if (!item || !item.file || !item.file.originalSourcePath) {
        errors.push(`Item ${itemId} is no longer in vault`);
        continue;
      }

      try {
        const destPath = await resolveNonClobberingPath(item.file.originalSourcePath);
        await fs.mkdir(path.dirname(destPath), { recursive: true });
        const buf = await this.readBlobBuffer(item.file.blobId);
        try {
          const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
          if (item.file.sha256 && actualSha !== item.file.sha256) {
            throw new Error('SHA-256 mismatch');
          }
          await fs.writeFile(destPath, buf);
        } finally {
          zeroBuffer(buf);
        }
        restoredPaths.push(destPath);
        restoredBytes += item.file.size;

        if (removeFromVault) {
          await this.permanentlyDeleteItem(item.id);
        } else {
          item.file.removedFromSource = false;
        }
      } catch (err) {
        errors.push(`${item.title}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const now = new Date().toISOString();
    tx.returnedAt = now;

    this.session.manifest.transactions.unshift({
      id: `tx-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: now,
      action: 'RETURN_TO_PC',
      targetType: tx.targetType,
      title: tx.title,
      sourcePath: tx.sourcePath,
      itemIds: tx.itemIds,
      folderId: tx.folderId,
      totalFiles: restoredPaths.length,
      totalBytes: restoredBytes,
      verified: errors.length === 0,
      notes: removeFromVault
        ? `Returned ${restoredPaths.length} file(s) to PC & removed from vault`
        : `Returned ${restoredPaths.length} file(s) to original PC location`,
    });

    await this.saveManifest();
    return {
      restoredCount: restoredPaths.length,
      restoredPaths,
      removedFromVault: removeFromVault,
      errors,
    };
  }

  public async storeRawBufferAsBlob(buffer: Buffer): Promise<{ blobId: string; sha256: string; size: number }> {
    if (!this.session) throw new Error('Vault is locked');
    const blobId = crypto.randomUUID();
    const { sha256, size } = await encryptBufferToBlobFile(
      buffer,
      this.blobPath(this.session.vaultPath, blobId),
      this.session.mvk,
      this.session.header.vaultId,
      blobId
    );
    return { blobId, sha256, size };
  }

  public async readBlobBuffer(blobId: string): Promise<Buffer> {
    if (!this.session) throw new Error('Vault is locked');
    return decryptBlobFileToBuffer(
      this.blobPath(this.session.vaultPath, blobId),
      this.session.mvk,
      this.session.header.vaultId,
      blobId
    );
  }

  public async readBlobRange(
    blobId: string,
    start: number,
    endInclusive?: number
  ): Promise<{ data: Buffer; totalSize: number; start: number; end: number }> {
    if (!this.session) throw new Error('Vault is locked');
    return decryptBlobRange(
      this.blobPath(this.session.vaultPath, blobId),
      this.session.mvk,
      this.session.header.vaultId,
      blobId,
      start,
      endInclusive
    );
  }

  public async getBlobPlaintextSize(blobId: string): Promise<number> {
    if (!this.session) throw new Error('Vault is locked');
    const info = await readBlobMetadata(this.blobPath(this.session.vaultPath, blobId));
    return info.plaintextLength;
  }

  public async updateFileBlobText(itemId: string, newText: string): Promise<VaultItem> {
    const buf = Buffer.from(newText, 'utf8');
    try {
      return await this.updateFileBlobBytes(itemId, buf);
    } finally {
      zeroBuffer(buf);
    }
  }

  public async updateFileBlobBytes(itemId: string, bytes: Buffer | Uint8Array): Promise<VaultItem> {
    if (!this.session) throw new Error('Vault is locked');
    const item = this.session.manifest.items.find((i) => i.id === itemId);
    if (!item || !item.file) throw new Error('File item not found');

    const buf = Buffer.from(bytes);
    try {
      const { sha256, size } = await encryptBufferToBlobFile(
        buf,
        this.blobPath(this.session.vaultPath, item.file.blobId),
        this.session.mvk,
        this.session.header.vaultId,
        item.file.blobId
      );
      item.file.sha256 = sha256;
      item.file.size = size;
      item.updatedAt = new Date().toISOString();
      await this.saveManifest();
      return item;
    } finally {
      zeroBuffer(buf);
    }
  }

  public async permanentlyDeleteItem(itemId: string): Promise<VaultManifest> {
    if (!this.session) throw new Error('Vault is locked');
    const idx = this.session.manifest.items.findIndex((i) => i.id === itemId);
    if (idx === -1) return this.session.manifest;
    const [removed] = this.session.manifest.items.splice(idx, 1);

    const blobIdsToWipe: string[] = [];
    if (removed.file?.blobId) blobIdsToWipe.push(removed.file.blobId);
    if (removed.person?.avatarBlobId) blobIdsToWipe.push(removed.person.avatarBlobId);
    if (removed.finance?.receiptBlobId) blobIdsToWipe.push(removed.finance.receiptBlobId);

    for (const bid of blobIdsToWipe) {
      const bp = this.blobPath(this.session.vaultPath, bid);
      await shredFileSecurely(bp).catch(() => fs.unlink(bp).catch(() => {}));
    }

    this.session.manifest.transactions.unshift({
      id: `tx-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      action: 'SHRED_FOREVER',
      targetType: 'file',
      title: removed.title,
      sourcePath: removed.file?.originalSourcePath,
      itemIds: [removed.id],
      totalFiles: 1,
      totalBytes: removed.file?.size || 0,
      verified: true,
      notes: 'Permanently shredded from vault',
    });

    return this.saveManifest();
  }

  public async exportItemDecrypted(itemId: string, destPath: string): Promise<void> {
    if (!this.session) throw new Error('Vault is locked');
    const item = this.session.manifest.items.find((i) => i.id === itemId);
    if (!item || !item.file) throw new Error('File item not found');

    const buf = await this.readBlobBuffer(item.file.blobId);
    try {
      await fs.writeFile(destPath, buf);
    } finally {
      zeroBuffer(buf);
    }

    this.session.manifest.transactions.unshift({
      id: `tx-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      action: 'EXPORT_COPY',
      targetType: 'file',
      title: item.title,
      sourcePath: destPath,
      itemIds: [item.id],
      totalFiles: 1,
      totalBytes: item.file.size,
      sha256: item.file.sha256,
      verified: true,
      notes: 'Decrypted copy exported to PC',
    });
    await this.saveManifest();
  }

  public getVaultPath(): string | null {
    return this.session?.vaultPath ?? null;
  }

  public async verifyCurrentPassword(password: string): Promise<boolean> {
    if (!this.session) return false;
    const { header, role } = this.session;
    for (const slot of header.slots) {
      const dec = await tryDecryptKeySlot(password, slot, header.vaultId);
      if (dec && dec.role === role) return true;
    }
    return false;
  }

  public async changeCurrentPassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!this.session) throw new Error('Vault is locked');
    if (!newPassword || newPassword.length < 4) {
      throw new Error('New password must be at least 4 characters');
    }

    const { header, vaultPath, mvk, manifestBlobId, role } = this.session;
    let slotIndex = -1;
    for (let i = 0; i < header.slots.length; i++) {
      const dec = await tryDecryptKeySlot(currentPassword, header.slots[i], header.vaultId);
      if (dec && dec.role === role) {
        slotIndex = i;
        break;
      }
    }
    if (slotIndex === -1) {
      throw new Error('Current password is incorrect');
    }

    for (let i = 0; i < header.slots.length; i++) {
      if (i === slotIndex) continue;
      const collide = await tryDecryptKeySlot(newPassword, header.slots[i], header.vaultId);
      if (collide) {
        throw new Error('New password collides with another key slot');
      }
    }

    const replacement = await createEncryptedKeySlot(
      newPassword,
      { mvkBase64: mvk.toString('base64'), manifestBlobId, role },
      header.vaultId,
      this.scryptN
    );
    header.slots[slotIndex] = replacement;
    header.updatedAt = new Date().toISOString();

    await fs.writeFile(path.join(vaultPath, HEADER_FILE), JSON.stringify(header, null, 2), 'utf8');
  }

  public async configureDuressPassword(
    masterPassword: string,
    duressPassword: string
  ): Promise<void> {
    if (!this.session) throw new Error('Vault is locked');
    if (this.session.role !== 'primary') {
      throw new Error('Only primary session can configure duress access');
    }
    if (!duressPassword || duressPassword.length < 4) {
      throw new Error('Duress password must be at least 4 characters');
    }
    if (masterPassword === duressPassword) {
      throw new Error('Duress password must differ from master password');
    }

    const { header, vaultPath } = this.session;
    let primaryIndex = -1;
    for (let i = 0; i < header.slots.length; i++) {
      const dec = await tryDecryptKeySlot(masterPassword, header.slots[i], header.vaultId);
      if (dec && dec.role === 'primary') {
        primaryIndex = i;
        break;
      }
    }
    if (primaryIndex === -1) {
      throw new Error('Master password verification failed');
    }

    const duressMvk = crypto.randomBytes(KEY_LEN);
    const duressManifestBlobId = crypto.randomUUID();
    const decoyManifest = createInitialManifest(header.vaultId, 'PERSONAL NOTES');
    const now = new Date().toISOString();
    decoyManifest.items.push({
      id: crypto.randomUUID(),
      kind: 'note',
      folderId: 'fld-docs',
      title: 'Reading List & Errands',
      tags: ['notes'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      note: {
        format: 'markdown',
        content: '# Notes\n- Renew gym membership\n- Finish weekend project\n',
      },
    });

    await encryptBufferToBlobFile(
      Buffer.from(JSON.stringify(decoyManifest), 'utf8'),
      this.blobPath(vaultPath, duressManifestBlobId),
      duressMvk,
      header.vaultId,
      duressManifestBlobId
    );

    const duressSlot = await createEncryptedKeySlot(
      duressPassword,
      {
        mvkBase64: duressMvk.toString('base64'),
        manifestBlobId: duressManifestBlobId,
        role: 'duress',
      },
      header.vaultId,
      this.scryptN
    );
    zeroBuffer(duressMvk);

    // Preserve any existing recovery slot (tagged via slotId prefix 'rec-') while replacing duress slots
    const preservedRecoverySlots = header.slots.filter(
      (s, i) => i !== primaryIndex && s.slotId.startsWith('rec-')
    );
    header.slots = [header.slots[primaryIndex], ...preservedRecoverySlots, duressSlot];
    header.updatedAt = now;
    await fs.writeFile(path.join(vaultPath, HEADER_FILE), JSON.stringify(header, null, 2), 'utf8');
  }

  /**
   * Generates a 32-character offline Emergency Recovery Key (XXXX-XXXX-...) wrapped in
   * an indistinguishable scrypt + AES-256-GCM key slot pointing to the primary vault MVK.
   * Replaces any prior recovery slot. Returns the formatted key once for printing/offline storage.
   */
  public async generateRecoveryKey(masterPassword: string): Promise<{ recoveryKey: string }> {
    if (!this.session) throw new Error('Vault is locked');
    if (this.session.role !== 'primary') {
      throw new Error('Only the primary vault session can generate a Recovery Key');
    }

    const { header, vaultPath, mvk, manifestBlobId } = this.session;
    let verifiedPrimary = false;
    for (const slot of header.slots) {
      const dec = await tryDecryptKeySlot(masterPassword, slot, header.vaultId);
      if (dec && dec.role === 'primary') {
        verifiedPrimary = true;
        break;
      }
    }
    if (!verifiedPrimary) {
      throw new Error('Master password verification failed');
    }

    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const raw = crypto.randomBytes(32);
    const chars: string[] = [];
    for (let i = 0; i < 32; i++) {
      chars.push(alphabet[raw[i] % alphabet.length]);
    }
    zeroBuffer(raw);
    const recoveryKey = [0, 4, 8, 12, 16, 20, 24, 28]
      .map((i) => chars.slice(i, i + 4).join(''))
      .join('-');

    const recSlotId = `rec-${crypto.randomUUID().slice(0, 12)}`;
    const recSlot = await createEncryptedKeySlot(
      recoveryKey,
      {
        mvkBase64: mvk.toString('base64'),
        manifestBlobId,
        role: 'primary',
        isRecovery: true,
      },
      header.vaultId,
      this.scryptN,
      recSlotId
    );

    header.slots = [
      ...header.slots.filter((s) => !s.slotId.startsWith('rec-')),
      recSlot,
    ];
    header.updatedAt = new Date().toISOString();
    await fs.writeFile(path.join(vaultPath, HEADER_FILE), JSON.stringify(header, null, 2), 'utf8');
    return { recoveryKey };
  }

  public async runIntegrityAudit(): Promise<IntegrityAuditReport> {
    if (!this.session) throw new Error('Vault is locked');
    const { vaultPath, mvk, header, manifest } = this.session;

    const corruptedBlobs: { blobId: string; itemTitle: string; reason: string }[] = [];
    const missingBlobs: { blobId: string; itemTitle: string }[] = [];
    let verifiedBlobs = 0;
    let totalChunksVerified = 0;

    const blobChecks: { blobId: string; title: string; sha256?: string }[] = [
      { blobId: this.session.manifestBlobId, title: '[Encrypted Vault Manifest]' },
    ];

    for (const item of manifest.items) {
      if (item.file?.blobId) {
        blobChecks.push({ blobId: item.file.blobId, title: item.title, sha256: item.file.sha256 });
      }
      if (item.person?.avatarBlobId) {
        blobChecks.push({ blobId: item.person.avatarBlobId, title: `${item.title} (Avatar)` });
      }
    }

    for (const entry of blobChecks) {
      const bp = this.blobPath(vaultPath, entry.blobId);
      try {
        await fs.access(bp);
      } catch {
        missingBlobs.push({ blobId: entry.blobId, itemTitle: entry.title });
        continue;
      }

      const res = await verifyBlobIntegrity(bp, mvk, header.vaultId, entry.blobId, entry.sha256);
      if (res.valid) {
        verifiedBlobs++;
        totalChunksVerified += res.chunksVerified;
      } else {
        corruptedBlobs.push({
          blobId: entry.blobId,
          itemTitle: entry.title,
          reason: res.reason || 'Verification failed',
        });
      }
    }

    const passwordFindings = [];
    const byPassword = new Map<string, string[]>();
    for (const item of manifest.items) {
      if (item.deletedAt || item.kind !== 'password' || !item.password) continue;
      const pwd = item.password.password;
      const strength = scorePasswordStrength(pwd);
      if (strength.score < 70 || strength.issues.length > 0) {
        passwordFindings.push({
          itemId: item.id,
          title: item.title,
          score: strength.score,
          issues: strength.issues,
        });
      }
      if (pwd) {
        const list = byPassword.get(pwd) || [];
        list.push(item.title);
        byPassword.set(pwd, list);
      }
    }

    const reusedPasswordGroups = Array.from(byPassword.values())
      .filter((titles) => titles.length > 1)
      .map((itemTitles) => ({ count: itemTitles.length, itemTitles }));

    return {
      checkedAt: new Date().toISOString(),
      totalReferencedBlobs: blobChecks.length,
      verifiedBlobs,
      corruptedBlobs,
      missingBlobs,
      totalChunksVerified,
      passwordFindings,
      reusedPasswordGroups,
      encryptionSpec: `AES-256-GCM (1MB chunked) + HKDF-SHA256 + scrypt(N=${header.slots[0]?.kdf.N ?? DEFAULT_SCRYPT_N})`,
      vaultSchemaVersion: manifest.schemaVersion,
    };
  }

  public async exportEncryptedBackup(destZipPath: string): Promise<{ blobCount: number; bytes: number }> {
    if (!this.session) throw new Error('Vault is locked');
    const { vaultPath } = this.session;
    const zip = new JSZip();

    const headerRaw = await fs.readFile(path.join(vaultPath, HEADER_FILE));
    zip.file(HEADER_FILE, headerRaw);

    const blobsFolder = zip.folder(BLOBS_DIR)!;
    const blobFiles = await fs.readdir(path.join(vaultPath, BLOBS_DIR));
    let blobCount = 0;
    for (const file of blobFiles) {
      if (!file.endsWith('.mvb')) continue;
      const data = await fs.readFile(path.join(vaultPath, BLOBS_DIR, file));
      blobsFolder.file(file, data);
      blobCount++;
    }

    const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
    await fs.writeFile(destZipPath, outBuf);
    return { blobCount, bytes: outBuf.length };
  }

  public async importEncryptedBackup(backupZipPath: string, targetDir: string): Promise<string> {
    const raw = await fs.readFile(backupZipPath);
    const zip = await JSZip.loadAsync(raw);
    const headerEntry = zip.file(HEADER_FILE);
    if (!headerEntry) {
      throw new Error('Invalid .mvbackup archive: missing vault.header.json');
    }

    const resolvedTarget = path.resolve(targetDir);
    await fs.mkdir(path.join(resolvedTarget, BLOBS_DIR), { recursive: true });
    await fs.writeFile(path.join(resolvedTarget, HEADER_FILE), await headerEntry.async('nodebuffer'));

    const entries = Object.values(zip.files);
    for (const entry of entries) {
      if (entry.dir) continue;
      if (entry.name.startsWith(`${BLOBS_DIR}/`) && entry.name.endsWith('.mvb')) {
        const safeName = path.basename(entry.name);
        await fs.writeFile(
          path.join(resolvedTarget, BLOBS_DIR, safeName),
          await entry.async('nodebuffer')
        );
      }
    }

    await this.registerKnownVault(resolvedTarget, path.basename(resolvedTarget));
    return resolvedTarget;
  }
}
