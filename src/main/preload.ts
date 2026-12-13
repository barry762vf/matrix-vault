import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { MvElectronApi } from '../shared/ipc';

const api: MvElectronApi = {
  listVaults: () => ipcRenderer.invoke('mv:listVaults'),
  getDefaultVaultsDir: () => ipcRenderer.invoke('mv:getDefaultVaultsDir'),
  pickFolder: (title) => ipcRenderer.invoke('mv:pickFolder', title),
  pickFoldersToImport: () => ipcRenderer.invoke('mv:pickFoldersToImport'),
  pickFilesToImport: () => ipcRenderer.invoke('mv:pickFilesToImport'),
  pickBackupFile: () => ipcRenderer.invoke('mv:pickBackupFile'),
  createVault: (args) => ipcRenderer.invoke('mv:createVault', args),
  unlockVault: (args) => ipcRenderer.invoke('mv:unlockVault', args),
  quickUnlockStatus: (vaultPath) => ipcRenderer.invoke('mv:quickUnlockStatus', vaultPath),
  enableQuickUnlock: (args) => ipcRenderer.invoke('mv:enableQuickUnlock', args),
  disableQuickUnlock: (vaultPath) => ipcRenderer.invoke('mv:disableQuickUnlock', vaultPath),
  unlockVaultWithPin: (args) => ipcRenderer.invoke('mv:unlockVaultWithPin', args),
  lockVault: () => ipcRenderer.invoke('mv:lockVault'),
  removeKnownVault: (vaultPath) => ipcRenderer.invoke('mv:removeKnownVault', vaultPath),
  saveManifest: (manifest) => ipcRenderer.invoke('mv:saveManifest', manifest),
  importPaths: (args) => ipcRenderer.invoke('mv:importPaths', args),
  returnItemToOriginalPath: (args) => ipcRenderer.invoke('mv:returnItemToOriginalPath', args),
  returnTransactionToOriginalPath: (args) =>
    ipcRenderer.invoke('mv:returnTransactionToOriginalPath', args),
  storeBufferBlob: (bytes) => ipcRenderer.invoke('mv:storeBufferBlob', bytes),
  readBlobBytes: (blobId) => ipcRenderer.invoke('mv:readBlobBytes', blobId),
  readBlobText: (blobId) => ipcRenderer.invoke('mv:readBlobText', blobId),
  updateFileBlobText: (itemId, text) => ipcRenderer.invoke('mv:updateFileBlobText', { itemId, text }),
  updateFileBlobBytes: (itemId, bytes) =>
    ipcRenderer.invoke('mv:updateFileBlobBytes', { itemId, bytes }),
  permanentlyDeleteItem: (itemId) => ipcRenderer.invoke('mv:permanentlyDeleteItem', itemId),
  exportItemDecrypted: (itemId) => ipcRenderer.invoke('mv:exportItemDecrypted', itemId),
  changePassword: (currentPassword, newPassword) =>
    ipcRenderer.invoke('mv:changePassword', { currentPassword, newPassword }),
  configureDuressPassword: (masterPassword, duressPassword) =>
    ipcRenderer.invoke('mv:configureDuressPassword', { masterPassword, duressPassword }),
  generateRecoveryKey: (masterPassword) =>
    ipcRenderer.invoke('mv:generateRecoveryKey', { masterPassword }),
  runIntegrityAudit: () => ipcRenderer.invoke('mv:runIntegrityAudit'),
  getMemoryTelemetry: () => ipcRenderer.invoke('mv:getMemoryTelemetry'),
  trimMemory: () => ipcRenderer.invoke('mv:trimMemory'),
  showUpdateNotification: (args) => ipcRenderer.invoke('mv:showUpdateNotification', args),
  setScreenShield: (enabled) => ipcRenderer.invoke('mv:setScreenShield', enabled),
  setSleepAutoLock: (enabled) => ipcRenderer.invoke('mv:setSleepAutoLock', enabled),
  hideToTray: () => ipcRenderer.invoke('mv:hideToTray'),
  windowMinimize: () => ipcRenderer.invoke('mv:windowMinimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('mv:windowToggleMaximize'),
  windowClose: () => ipcRenderer.invoke('mv:windowClose'),
  windowIsMaximized: () => ipcRenderer.invoke('mv:windowIsMaximized'),
  onWindowMaximizedChange: (callback) => {
    const listener = (_evt: Electron.IpcRendererEvent, isMax: boolean) => callback(isMax);
    ipcRenderer.on('mv:window-maximized', listener);
    return () => ipcRenderer.removeListener('mv:window-maximized', listener);
  },
  exportEncryptedBackup: () => ipcRenderer.invoke('mv:exportEncryptedBackup'),
  importEncryptedBackup: () => ipcRenderer.invoke('mv:importEncryptedBackup'),
  copySecret: (text, clearAfterSec) =>
    ipcRenderer.invoke('mv:copySecret', { text, clearAfterSec }),
  clearClipboardNow: () => ipcRenderer.invoke('mv:clearClipboardNow'),
  openExternalUrl: (url) => ipcRenderer.invoke('mv:openExternalUrl', url),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  onVaultLocked: (callback) => {
    const listener = (_evt: Electron.IpcRendererEvent, reason: string) => callback(reason);
    ipcRenderer.on('mv:vault-locked', listener);
    return () => ipcRenderer.removeListener('mv:vault-locked', listener);
  },
  onClipboardCleared: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('mv:clipboard-cleared', listener);
    return () => ipcRenderer.removeListener('mv:clipboard-cleared', listener);
  },
  onQuickSearch: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('mv:open-quick-search', listener);
    return () => ipcRenderer.removeListener('mv:open-quick-search', listener);
  },
  onOpenUpdates: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('mv:open-updates', listener);
    return () => ipcRenderer.removeListener('mv:open-updates', listener);
  },
  mvDropStartSession: (options) => ipcRenderer.invoke('mv:dropStartSession', options),
  mvDropSetOptions: (options) => ipcRenderer.invoke('mv:dropSetOptions', options),
  mvDropSyncWithPeer: (args) => ipcRenderer.invoke('mv:dropSyncWithPeer', args),
  mvDropSyncTrustedPeer: (args) => ipcRenderer.invoke('mv:dropSyncTrustedPeer', args),
  mvDropForgetTrustedPeer: (peerId) => ipcRenderer.invoke('mv:dropForgetTrustedPeer', peerId),
  mvDropEnsureFirewall: () => ipcRenderer.invoke('mv:dropEnsureFirewall'),
  mvDropStartUsbBridge: () => ipcRenderer.invoke('mv:dropStartUsbBridge'),
  mvDropExportFile: (args) => ipcRenderer.invoke('mv:dropExportFile', args),
  mvDropImportFile: (args) => ipcRenderer.invoke('mv:dropImportFile', args),
  mvDropStopSession: () => ipcRenderer.invoke('mv:dropStopSession'),
  mvDropGetStatus: () => ipcRenderer.invoke('mv:dropGetStatus'),
  mvDropListIncoming: () => ipcRenderer.invoke('mv:dropListIncoming'),
  mvDropStageItems: (args) => ipcRenderer.invoke('mv:dropStageItems', args),
  mvDropSendDirect: (args) => ipcRenderer.invoke('mv:dropSendDirect', args),
  mvDropAcceptOffer: (args) => ipcRenderer.invoke('mv:dropAcceptOffer', args),
  mvDropDeclineOffer: (offerId) => ipcRenderer.invoke('mv:dropDeclineOffer', offerId),
  onMvDropEvent: (callback) => {
    const listener = (_evt: Electron.IpcRendererEvent, event: string, payload?: unknown) =>
      callback(event, payload);
    ipcRenderer.on('mv:drop-event', listener);
    return () => ipcRenderer.removeListener('mv:drop-event', listener);
  },
  mvChatStart: () => ipcRenderer.invoke('mv:chatStart'),
  mvChatStop: () => ipcRenderer.invoke('mv:chatStop'),
  mvChatSetRadarVisible: (visible) => ipcRenderer.invoke('mv:chatSetRadarVisible', visible),
  mvChatMarkRead: (chatId) => ipcRenderer.invoke('mv:chatMarkRead', chatId),
  mvChatGetState: () => ipcRenderer.invoke('mv:chatGetState'),
  mvChatUpdateProfile: (patch) => ipcRenderer.invoke('mv:chatUpdateProfile', patch),
  mvChatDiscoverIp: (args) => ipcRenderer.invoke('mv:chatDiscoverIp', args),
  mvChatScanBluetooth: (deepInquiry) => ipcRenderer.invoke('mv:chatScanBluetooth', deepInquiry),
  mvChatProbeBluetoothMac: (btMac) => ipcRenderer.invoke('mv:chatProbeBluetoothMac', btMac),
  mvChatStartWithPeer: (peerId) => ipcRenderer.invoke('mv:chatStartWithPeer', peerId),
  mvChatAccept: (chatId) => ipcRenderer.invoke('mv:chatAccept', chatId),
  mvChatDecline: (chatId) => ipcRenderer.invoke('mv:chatDecline', chatId),
  mvChatSendText: (args) => ipcRenderer.invoke('mv:chatSendText', args),
  mvChatSendTyping: (chatId) => ipcRenderer.invoke('mv:chatSendTyping', chatId),
  mvChatSendVoiceNote: (args) => ipcRenderer.invoke('mv:chatSendVoiceNote', args),
  mvChatSendPhoto: (args) => ipcRenderer.invoke('mv:chatSendPhoto', args),
  mvChatRevealViewOncePhoto: (args) => ipcRenderer.invoke('mv:chatRevealViewOncePhoto', args),
  mvChatSetVerifiedContact: (args) => ipcRenderer.invoke('mv:chatSetVerifiedContact', args),
  mvChatSendVaultItems: (args) => ipcRenderer.invoke('mv:chatSendVaultItems', args),
  mvChatSaveSharedItems: (args) => ipcRenderer.invoke('mv:chatSaveSharedItems', args),
  mvChatSetTtl: (args) => ipcRenderer.invoke('mv:chatSetTtl', args),
  mvChatBurn: (chatId) => ipcRenderer.invoke('mv:chatBurn', chatId),
  onMvChatUpdate: (callback) => {
    const listener = (_evt: Electron.IpcRendererEvent, state: Parameters<typeof callback>[0]) =>
      callback(state);
    ipcRenderer.on('mv:chat-update', listener);
    return () => ipcRenderer.removeListener('mv:chat-update', listener);
  },
  checkForUpdates: () => ipcRenderer.invoke('mv:checkForUpdates'),
  installUpdate: (check) => ipcRenderer.invoke('mv:installUpdate', check),
  onUpdateProgress: (callback) => {
    const listener = (_evt: Electron.IpcRendererEvent, ev: Parameters<typeof callback>[0]) =>
      callback(ev);
    ipcRenderer.on('mv:update-progress', listener);
    return () => ipcRenderer.removeListener('mv:update-progress', listener);
  },
};

contextBridge.exposeInMainWorld('mvApi', api);
