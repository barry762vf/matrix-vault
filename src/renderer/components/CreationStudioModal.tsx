import React, { useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Wand2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CustomField,
  CustomTemplate,
  FolderIconId,
  PasswordCategory,
  TemplateFieldDef,
  TemplateFieldType,
  VaultFolder,
  VaultItem,
  VaultItemKind,
} from '../../shared/types';
import { generateSecurePassword, scorePasswordStrength } from '../../shared/totp';
import { hashFolderPin } from '../../shared/folderPin';
import { FolderBadgeIcon } from './Icons';
import { retroSfx } from '../audio/retroSfx';

export type StudioCreationKind =
  | 'password'
  | 'person'
  | 'note'
  | 'wifi'
  | 'seed'
  | 'excel'
  | 'html'
  | 'link'
  | 'custom'
  | 'folder'
  | 'intake';

interface CreationStudioModalProps {
  mode: 'create' | 'edit';
  initialKind: StudioCreationKind;
  existingItem?: VaultItem | null;
  activeFolderId: string | null;
  folders: VaultFolder[];
  customTemplates: CustomTemplate[];
  onSaveItem: (item: VaultItem) => void;
  onCreateSpreadsheet: (
    name: string,
    folderId: string | null,
    rows: string[][],
    sheetName: string
  ) => Promise<void>;
  onCreateHtmlPage: (name: string, folderId: string | null, html: string) => Promise<void>;
  onCreateFolder: (folder: {
    id: string;
    name: string;
    parentId: string | null;
    icon: FolderIconId;
    color: string;
    pinHash?: string;
  }) => Promise<void>;
  onLaunchIntake: (targetFolderId: string | null) => void;
  onCreateTemplate: (template: CustomTemplate) => void;
  onClose: () => void;
}

const QUICK_APP_PRESETS: Array<{
  name: string;
  url: string;
  category: PasswordCategory;
}> = [
  { name: 'Instagram', url: 'https://www.instagram.com/accounts/login/', category: 'social' },
  { name: 'Facebook', url: 'https://www.facebook.com/login/', category: 'social' },
  { name: 'Gmail', url: 'https://accounts.google.com/', category: 'email' },
  { name: 'GitHub', url: 'https://github.com/login', category: 'dev' },
  { name: 'Discord', url: 'https://discord.com/login', category: 'social' },
  { name: 'X / Twitter', url: 'https://x.com/i/flow/login', category: 'social' },
  { name: 'Steam', url: 'https://store.steampowered.com/login/', category: 'gaming' },
];

const PASSWORD_CATEGORIES: Array<{ id: PasswordCategory; label: string }> = [
  { id: 'email', label: 'Email' },
  { id: 'banking', label: 'Banking' },
  { id: 'social', label: 'Social' },
  { id: 'work', label: 'Work' },
  { id: 'dev', label: 'Dev' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'other', label: 'Other' },
];

const NOTE_TEMPLATES = [
  { id: 'blank', label: 'Blank Note', title: '', content: '' },
  {
    id: 'checklist',
    label: 'Checklist',
    title: 'Mission Checklist',
    content: '# Checklist\n\n- [ ] First priority task\n- [ ] Second priority task\n- [ ] Verify backup & archive\n',
  },
  {
    id: 'intel',
    label: 'Intel Brief',
    title: 'Intel Brief',
    content:
      '# Intel Brief\n\n## Summary\nKey context and findings...\n\n## Verified Details\n- Source:\n- Date:\n\n## Next Actions\n- [ ] Follow up\n',
  },
  {
    id: 'keys',
    label: 'Server / API Keys',
    title: 'Server Credentials',
    content:
      '# Environment & API Keys\n\nHost: \nRegion: \nAPI_KEY=\nSSH_FINGERPRINT=\n\n## Rotation Notes\n- [ ] Rotate keys quarterly\n',
  },
];

const SHEET_TEMPLATES = [
  {
    id: 'blank',
    label: 'Blank Sheet',
    defaultName: 'Encrypted Sheet',
    sheetName: 'Sheet1',
    rows: [
      ['Title', 'Category', 'Details', 'Status'],
      ['', '', '', ''],
      ['', '', '', ''],
    ],
  },
  {
    id: 'budget',
    label: 'Budget Tracker',
    defaultName: 'Private Budget',
    sheetName: 'Budget',
    rows: [
      ['Date', 'Item', 'Category', 'Amount', 'Notes'],
      [new Date().toISOString().slice(0, 10), 'Initial Entry', 'General', '0.00', ''],
    ],
  },
  {
    id: 'contacts',
    label: 'Contact Directory',
    defaultName: 'Contact Sheet',
    sheetName: 'Contacts',
    rows: [
      ['Name', 'Role', 'Phone', 'Email', 'Organization'],
      ['', '', '', '', ''],
    ],
  },
  {
    id: 'project',
    label: 'Project Tracker',
    defaultName: 'Project Plan',
    sheetName: 'Roadmap',
    rows: [
      ['Milestone', 'Owner', 'Priority', 'Status', 'Due Date'],
      ['Phase 1', '', 'High', 'In Progress', ''],
    ],
  },
];

const HTML_TEMPLATES = [
  {
    id: 'matrix-page',
    label: 'Matrix Briefing Page',
    defaultName: 'Briefing Page',
    build: (title: string) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #060b09; color: #eef6f2; padding: 40px; line-height: 1.65; }
    h1 { color: #10e87a; margin-top: 0; }
    .card { border: 1px solid rgba(16,232,122,0.28); background: #0c1511; padding: 28px; border-radius: 16px; max-width: 760px; margin: 0 auto; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>Switch to <strong>Source / Edit</strong> inside MV to customize this offline encrypted page.</p>
  </div>
</body>
</html>`,
  },
  {
    id: 'dashboard',
    label: 'Offline Dashboard',
    defaultName: 'Private Dashboard',
    build: (title: string) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #050a08; color: #e2f2ea; padding: 32px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; max-width: 900px; margin: 24px auto; }
    .tile { background: #0d1712; border: 1px solid #1d3228; border-radius: 14px; padding: 20px; }
    .val { font-size: 28px; font-weight: 700; color: #10e87a; margin-top: 6px; }
  </style>
</head>
<body>
  <h1 style="max-width:900px;margin:0 auto;color:#fff">${title}</h1>
  <div class="grid">
    <div class="tile"><div>Status</div><div class="val">ACTIVE</div></div>
    <div class="tile"><div>Encryption</div><div class="val">AES-256</div></div>
    <div class="tile"><div>Mode</div><div class="val">OFFLINE</div></div>
  </div>
</body>
</html>`,
  },
];

const FOLDER_COLORS = [
  '#10e87a',
  '#22d3ee',
  '#38bdf8',
  '#f59e0b',
  '#a855f7',
  '#f43f5e',
  '#94a3b8',
];

const RAIL_ITEMS: Array<{
  id: StudioCreationKind;
  label: string;
  sub: string;
  section: 'create' | 'vault';
  icon: React.ReactNode;
  color: string;
}> = [
  {
    id: 'password',
    label: 'Password & 2FA',
    sub: 'Login, key & TOTP',
    section: 'create',
    icon: <KeyRound size={16} />,
    color: '#f59e0b',
  },
  {
    id: 'person',
    label: 'Person Dossier',
    sub: 'Contact & intel profile',
    section: 'create',
    icon: <UserPlus size={16} />,
    color: '#38bdf8',
  },
  {
    id: 'note',
    label: 'Encrypted Note',
    sub: 'Markdown & checklists',
    section: 'create',
    icon: <FileText size={16} />,
    color: '#10e87a',
  },
  {
    id: 'excel',
    label: 'Spreadsheet',
    sub: 'Clipped .xlsx workbook',
    section: 'create',
    icon: <FileSpreadsheet size={16} />,
    color: '#34d399',
  },
  {
    id: 'html',
    label: 'HTML Page',
    sub: 'Offline secret browser',
    section: 'create',
    icon: <Globe size={16} />,
    color: '#22d3ee',
  },
  {
    id: 'link',
    label: 'Web Link',
    sub: 'Encrypted bookmark',
    section: 'create',
    icon: <Link2 size={16} />,
    color: '#60a5fa',
  },
  {
    id: 'wifi',
    label: 'Wi-Fi QR Card',
    sub: 'SSID, key & join QR',
    section: 'create',
    icon: <Wifi size={16} />,
    color: '#38bdf8',
  },
  {
    id: 'seed',
    label: 'Crypto Seed',
    sub: '12/24-word recovery grid',
    section: 'create',
    icon: <Shield size={16} />,
    color: '#f59e0b',
  },
  {
    id: 'custom',
    label: 'Custom Card',
    sub: 'Reusable templates',
    section: 'create',
    icon: <Sparkles size={16} />,
    color: '#c084fc',
  },
  {
    id: 'folder',
    label: 'New Folder',
    sub: 'Color, icon & optional PIN',
    section: 'vault',
    icon: <FolderPlus size={16} />,
    color: '#10e87a',
  },
  {
    id: 'intake',
    label: 'Import / Move PC',
    sub: 'Files or folders from disk',
    section: 'vault',
    icon: <ArrowDownToLine size={16} />,
    color: '#2dd4bf',
  },
];

const PASSPHRASE_WORDS = [
  'obsidian', 'cipher', 'emerald', 'matrix', 'vector', 'quantum', 'sentinel', 'oracle',
  'zion', 'nebula', 'fortress', 'prism', 'cobalt', 'phantom', 'signal', 'vertex',
];

function smartFolderDefault(
  kind: StudioCreationKind,
  activeFolderId: string | null,
  folders: VaultFolder[]
): string | null {
  if (activeFolderId) return activeFolderId;
  const active = folders.filter((f) => !f.deletedAt);
  const byHint = (ids: string[], kw: string[]) =>
    active.find(
      (f) =>
        ids.includes(f.id) || kw.some((k) => f.name.toLowerCase().includes(k))
    )?.id ?? null;

  if (kind === 'password') return byHint(['fld-passwords'], ['password', 'account', 'key']);
  if (kind === 'person') return byHint(['fld-people'], ['people', 'contact']);
  if (kind === 'note' || kind === 'excel' || kind === 'html')
    return byHint(['fld-docs'], ['doc', 'note']);
  if (kind === 'link') return byHint(['fld-links'], ['link', 'intel']);
  return null;
}

export const CreationStudioModal: React.FC<CreationStudioModalProps> = ({
  mode,
  initialKind,
  existingItem,
  activeFolderId,
  folders,
  customTemplates,
  onSaveItem,
  onCreateSpreadsheet,
  onCreateHtmlPage,
  onCreateFolder,
  onLaunchIntake,
  onCreateTemplate,
  onClose,
}) => {
  const [kind, setKind] = useState<StudioCreationKind>(
    existingItem && existingItem.kind !== 'file' && existingItem.kind !== 'finance'
      ? existingItem.kind
      : initialKind
  );
  const [customTab, setCustomTab] = useState<'record' | 'template-builder'>('record');
  const [showMoreOptions, setShowMoreOptions] = useState(mode === 'edit');

  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);

  const [title, setTitle] = useState(existingItem?.title || '');
  const [folderId, setFolderId] = useState<string | null>(() =>
    existingItem ? existingItem.folderId : smartFolderDefault(initialKind, activeFolderId, folders)
  );
  const [tagsText, setTagsText] = useState((existingItem?.tags || []).join(', '));
  const [notes, setNotes] = useState(existingItem?.notes || '');

  // Password fields
  const [service, setService] = useState(existingItem?.password?.service || '');
  const [username, setUsername] = useState(existingItem?.password?.username || '');
  const [email, setEmail] = useState(existingItem?.password?.email || '');
  const [password, setPassword] = useState(existingItem?.password?.password || '');
  const [pwdCategory, setPwdCategory] = useState<PasswordCategory>(
    existingItem?.password?.category || 'other'
  );
  const [url, setUrl] = useState(existingItem?.password?.url || existingItem?.link?.url || '');
  const [totpSecret, setTotpSecret] = useState(existingItem?.password?.totpSecret || '');
  const [recoveryText, setRecoveryText] = useState(
    (existingItem?.password?.recoveryCodes || []).join('\n')
  );
  const [genLen, setGenLen] = useState(20);

  // Person fields
  const [fullName, setFullName] = useState(existingItem?.person?.fullName || '');
  const [aliasesText, setAliasesText] = useState((existingItem?.person?.aliases || []).join(', '));
  const [phonesText, setPhonesText] = useState((existingItem?.person?.phones || []).join('\n'));
  const [emailsText, setEmailsText] = useState((existingItem?.person?.emails || []).join('\n'));
  const [addressesText, setAddressesText] = useState(
    (existingItem?.person?.addresses || []).join('\n')
  );
  const [socialsText, setSocialsText] = useState(
    (existingItem?.person?.socials || []).map((s) => `${s.platform}: ${s.handle}`).join('\n')
  );
  const [birthday, setBirthday] = useState(existingItem?.person?.birthday || '');
  const [organization, setOrganization] = useState(existingItem?.person?.organization || '');
  const [relationship, setRelationship] = useState(existingItem?.person?.relationship || '');
  const [customFields, setCustomFields] = useState<CustomField[]>(
    existingItem?.person?.customFields || existingItem?.password?.customFields || []
  );

  // Note fields
  const [noteContent, setNoteContent] = useState(existingItem?.note?.content || '');
  const [noteFormat, setNoteFormat] = useState<'markdown' | 'plain' | 'code'>(
    existingItem?.note?.format || 'markdown'
  );

  // Spreadsheet / HTML fields
  const [sheetTemplateId, setSheetTemplateId] = useState('blank');
  const [sheetFileName, setSheetFileName] = useState('Encrypted Sheet');
  const [htmlTemplateId, setHtmlTemplateId] = useState('matrix-page');
  const [htmlFileName, setHtmlFileName] = useState('Briefing Page');

  // Link fields
  const [linkDesc, setLinkDesc] = useState(existingItem?.link?.description || '');
  const [linkCategory, setLinkCategory] = useState(existingItem?.link?.category || '');

  // Wi-Fi QR Card fields
  const [wifiSsid, setWifiSsid] = useState(existingItem?.wifi?.ssid || '');
  const [wifiPassword, setWifiPassword] = useState(existingItem?.wifi?.password || '');
  const [wifiSecurity, setWifiSecurity] = useState<'WPA' | 'WEP' | 'nopass'>(
    existingItem?.wifi?.security || 'WPA'
  );
  const [wifiHidden, setWifiHidden] = useState(Boolean(existingItem?.wifi?.hidden));

  // Crypto Seed Phrase fields
  const [seedWalletName, setSeedWalletName] = useState(existingItem?.seed?.walletName || '');
  const [seedWordsText, setSeedWordsText] = useState((existingItem?.seed?.words || []).join(' '));
  const [seedPassphrase, setSeedPassphrase] = useState(existingItem?.seed?.passphrase || '');

  // Folder creation fields
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState('#10e87a');
  const [newFolderIcon, setNewFolderIcon] = useState<FolderIconId>('folder');
  const [newFolderPin, setNewFolderPin] = useState('');

  // Custom Record fields
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    existingItem?.custom?.templateId || customTemplates[0]?.id || ''
  );
  const [customValues, setCustomValues] = useState<Record<string, string>>(
    existingItem?.custom?.values || {}
  );

  // Template Builder state
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplFields, setTplFields] = useState<TemplateFieldDef[]>([
    { key: 'field_1', label: 'Primary ID', type: 'text', placeholder: '' },
    { key: 'field_2', label: 'Secret Key', type: 'secret', placeholder: '' },
  ]);

  const [busy, setBusy] = useState(false);

  const pwdScore = scorePasswordStrength(password);
  const activeTemplate = customTemplates.find((t) => t.id === selectedTemplateId);

  const handleSelectKind = (next: StudioCreationKind) => {
    retroSfx.click();
    if (next === 'intake') {
      onClose();
      onLaunchIntake(activeFolderId);
      return;
    }
    setKind(next);
    if (mode === 'create') {
      setFolderId(smartFolderDefault(next, activeFolderId, folders));
    }
  };

  const handleGenRandom = () => {
    retroSfx.clipSnap();
    setPassword(
      generateSecurePassword({
        length: genLen,
        uppercase: true,
        lowercase: true,
        numbers: true,
        symbols: true,
      })
    );
  };

  const handleGenPassphrase = () => {
    retroSfx.clipSnap();
    const arr = new Uint32Array(4);
    crypto.getRandomValues(arr);
    const words = Array.from(arr, (n) => PASSPHRASE_WORDS[n % PASSPHRASE_WORDS.length]);
    setPassword(`${words.join('-')}-${(arr[0] % 90) + 10}`);
  };

  const handleSaveNewTemplate = () => {
    if (!tplName.trim() || tplFields.length === 0) return;
    const newTpl: CustomTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 10)}`,
      name: tplName.trim(),
      icon: 'shield',
      description: tplDesc.trim() || 'Custom encrypted template',
      fields: tplFields
        .filter((f) => f.label.trim())
        .map((f, i) => ({
          ...f,
          key: f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_') + `_${i}`,
        })),
      createdAt: new Date().toISOString(),
    };
    onCreateTemplate(newTpl);
    setSelectedTemplateId(newTpl.id);
    setCustomTab('record');
    setTplName('');
    setTplDesc('');
    retroSfx.success();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (kind === 'excel') {
        const tpl = SHEET_TEMPLATES.find((t) => t.id === sheetTemplateId) || SHEET_TEMPLATES[0];
        await onCreateSpreadsheet(
          sheetFileName.trim() || tpl.defaultName,
          folderId,
          tpl.rows,
          tpl.sheetName
        );
        onClose();
        return;
      }

      if (kind === 'html') {
        const tpl = HTML_TEMPLATES.find((t) => t.id === htmlTemplateId) || HTML_TEMPLATES[0];
        const finalTitle = htmlFileName.trim() || tpl.defaultName;
        await onCreateHtmlPage(finalTitle, folderId, tpl.build(finalTitle));
        onClose();
        return;
      }

      if (kind === 'folder') {
        if (!newFolderName.trim()) return;
        const newId = `fld-${crypto.randomUUID().slice(0, 10)}`;
        const pinHash =
          newFolderPin.trim().length >= 4
            ? await hashFolderPin(newId, newFolderPin.trim())
            : undefined;
        await onCreateFolder({
          id: newId,
          name: newFolderName.trim(),
          parentId: folderId,
          icon: newFolderIcon,
          color: newFolderColor,
          pinHash,
        });
        onClose();
        return;
      }

      // Structured VaultItem (password, person, note, link, custom)
      const now = new Date().toISOString();
      const tags = tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const resolvedTitle =
        title.trim() ||
        (kind === 'person'
          ? fullName.trim()
          : kind === 'password'
            ? service.trim()
            : kind === 'wifi'
              ? wifiSsid.trim()
              : kind === 'seed'
                ? seedWalletName.trim()
                : '') ||
        'Untitled Entry';

      const base: VaultItem = {
        id: existingItem?.id || `itm-${crypto.randomUUID().slice(0, 12)}`,
        kind: kind as Exclude<VaultItemKind, 'file'>,
        folderId,
        title: resolvedTitle,
        tags,
        favorite: existingItem?.favorite || false,
        notes: notes.trim() || undefined,
        linkedItemIds: existingItem?.linkedItemIds,
        links: existingItem?.links,
        createdAt: existingItem?.createdAt || now,
        updatedAt: now,
      };

      if (kind === 'password') {
        const prevPwd = existingItem?.password?.password;
        const prevHistory = existingItem?.password?.passwordHistory || [];
        const nextHistory =
          prevPwd && prevPwd !== password
            ? [{ password: prevPwd, changedAt: now }, ...prevHistory].slice(0, 15)
            : prevHistory;

        base.password = {
          service: service.trim() || resolvedTitle,
          username: username.trim(),
          email: email.trim() || undefined,
          password,
          url: url.trim() || undefined,
          category: pwdCategory,
          totpSecret: totpSecret.trim() || undefined,
          recoveryCodes: recoveryText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          customFields: customFields.filter((f) => f.label.trim()),
          passwordHistory: nextHistory,
          passwordUpdatedAt:
            prevPwd && prevPwd !== password
              ? now
              : existingItem?.password?.passwordUpdatedAt || now,
        };
      } else if (kind === 'person') {
        const socials = socialsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const idx = line.indexOf(':');
            if (idx === -1) return { platform: 'Social', handle: line };
            return { platform: line.slice(0, idx).trim(), handle: line.slice(idx + 1).trim() };
          });

        base.person = {
          fullName: fullName.trim() || resolvedTitle,
          aliases: aliasesText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          avatarBlobId: existingItem?.person?.avatarBlobId,
          phones: phonesText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          emails: emailsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          addresses: addressesText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          socials,
          birthday: birthday.trim() || undefined,
          organization: organization.trim() || undefined,
          relationship: relationship.trim() || undefined,
          customFields: customFields.filter((f) => f.label.trim()),
          linkedItemIds: existingItem?.person?.linkedItemIds || [],
        };
      } else if (kind === 'note') {
        base.note = {
          content: noteContent,
          format: noteFormat,
        };
      } else if (kind === 'link') {
        base.link = {
          url: url.trim(),
          description: linkDesc.trim(),
          category: linkCategory.trim() || undefined,
        };
      } else if (kind === 'wifi') {
        base.wifi = {
          ssid: wifiSsid.trim() || resolvedTitle,
          password: wifiPassword,
          security: wifiSecurity,
          hidden: wifiHidden,
        };
      } else if (kind === 'seed') {
        const words = seedWordsText
          .trim()
          .split(/\s+/)
          .map((w) => w.trim())
          .filter(Boolean);
        base.seed = {
          walletName: seedWalletName.trim() || resolvedTitle,
          words,
          passphrase: seedPassphrase.trim() || undefined,
        };
      } else if (kind === 'custom') {
        base.custom = {
          templateId: selectedTemplateId,
          values: customValues,
        };
      }

      retroSfx.success();
      onSaveItem(base);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 mv-fade-in"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative mv-glass mv-matrix-rim w-full max-w-4xl h-[82vh] max-h-[760px] flex overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.9)]"
      >
        {/* LEFT SYSTEMATIC TYPE RAIL (Shown in Create Mode) */}
        {mode === 'create' && (
          <aside className="w-60 shrink-0 border-r border-[var(--mv-border)] bg-black/35 p-3 flex flex-col gap-4 overflow-auto">
            <div>
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                Create in Vault
              </div>
              <div className="space-y-0.5">
                {RAIL_ITEMS.filter((r) => r.section === 'create').map((r) => {
                  const active = kind === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelectKind(r.id)}
                      className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center gap-2.5 transition-all ${
                        active
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white ring-1 ring-[var(--mv-primary)]/40'
                          : 'text-[var(--mv-text-muted)] hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${r.color} 15%, transparent)`,
                          color: r.color,
                        }}
                      >
                        {r.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{r.label}</div>
                        <div className="text-[10px] opacity-70 truncate">{r.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-[var(--mv-border)] pt-3">
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                Organize &amp; Import
              </div>
              <div className="space-y-0.5">
                {RAIL_ITEMS.filter((r) => r.section === 'vault').map((r) => {
                  const active = kind === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelectKind(r.id)}
                      className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center gap-2.5 transition-all ${
                        active
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white ring-1 ring-[var(--mv-primary)]/40'
                          : 'text-[var(--mv-text-muted)] hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${r.color} 15%, transparent)`,
                          color: r.color,
                        }}
                      >
                        {r.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{r.label}</div>
                        <div className="text-[10px] opacity-70 truncate">{r.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        )}

        {/* RIGHT CLEAN APPLE STUDIO FORM */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--mv-border)] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="mv-font-display text-base font-bold text-white">
                {mode === 'edit'
                  ? `Edit ${RAIL_ITEMS.find((r) => r.id === kind)?.label || 'Entry'}`
                  : RAIL_ITEMS.find((r) => r.id === kind)?.label || 'Create'}
              </div>
              {kind === 'custom' && (
                <div className="flex rounded-lg border border-[var(--mv-border)] overflow-hidden bg-black/30 text-xs">
                  <button
                    type="button"
                    onClick={() => setCustomTab('record')}
                    className={`px-2.5 py-1 ${customTab === 'record' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)]'}`}
                  >
                    Fill Card
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomTab('template-builder')}
                    className={`px-2.5 py-1 border-l border-[var(--mv-border)] ${customTab === 'template-builder' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)]'}`}
                  >
                    + Build Template
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
            >
              <X size={16} />
            </button>
          </div>

          {kind === 'custom' && customTab === 'template-builder' ? (
            <div className="flex-1 overflow-auto p-6 space-y-4 text-xs">
              <p className="text-[var(--mv-text-muted)]">
                Design a reusable encrypted card layout (e.g. Bank Card, Passport, Software License).
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[var(--mv-text-muted)]">Template Name</span>
                  <input
                    className="mv-input w-full"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="e.g. Hardware Wallet"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--mv-text-muted)]">Description</span>
                  <input
                    className="mv-input w-full"
                    value={tplDesc}
                    onChange={(e) => setTplDesc(e.target.value)}
                    placeholder="Short summary"
                  />
                </label>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Fields</span>
                  <button
                    type="button"
                    className="mv-btn py-1 px-2.5 text-xs"
                    onClick={() =>
                      setTplFields((p) => [
                        ...p,
                        { key: `f_${p.length + 1}`, label: '', type: 'text' },
                      ])
                    }
                  >
                    <Plus size={12} /> Add Field
                  </button>
                </div>
                {tplFields.map((f, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      className="mv-input flex-1"
                      placeholder="Field label"
                      value={f.label}
                      onChange={(e) =>
                        setTplFields((p) =>
                          p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                        )
                      }
                    />
                    <select
                      className="mv-input w-36"
                      value={f.type}
                      onChange={(e) =>
                        setTplFields((p) =>
                          p.map((x, i) =>
                            i === idx ? { ...x, type: e.target.value as TemplateFieldType } : x
                          )
                        )
                      }
                    >
                      <option value="text">Text</option>
                      <option value="secret">Secret (Masked)</option>
                      <option value="multiline">Multiline</option>
                      <option value="url">URL</option>
                      <option value="date">Date</option>
                    </select>
                    <button
                      type="button"
                      className="mv-btn mv-btn-ghost p-2 hover:!text-rose-400"
                      onClick={() => setTplFields((p) => p.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--mv-border)]">
                <button type="button" className="mv-btn mv-btn-ghost" onClick={() => setCustomTab('record')}>
                  Back
                </button>
                <button type="button" className="mv-btn mv-btn-primary" onClick={handleSaveNewTemplate}>
                  Save Template
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-auto p-6 space-y-5 text-xs">
                {/* FOLDER CREATION FORM */}
                {kind === 'folder' && (
                  <div className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Folder Name</span>
                        <input
                          className="mv-input w-full"
                          placeholder="e.g. Finances, Secret Projects..."
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          autoFocus
                          required
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Parent Folder</span>
                        <select
                          className="mv-input w-full"
                          value={folderId || ''}
                          onChange={(e) => setFolderId(e.target.value || null)}
                        >
                          <option value="">Root (Top Level)</option>
                          {activeFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[var(--mv-text-muted)] font-medium">Accent Color</div>
                      <div className="flex items-center gap-2.5">
                        {FOLDER_COLORS.map((col) => (
                          <button
                            key={col}
                            type="button"
                            onClick={() => setNewFolderColor(col)}
                            className={`w-7 h-7 rounded-full transition-transform ${
                              newFolderColor === col
                                ? 'scale-115 ring-2 ring-white ring-offset-2 ring-offset-black'
                                : 'opacity-75 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: col }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[var(--mv-text-muted)] font-medium">Icon</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            'folder',
                            'people',
                            'keys',
                            'docs',
                            'photos',
                            'video',
                            'links',
                            'code',
                            'shield',
                            'archive',
                            'star',
                          ] as FolderIconId[]
                        ).map((ic) => (
                          <button
                            type="button"
                            key={ic}
                            onClick={() => setNewFolderIcon(ic)}
                            className={`mv-btn py-1.5 px-3 capitalize ${
                              newFolderIcon === ic ? 'mv-btn-primary' : ''
                            }`}
                          >
                            <FolderBadgeIcon variant={ic} size={14} /> {ic}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-black/35 border border-white/10 space-y-2">
                      <div className="flex items-center gap-2 text-white font-medium">
                        <Lock size={14} className="text-amber-400" /> Optional Folder PIN Lock
                      </div>
                      <p className="text-[11px] text-[var(--mv-text-muted)]">
                        Add a secondary PIN (4+ characters) to seal this folder individually inside
                        your vault. Leave empty for standard access.
                      </p>
                      <input
                        type="password"
                        className="mv-input w-full max-w-xs font-mono tracking-widest"
                        placeholder="Optional PIN..."
                        value={newFolderPin}
                        onChange={(e) => setNewFolderPin(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {/* SPREADSHEET CREATION FORM */}
                {kind === 'excel' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">
                          Spreadsheet Name
                        </span>
                        <input
                          className="mv-input w-full"
                          value={sheetFileName}
                          onChange={(e) => setSheetFileName(e.target.value)}
                          autoFocus
                          required
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Save to Folder</span>
                        <select
                          className="mv-input w-full"
                          value={folderId || ''}
                          onChange={(e) => setFolderId(e.target.value || null)}
                        >
                          <option value="">Overview (Root)</option>
                          {activeFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[var(--mv-text-muted)] font-medium">Starter Template</div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {SHEET_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => {
                              setSheetTemplateId(tpl.id);
                              setSheetFileName(tpl.defaultName);
                            }}
                            className={`p-3.5 rounded-xl border text-left transition-all ${
                              sheetTemplateId === tpl.id
                                ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)] text-white'
                                : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)] hover:border-white/25'
                            }`}
                          >
                            <div className="font-semibold text-white">{tpl.label}</div>
                            <div className="text-[11px] opacity-75 mt-0.5 truncate">
                              {tpl.rows[0].join(' · ')}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* HTML PAGE CREATION FORM */}
                {kind === 'html' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Page Name</span>
                        <input
                          className="mv-input w-full"
                          value={htmlFileName}
                          onChange={(e) => setHtmlFileName(e.target.value)}
                          autoFocus
                          required
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Save to Folder</span>
                        <select
                          className="mv-input w-full"
                          value={folderId || ''}
                          onChange={(e) => setFolderId(e.target.value || null)}
                        >
                          <option value="">Overview (Root)</option>
                          {activeFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[var(--mv-text-muted)] font-medium">Page Template</div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {HTML_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => {
                              setHtmlTemplateId(tpl.id);
                              setHtmlFileName(tpl.defaultName);
                            }}
                            className={`p-3.5 rounded-xl border text-left transition-all ${
                              htmlTemplateId === tpl.id
                                ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)] text-white'
                                : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)] hover:border-white/25'
                            }`}
                          >
                            <div className="font-semibold text-white">{tpl.label}</div>
                            <div className="text-[11px] opacity-75 mt-0.5">
                              Runs in offline Secret Browser
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* STRUCTURED RECORD HEADER (Title + Smart Folder) */}
                {kind !== 'folder' && kind !== 'excel' && kind !== 'html' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Title</span>
                        <input
                          className="mv-input w-full"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder={
                            kind === 'person'
                              ? 'Full Name / Codename'
                              : kind === 'password'
                                ? 'e.g. GitHub, Chase Bank, Gmail'
                                : 'Entry title'
                          }
                          required={kind !== 'person' && kind !== 'password'}
                          autoFocus
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="text-[var(--mv-text-muted)] font-medium">Folder</span>
                        <select
                          className="mv-input w-full"
                          value={folderId || ''}
                          onChange={(e) => setFolderId(e.target.value || null)}
                        >
                          <option value="">Overview (Root)</option>
                          {activeFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {/* PASSWORD FORM — Fast 3-field core + Quick App Presets + Collapsible More Options */}
                    {kind === 'password' && (
                      <div className="space-y-4 border-t border-[var(--mv-border)] pt-4">
                        {mode === 'create' && (
                          <div className="space-y-1.5">
                            <span className="text-[11px] text-[var(--mv-text-muted)]">
                              Quick App Fill
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {QUICK_APP_PRESETS.map((preset) => (
                                <button
                                  key={preset.name}
                                  type="button"
                                  onClick={() => {
                                    retroSfx.click();
                                    setTitle(preset.name);
                                    setService(preset.name);
                                    setUrl(preset.url);
                                    setPwdCategory(preset.category);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                    service === preset.name
                                      ? 'border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white'
                                      : 'border-white/[0.08] bg-black/35 text-[var(--mv-text-muted)] hover:text-white'
                                  }`}
                                >
                                  {preset.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Username or Email</span>
                            <input
                              className="mv-input w-full"
                              value={username}
                              onChange={(e) => setUsername(e.target.value)}
                              placeholder="name@email.com or @handle"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Website URL (for 1-Click Login)</span>
                            <input
                              className="mv-input w-full"
                              value={url}
                              onChange={(e) => setUrl(e.target.value)}
                              placeholder="https://instagram.com/..."
                            />
                          </label>
                        </div>

                        <div className="p-4 rounded-xl bg-black/40 border border-[var(--mv-primary)]/40 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-white">Password</span>
                            <span className="font-mono text-[11px] text-[var(--mv-primary)] tabular-nums">
                              {pwdScore.label} ({pwdScore.score}%)
                            </span>
                          </div>
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                            <input
                              className="mv-input flex-1 min-w-0 font-mono"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Enter or click Random to generate..."
                            />
                            <div
                              className="flex items-center rounded-lg border border-[var(--mv-border)] bg-black/45 shrink-0"
                              title="Generated password length"
                            >
                              <button
                                type="button"
                                className="px-2 py-1.5 text-xs text-[var(--mv-text-muted)] hover:text-white"
                                onClick={() => setGenLen((l) => Math.max(10, l - 2))}
                              >
                                −
                              </button>
                              <span className="w-8 text-center font-mono text-xs text-white select-none tabular-nums">
                                {genLen}
                              </span>
                              <button
                                type="button"
                                className="px-2 py-1.5 text-xs text-[var(--mv-text-muted)] hover:text-white"
                                onClick={() => setGenLen((l) => Math.min(64, l + 2))}
                              >
                                +
                              </button>
                            </div>
                            <button
                              type="button"
                              className="mv-btn mv-btn-primary px-3 shrink-0"
                              onClick={handleGenRandom}
                              title="Generate random strong password"
                            >
                              <RefreshCw size={13} /> Random
                            </button>
                            <button
                              type="button"
                              className="mv-btn px-3 shrink-0"
                              onClick={handleGenPassphrase}
                              title="Generate memorable passphrase"
                            >
                              <Wand2 size={13} /> Phrase
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowMoreOptions((v) => !v)}
                          className="text-xs font-medium text-[var(--mv-primary)] hover:underline"
                        >
                          {showMoreOptions
                            ? 'Hide extra fields'
                            : '+ More options (Category, Email, 2FA Secret, Recovery Codes)'}
                        </button>

                        {showMoreOptions && (
                          <div className="space-y-3 pt-2 border-t border-white/[0.06] mv-fade-in">
                            <div className="flex flex-wrap gap-1.5">
                              {PASSWORD_CATEGORIES.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => setPwdCategory(c.id)}
                                  className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                                    pwdCategory === c.id
                                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] border-[var(--mv-primary)] text-white'
                                      : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)] hover:text-white'
                                  }`}
                                >
                                  {c.label}
                                </button>
                              ))}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <label className="space-y-1">
                                <span className="text-[var(--mv-text-muted)]">Service Label</span>
                                <input
                                  className="mv-input w-full"
                                  value={service}
                                  onChange={(e) => setService(e.target.value)}
                                  placeholder="Optional display service name"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[var(--mv-text-muted)]">Secondary Email</span>
                                <input
                                  className="mv-input w-full"
                                  value={email}
                                  onChange={(e) => setEmail(e.target.value)}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[var(--mv-text-muted)]">
                                  2FA / TOTP Secret (Offline Authenticator)
                                </span>
                                <input
                                  className="mv-input w-full font-mono uppercase"
                                  value={totpSecret}
                                  onChange={(e) => setTotpSecret(e.target.value)}
                                  placeholder="JBSWY3DPEHPK3PXP"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[var(--mv-text-muted)]">
                                  Recovery Codes (one per line)
                                </span>
                                <textarea
                                  className="mv-input w-full h-16 font-mono"
                                  value={recoveryText}
                                  onChange={(e) => setRecoveryText(e.target.value)}
                                />
                              </label>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* PERSON FORM */}
                    {kind === 'person' && (
                      <div className="space-y-3.5 border-t border-[var(--mv-border)] pt-4">
                        <div className="grid grid-cols-2 gap-3">
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Full Name</span>
                            <input
                              className="mv-input w-full"
                              value={fullName}
                              onChange={(e) => setFullName(e.target.value)}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">
                              Relationship (Family, Friends, Work, VIP...)
                            </span>
                            <input
                              className="mv-input w-full"
                              value={relationship}
                              onChange={(e) => setRelationship(e.target.value)}
                              placeholder="Work, Family, VIP..."
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Organization</span>
                            <input
                              className="mv-input w-full"
                              value={organization}
                              onChange={(e) => setOrganization(e.target.value)}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">
                              Aliases (comma separated)
                            </span>
                            <input
                              className="mv-input w-full"
                              value={aliasesText}
                              onChange={(e) => setAliasesText(e.target.value)}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Birthday</span>
                            <input
                              type="date"
                              className="mv-input w-full"
                              value={birthday}
                              onChange={(e) => setBirthday(e.target.value)}
                            />
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Phones (one per line)</span>
                            <textarea
                              className="mv-input w-full h-18"
                              value={phonesText}
                              onChange={(e) => setPhonesText(e.target.value)}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Emails (one per line)</span>
                            <textarea
                              className="mv-input w-full h-18"
                              value={emailsText}
                              onChange={(e) => setEmailsText(e.target.value)}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">
                              Socials (Platform: @handle)
                            </span>
                            <textarea
                              className="mv-input w-full h-18"
                              value={socialsText}
                              onChange={(e) => setSocialsText(e.target.value)}
                              placeholder="Telegram: @handle"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Addresses</span>
                            <textarea
                              className="mv-input w-full h-18"
                              value={addressesText}
                              onChange={(e) => setAddressesText(e.target.value)}
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {/* EXTRA CUSTOM FIELDS */}
                    {(kind === 'person' || kind === 'password') && (
                      <div className="space-y-2 border-t border-[var(--mv-border)] pt-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--mv-text-muted)] font-medium">Custom Fields</span>
                          <button
                            type="button"
                            className="mv-btn py-1 px-2.5 text-xs"
                            onClick={() =>
                              setCustomFields((p) => [...p, { label: '', value: '', secret: false }])
                            }
                          >
                            <Plus size={12} /> Add Field
                          </button>
                        </div>
                        {customFields.map((cf, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <input
                              className="mv-input w-36"
                              placeholder="Label"
                              value={cf.label}
                              onChange={(e) =>
                                setCustomFields((p) =>
                                  p.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x))
                                )
                              }
                            />
                            <input
                              className="mv-input flex-1"
                              placeholder="Value"
                              value={cf.value}
                              onChange={(e) =>
                                setCustomFields((p) =>
                                  p.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x))
                                )
                              }
                            />
                            <label className="flex items-center gap-1.5 text-[11px] text-[var(--mv-text-muted)] shrink-0">
                              <input
                                type="checkbox"
                                checked={Boolean(cf.secret)}
                                onChange={(e) =>
                                  setCustomFields((p) =>
                                    p.map((x, idx) =>
                                      idx === i ? { ...x, secret: e.target.checked } : x
                                    )
                                  )
                                }
                              />
                              Masked
                            </label>
                            <button
                              type="button"
                              className="mv-btn mv-btn-ghost p-1.5 hover:!text-rose-400"
                              onClick={() => setCustomFields((p) => p.filter((_, idx) => idx !== i))}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* NOTE FORM WITH STARTER TEMPLATES */}
                    {kind === 'note' && (
                      <div className="space-y-3 border-t border-[var(--mv-border)] pt-4">
                        {mode === 'create' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[var(--mv-text-muted)] mr-1">
                              Templates:
                            </span>
                            {NOTE_TEMPLATES.map((tpl) => (
                              <button
                                key={tpl.id}
                                type="button"
                                onClick={() => {
                                  if (tpl.title && !title) setTitle(tpl.title);
                                  setNoteContent(tpl.content);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-white transition-colors"
                              >
                                {tpl.label}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-3">
                          <span className="text-[var(--mv-text-muted)]">Format</span>
                          <select
                            className="mv-input py-1 w-40"
                            value={noteFormat}
                            onChange={(e) =>
                              setNoteFormat(e.target.value as 'markdown' | 'plain' | 'code')
                            }
                          >
                            <option value="markdown">Markdown</option>
                            <option value="plain">Plain Text</option>
                            <option value="code">Code / Snippet</option>
                          </select>
                        </div>
                        <textarea
                          className="mv-input w-full h-56 font-mono leading-relaxed"
                          value={noteContent}
                          onChange={(e) => setNoteContent(e.target.value)}
                          placeholder="Write encrypted notes, markdown, or - [ ] checklists..."
                        />
                      </div>
                    )}

                    {/* LINK FORM */}
                    {kind === 'link' && (
                      <div className="space-y-3 border-t border-[var(--mv-border)] pt-4">
                        <label className="space-y-1">
                          <span className="text-[var(--mv-text-muted)]">URL</span>
                          <input
                            className="mv-input w-full"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            placeholder="https://example.com"
                            required
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--mv-text-muted)]">Category</span>
                          <input
                            className="mv-input w-full"
                            value={linkCategory}
                            onChange={(e) => setLinkCategory(e.target.value)}
                            placeholder="Research, Docs, Private Tool..."
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--mv-text-muted)]">Description</span>
                          <textarea
                            className="mv-input w-full h-24"
                            value={linkDesc}
                            onChange={(e) => setLinkDesc(e.target.value)}
                          />
                        </label>
                      </div>
                    )}

                    {/* WI-FI QR CARD FORM */}
                    {kind === 'wifi' && (
                      <div className="space-y-3 border-t border-[var(--mv-border)] pt-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Network Name (SSID)</span>
                            <input
                              className="mv-input w-full"
                              value={wifiSsid}
                              onChange={(e) => setWifiSsid(e.target.value)}
                              placeholder="Home_5G, Office_WiFi..."
                              required
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">Security</span>
                            <select
                              className="mv-input w-full"
                              value={wifiSecurity}
                              onChange={(e) =>
                                setWifiSecurity(e.target.value as 'WPA' | 'WEP' | 'nopass')
                              }
                            >
                              <option value="WPA">WPA / WPA2 / WPA3</option>
                              <option value="WEP">WEP</option>
                              <option value="nopass">Open (No Password)</option>
                            </select>
                          </label>
                        </div>
                        {wifiSecurity !== 'nopass' && (
                          <label className="space-y-1 block">
                            <span className="text-[var(--mv-text-muted)]">Wi-Fi Password</span>
                            <input
                              className="mv-input w-full font-mono"
                              value={wifiPassword}
                              onChange={(e) => setWifiPassword(e.target.value)}
                              placeholder="Enter Wi-Fi passphrase"
                            />
                          </label>
                        )}
                        <label className="flex items-center gap-2 text-xs text-[var(--mv-text-muted)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={wifiHidden}
                            onChange={(e) => setWifiHidden(e.target.checked)}
                          />
                          Hidden SSID broadcast
                        </label>
                      </div>
                    )}

                    {/* CRYPTO SEED PHRASE FORM */}
                    {kind === 'seed' && (
                      <div className="space-y-3 border-t border-[var(--mv-border)] pt-4">
                        <label className="space-y-1 block">
                          <span className="text-[var(--mv-text-muted)]">Wallet / Hardware Device Name</span>
                          <input
                            className="mv-input w-full"
                            value={seedWalletName}
                            onChange={(e) => setSeedWalletName(e.target.value)}
                            placeholder="Ledger Nano, Trezor, MetaMask, Coldcard..."
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-[var(--mv-text-muted)]">
                            Recovery Seed Words (12 or 24 words, space separated)
                          </span>
                          <textarea
                            className="mv-input w-full h-28 font-mono"
                            value={seedWordsText}
                            onChange={(e) => setSeedWordsText(e.target.value)}
                            placeholder="abandon ability able about above absent absorb abstract absurd abuse access accident"
                            required
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-[var(--mv-text-muted)]">Optional BIP-39 Passphrase (25th word)</span>
                          <input
                            type="password"
                            className="mv-input w-full font-mono"
                            value={seedPassphrase}
                            onChange={(e) => setSeedPassphrase(e.target.value)}
                            placeholder="Leave blank if unused"
                          />
                        </label>
                      </div>
                    )}

                    {/* CUSTOM CARD FORM */}
                    {kind === 'custom' && (
                      <div className="space-y-3 border-t border-[var(--mv-border)] pt-4">
                        <label className="space-y-1">
                          <span className="text-[var(--mv-text-muted)]">Template</span>
                          <select
                            className="mv-input w-full"
                            value={selectedTemplateId}
                            onChange={(e) => setSelectedTemplateId(e.target.value)}
                          >
                            {customTemplates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name} — {t.description}
                              </option>
                            ))}
                          </select>
                        </label>
                        {activeTemplate?.fields.map((f) => (
                          <label key={f.key} className="space-y-1">
                            <span className="text-[var(--mv-text-muted)]">
                              {f.label} {f.type === 'secret' ? '(Masked)' : ''}
                            </span>
                            {f.type === 'multiline' ? (
                              <textarea
                                className="mv-input w-full h-20"
                                value={customValues[f.key] || ''}
                                onChange={(e) =>
                                  setCustomValues((p) => ({ ...p, [f.key]: e.target.value }))
                                }
                              />
                            ) : (
                              <input
                                type={f.type === 'date' ? 'date' : 'text'}
                                className="mv-input w-full"
                                value={customValues[f.key] || ''}
                                onChange={(e) =>
                                  setCustomValues((p) => ({ ...p, [f.key]: e.target.value }))
                                }
                              />
                            )}
                          </label>
                        ))}
                      </div>
                    )}

                    {/* TAGS & NOTES */}
                    <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                      <label className="space-y-1">
                        <span className="text-[var(--mv-text-muted)]">Tags (comma separated)</span>
                        <input
                          className="mv-input w-full"
                          value={tagsText}
                          onChange={(e) => setTagsText(e.target.value)}
                          placeholder="important, work, private"
                        />
                      </label>
                      {kind !== 'note' && (
                        <label className="space-y-1">
                          <span className="text-[var(--mv-text-muted)]">Notes</span>
                          <textarea
                            className="mv-input w-full h-18"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                          />
                        </label>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* FOOTER ACTIONS */}
              <div className="px-6 py-3.5 border-t border-[var(--mv-border)] bg-black/25 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--mv-text-muted)]">
                  <Shield size={13} className="text-[var(--mv-primary)]" />
                  <span>Encrypted with AES-256-GCM before saving</span>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" className="mv-btn mv-btn-ghost" onClick={onClose}>
                    Cancel
                  </button>
                  <button type="submit" disabled={busy} className="mv-btn mv-btn-primary px-5">
                    {kind === 'folder'
                      ? 'Create Folder'
                      : kind === 'excel' || kind === 'html'
                        ? 'Create & Open'
                        : mode === 'edit'
                          ? 'Save Changes'
                          : 'Encrypt & Save'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
