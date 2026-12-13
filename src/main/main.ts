import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  protocol,
  session as electronSession,
  shell,
  Tray,
} from 'electron';
import { VaultManager } from './vault/vaultManager';
import { WindowsQuickUnlockStore } from './vault/windowsQuickUnlock';
import { MvDropServer } from './sync/mvDropServer';
import { MvChatServer } from './sync/mvChatServer';
import type { ChatProfile } from '../shared/types';
import {
  compareSemver,
  MV_CURRENT_VERSION,
  MV_GITHUB_REPO,
  normalizeVersionTag,
  parseSha256Sums,
  type GitHubUpdateCheckResult,
  type MvReleaseDeltaManifest,
} from '../shared/updater';
import {
  detectBestPcUpdateStrategy,
  downloadAndInstallPcUpdate,
} from './updater/pcDeltaUpdater';
import type { ImportTransferMode, VaultManifest } from '../shared/types';

// Aggressive Low-RAM Electron/Chromium tuning (zero feature/speed loss):
// - Compact V8 heaps (--optimize-for-size, tight max-old-space-size)
// - Disable unused Chromium HTTP/shader/spellcheck caches & background networking
// - Enable safe on-demand GC inside main process
try {
  v8.setFlagsFromString('--expose_gc');
} catch {
  // Optional V8 flag
}
const triggerMainGc = (): void => {
  try {
    const gcFn = vm.runInNewContext('gc') as (() => void) | undefined;
    gcFn?.();
  } catch {
    // Ignore if unavailable
  }
};

app.commandLine.appendSwitch('js-flags', '--max-old-space-size=160 --optimize-for-size');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('disable-extensions');
app.commandLine.appendSwitch('renderer-process-limit', '2');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mv-stream',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let vaultManager: VaultManager;
let quickUnlockStore: WindowsQuickUnlockStore;
let mvDropServer: MvDropServer;
let mvChatServer: MvChatServer | null = null;

function ensureMvChatServer(): MvChatServer {
  if (!mvChatServer) {
    mvChatServer = new MvChatServer(vaultManager, () => {
      if (mainWindow && !mainWindow.isDestroyed() && mvChatServer) {
        try {
          mainWindow.webContents.send('mv:chat-update', mvChatServer.getState());
        } catch {
          // Ignore if vault locked during broadcast
        }
      }
    });
  }
  return mvChatServer;
}
let activeStreamToken: string | null = null;
let clipboardTimer: NodeJS.Timeout | null = null;
let lastCopiedSecret: string | null = null;
let sleepAutoLockEnabled = true;

function getIconPath(): string {
  return path.join(__dirname, '..', 'build', 'icon.ico');
}

function ensureTray(): void {
  if (tray) return;
  try {
    const icon = nativeImage.createFromPath(getIconPath());
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.setToolTip('MV // MATRIX VAULT (Stealth Mode)');
    tray.on('click', () => {
      if (!mainWindow) createWindow();
      mainWindow?.show();
      mainWindow?.focus();
    });
    const menu = Menu.buildFromTemplate([
      {
        label: 'Show MV Vault',
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: 'Lock Vault Immediately',
        click: () => lockSession('manual'),
      },
      { type: 'separator' },
      {
        label: 'Quit MV',
        click: () => {
          lockSession('quit');
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
  } catch {
    // Tray optional if icon unavailable
  }
}

function stealthHideAndLock(): void {
  lockSession('stealth');
  ensureTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
}

function normalizeClip(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function writeSensitiveClipboard(text: string): void {
  clipboard.writeText(text);
  // Prevent Windows 10/11 Clipboard History (Win+V) and Cloud Sync from recording secrets
  if (process.platform === 'win32') {
    const zeroDword = Buffer.alloc(4, 0);
    for (const fmt of [
      'ExcludeClipboardContentFromMonitorProcessing',
      'CanIncludeInClipboardHistory',
      'CanUploadToCloudClipboard',
    ]) {
      try {
        clipboard.writeBuffer(fmt, zeroDword);
      } catch {
        // Ignore if OS rejects custom clipboard format
      }
    }
  }
}

function clearSensitiveClipboard(force = false): void {
  if (clipboardTimer) {
    clearTimeout(clipboardTimer);
    clipboardTimer = null;
  }
  if (force || lastCopiedSecret !== null) {
    try {
      const current = clipboard.readText();
      const shouldClear =
        force ||
        lastCopiedSecret === null ||
        normalizeClip(current) === normalizeClip(lastCopiedSecret);
      if (shouldClear) {
        clipboard.writeText('');
        clipboard.clear();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('mv:clipboard-cleared');
        }
      }
    } catch {
      // Ignore on shutdown
    }
    lastCopiedSecret = null;
  }
}

function trimRuntimeMemory(): void {
  try {
    void electronSession.defaultSession.clearCache();
    void electronSession.defaultSession.clearCodeCaches({});
    triggerMainGc();
  } catch {
    // Best-effort cache purge
  }
}

function lockSession(reason: string): void {
  mvDropServer?.stopSession();
  mvChatServer?.stop();
  mvChatServer = null;
  vaultManager?.lockVault();
  activeStreamToken = null;
  clearSensitiveClipboard(true);
  trimRuntimeMemory();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('mv:vault-locked', reason);
  }
}

function createWindow(): void {
  const iconCandidate = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 1000,
    minHeight: 660,
    show: false,
    frame: false,
    backgroundColor: '#060908',
    title: 'MV',
    icon: iconCandidate,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('minimize', () => {
    trimRuntimeMemory();
  });
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('mv:window-maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('mv:window-maximized', false);
  });

  // Enable Anti-Screenshot & Anti-AI Screen Shield by default
  mainWindow.setContentProtection(true);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerMediaStreamProtocol(): void {
  protocol.handle('mv-stream', async (request) => {
    try {
      if (!activeStreamToken || !vaultManager.isUnlocked()) {
        return new Response('Vault locked', { status: 403 });
      }
      const url = new URL(request.url);
      const token = url.searchParams.get('token');
      if (!token || token !== activeStreamToken) {
        return new Response('Invalid stream token', { status: 403 });
      }

      const blobId = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      if (!blobId || !/^[a-zA-Z0-9-]+$/.test(blobId)) {
        return new Response('Invalid blob id', { status: 400 });
      }

      const mime = url.searchParams.get('mime') || 'application/octet-stream';
      const totalSize = await vaultManager.getBlobPlaintextSize(blobId);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader && totalSize > 0) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number.parseInt(match[1], 10);
          const requestedEnd = match[2]
            ? Number.parseInt(match[2], 10)
            : Math.min(totalSize - 1, start + 2 * 1024 * 1024 - 1);
          const end = Math.min(totalSize - 1, requestedEnd);

          if (start >= totalSize || start > end) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${totalSize}` },
            });
          }

          const slice = await vaultManager.readBlobRange(blobId, start, end);
          return new Response(new Uint8Array(slice.data), {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(slice.data.length),
              'Content-Range': `bytes ${slice.start}-${slice.end}/${slice.totalSize}`,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-store, no-cache, must-revalidate',
            },
          });
        }
      }

      const fullData = await vaultManager.readBlobBuffer(blobId);
      return new Response(new Uint8Array(fullData), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(fullData.length),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    } catch (err) {
      return new Response(err instanceof Error ? err.message : 'Stream decrypt error', {
        status: 500,
      });
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('mv:listVaults', () => vaultManager.listKnownVaults());

  ipcMain.handle('mv:getDefaultVaultsDir', async () => {
    const dir = path.join(app.getPath('userData'), 'vaults');
    await fs.mkdir(dir, { recursive: true });
    return dir;
  });

  ipcMain.handle('mv:pickFolder', async (_evt, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle('mv:pickFoldersToImport', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder(s) from PC to Encrypt into MV',
      properties: ['openDirectory', 'multiSelections'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('mv:pickFilesToImport', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select File(s) from PC to Encrypt into MV',
      properties: ['openFile', 'multiSelections'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('mv:pickBackupFile', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Encrypted .mvbackup Archive',
      filters: [{ name: 'MV Encrypted Backup', extensions: ['mvbackup', 'zip'] }],
      properties: ['openFile'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle('mv:createVault', async (_evt, args) => {
    const result = await vaultManager.createVault(
      args.vaultDir,
      args.vaultName,
      args.masterPassword,
      args.duressPassword
    );
    activeStreamToken = crypto.randomBytes(24).toString('hex');
    return { ...result, streamToken: activeStreamToken };
  });

  ipcMain.handle('mv:unlockVault', async (_evt, args) => {
    const result = await vaultManager.unlockVault(args.vaultDir, args.password);
    activeStreamToken = crypto.randomBytes(24).toString('hex');
    return { ...result, streamToken: activeStreamToken };
  });

  ipcMain.handle('mv:quickUnlockStatus', (_evt, vaultPath: string) => {
    return quickUnlockStore.getStatus(vaultPath);
  });

  ipcMain.handle(
    'mv:enableQuickUnlock',
    async (_evt, args: { vaultPath: string; masterPassword: string; pin: string }) => {
      if (!vaultManager.isUnlocked()) {
        throw new Error('Unlock your vault first before enabling Quick-Unlock PIN.');
      }
      const valid = await vaultManager.verifyCurrentPassword(args.masterPassword);
      if (!valid) {
        throw new Error('Current Master Password is incorrect.');
      }
      quickUnlockStore.enable(args.vaultPath, args.masterPassword, args.pin);
      return { ok: true };
    }
  );

  ipcMain.handle('mv:disableQuickUnlock', (_evt, vaultPath: string) => {
    quickUnlockStore.disable(vaultPath);
    return { ok: true };
  });

  ipcMain.handle(
    'mv:unlockVaultWithPin',
    async (_evt, args: { vaultDir: string; pin: string }) => {
      const decryptedMaster = quickUnlockStore.verifyAndDecrypt(args.vaultDir, args.pin);
      const result = await vaultManager.unlockVault(args.vaultDir, decryptedMaster);
      activeStreamToken = crypto.randomBytes(24).toString('hex');
      return { ...result, streamToken: activeStreamToken };
    }
  );

  ipcMain.handle('mv:lockVault', () => {
    lockSession('manual');
  });

  ipcMain.handle('mv:removeKnownVault', (_evt, vaultPath: string) =>
    vaultManager.removeKnownVault(vaultPath)
  );

  ipcMain.handle('mv:saveManifest', (_evt, manifest: VaultManifest) =>
    vaultManager.saveManifest(manifest)
  );

  ipcMain.handle(
    'mv:importPaths',
    async (
      _evt,
      args: { paths: string[]; folderId: string | null; mode: ImportTransferMode }
    ) => {
      const result = await vaultManager.importPaths(
        args.paths,
        args.folderId,
        args.mode || 'copy'
      );
      return { result, manifest: vaultManager.getManifest() };
    }
  );

  ipcMain.handle(
    'mv:returnItemToOriginalPath',
    async (_evt, args: { itemId: string; removeFromVault: boolean }) => {
      const result = await vaultManager.returnItemToOriginalPath(
        args.itemId,
        Boolean(args.removeFromVault)
      );
      return { result, manifest: vaultManager.getManifest() };
    }
  );

  ipcMain.handle(
    'mv:returnTransactionToOriginalPath',
    async (_evt, args: { transactionId: string; removeFromVault: boolean }) => {
      const result = await vaultManager.returnTransactionToOriginalPath(
        args.transactionId,
        Boolean(args.removeFromVault)
      );
      return { result, manifest: vaultManager.getManifest() };
    }
  );

  ipcMain.handle('mv:storeBufferBlob', (_evt, bytes: Uint8Array) =>
    vaultManager.storeRawBufferAsBlob(Buffer.from(bytes))
  );

  ipcMain.handle('mv:readBlobBytes', async (_evt, blobId: string) => {
    const buf = await vaultManager.readBlobBuffer(blobId);
    return new Uint8Array(buf);
  });

  ipcMain.handle('mv:readBlobText', async (_evt, blobId: string) => {
    const buf = await vaultManager.readBlobBuffer(blobId);
    const text = buf.toString('utf8');
    buf.fill(0);
    return text;
  });

  ipcMain.handle('mv:updateFileBlobText', async (_evt, args: { itemId: string; text: string }) => {
    const item = await vaultManager.updateFileBlobText(args.itemId, args.text);
    return { item, manifest: vaultManager.getManifest() };
  });

  ipcMain.handle(
    'mv:updateFileBlobBytes',
    async (_evt, args: { itemId: string; bytes: Uint8Array }) => {
      const item = await vaultManager.updateFileBlobBytes(args.itemId, args.bytes);
      return { item, manifest: vaultManager.getManifest() };
    }
  );

  ipcMain.handle('mv:setScreenShield', (_evt, enabled: boolean) => {
    const flag = Boolean(enabled);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setContentProtection(flag);
    }
    return flag;
  });

  ipcMain.handle('mv:setSleepAutoLock', (_evt, enabled: boolean) => {
    sleepAutoLockEnabled = Boolean(enabled);
  });

  ipcMain.handle('mv:hideToTray', () => {
    stealthHideAndLock();
  });

  ipcMain.handle('mv:windowMinimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('mv:windowToggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('mv:windowClose', () => {
    mainWindow?.close();
  });

  ipcMain.handle('mv:windowIsMaximized', () => Boolean(mainWindow?.isMaximized()));

  ipcMain.handle('mv:permanentlyDeleteItem', (_evt, itemId: string) =>
    vaultManager.permanentlyDeleteItem(itemId)
  );

  ipcMain.handle('mv:exportItemDecrypted', async (_evt, itemId: string) => {
    if (!mainWindow) return null;
    const manifest = vaultManager.getManifest();
    const item = manifest.items.find((i) => i.id === itemId);
    if (!item || !item.file) throw new Error('File item not found');

    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Decrypt & Export Copy to Disk',
      defaultPath: item.file.originalName,
    });
    if (res.canceled || !res.filePath) return null;
    await vaultManager.exportItemDecrypted(itemId, res.filePath);
    return { savedPath: res.filePath };
  });

  ipcMain.handle(
    'mv:changePassword',
    async (_evt, args: { currentPassword: string; newPassword: string }) => {
      await vaultManager.changeCurrentPassword(args.currentPassword, args.newPassword);
      const vp = vaultManager.getVaultPath();
      if (vp) quickUnlockStore.disable(vp);
    }
  );

  ipcMain.handle(
    'mv:configureDuressPassword',
    (_evt, args: { masterPassword: string; duressPassword: string }) =>
      vaultManager.configureDuressPassword(args.masterPassword, args.duressPassword)
  );

  ipcMain.handle(
    'mv:generateRecoveryKey',
    (_evt, args: { masterPassword: string }) =>
      vaultManager.generateRecoveryKey(args.masterPassword)
  );

  ipcMain.handle('mv:runIntegrityAudit', () => vaultManager.runIntegrityAudit());

  ipcMain.handle('mv:getMemoryTelemetry', () => {
    const m = process.memoryUsage();
    return {
      rssMb: Math.round((m.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((m.heapUsed / (1024 * 1024)) * 10) / 10,
      externalMb: Math.round((m.external / (1024 * 1024)) * 10) / 10,
    };
  });

  ipcMain.handle('mv:trimMemory', async () => {
    await electronSession.defaultSession.clearCache().catch(() => {});
    await electronSession.defaultSession.clearCodeCaches({}).catch(() => {});
    triggerMainGc();
    const m = process.memoryUsage();
    return {
      rssMb: Math.round((m.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((m.heapUsed / (1024 * 1024)) * 10) / 10,
      externalMb: Math.round((m.external / (1024 * 1024)) * 10) / 10,
    };
  });

  ipcMain.handle(
    'mv:showUpdateNotification',
    (_evt, args: { latestVersion: string; deltaSummary?: string }) => {
      if (!Notification.isSupported()) return { shown: false };
      const notif = new Notification({
        title: `MV Vault v${args.latestVersion} Available`,
        body: args.deltaSummary
          ? `${args.deltaSummary} — click to open Updates.`
          : 'A new verified release is ready to install.',
        icon: getIconPath(),
      });
      notif.on('click', () => {
        if (!mainWindow || mainWindow.isDestroyed()) createWindow();
        if (mainWindow?.isMinimized()) mainWindow.restore();
        mainWindow?.show();
        mainWindow?.focus();
        mainWindow?.webContents.send('mv:open-updates');
      });
      notif.show();
      return { shown: true };
    }
  );

  ipcMain.handle('mv:exportEncryptedBackup', async () => {
    if (!mainWindow) return null;
    const manifest = vaultManager.getManifest();
    const stamp = new Date().toISOString().slice(0, 10);
    const safeName = manifest.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export 100% Encrypted .mvbackup Archive',
      defaultPath: `${safeName}-${stamp}.mvbackup`,
      filters: [{ name: 'MV Encrypted Backup', extensions: ['mvbackup'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const info = await vaultManager.exportEncryptedBackup(res.filePath);
    return { savedPath: res.filePath, ...info };
  });

  ipcMain.handle('mv:importEncryptedBackup', async () => {
    if (!mainWindow) return null;
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: 'Select .mvbackup File to Restore',
      filters: [{ name: 'MV Encrypted Backup', extensions: ['mvbackup', 'zip'] }],
      properties: ['openFile'],
    });
    if (pick.canceled || pick.filePaths.length === 0) return null;

    const dest = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Folder Where Restored Encrypted Vault Will Live',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (dest.canceled || dest.filePaths.length === 0) return null;

    const backupName = path.basename(pick.filePaths[0], path.extname(pick.filePaths[0]));
    const targetVaultDir = path.join(dest.filePaths[0], `${backupName}.mvault`);
    const vaultPath = await vaultManager.importEncryptedBackup(pick.filePaths[0], targetVaultDir);
    return { vaultPath };
  });

  ipcMain.handle('mv:copySecret', (_evt, args: { text: string; clearAfterSec: number }) => {
    writeSensitiveClipboard(args.text);
    lastCopiedSecret = args.text;
    if (clipboardTimer) clearTimeout(clipboardTimer);
    const seconds = Math.max(5, Math.min(300, args.clearAfterSec || 20));
    clipboardTimer = setTimeout(() => {
      clearSensitiveClipboard(false);
    }, seconds * 1000);
  });

  ipcMain.handle('mv:clearClipboardNow', () => {
    clearSensitiveClipboard(true);
  });

  ipcMain.handle(
    'mv:dropStartSession',
    (
      _evt,
      options?: {
        includeCodeInQr?: boolean;
        autoApproveSync?: boolean;
        syncDirection?: 'both' | 'send-only' | 'receive-only';
        askBeforeReceiving?: boolean;
        relayEnabled?: boolean;
        relayUrl?: string;
      }
    ) => mvDropServer.startSession(options)
  );
  ipcMain.handle(
    'mv:dropSetOptions',
    (
      _evt,
      options: {
        includeCodeInQr?: boolean;
        autoApproveSync?: boolean;
        syncDirection?: 'both' | 'send-only' | 'receive-only';
        askBeforeReceiving?: boolean;
        preferredIp?: string;
        relayEnabled?: boolean;
        relayUrl?: string;
      }
    ) => mvDropServer.setQrOptions(options)
  );
  ipcMain.handle(
    'mv:dropSyncWithPeer',
    (
      _evt,
      args: {
        tokenOrQr: string;
        pairingCodeOverride?: string;
        direction?: 'both' | 'send-only' | 'receive-only';
      }
    ) => mvDropServer.syncWithPeer(args)
  );
  ipcMain.handle(
    'mv:dropSyncTrustedPeer',
    (
      _evt,
      args: {
        peerId: string;
        direction?: 'both' | 'send-only' | 'receive-only';
      }
    ) => mvDropServer.syncWithTrustedPeer(args)
  );
  ipcMain.handle('mv:dropForgetTrustedPeer', (_evt, peerId: string) =>
    mvDropServer.forgetTrustedPeer(peerId)
  );
  ipcMain.handle('mv:dropEnsureFirewall', () => mvDropServer.ensureWindowsFirewallRule());
  ipcMain.handle('mv:dropStartUsbBridge', () => mvDropServer.startUsbCableBridge());
  ipcMain.handle(
    'mv:dropExportFile',
    async (_evt, args: { pairingCode: string; itemIds: string[]; folderIds: string[] }) => {
      const save = await dialog.showSaveDialog({
        title: 'Save Encrypted MV Drop File (.mvdrop)',
        defaultPath: `MV-Transfer-${new Date().toISOString().slice(0, 10)}.mvdrop`,
        filters: [{ name: 'MV Encrypted Transfer', extensions: ['mvdrop'] }],
      });
      if (save.canceled || !save.filePath) return null;
      return mvDropServer.exportEncryptedDropFile(
        save.filePath,
        args.pairingCode,
        args.itemIds,
        args.folderIds
      );
    }
  );
  ipcMain.handle('mv:dropImportFile', async (_evt, args: { pairingCode: string }) => {
    const picked = await dialog.showOpenDialog({
      title: 'Import Encrypted MV Drop File (.mvdrop)',
      properties: ['openFile'],
      filters: [{ name: 'MV Encrypted Transfer', extensions: ['mvdrop'] }],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const res = await mvDropServer.importEncryptedDropFile(picked.filePaths[0], args.pairingCode);
    return { ...res, manifest: vaultManager.getManifest() };
  });
  ipcMain.handle('mv:dropStopSession', () => mvDropServer.stopSession());
  ipcMain.handle('mv:dropGetStatus', () => mvDropServer.getStatus());
  ipcMain.handle('mv:dropListIncoming', () => mvDropServer.listPendingOffers());
  ipcMain.handle(
    'mv:dropStageItems',
    (_evt, args: { itemIds: string[]; folderIds: string[] }) =>
      mvDropServer.stageItemsForPhonePull(args.itemIds, args.folderIds)
  );
  ipcMain.handle(
    'mv:dropSendDirect',
    (
      _evt,
      args: {
        host: string;
        port: number;
        pairingCode: string;
        itemIds: string[];
        folderIds: string[];
      }
    ) => mvDropServer.sendItemsDirectlyToPeer(args)
  );
  ipcMain.handle(
    'mv:dropAcceptOffer',
    async (_evt, args: { offerId: string; targetFolderId: string | null }) => {
      const res = await mvDropServer.acceptIncomingOffer(args.offerId, args.targetFolderId);
      return { ...res, manifest: vaultManager.getManifest() };
    }
  );
  ipcMain.handle('mv:dropDeclineOffer', (_evt, offerId: string) =>
    mvDropServer.declineIncomingOffer(offerId)
  );

  // Offline Local-Range Secret Chat (`MV-CHAT-1`) — strictly lazy-loaded (0 RAM until opened)
  ipcMain.handle('mv:chatStart', () => ensureMvChatServer().start());
  ipcMain.handle('mv:chatStop', () => {
    mvChatServer?.stop();
    mvChatServer = null;
    trimRuntimeMemory();
  });
  ipcMain.handle('mv:chatSetRadarVisible', (_evt, visible: boolean) => {
    mvChatServer?.setRadarVisible(visible);
    if (!visible && mvChatServer && !mvChatServer.getState().active) {
      mvChatServer = null;
      trimRuntimeMemory();
    }
  });
  ipcMain.handle('mv:chatMarkRead', (_evt, chatId: string) => {
    mvChatServer?.markChatRead(chatId);
  });
  ipcMain.handle('mv:chatGetState', () => ensureMvChatServer().getState());
  ipcMain.handle('mv:chatUpdateProfile', (_evt, patch: Partial<ChatProfile>) =>
    ensureMvChatServer().updateProfile(patch)
  );
  ipcMain.handle('mv:chatDiscoverIp', (_evt, args: { ip: string; port?: number }) =>
    ensureMvChatServer().discoverManualIp(args.ip, args.port)
  );
  ipcMain.handle('mv:chatScanBluetooth', (_evt, deepInquiry?: boolean) =>
    ensureMvChatServer().scanBluetooth(Boolean(deepInquiry))
  );
  ipcMain.handle('mv:chatProbeBluetoothMac', (_evt, btMac: string) =>
    ensureMvChatServer().probeBluetoothMac(btMac)
  );
  ipcMain.handle('mv:chatStartWithPeer', (_evt, peerId: string) =>
    ensureMvChatServer().startChatWithPeer(peerId)
  );
  ipcMain.handle('mv:chatAccept', (_evt, chatId: string) =>
    ensureMvChatServer().acceptIncomingChat(chatId)
  );
  ipcMain.handle('mv:chatDecline', (_evt, chatId: string) =>
    ensureMvChatServer().declineChat(chatId)
  );
  ipcMain.handle(
    'mv:chatSendText',
    (_evt, args: { chatId: string; text: string; ttlSec?: number }) =>
      ensureMvChatServer().sendTextMessage(args.chatId, args.text, args.ttlSec)
  );
  ipcMain.handle('mv:chatSendTyping', (_evt, chatId: string) =>
    ensureMvChatServer().sendTyping(chatId)
  );
  ipcMain.handle(
    'mv:chatSendVoiceNote',
    (
      _evt,
      args: { chatId: string; audioBase64: string; mimeType: string; durationSec: number }
    ) =>
      ensureMvChatServer().sendVoiceNote(
        args.chatId,
        args.audioBase64,
        args.mimeType,
        args.durationSec
      )
  );
  ipcMain.handle(
    'mv:chatSendPhoto',
    (
      _evt,
      args: {
        chatId: string;
        photoBase64: string;
        mimeType: string;
        caption?: string;
        viewOnce: boolean;
      }
    ) =>
      ensureMvChatServer().sendPhoto(
        args.chatId,
        args.photoBase64,
        args.mimeType,
        args.caption,
        Boolean(args.viewOnce)
      )
  );
  ipcMain.handle(
    'mv:chatRevealViewOncePhoto',
    (_evt, args: { chatId: string; msgId: string }) =>
      ensureMvChatServer().revealViewOncePhoto(args.chatId, args.msgId)
  );
  ipcMain.handle(
    'mv:chatSetVerifiedContact',
    (
      _evt,
      args: { peerId: string; displayName: string; safetyCode: string; verified: boolean }
    ) =>
      ensureMvChatServer().setVerifiedContact(
        args.peerId,
        args.displayName,
        args.safetyCode,
        Boolean(args.verified)
      )
  );
  ipcMain.handle(
    'mv:chatSendVaultItems',
    (_evt, args: { chatId: string; itemIds: string[] }) =>
      ensureMvChatServer().sendVaultItems(args.chatId, args.itemIds)
  );
  ipcMain.handle(
    'mv:chatSaveSharedItems',
    (_evt, args: { chatId: string; msgId: string }) =>
      ensureMvChatServer().saveSharedItemsToVault(args.chatId, args.msgId)
  );
  ipcMain.handle(
    'mv:chatSetTtl',
    (_evt, args: { chatId: string; ttlSec: number }) =>
      ensureMvChatServer().setDefaultTtl(args.chatId, args.ttlSec)
  );
  ipcMain.handle('mv:chatBurn', (_evt, chatId: string) =>
    ensureMvChatServer().burnChat(chatId)
  );

  ipcMain.handle('mv:checkForUpdates', async (): Promise<GitHubUpdateCheckResult> => {
    const currentVersion = app.getVersion() || MV_CURRENT_VERSION;
    const apiUrl = `https://api.github.com/repos/${MV_GITHUB_REPO}/releases/latest`;
    const res = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `MV-Vault/${currentVersion}`,
      },
    });
    if (res.status === 404) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        releaseUrl: `https://github.com/${MV_GITHUB_REPO}/releases`,
        releaseNotes: 'No GitHub Releases published yet.',
        publishedAt: null,
        windowsAssetUrl: null,
        windowsAssetName: null,
        windowsFullSize: null,
        windowsDeltaUrl: null,
        windowsDeltaName: null,
        windowsDeltaSize: null,
        windowsDeltaSha256: null,
        windowsBlockmapUrl: null,
        windowsDeltaMode: 'full',
        windowsSavedPercent: null,
        androidAssetUrl: null,
        androidAssetName: null,
        windowsSha256: null,
        androidSha256: null,
        checkedAt: new Date().toISOString(),
      };
    }
    if (!res.ok) {
      throw new Error(`GitHub Releases check failed (HTTP ${res.status})`);
    }
    const rel = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{ name: string; browser_download_url: string; size?: number }>;
    };
    const latestVersion = normalizeVersionTag(rel.tag_name || currentVersion);
    const assets = rel.assets || [];
    const winAsset = assets.find((a) => /\.exe$/i.test(a.name)) || null;
    const apkAsset = assets.find((a) => /\.apk$/i.test(a.name)) || null;
    const sumsAsset = assets.find((a) => /sha256/i.test(a.name)) || null;
    const manifestAsset = assets.find((a) => a.name === 'mv-update-manifest.json') || null;

    let sums: Record<string, string> = {};
    if (sumsAsset) {
      try {
        const sRes = await fetch(sumsAsset.browser_download_url, {
          headers: { 'User-Agent': `MV-Vault/${currentVersion}` },
        });
        if (sRes.ok) {
          sums = parseSha256Sums(await sRes.text());
        }
      } catch {
        // Optional checksum file
      }
    }

    let deltaManifest: MvReleaseDeltaManifest | null = null;
    if (manifestAsset) {
      try {
        const mRes = await fetch(manifestAsset.browser_download_url, {
          headers: { 'User-Agent': `MV-Vault/${currentVersion}` },
        });
        if (mRes.ok) {
          deltaManifest = (await mRes.json()) as MvReleaseDeltaManifest;
        }
      } catch {
        // Optional delta manifest
      }
    }

    const pcStrategy = await detectBestPcUpdateStrategy({ assets, manifest: deltaManifest });

    return {
      currentVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      releaseUrl: rel.html_url || `https://github.com/${MV_GITHUB_REPO}/releases`,
      releaseNotes: rel.body || '',
      publishedAt: rel.published_at || null,
      windowsAssetUrl: winAsset?.browser_download_url || null,
      windowsAssetName: winAsset?.name || null,
      windowsFullSize: pcStrategy.fullSize,
      windowsDeltaUrl: pcStrategy.deltaUrl,
      windowsDeltaName: pcStrategy.deltaName,
      windowsDeltaSize: pcStrategy.deltaSize,
      windowsDeltaSha256: pcStrategy.deltaSha256,
      windowsBlockmapUrl: pcStrategy.blockmapUrl,
      windowsDeltaMode: pcStrategy.mode,
      windowsSavedPercent: pcStrategy.savedPercent,
      androidAssetUrl: apkAsset?.browser_download_url || null,
      androidAssetName: apkAsset?.name || null,
      windowsSha256: (winAsset ? sums[winAsset.name] : null) || deltaManifest?.windows?.fullSha256 || null,
      androidSha256: (apkAsset ? sums[apkAsset.name] : null) || deltaManifest?.android?.fullSha256 || null,
      checkedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle('mv:installUpdate', async (_evt, check: GitHubUpdateCheckResult) => {
    return downloadAndInstallPcUpdate(
      check,
      (ev) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('mv:update-progress', ev);
        }
      },
      () => {
        lockSession('update-restart');
      }
    );
  });

  ipcMain.handle('mv:openExternalUrl', async (_evt, url: string) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(url);
      }
    } catch {
      // Reject non-http(s) protocols
    }
  });
}

app.whenReady().then(() => {
  const indexFile = path.join(app.getPath('userData'), 'mv-vaults-index.json');
  vaultManager = new VaultManager(indexFile);
  quickUnlockStore = new WindowsQuickUnlockStore(app.getPath('userData'));
  mvDropServer = new MvDropServer(vaultManager, (event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mv:drop-event', event, payload);
    }
  });

  registerMediaStreamProtocol();
  registerIpcHandlers();
  createWindow();

  globalShortcut.register('CommandOrControl+Shift+L', () => {
    lockSession('panic');
  });
  globalShortcut.register('CommandOrControl+Shift+H', () => {
    stealthHideAndLock();
  });
  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    }
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
    mainWindow?.webContents.send('mv:open-quick-search');
  });

  // Auto-Lock on Windows Sleep / Screen Lock (Win+L)
  powerMonitor.on('lock-screen', () => {
    if (sleepAutoLockEnabled && vaultManager.isUnlocked()) {
      lockSession('sleep');
    }
  });
  powerMonitor.on('suspend', () => {
    if (sleepAutoLockEnabled && vaultManager.isUnlocked()) {
      lockSession('sleep');
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  lockSession('quit');
});

app.on('window-all-closed', () => {
  lockSession('closed');
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
