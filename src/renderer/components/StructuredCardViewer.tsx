import React, { useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, Shield, Wifi, X } from 'lucide-react';
import QRCode from 'qrcode';
import type { CustomTemplate, VaultItem } from '../../shared/types';
import { generateTotp, scorePasswordStrength } from '../../shared/totp';
import { PixelArtifactIcon } from './PixelIcons';
import { retroSfx } from '../audio/retroSfx';

interface StructuredCardViewerProps {
  item: VaultItem;
  allItems: VaultItem[];
  customTemplates: CustomTemplate[];
  onCopySecret: (value: string, label: string) => void;
  onEdit: () => void;
  onSelectItem: (item: VaultItem) => void;
  onUpdateItem: (updated: VaultItem) => void;
}

export const StructuredCardViewer: React.FC<StructuredCardViewerProps> = ({
  item,
  allItems,
  customTemplates,
  onCopySecret,
  onEdit,
  onSelectItem,
  onUpdateItem,
}) => {
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [noteRawMode, setNoteRawMode] = useState(false);
  const [linkPickId, setLinkPickId] = useState('');
  const [wifiQrUrl, setWifiQrUrl] = useState('');

  useEffect(() => {
    setRevealed({});
    setWifiQrUrl('');
    if (item.kind === 'wifi' && item.wifi) {
      const w = item.wifi;
      const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
      const qrPayload = `WIFI:T:${w.security};S:${esc(w.ssid)};P:${esc(w.password || '')};H:${w.hidden ? 'true' : 'false'};;`;
      QRCode.toDataURL(qrPayload, {
        width: 240,
        margin: 1,
        color: { dark: '#10e87a', light: '#060c09' },
      })
        .then(setWifiQrUrl)
        .catch(() => setWifiQrUrl(''));
    }
  }, [item.id, item.kind, item.wifi]);

  useEffect(() => {
    if (item.kind !== 'password' || !item.password?.totpSecret) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [item.kind, item.password?.totpSecret]);

  const toggleReveal = (key: string) => {
    retroSfx.click();
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (item.kind === 'password' && item.password) {
    const p = item.password;
    const strength = scorePasswordStrength(p.password);
    const totp = p.totpSecret ? generateTotp(p.totpSecret, nowMs) : null;

    return (
      <div className="h-full overflow-auto p-4 flex justify-center">
        <div className="mv-pixel-box max-w-2xl w-full h-fit p-6 space-y-5">
          <div className="flex items-center justify-between border-b-2 border-[var(--mv-border)] pb-3">
            <div className="flex items-center gap-3">
              <PixelArtifactIcon type="password" size={34} className="text-[var(--mv-primary)]" />
              <div>
                <div className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
                  ENCRYPTED ACCOUNT KEYCARD
                </div>
                <h2 className="text-xl font-bold text-[var(--mv-primary-bright)]">{item.title}</h2>
              </div>
            </div>
            <button className="mv-btn mv-btn-primary" onClick={onEdit}>
              EDIT CARD
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mv-readable">
            <div className="bg-black/55 border border-[var(--mv-border)] p-3">
              <div className="text-[11px] text-[var(--mv-text-muted)]">SERVICE</div>
              <div className="mt-1 font-bold">{p.service || item.title}</div>
            </div>

            <div className="bg-black/55 border border-[var(--mv-border)] p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--mv-text-muted)]">USERNAME / LOGIN</div>
                <div className="mt-1 truncate">{p.username || '—'}</div>
              </div>
              {p.username && (
                <button
                  className="mv-btn py-1 px-2 text-[10px] shrink-0"
                  onClick={() => onCopySecret(p.username, 'Username')}
                >
                  COPY
                </button>
              )}
            </div>

            {p.email && (
              <div className="bg-black/55 border border-[var(--mv-border)] p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--mv-text-muted)]">EMAIL</div>
                  <div className="mt-1 truncate">{p.email}</div>
                </div>
                <button
                  className="mv-btn py-1 px-2 text-[10px] shrink-0"
                  onClick={() => onCopySecret(p.email!, 'Email')}
                >
                  COPY
                </button>
              </div>
            )}

            {p.url && (
              <div className="bg-black/55 border border-[var(--mv-border)] p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--mv-text-muted)]">URL</div>
                  <div className="mt-1 truncate">{p.url}</div>
                </div>
                <button
                  className="mv-btn py-1 px-2 text-[10px] shrink-0"
                  onClick={() => window.mvApi.openExternalUrl(p.url!)}
                >
                  <ExternalLink size={11} /> OPEN
                </button>
              </div>
            )}
          </div>

          {/* Password Vault Box */}
          <div className="bg-black/70 border-2 border-[var(--mv-primary)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="mv-font-ui text-[11px] text-[var(--mv-text-muted)]">SECRET PASSWORD</span>
              <span
                className="mv-font-pixel text-[9px] px-2 py-0.5 border"
                style={{
                  borderColor:
                    strength.score < 50
                      ? 'var(--mv-danger)'
                      : strength.score < 75
                        ? 'var(--mv-warning)'
                        : 'var(--mv-primary)',
                  color:
                    strength.score < 50
                      ? 'var(--mv-danger)'
                      : strength.score < 75
                        ? 'var(--mv-warning)'
                        : 'var(--mv-primary-bright)',
                }}
              >
                {strength.label} ({strength.score}%)
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-base break-all select-text text-[var(--mv-primary-bright)]">
                {revealed.main ? p.password : '•'.repeat(Math.max(12, p.password.length))}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button className="mv-btn" onClick={() => toggleReveal('main')}>
                  {revealed.main ? 'HIDE' : 'SHOW'}
                </button>
                <button
                  className="mv-btn mv-btn-primary"
                  onClick={() => onCopySecret(p.password, 'Password (auto-wipe armed)')}
                >
                  COPY SECRET
                </button>
              </div>
            </div>
          </div>

          {/* Live Offline TOTP 2FA */}
          {totp && (
            <div className="bg-black/70 border-2 border-[var(--mv-accent)] p-4 flex items-center justify-between gap-4">
              <div>
                <div className="mv-font-ui text-[10px] text-[var(--mv-accent)]">
                  2FA / TOTP AUTHENTICATOR (OFFLINE)
                </div>
                <div className="mv-font-pixel text-2xl tracking-[0.22em] text-[var(--mv-primary-bright)] mt-2 mv-glow-text">
                  {totp.code.slice(0, 3)} {totp.code.slice(3)}
                </div>
                <div className="w-48 h-2 bg-black border border-[var(--mv-border)] mt-2">
                  <div
                    className="h-full bg-[var(--mv-accent)] transition-all duration-500"
                    style={{ width: `${(totp.remainingSec / totp.periodSec) * 100}%` }}
                  />
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <span className="mv-font-pixel text-xs text-[var(--mv-text-muted)]">
                  {totp.remainingSec}s
                </span>
                <button
                  className="mv-btn mv-btn-primary"
                  onClick={() => onCopySecret(totp.code, '2FA Code')}
                >
                  COPY 2FA
                </button>
              </div>
            </div>
          )}

          {/* Recovery Codes */}
          {p.recoveryCodes.length > 0 && (
            <div className="bg-black/55 border border-[var(--mv-border)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">
                  RECOVERY CODES ({p.recoveryCodes.length})
                </span>
                <button className="mv-btn py-0.5 px-2 text-[10px]" onClick={() => toggleReveal('recovery')}>
                  {revealed.recovery ? 'HIDE' : 'REVEAL'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-xs">
                {p.recoveryCodes.map((code, i) => (
                  <div key={i} className="bg-black/60 px-2 py-1 border border-[var(--mv-border)]">
                    {revealed.recovery ? code : '••••-••••'}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Custom Fields */}
          {p.customFields.length > 0 && (
            <div className="space-y-2">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">EXTRA FIELDS</div>
              {p.customFields.map((f, idx) => (
                <div
                  key={idx}
                  className="bg-black/50 border border-[var(--mv-border)] p-2.5 flex items-center justify-between gap-2 mv-readable text-xs"
                >
                  <div>
                    <span className="text-[var(--mv-text-muted)] mr-2">{f.label}:</span>
                    <span>{f.secret && !revealed[`cf-${idx}`] ? '••••••••' : f.value}</span>
                  </div>
                  <div className="flex gap-1.5">
                    {f.secret && (
                      <button className="mv-btn py-0.5 px-2 text-[9px]" onClick={() => toggleReveal(`cf-${idx}`)}>
                        {revealed[`cf-${idx}`] ? 'HIDE' : 'SHOW'}
                      </button>
                    )}
                    <button
                      className="mv-btn py-0.5 px-2 text-[9px]"
                      onClick={() => onCopySecret(f.value, f.label)}
                    >
                      COPY
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {item.notes && (
            <div className="bg-black/45 border border-[var(--mv-border)] p-3 mv-readable text-xs whitespace-pre-wrap">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)] mb-1">NOTES</div>
              {item.notes}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (item.kind === 'person' && item.person) {
    const person = item.person;
    const linked = allItems.filter((i) => !i.deletedAt && person.linkedItemIds.includes(i.id));

    return (
      <div className="h-full overflow-auto p-4 flex justify-center">
        <div className="mv-pixel-box max-w-3xl w-full h-fit p-6 space-y-5">
          <div className="flex items-start justify-between gap-4 border-b-2 border-[var(--mv-border)] pb-4">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 border-2 border-[var(--mv-primary)] bg-black/75 flex items-center justify-center shrink-0">
                <PixelArtifactIcon type="person" size={42} className="text-[var(--mv-primary)]" />
              </div>
              <div>
                <div className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
                  SUBJECT DOSSIER // PEOPLE INTEL
                </div>
                <h2 className="text-2xl font-bold text-[var(--mv-primary-bright)] mt-1">
                  {person.fullName || item.title}
                </h2>
                <div className="flex flex-wrap gap-2 text-xs text-[var(--mv-text-muted)] mt-1">
                  {person.relationship && <span>REL: {person.relationship}</span>}
                  {person.organization && <span>• ORG: {person.organization}</span>}
                  {person.birthday && <span>• DOB: {person.birthday}</span>}
                </div>
              </div>
            </div>
            <button className="mv-btn mv-btn-primary" onClick={onEdit}>
              EDIT DOSSIER
            </button>
          </div>

          {person.aliases.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">ALIASES:</span>
              {person.aliases.map((a, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 border border-[var(--mv-border)] bg-black/50 text-xs font-mono"
                >
                  {a}
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mv-readable text-xs">
            <div className="bg-black/55 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">PHONES</div>
              {person.phones.length === 0 ? (
                <div className="opacity-50">None recorded</div>
              ) : (
                person.phones.map((ph, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span className="select-text">{ph}</span>
                    <button
                      className="mv-btn py-0.5 px-2 text-[9px]"
                      onClick={() => onCopySecret(ph, 'Phone')}
                    >
                      COPY
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="bg-black/55 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">EMAILS</div>
              {person.emails.length === 0 ? (
                <div className="opacity-50">None recorded</div>
              ) : (
                person.emails.map((em, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span className="truncate select-text">{em}</span>
                    <button
                      className="mv-btn py-0.5 px-2 text-[9px]"
                      onClick={() => onCopySecret(em, 'Email')}
                    >
                      COPY
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="bg-black/55 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">SOCIALS / HANDLES</div>
              {person.socials.length === 0 ? (
                <div className="opacity-50">None recorded</div>
              ) : (
                person.socials.map((s, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span>
                      <strong className="text-[var(--mv-primary)]">{s.platform}:</strong> {s.handle}
                    </span>
                    <button
                      className="mv-btn py-0.5 px-2 text-[9px]"
                      onClick={() => onCopySecret(s.handle, s.platform)}
                    >
                      COPY
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="bg-black/55 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">ADDRESSES</div>
              {person.addresses.length === 0 ? (
                <div className="opacity-50">None recorded</div>
              ) : (
                person.addresses.map((addr, i) => (
                  <div key={i} className="select-text">
                    {addr}
                  </div>
                ))
              )}
            </div>
          </div>

          {person.customFields.length > 0 && (
            <div className="space-y-2">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">ADDITIONAL INTEL</div>
              {person.customFields.map((f, idx) => (
                <div
                  key={idx}
                  className="bg-black/50 border border-[var(--mv-border)] p-2.5 flex items-center justify-between gap-2 mv-readable text-xs"
                >
                  <div>
                    <span className="text-[var(--mv-text-muted)] mr-2">{f.label}:</span>
                    <span>{f.secret && !revealed[`p-${idx}`] ? '••••••••' : f.value}</span>
                  </div>
                  <div className="flex gap-1.5">
                    {f.secret && (
                      <button className="mv-btn py-0.5 px-2 text-[9px]" onClick={() => toggleReveal(`p-${idx}`)}>
                        {revealed[`p-${idx}`] ? 'HIDE' : 'SHOW'}
                      </button>
                    )}
                    <button
                      className="mv-btn py-0.5 px-2 text-[9px]"
                      onClick={() => onCopySecret(f.value, f.label)}
                    >
                      COPY
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 border-t border-[var(--mv-border)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">
                LINKED VAULT ITEMS (SHOWN IN NEURAL MAP)
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  className="mv-input py-1 text-xs max-w-[220px]"
                  value={linkPickId}
                  onChange={(e) => setLinkPickId(e.target.value)}
                >
                  <option value="">+ Link file / account / note...</option>
                  {allItems
                    .filter(
                      (candidate) =>
                        !candidate.deletedAt &&
                        candidate.id !== item.id &&
                        !person.linkedItemIds.includes(candidate.id)
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        [{c.kind.toUpperCase()}] {c.title}
                      </option>
                    ))}
                </select>
                <button
                  className="mv-btn mv-btn-primary py-1 px-2 text-[10px]"
                  disabled={!linkPickId}
                  onClick={() => {
                    if (!linkPickId) return;
                    retroSfx.clipSnap();
                    onUpdateItem({
                      ...item,
                      updatedAt: new Date().toISOString(),
                      person: {
                        ...person,
                        linkedItemIds: [...person.linkedItemIds, linkPickId],
                      },
                    });
                    setLinkPickId('');
                  }}
                >
                  LINK
                </button>
              </div>
            </div>

            {linked.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {linked.map((li) => (
                  <div
                    key={li.id}
                    className="inline-flex items-center border border-[var(--mv-border)] bg-black/55"
                  >
                    <button
                      className="px-2.5 py-1 text-xs font-mono hover:text-[var(--mv-primary-bright)] inline-flex items-center gap-1"
                      onClick={() => onSelectItem(li)}
                    >
                      <ExternalLink size={11} /> {li.title}
                    </button>
                    <button
                      className="px-1.5 py-1 text-[10px] text-[var(--mv-danger)] hover:bg-black inline-flex items-center"
                      title="Unlink"
                      onClick={() => {
                        onUpdateItem({
                          ...item,
                          updatedAt: new Date().toISOString(),
                          person: {
                            ...person,
                            linkedItemIds: person.linkedItemIds.filter((x) => x !== li.id),
                          },
                        });
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs font-mono text-[var(--mv-text-muted)] opacity-65">
                No linked items yet — link passports, photos, PDFs, or accounts above.
              </div>
            )}
          </div>

          {item.notes && (
            <div className="bg-black/45 border border-[var(--mv-border)] p-3 mv-readable text-xs whitespace-pre-wrap">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)] mb-1">DOSSIER NOTES</div>
              {item.notes}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (item.kind === 'note' && item.note) {
    const lines = (item.note.content || '').split('\n');
    const toggleChecklistLine = (lineIdx: number) => {
      const nextLines = [...lines];
      const line = nextLines[lineIdx];
      if (/^\s*-\s*\[\s\]\s*/.test(line)) {
        nextLines[lineIdx] = line.replace(/^(\s*-\s*)\[\s\]/, '$1[x]');
      } else if (/^\s*-\s*\[[xX]\]\s*/.test(line)) {
        nextLines[lineIdx] = line.replace(/^(\s*-\s*)\[[xX]\]/, '$1[ ]');
      } else {
        return;
      }
      retroSfx.clipSnap();
      onUpdateItem({
        ...item,
        updatedAt: new Date().toISOString(),
        note: { ...item.note!, content: nextLines.join('\n') },
      });
    };

    return (
      <div className="h-full flex flex-col gap-3">
        <div className="flex items-center justify-between px-3 py-2 mv-pixel-box">
          <div className="flex items-center gap-2">
            <span className="mv-font-pixel text-[10px] text-[var(--mv-primary-bright)]">
              ENCRYPTED NOTEBOOK
            </span>
            <span className="text-xs text-[var(--mv-text-muted)] uppercase">
              {item.note.format}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {item.note.format === 'markdown' && (
              <button
                className="mv-btn py-1 px-2 text-[10px]"
                onClick={() => setNoteRawMode((v) => !v)}
              >
                {noteRawMode ? 'RICH VIEW' : 'RAW TEXT'}
              </button>
            )}
            <button className="mv-btn mv-btn-primary py-1 px-2.5 text-[10px]" onClick={onEdit}>
              EDIT NOTE
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex mv-pixel-box overflow-hidden">
          <div className="w-7 bg-black/70 border-r-2 border-[var(--mv-border)] flex flex-col items-center justify-around py-4 shrink-0">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="w-4 h-2 bg-[var(--mv-border)] border border-black" />
            ))}
          </div>
          <div className="flex-1 overflow-auto p-6">
            <h1 className="mv-font-ui text-lg text-[var(--mv-primary-bright)] border-b border-[var(--mv-border)] pb-2 mb-4">
              {item.title}
            </h1>
            {item.note.format === 'markdown' && !noteRawMode ? (
              <div className="mv-readable space-y-2 select-text">
                {lines.map((line, idx) => {
                  const checkMatch = /^(\s*)-\s*\[(\s|x|X)\]\s*(.*)$/.exec(line);
                  if (checkMatch) {
                    const checked = checkMatch[2].toLowerCase() === 'x';
                    return (
                      <label
                        key={idx}
                        className="flex items-start gap-2.5 cursor-pointer hover:bg-black/40 px-2 py-1 border border-transparent hover:border-[var(--mv-border)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleChecklistLine(idx)}
                          className="mt-1 accent-[var(--mv-primary)] cursor-pointer"
                        />
                        <span className={checked ? 'line-through opacity-55' : ''}>
                          {checkMatch[3]}
                        </span>
                      </label>
                    );
                  }
                  if (line.startsWith('### ')) {
                    return (
                      <h3 key={idx} className="mv-font-ui text-sm text-[var(--mv-accent)] pt-2">
                        {line.slice(4)}
                      </h3>
                    );
                  }
                  if (line.startsWith('## ')) {
                    return (
                      <h2 key={idx} className="mv-font-ui text-base text-[var(--mv-primary)] pt-2">
                        {line.slice(3)}
                      </h2>
                    );
                  }
                  if (line.startsWith('# ')) {
                    return (
                      <h1
                        key={idx}
                        className="mv-font-ui text-lg text-[var(--mv-primary-bright)] pt-2 border-b border-[var(--mv-border)] pb-1"
                      >
                        {line.slice(2)}
                      </h1>
                    );
                  }
                  if (/^\s*[-*]\s+/.test(line)) {
                    return (
                      <div key={idx} className="flex items-start gap-2 pl-2">
                        <ChevronRight size={13} className="text-[var(--mv-primary)] mt-1 shrink-0" />
                        <span>{line.replace(/^\s*[-*]\s+/, '')}</span>
                      </div>
                    );
                  }
                  if (!line.trim()) return <div key={idx} className="h-2" />;
                  return (
                    <p key={idx} className="m-0 leading-relaxed">
                      {line}
                    </p>
                  );
                })}
                {lines.every((l) => !l.trim()) && (
                  <div className="opacity-50 italic">(Empty note — click EDIT NOTE to write)</div>
                )}
              </div>
            ) : (
              <pre className="mv-readable whitespace-pre-wrap break-words m-0 leading-relaxed select-text">
                {item.note.content || '(Empty note)'}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (item.kind === 'custom' && item.custom) {
    const tpl = customTemplates.find((t) => t.id === item.custom!.templateId);
    const values = item.custom.values || {};
    const fields = tpl?.fields || Object.keys(values).map((k) => ({ key: k, label: k, type: 'text' as const }));

    return (
      <div className="h-full overflow-auto p-4 flex justify-center">
        <div className="mv-pixel-box max-w-2xl w-full h-fit p-6 space-y-4">
          <div className="flex items-center justify-between border-b-2 border-[var(--mv-border)] pb-3">
            <div>
              <div className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
                {tpl?.name || 'CUSTOM RECORD'}
              </div>
              <h2 className="text-xl font-bold text-[var(--mv-primary-bright)] mt-1">
                {item.title}
              </h2>
            </div>
            <button className="mv-btn mv-btn-primary" onClick={onEdit}>
              EDIT RECORD
            </button>
          </div>

          <div className="space-y-3 mv-readable text-xs">
            {fields.map((f) => {
              const val = values[f.key] || '';
              const isSecret = f.type === 'secret';
              return (
                <div
                  key={f.key}
                  className="bg-black/55 border border-[var(--mv-border)] p-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">
                      {f.label}
                    </div>
                    <div className="mt-1 whitespace-pre-wrap break-all select-text">
                      {!val ? (
                        <span className="opacity-40">—</span>
                      ) : isSecret && !revealed[f.key] ? (
                        '••••••••••••'
                      ) : (
                        val
                      )}
                    </div>
                  </div>
                  {val && (
                    <div className="flex gap-1.5 shrink-0">
                      {isSecret && (
                        <button
                          className="mv-btn py-0.5 px-2 text-[9px]"
                          onClick={() => toggleReveal(f.key)}
                        >
                          {revealed[f.key] ? 'HIDE' : 'SHOW'}
                        </button>
                      )}
                      {f.type === 'url' && (
                        <button
                          className="mv-btn py-0.5 px-2 text-[9px]"
                          onClick={() => window.mvApi.openExternalUrl(val)}
                        >
                          <ExternalLink size={11} /> OPEN
                        </button>
                      )}
                      <button
                        className="mv-btn py-0.5 px-2 text-[9px]"
                        onClick={() => onCopySecret(val, f.label)}
                      >
                        COPY
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {item.notes && (
            <div className="bg-black/45 border border-[var(--mv-border)] p-3 mv-readable text-xs whitespace-pre-wrap">
              <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)] mb-1">NOTES</div>
              {item.notes}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (item.kind === 'wifi' && item.wifi) {
    const w = item.wifi;
    return (
      <div className="h-full overflow-auto p-4 flex justify-center">
        <div className="mv-pixel-box max-w-2xl w-full h-fit p-6 space-y-5">
          <div className="flex items-center justify-between border-b-2 border-[var(--mv-border)] pb-3">
            <div className="flex items-center gap-3">
              <Wifi size={28} className="text-sky-400" />
              <div>
                <div className="mv-font-pixel text-[10px] text-sky-400">ENCRYPTED WI-FI QR CARD</div>
                <h2 className="text-xl font-bold text-white">{w.ssid}</h2>
              </div>
            </div>
            <button className="mv-btn mv-btn-primary" onClick={onEdit}>
              EDIT WI-FI
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div className="space-y-3 mv-readable text-xs">
              <div className="bg-black/55 border border-[var(--mv-border)] p-3">
                <div className="text-[10px] text-[var(--mv-text-muted)]">NETWORK SSID</div>
                <div className="mt-1 font-bold text-sm text-white">{w.ssid}</div>
              </div>
              <div className="bg-black/55 border border-[var(--mv-border)] p-3">
                <div className="text-[10px] text-[var(--mv-text-muted)]">SECURITY</div>
                <div className="mt-1 font-mono text-white">
                  {w.security === 'nopass' ? 'Open Network' : w.security}
                  {w.hidden ? ' · Hidden SSID' : ''}
                </div>
              </div>
              {w.security !== 'nopass' && (
                <div className="bg-black/65 border border-[var(--mv-primary)]/50 p-3 space-y-2">
                  <div className="text-[10px] text-[var(--mv-text-muted)]">WI-FI PASSWORD</div>
                  <div className="font-mono text-sm text-[var(--mv-primary-bright)] break-all">
                    {revealed.wifi ? w.password : '•'.repeat(Math.max(10, w.password.length))}
                  </div>
                  <div className="flex gap-2">
                    <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => toggleReveal('wifi')}>
                      {revealed.wifi ? 'HIDE' : 'SHOW'}
                    </button>
                    <button
                      className="mv-btn mv-btn-primary py-1 px-2.5 text-[10px]"
                      onClick={() => onCopySecret(w.password, 'Wi-Fi Password')}
                    >
                      COPY KEY
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col items-center justify-center p-4 rounded-xl bg-black/55 border border-[var(--mv-primary)]/35 space-y-2">
              {wifiQrUrl ? (
                <img src={wifiQrUrl} alt="Scan to Join Wi-Fi" className="w-48 h-48 rounded-lg" />
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-xs text-[var(--mv-text-muted)]">
                  Generating QR...
                </div>
              )}
              <div className="text-[11px] text-[var(--mv-text-muted)] text-center">
                Scan with any phone camera to join <strong>{w.ssid}</strong> instantly
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (item.kind === 'seed' && item.seed) {
    const s = item.seed;
    const isShown = Boolean(revealed.seed);
    return (
      <div className="h-full overflow-auto p-4 flex justify-center">
        <div className="mv-pixel-box max-w-2xl w-full h-fit p-6 space-y-5">
          <div className="flex items-center justify-between border-b-2 border-[var(--mv-border)] pb-3">
            <div className="flex items-center gap-3">
              <Shield size={28} className="text-amber-400" />
              <div>
                <div className="mv-font-pixel text-[10px] text-amber-400">
                  COLD STORAGE RECOVERY SEED ({s.words.length} WORDS)
                </div>
                <h2 className="text-xl font-bold text-white">{s.walletName || item.title}</h2>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button className="mv-btn" onClick={() => toggleReveal('seed')}>
                {isShown ? 'MASK WORDS' : 'REVEAL SEED'}
              </button>
              <button className="mv-btn mv-btn-primary" onClick={onEdit}>
                EDIT
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {s.words.map((word, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-black/60 border border-white/10 font-mono text-xs"
              >
                <span className="text-[10px] text-[var(--mv-text-muted)] w-5 tabular-nums">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span className={isShown ? 'text-amber-200 font-semibold select-text' : 'text-white/40'}>
                  {isShown ? word : '••••••'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--mv-border)]">
            <button
              className="mv-btn mv-btn-primary text-xs"
              onClick={() => onCopySecret(s.words.join(' '), 'Recovery Seed Phrase')}
            >
              COPY FULL SEED (AUTO-WIPES)
            </button>
            {s.passphrase && (
              <button
                className="mv-btn text-xs"
                onClick={() => onCopySecret(s.passphrase!, 'BIP-39 Passphrase')}
              >
                COPY 25TH WORD PASSPHRASE
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return null;
};
