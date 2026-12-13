export type VaultRole = 'primary' | 'duress';

export interface ScryptParams {
  alg: 'scrypt';
  N: number;
  r: number;
  p: number;
  keyLen: number;
  saltBase64: string;
}

export interface EncryptedKeySlot {
  slotId: string;
  kdf: ScryptParams;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

export interface VaultHeader {
  format: 'MV-VAULT';
  schemaVersion: number;
  vaultId: string;
  createdAt: string;
  updatedAt: string;
  slots: EncryptedKeySlot[];
}

export interface KeySlotPayload {
  mvkBase64: string;
  manifestBlobId: string;
  role: VaultRole;
  isRecovery?: boolean;
}

export type FolderIconId =
  | 'folder'
  | 'people'
  | 'keys'
  | 'docs'
  | 'photos'
  | 'video'
  | 'links'
  | 'code'
  | 'shield'
  | 'archive'
  | 'star';

export interface VaultFolder {
  id: string;
  name: string;
  parentId: string | null;
  icon: FolderIconId;
  color?: string;
  pinHash?: string;
  originalSourcePath?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type VaultItemKind =
  | 'file'
  | 'person'
  | 'password'
  | 'note'
  | 'link'
  | 'custom'
  | 'finance'
  | 'wifi'
  | 'seed';

export interface FilePayload {
  blobId: string;
  originalName: string;
  extension: string;
  mimeType: string;
  size: number;
  sha256: string;
  caption?: string;
  originalSourcePath?: string;
  removedFromSource?: boolean;
}

export interface CustomField {
  label: string;
  value: string;
  secret?: boolean;
}

export interface PersonPayload {
  fullName: string;
  aliases: string[];
  avatarBlobId?: string;
  phones: string[];
  emails: string[];
  socials: { platform: string; handle: string }[];
  addresses: string[];
  birthday?: string;
  organization?: string;
  relationship?: string;
  customFields: CustomField[];
  linkedItemIds: string[];
}

export type PasswordCategory =
  | 'email'
  | 'banking'
  | 'social'
  | 'work'
  | 'gaming'
  | 'dev'
  | 'other';

export interface PasswordHistoryEntry {
  password: string;
  changedAt: string;
}

export interface PasswordPayload {
  service: string;
  username: string;
  email?: string;
  password: string;
  url?: string;
  category?: PasswordCategory;
  totpSecret?: string;
  recoveryCodes: string[];
  customFields: CustomField[];
  passwordHistory?: PasswordHistoryEntry[];
  passwordUpdatedAt?: string;
}

export interface NotePayload {
  content: string;
  format: 'markdown' | 'plain' | 'code';
  language?: string;
}

export interface LinkPayload {
  url: string;
  description: string;
  category?: string;
}

export type FinanceEntryType = 'owed-to-me' | 'i-owe' | 'cash' | 'expense';

export interface FinancePaymentEntry {
  id: string;
  amount: number;
  at: string;
  note?: string;
}

export interface FinancePayload {
  entryType: FinanceEntryType;
  counterparty: string;
  amount: number;
  paidAmount?: number;
  currency: string;
  settled: boolean;
  dueDate?: string;
  note?: string;
  payments?: FinancePaymentEntry[];
  receiptBlobId?: string;
}

export interface WifiPayload {
  ssid: string;
  password: string;
  security: 'WPA' | 'WEP' | 'nopass';
  hidden?: boolean;
}

export interface SeedPhrasePayload {
  walletName: string;
  words: string[];
  passphrase?: string;
  derivationPath?: string;
}

export interface CustomRecordPayload {
  templateId: string;
  values: Record<string, string>;
}

export interface ItemLinkEdge {
  targetId: string;
  label?: string;
}

export interface VaultItem {
  id: string;
  kind: VaultItemKind;
  folderId: string | null;
  title: string;
  tags: string[];
  favorite: boolean;
  notes?: string;
  linkedItemIds?: string[];
  links?: ItemLinkEdge[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  file?: FilePayload;
  person?: PersonPayload;
  password?: PasswordPayload;
  note?: NotePayload;
  link?: LinkPayload;
  custom?: CustomRecordPayload;
  finance?: FinancePayload;
  wifi?: WifiPayload;
  seed?: SeedPhrasePayload;
}

export type TemplateFieldType = 'text' | 'secret' | 'multiline' | 'url' | 'date' | 'tags';

export interface TemplateFieldDef {
  key: string;
  label: string;
  type: TemplateFieldType;
  placeholder?: string;
}

export interface CustomTemplate {
  id: string;
  name: string;
  icon: FolderIconId;
  description: string;
  fields: TemplateFieldDef[];
  createdAt: string;
}

export type MatrixGlyphSet = 'katakana' | 'hex' | 'binary' | 'blocks' | 'cipher';

export interface ThemeConfig {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
  bg: string;
  bgPanel: string;
  bgElevated: string;
  primary: string;
  primaryBright: string;
  primaryDim: string;
  accent: string;
  danger: string;
  warning: string;
  border: string;
  text: string;
  textMuted: string;
  rainColor: string;
  rainHead: string;
  glyphSet: MatrixGlyphSet;
  glowStrength: number;
}

export type TransactionAction =
  | 'COPY_IN'
  | 'MOVE_IN'
  | 'RETURN_TO_PC'
  | 'EXPORT_COPY'
  | 'SHRED_FOREVER';

export interface VaultTransaction {
  id: string;
  timestamp: string;
  action: TransactionAction;
  targetType: 'file' | 'folder';
  title: string;
  sourcePath?: string;
  itemIds: string[];
  folderId?: string | null;
  totalFiles: number;
  totalBytes: number;
  sha256?: string;
  verified: boolean;
  returnedAt?: string | null;
  notes?: string;
}

export interface TrustedSyncPeer {
  peerId: string;
  deviceName: string;
  trustedKeyBase64: string;
  lastIps: string[];
  port: number;
  btMac?: string | null;
  relayUrl?: string;
  pairedAt: string;
  lastSyncedAt?: string;
}

export interface ChatProfile {
  profileId: string;
  displayName: string;
  handle: string;
  bio?: string;
  avatarColor: string;
}

export interface VerifiedChatPeerRecord {
  displayName: string;
  safetyCode: string;
  verifiedAt: string;
}

export interface VaultSettings {
  autoLockMinutes: number;
  clipboardClearSeconds: number;
  shredOriginalsByDefault: boolean;
  activeThemeId: string;
  readableBodyFont: boolean;
  soundEnabled: boolean;
  fxIntensity: number;
  rainSpeed: number;
  rainDensity: number;
  scanlinesEnabled: boolean;
  hasSeenGuide?: boolean;
  screenShieldEnabled: boolean;
  lockOnSleepEnabled: boolean;
  autoCheckUpdates?: boolean;
  updateNotificationsEnabled?: boolean;
  operatorCallsign: string;
  trustedPeers?: TrustedSyncPeer[];
  chatProfile?: ChatProfile;
  usdToIqdRate?: number;
  verifiedChatPeers?: Record<string, VerifiedChatPeerRecord>;
}

export interface VaultManifest {
  schemaVersion: number;
  vaultId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folders: VaultFolder[];
  items: VaultItem[];
  customTemplates: CustomTemplate[];
  customThemes: ThemeConfig[];
  transactions: VaultTransaction[];
  recentItemIds: string[];
  settings: VaultSettings;
  pdfBookmarks: Record<string, number[]>;
}

export interface KnownVaultEntry {
  id: string;
  label: string;
  path: string;
  lastOpenedAt: string;
}

export interface UnlockResult {
  vaultPath: string;
  role: VaultRole;
  manifest: VaultManifest;
  hasDuressSlot: boolean;
}

export type ImportTransferMode = 'copy' | 'move' | 'move-shred';

export interface ImportResult {
  importedItems: VaultItem[];
  createdFolders: VaultFolder[];
  removedOriginalsCount: number;
  shreddedCount: number;
  transactions: VaultTransaction[];
  errors: string[];
}

export interface ReturnToPcResult {
  restoredCount: number;
  restoredPaths: string[];
  removedFromVault: boolean;
  errors: string[];
}

export interface PasswordHealthFinding {
  itemId: string;
  title: string;
  score: number;
  issues: string[];
}

export interface IntegrityAuditReport {
  checkedAt: string;
  totalReferencedBlobs: number;
  verifiedBlobs: number;
  corruptedBlobs: { blobId: string; itemTitle: string; reason: string }[];
  missingBlobs: { blobId: string; itemTitle: string }[];
  totalChunksVerified: number;
  passwordFindings: PasswordHealthFinding[];
  reusedPasswordGroups: { count: number; itemTitles: string[] }[];
  encryptionSpec: string;
  vaultSchemaVersion: number;
}

export interface ProcessMemoryTelemetry {
  rssMb: number;
  heapUsedMb: number;
  externalMb: number;
}
