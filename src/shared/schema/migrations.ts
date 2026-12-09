import type { VaultManifest, VaultSettings } from '../types';

export const CURRENT_SCHEMA_VERSION = 3;

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  autoLockMinutes: 5,
  clipboardClearSeconds: 20,
  shredOriginalsByDefault: false,
  activeThemeId: 'phosphor-green',
  readableBodyFont: true,
  soundEnabled: false,
  fxIntensity: 75,
  rainSpeed: 5,
  rainDensity: 6,
  scanlinesEnabled: true,
  hasSeenGuide: false,
  screenShieldEnabled: true,
  lockOnSleepEnabled: true,
  autoCheckUpdates: true,
  updateNotificationsEnabled: true,
  operatorCallsign: 'OPERATOR-01',
};

export function createInitialManifest(vaultId: string, name: string): VaultManifest {
  const now = new Date().toISOString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    vaultId,
    name,
    createdAt: now,
    updatedAt: now,
    folders: [
      { id: 'fld-people', name: 'PEOPLE', parentId: null, icon: 'people', createdAt: now, updatedAt: now },
      { id: 'fld-passwords', name: 'PASSWORDS & ACCOUNTS', parentId: null, icon: 'keys', createdAt: now, updatedAt: now },
      { id: 'fld-docs', name: 'DOCUMENTS', parentId: null, icon: 'docs', createdAt: now, updatedAt: now },
      { id: 'fld-photos', name: 'PHOTO BOOKS', parentId: null, icon: 'photos', createdAt: now, updatedAt: now },
      { id: 'fld-media', name: 'VIDEOS & AUDIO', parentId: null, icon: 'video', createdAt: now, updatedAt: now },
      { id: 'fld-links', name: 'LINKS & INTEL', parentId: null, icon: 'links', createdAt: now, updatedAt: now },
    ],
    items: [],
    customTemplates: [
      {
        id: 'tpl-crypto-wallet',
        name: 'Crypto Wallet / Seed',
        icon: 'shield',
        description: 'Hardware wallet, seed phrase, derivation path & PIN',
        createdAt: now,
        fields: [
          { key: 'network', label: 'Network / Asset', type: 'text', placeholder: 'Bitcoin, Ethereum, Solana...' },
          { key: 'address', label: 'Public Address', type: 'text', placeholder: '0x...' },
          { key: 'seedPhrase', label: 'Seed Phrase (12/24 words)', type: 'secret', placeholder: 'word1 word2 ...' },
          { key: 'pin', label: 'PIN / Passphrase', type: 'secret', placeholder: 'Optional passphrase' },
          { key: 'notes', label: 'Storage Notes', type: 'multiline', placeholder: 'Where hardware backup is kept' },
        ],
      },
      {
        id: 'tpl-id-card',
        name: 'Identity / Passport',
        icon: 'docs',
        description: 'Government ID, passport number, issue & expiry dates',
        createdAt: now,
        fields: [
          { key: 'docType', label: 'Document Type', type: 'text', placeholder: 'Passport, National ID, Driver License' },
          { key: 'number', label: 'Document Number', type: 'secret', placeholder: 'ID number' },
          { key: 'holder', label: 'Full Name on ID', type: 'text', placeholder: 'Legal name' },
          { key: 'issued', label: 'Issue Date', type: 'date' },
          { key: 'expires', label: 'Expiry Date', type: 'date' },
          { key: 'country', label: 'Issuing Country', type: 'text' },
        ],
      },
    ],
    customThemes: [],
    transactions: [],
    recentItemIds: [],
    settings: { ...DEFAULT_VAULT_SETTINGS },
    pdfBookmarks: {},
  };
}

/**
 * Lossless schema migration pipeline so older MV vaults upgrade automatically without data loss.
 */
export function migrateManifest(raw: unknown): VaultManifest {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<VaultManifest>;
  const now = new Date().toISOString();

  const migrated: VaultManifest = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    vaultId: input.vaultId || 'unknown',
    name: input.name || 'MV VAULT',
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
    folders: Array.isArray(input.folders) ? input.folders : [],
    items: Array.isArray(input.items) ? input.items : [],
    customTemplates: Array.isArray(input.customTemplates) ? input.customTemplates : [],
    customThemes: Array.isArray(input.customThemes) ? input.customThemes : [],
    transactions: Array.isArray(input.transactions) ? input.transactions : [],
    recentItemIds: Array.isArray(input.recentItemIds) ? input.recentItemIds : [],
    settings: {
      ...DEFAULT_VAULT_SETTINGS,
      ...(input.settings || {}),
    },
    pdfBookmarks: input.pdfBookmarks && typeof input.pdfBookmarks === 'object' ? input.pdfBookmarks : {},
  };

  return migrated;
}
