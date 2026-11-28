import React, { useState } from 'react';
import type {
  CustomField,
  CustomTemplate,
  TemplateFieldDef,
  TemplateFieldType,
  VaultFolder,
  VaultItem,
  VaultItemKind,
} from '../../shared/types';
import { generateSecurePassword, scorePasswordStrength } from '../../shared/totp';
import { retroSfx } from '../audio/retroSfx';

interface RecordEditorModalProps {
  mode: 'create' | 'edit';
  initialKind: Exclude<VaultItemKind, 'file'>;
  existingItem?: VaultItem | null;
  activeFolderId: string | null;
  folders: VaultFolder[];
  customTemplates: CustomTemplate[];
  onSaveItem: (item: VaultItem) => void;
  onCreateTemplate: (template: CustomTemplate) => void;
  onClose: () => void;
}

export const RecordEditorModal: React.FC<RecordEditorModalProps> = ({
  mode,
  initialKind,
  existingItem,
  activeFolderId,
  folders,
  customTemplates,
  onSaveItem,
  onCreateTemplate,
  onClose,
}) => {
  const [tab, setTab] = useState<'record' | 'template-builder'>('record');
  const [kind] = useState<Exclude<VaultItemKind, 'file'>>(
    existingItem && existingItem.kind !== 'file' ? existingItem.kind : initialKind
  );

  const [title, setTitle] = useState(existingItem?.title || '');
  const [folderId, setFolderId] = useState<string | null>(
    existingItem ? existingItem.folderId : activeFolderId
  );
  const [tagsText, setTagsText] = useState((existingItem?.tags || []).join(', '));
  const [notes, setNotes] = useState(existingItem?.notes || '');

  // Password fields
  const [service, setService] = useState(existingItem?.password?.service || '');
  const [username, setUsername] = useState(existingItem?.password?.username || '');
  const [email, setEmail] = useState(existingItem?.password?.email || '');
  const [password, setPassword] = useState(existingItem?.password?.password || '');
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
  const [addressesText, setAddressesText] = useState((existingItem?.person?.addresses || []).join('\n'));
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

  // Link fields
  const [linkDesc, setLinkDesc] = useState(existingItem?.link?.description || '');
  const [linkCategory, setLinkCategory] = useState(existingItem?.link?.category || '');

  // Custom Template Record fields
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

  const activeTemplate = customTemplates.find((t) => t.id === selectedTemplateId);
  const pwdScore = scorePasswordStrength(password);

  const handleGeneratePassword = () => {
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    const tags = tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const resolvedTitle =
      title.trim() ||
      (kind === 'person' ? fullName.trim() : kind === 'password' ? service.trim() : '') ||
      'Untitled Entry';

    const base: VaultItem = {
      id: existingItem?.id || `itm-${crypto.randomUUID().slice(0, 12)}`,
      kind,
      folderId,
      title: resolvedTitle,
      tags,
      favorite: existingItem?.favorite || false,
      notes: notes.trim() || undefined,
      createdAt: existingItem?.createdAt || now,
      updatedAt: now,
    };

    if (kind === 'password') {
      base.password = {
        service: service.trim() || resolvedTitle,
        username: username.trim(),
        email: email.trim() || undefined,
        password,
        url: url.trim() || undefined,
        totpSecret: totpSecret.trim() || undefined,
        recoveryCodes: recoveryText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        customFields: customFields.filter((f) => f.label.trim()),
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
    } else if (kind === 'custom') {
      base.custom = {
        templateId: selectedTemplateId,
        values: customValues,
      };
    }

    retroSfx.success();
    onSaveItem(base);
    onClose();
  };

  const handleSaveNewTemplate = () => {
    if (!tplName.trim() || tplFields.length === 0) return;
    const newTpl: CustomTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 10)}`,
      name: tplName.trim(),
      icon: 'shield',
      description: tplDesc.trim() || 'Custom encrypted dossier template',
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
    setTab('record');
    setTplName('');
    setTplDesc('');
    retroSfx.success();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="mv-pixel-box w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--mv-border)] bg-black/50">
          <div className="flex items-center gap-3">
            <span className="mv-font-pixel text-xs text-[var(--mv-primary-bright)]">
              {mode === 'edit' ? `EDIT ${kind.toUpperCase()}` : `NEW ${kind.toUpperCase()} ENTRY`}
            </span>
            {kind === 'custom' && (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className={`mv-btn py-0.5 px-2 text-[9px] ${tab === 'record' ? 'mv-btn-primary' : ''}`}
                  onClick={() => setTab('record')}
                >
                  FILL RECORD
                </button>
                <button
                  type="button"
                  className={`mv-btn py-0.5 px-2 text-[9px] ${tab === 'template-builder' ? 'mv-btn-primary' : ''}`}
                  onClick={() => setTab('template-builder')}
                >
                  + BUILD TEMPLATE
                </button>
              </div>
            )}
          </div>
          <button className="mv-btn py-1 px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        {tab === 'template-builder' ? (
          <div className="p-5 overflow-auto space-y-4 mv-readable text-xs">
            <div className="text-[var(--mv-text-muted)]">
              Design your own encrypted card template (e.g., Bank Cards, Medical Info, License Keys).
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span>TEMPLATE NAME *</span>
                <input
                  className="mv-input"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="e.g. Bank Account"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>DESCRIPTION</span>
                <input
                  className="mv-input"
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  placeholder="Short summary"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="mv-font-ui text-[10px]">TEMPLATE FIELDS</span>
                <button
                  type="button"
                  className="mv-btn py-1 px-2 text-[10px]"
                  onClick={() =>
                    setTplFields((prev) => [
                      ...prev,
                      { key: `f_${prev.length + 1}`, label: '', type: 'text' },
                    ])
                  }
                >
                  + ADD FIELD
                </button>
              </div>

              {tplFields.map((f, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    className="mv-input flex-1"
                    placeholder="Field label"
                    value={f.label}
                    onChange={(e) =>
                      setTplFields((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                      )
                    }
                  />
                  <select
                    className="mv-input w-36"
                    value={f.type}
                    onChange={(e) =>
                      setTplFields((prev) =>
                        prev.map((x, i) =>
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
                    className="mv-btn mv-btn-danger py-1 px-2"
                    onClick={() => setTplFields((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="mv-btn" onClick={() => setTab('record')}>
                BACK
              </button>
              <button
                type="button"
                className="mv-btn mv-btn-primary"
                onClick={handleSaveNewTemplate}
              >
                SAVE CUSTOM TEMPLATE
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 overflow-auto space-y-4 mv-readable text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[var(--mv-text-muted)]">TITLE *</span>
                <input
                  className="mv-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    kind === 'person'
                      ? 'Full Name / Codename'
                      : kind === 'password'
                        ? 'e.g. GitHub Personal'
                        : 'Entry Title'
                  }
                  required={kind !== 'person' && kind !== 'password'}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[var(--mv-text-muted)]">FOLDER / CATEGORY</span>
                <select
                  className="mv-input"
                  value={folderId || ''}
                  onChange={(e) => setFolderId(e.target.value || null)}
                >
                  <option value="">[ROOT VAULT]</option>
                  {folders
                    .filter((f) => !f.deletedAt)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            {/* PASSWORD FORM */}
            {kind === 'password' && (
              <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">SERVICE / SITE</span>
                    <input
                      className="mv-input"
                      value={service}
                      onChange={(e) => setService(e.target.value)}
                      placeholder="Gmail, Steam, Bank..."
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">USERNAME</span>
                    <input
                      className="mv-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">EMAIL</span>
                    <input
                      className="mv-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">URL</span>
                    <input
                      className="mv-input"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </label>
                </div>

                <div className="bg-black/55 border border-[var(--mv-primary)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--mv-text-muted)]">PASSWORD</span>
                    <span className="mv-font-pixel text-[9px] text-[var(--mv-primary-bright)]">
                      {pwdScore.label} ({pwdScore.score}%)
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      className="mv-input flex-1 font-mono"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter or generate a strong password..."
                    />
                    <input
                      type="number"
                      min={10}
                      max={64}
                      value={genLen}
                      onChange={(e) => setGenLen(Number(e.target.value))}
                      className="mv-input w-16 text-center"
                      title="Generated password length"
                    />
                    <button
                      type="button"
                      className="mv-btn mv-btn-primary"
                      onClick={handleGeneratePassword}
                    >
                      GENERATE
                    </button>
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">
                    2FA / TOTP BASE32 SECRET (OPTIONAL — LIVE OFFLINE CODES)
                  </span>
                  <input
                    className="mv-input font-mono uppercase"
                    value={totpSecret}
                    onChange={(e) => setTotpSecret(e.target.value)}
                    placeholder="JBSWY3DPEHPK3PXP"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">RECOVERY CODES (ONE PER LINE)</span>
                  <textarea
                    className="mv-input h-20 font-mono"
                    value={recoveryText}
                    onChange={(e) => setRecoveryText(e.target.value)}
                  />
                </label>
              </div>
            )}

            {/* PERSON DOSSIER FORM */}
            {kind === 'person' && (
              <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">FULL NAME</span>
                    <input
                      className="mv-input"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">ALIASES (COMMA SEPARATED)</span>
                    <input
                      className="mv-input"
                      value={aliasesText}
                      onChange={(e) => setAliasesText(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">RELATIONSHIP / ROLE</span>
                    <input
                      className="mv-input"
                      value={relationship}
                      onChange={(e) => setRelationship(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">ORGANIZATION</span>
                    <input
                      className="mv-input"
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">BIRTHDAY</span>
                    <input
                      type="date"
                      className="mv-input"
                      value={birthday}
                      onChange={(e) => setBirthday(e.target.value)}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">PHONES (ONE PER LINE)</span>
                    <textarea
                      className="mv-input h-20"
                      value={phonesText}
                      onChange={(e) => setPhonesText(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">EMAILS (ONE PER LINE)</span>
                    <textarea
                      className="mv-input h-20"
                      value={emailsText}
                      onChange={(e) => setEmailsText(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">
                      SOCIALS (Platform: @handle per line)
                    </span>
                    <textarea
                      className="mv-input h-20"
                      value={socialsText}
                      onChange={(e) => setSocialsText(e.target.value)}
                      placeholder="Telegram: @handle&#10;Instagram: @user"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">ADDRESSES (ONE PER LINE)</span>
                    <textarea
                      className="mv-input h-20"
                      value={addressesText}
                      onChange={(e) => setAddressesText(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* EXTRA CUSTOM FIELDS FOR PERSON / PASSWORD */}
            {(kind === 'person' || kind === 'password') && (
              <div className="space-y-2 border-t border-[var(--mv-border)] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--mv-text-muted)]">CUSTOM FIELDS</span>
                  <button
                    type="button"
                    className="mv-btn py-0.5 px-2 text-[10px]"
                    onClick={() =>
                      setCustomFields((prev) => [...prev, { label: '', value: '', secret: false }])
                    }
                  >
                    + ADD FIELD
                  </button>
                </div>
                {customFields.map((cf, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      className="mv-input w-40"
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
                    <label className="flex items-center gap-1 text-[11px] shrink-0">
                      <input
                        type="checkbox"
                        checked={Boolean(cf.secret)}
                        onChange={(e) =>
                          setCustomFields((p) =>
                            p.map((x, idx) => (idx === i ? { ...x, secret: e.target.checked } : x))
                          )
                        }
                      />
                      SECRET
                    </label>
                    <button
                      type="button"
                      className="mv-btn mv-btn-danger py-1 px-2"
                      onClick={() => setCustomFields((p) => p.filter((_, idx) => idx !== i))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* NOTE FORM */}
            {kind === 'note' && (
              <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">FORMAT</span>
                  <select
                    className="mv-input w-48"
                    value={noteFormat}
                    onChange={(e) => setNoteFormat(e.target.value as 'markdown' | 'plain' | 'code')}
                  >
                    <option value="markdown">Markdown</option>
                    <option value="plain">Plain Text</option>
                    <option value="code">Code / Snippet</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">ENCRYPTED NOTE CONTENT</span>
                  <textarea
                    className="mv-input h-56 font-mono"
                    value={noteContent}
                    onChange={(e) => setNoteContent(e.target.value)}
                    placeholder="Write encrypted knowledge, secrets, or checklists..."
                  />
                </label>
              </div>
            )}

            {/* LINK FORM */}
            {kind === 'link' && (
              <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">URL *</span>
                  <input
                    className="mv-input"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    required
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">CATEGORY</span>
                  <input
                    className="mv-input"
                    value={linkCategory}
                    onChange={(e) => setLinkCategory(e.target.value)}
                    placeholder="Research, Tool, Archive..."
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">DESCRIPTION / INTEL</span>
                  <textarea
                    className="mv-input h-28"
                    value={linkDesc}
                    onChange={(e) => setLinkDesc(e.target.value)}
                  />
                </label>
              </div>
            )}

            {/* CUSTOM TEMPLATE FORM */}
            {kind === 'custom' && (
              <div className="space-y-3 border-t border-[var(--mv-border)] pt-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">TEMPLATE</span>
                  <select
                    className="mv-input"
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
                  <label key={f.key} className="flex flex-col gap-1">
                    <span className="text-[var(--mv-text-muted)]">
                      {f.label} {f.type === 'secret' ? '(MASKED)' : ''}
                    </span>
                    {f.type === 'multiline' ? (
                      <textarea
                        className="mv-input h-20"
                        value={customValues[f.key] || ''}
                        onChange={(e) =>
                          setCustomValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        placeholder={f.placeholder}
                      />
                    ) : (
                      <input
                        type={f.type === 'date' ? 'date' : 'text'}
                        className="mv-input"
                        value={customValues[f.key] || ''}
                        onChange={(e) =>
                          setCustomValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        placeholder={f.placeholder}
                      />
                    )}
                  </label>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 border-t border-[var(--mv-border)] pt-3">
              <label className="flex flex-col gap-1">
                <span className="text-[var(--mv-text-muted)]">TAGS (COMMA SEPARATED)</span>
                <input
                  className="mv-input"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="important, work, private"
                />
              </label>

              {kind !== 'note' && (
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--mv-text-muted)]">NOTES</span>
                  <textarea
                    className="mv-input h-20"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="mv-btn" onClick={onClose}>
                CANCEL
              </button>
              <button type="submit" className="mv-btn mv-btn-primary">
                ENCRYPT & SAVE
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
