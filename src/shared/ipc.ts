import type {
  ChatProfile,
  ImportResult,
  ImportTransferMode,
  IntegrityAuditReport,
  KnownVaultEntry,
  ProcessMemoryTelemetry,
  ReturnToPcResult,
  UnlockResult,
  VaultItem,
  VaultManifest,
} from './types';
import type { IncomingDropOffer, MvDropSessionInfo } from '../main/sync/mvDropServer';
import type { ChatSessionSnapshot, MvChatServer, NearbyChatPeer } from '../main/sync/mvChatServer';
import type { MvDropSyncDirection } from './mvDropCrypto';
import type { GitHubUpdateCheckResult, MvUpdateProgressEvent } from './updater';

export type MvChatState = ReturnType<MvChatServer['getState']>;

export interface MvElectronApi {
  listVaults(): Promise<KnownVaultEntry[]>;
  getDefaultVaultsDir(): Promise<string>;
  pickFolder(title?: string): Promise<string | null>;
  pickFoldersToImport(): Promise<string[]>;
  pickFilesToImport(): Promise<string[]>;
  pickBackupFile(): Promise<string | null>;
  createVault(args: {
    vaultDir: string;
    vaultName: string;
    masterPassword: string;
    duressPassword?: string;
  }): Promise<UnlockResult & { streamToken: string }>;
  unlockVault(args: {
    vaultDir: string;
    password: string;
  }): Promise<UnlockResult & { streamToken: string }>;
  quickUnlockStatus(vaultPath: string): Promise<{ available: boolean; enabled: boolean; attemptsLeft: number }>;
  enableQuickUnlock(args: {
    vaultPath: string;
    masterPassword: string;
    pin: string;
  }): Promise<{ ok: boolean }>;
  disableQuickUnlock(vaultPath: string): Promise<{ ok: boolean }>;
  unlockVaultWithPin(args: {
    vaultDir: string;
    pin: string;
  }): Promise<UnlockResult & { streamToken: string }>;
  lockVault(): Promise<void>;
  removeKnownVault(vaultPath: string): Promise<void>;
  saveManifest(manifest: VaultManifest): Promise<VaultManifest>;
  importPaths(args: {
    paths: string[];
    folderId: string | null;
    mode: ImportTransferMode;
  }): Promise<{ result: ImportResult; manifest: VaultManifest }>;
  returnItemToOriginalPath(args: {
    itemId: string;
    removeFromVault: boolean;
  }): Promise<{ result: ReturnToPcResult; manifest: VaultManifest }>;
  returnTransactionToOriginalPath(args: {
    transactionId: string;
    removeFromVault: boolean;
  }): Promise<{ result: ReturnToPcResult; manifest: VaultManifest }>;
  storeBufferBlob(bytes: Uint8Array): Promise<{ blobId: string; sha256: string; size: number }>;
  readBlobBytes(blobId: string): Promise<Uint8Array>;
  readBlobText(blobId: string): Promise<string>;
  updateFileBlobText(itemId: string, text: string): Promise<{ item: VaultItem; manifest: VaultManifest }>;
  updateFileBlobBytes(
    itemId: string,
    bytes: Uint8Array
  ): Promise<{ item: VaultItem; manifest: VaultManifest }>;
  permanentlyDeleteItem(itemId: string): Promise<VaultManifest>;
  exportItemDecrypted(itemId: string): Promise<{ savedPath: string } | null>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  configureDuressPassword(masterPassword: string, duressPassword: string): Promise<void>;
  generateRecoveryKey(masterPassword: string): Promise<{ recoveryKey: string }>;
  runIntegrityAudit(): Promise<IntegrityAuditReport>;
  getMemoryTelemetry(): Promise<ProcessMemoryTelemetry>;
  trimMemory(): Promise<ProcessMemoryTelemetry>;
  showUpdateNotification(args: { latestVersion: string; deltaSummary?: string }): Promise<{ shown: boolean }>;
  setScreenShield(enabled: boolean): Promise<boolean>;
  setSleepAutoLock(enabled: boolean): Promise<void>;
  hideToTray(): Promise<void>;
  windowMinimize(): Promise<void>;
  windowToggleMaximize(): Promise<boolean>;
  windowClose(): Promise<void>;
  windowIsMaximized(): Promise<boolean>;
  onWindowMaximizedChange(callback: (isMax: boolean) => void): () => void;
  exportEncryptedBackup(): Promise<{ savedPath: string; blobCount: number; bytes: number } | null>;
  importEncryptedBackup(): Promise<{ vaultPath: string } | null>;
  copySecret(text: string, clearAfterSec: number): Promise<void>;
  clearClipboardNow(): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  getPathForFile(file: File): string;
  onVaultLocked(callback: (reason: string) => void): () => void;
  onClipboardCleared(callback: () => void): () => void;
  onQuickSearch(callback: () => void): () => void;
  onOpenUpdates(callback: () => void): () => void;
  mvDropStartSession(options?: {
    includeCodeInQr?: boolean;
    autoApproveSync?: boolean;
    syncDirection?: MvDropSyncDirection;
    askBeforeReceiving?: boolean;
    relayEnabled?: boolean;
    relayUrl?: string;
  }): Promise<MvDropSessionInfo>;
  mvDropSetOptions(options: {
    includeCodeInQr?: boolean;
    autoApproveSync?: boolean;
    syncDirection?: MvDropSyncDirection;
    askBeforeReceiving?: boolean;
    preferredIp?: string;
    relayEnabled?: boolean;
    relayUrl?: string;
  }): Promise<MvDropSessionInfo | null>;
  mvDropSyncWithPeer(args: {
    tokenOrQr: string;
    pairingCodeOverride?: string;
    direction?: MvDropSyncDirection;
  }): Promise<{
    peerDeviceName: string;
    connectedVia: string;
    safetyCode: string;
    sentItems: number;
    receivedItems: number;
    manifest: VaultManifest;
  }>;
  mvDropSyncTrustedPeer(args: {
    peerId: string;
    direction?: MvDropSyncDirection;
  }): Promise<{
    peerDeviceName: string;
    connectedVia: string;
    safetyCode: string;
    sentItems: number;
    receivedItems: number;
    manifest: VaultManifest;
  }>;
  mvDropForgetTrustedPeer(peerId: string): Promise<VaultManifest>;
  mvDropEnsureFirewall(): Promise<{ ok: boolean; message: string }>;
  mvDropStartUsbBridge(): Promise<{ ok: boolean; message: string }>;
  mvDropExportFile(args: {
    pairingCode: string;
    itemIds: string[];
    folderIds: string[];
  }): Promise<{ savedPath: string; itemCount: number; folderCount: number; bytes: number } | null>;
  mvDropImportFile(args: {
    pairingCode: string;
  }): Promise<{ importedItems: number; manifest: VaultManifest } | null>;
  mvDropStopSession(): Promise<void>;
  mvDropGetStatus(): Promise<MvDropSessionInfo | null>;
  mvDropListIncoming(): Promise<IncomingDropOffer[]>;
  mvDropStageItems(args: {
    itemIds: string[];
    folderIds: string[];
  }): Promise<{ itemCount: number; folderCount: number; totalBytes: number }>;
  mvDropSendDirect(args: {
    host: string;
    port: number;
    pairingCode: string;
    itemIds: string[];
    folderIds: string[];
  }): Promise<{ safetyCode: string; itemCount: number; peerDeviceName: string }>;
  mvDropAcceptOffer(args: {
    offerId: string;
    targetFolderId: string | null;
  }): Promise<{ importedItems: number; importedFolders: number; manifest: VaultManifest }>;
  mvDropDeclineOffer(offerId: string): Promise<void>;
  onMvDropEvent(callback: (event: string, payload?: unknown) => void): () => void;
  mvChatStart(): Promise<MvChatState>;
  mvChatStop(): Promise<void>;
  mvChatSetRadarVisible(visible: boolean): Promise<void>;
  mvChatMarkRead(chatId: string): Promise<void>;
  mvChatGetState(): Promise<MvChatState>;
  mvChatUpdateProfile(patch: Partial<ChatProfile>): Promise<ChatProfile>;
  mvChatDiscoverIp(args: { ip: string; port?: number }): Promise<NearbyChatPeer>;
  mvChatScanBluetooth(deepInquiry?: boolean): Promise<{ devices: Array<{ name: string; mac: string; connected: boolean; paired: boolean }>; foundPeers: number }>;
  mvChatProbeBluetoothMac(btMac: string): Promise<NearbyChatPeer>;
  mvChatStartWithPeer(peerId: string): Promise<ChatSessionSnapshot>;
  mvChatAccept(chatId: string): Promise<ChatSessionSnapshot>;
  mvChatDecline(chatId: string): Promise<void>;
  mvChatSendText(args: { chatId: string; text: string; ttlSec?: number }): Promise<void>;
  mvChatSendTyping(chatId: string): Promise<void>;
  mvChatSendVoiceNote(args: {
    chatId: string;
    audioBase64: string;
    mimeType: string;
    durationSec: number;
  }): Promise<void>;
  mvChatSendPhoto(args: {
    chatId: string;
    photoBase64: string;
    mimeType: string;
    caption?: string;
    viewOnce: boolean;
  }): Promise<void>;
  mvChatRevealViewOncePhoto(args: {
    chatId: string;
    msgId: string;
  }): Promise<{ dataUrl: string } | null>;
  mvChatSetVerifiedContact(args: {
    peerId: string;
    displayName: string;
    safetyCode: string;
    verified: boolean;
  }): Promise<void>;
  mvChatSendVaultItems(args: { chatId: string; itemIds: string[] }): Promise<void>;
  mvChatSaveSharedItems(args: {
    chatId: string;
    msgId: string;
  }): Promise<{ savedCount: number; manifest: VaultManifest }>;
  mvChatSetTtl(args: { chatId: string; ttlSec: number }): Promise<void>;
  mvChatBurn(chatId: string): Promise<void>;
  onMvChatUpdate(callback: (state: MvChatState) => void): () => void;
  checkForUpdates(): Promise<GitHubUpdateCheckResult>;
  installUpdate(check: GitHubUpdateCheckResult): Promise<{ ok: boolean; message: string }>;
  onUpdateProgress(callback: (ev: MvUpdateProgressEvent) => void): () => void;
}

declare global {
  interface Window {
    mvApi: MvElectronApi;
  }
}
