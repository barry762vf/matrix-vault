import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Check,
  Clock,
  Copy,
  CreditCard,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Gamepad2,
  Globe,
  History,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Terminal,
  Trash2,
  Upload,
  User,
  Wand2,
} from 'lucide-react';
import type { PasswordCategory, VaultItem } from '../../shared/types';
import { generateSecurePassword, generateTotp, scorePasswordStrength } from '../../shared/totp';
import { parsePasswordCsvToVaultItems } from '../../shared/passwordCsv';
import { retroSfx } from '../audio/retroSfx';

interface PasswordsWorkspaceProps {
  items: VaultItem[];
  onCopySecret: (value: string, label: string) => void;
  onNewPassword: () => void;
  onImportPasswords?: (imported: VaultItem[], skippedDuplicates: number) => void;
  onEditItem: (item: VaultItem) => void;
  onToggleFavorite: (itemId: string) => void;
  onTrashItem: (itemId: string) => void;
}

type HealthTab = 'all' | '2fa' | 'weak' | 'reused' | 'starred';

const CATEGORIES: Array<{ id: 'all' | PasswordCategory; label: string; icon: React.ReactNode }> = [
  { id: 'all', label: 'All', icon: <KeyRound size={12} /> },
  { id: 'email', label: 'Email', icon: <Mail size={12} /> },
  { id: 'banking', label: 'Banking', icon: <CreditCard size={12} /> },
  { id: 'social', label: 'Social', icon: <Globe size={12} /> },
  { id: 'work', label: 'Work', icon: <Briefcase size={12} /> },
  { id: 'dev', label: 'Dev', icon: <Terminal size={12} /> },
  { id: 'gaming', label: 'Gaming', icon: <Gamepad2 size={12} /> },
];

const PASSPHRASE_WORDS = [
  'obsidian', 'cipher', 'emerald', 'matrix', 'vector', 'quantum', 'sentinel', 'oracle',
  'zion', 'nebula', 'fortress', 'prism', 'cobalt', 'phantom', 'signal', 'vertex',
  'protocol', 'pulse', 'onyx', 'vault', 'chrono', 'nova', 'aurora', 'nexus',
];

const KNOWN_LOGIN_URLS: Array<[RegExp, string]> = [
  [/instagram/i, 'https://www.instagram.com/accounts/login/'],
  [/facebook/i, 'https://www.facebook.com/login/'],
  [/gmail|google/i, 'https://accounts.google.com/'],
  [/github/i, 'https://github.com/login'],
  [/discord/i, 'https://discord.com/login'],
  [/twitter|\bx\b/i, 'https://x.com/i/flow/login'],
  [/steam/i, 'https://store.steampowered.com/login/'],
  [/tiktok/i, 'https://www.tiktok.com/login'],
  [/linkedin/i, 'https://www.linkedin.com/login'],
  [/netflix/i, 'https://www.netflix.com/login'],
  [/amazon/i, 'https://www.amazon.com/ap/signin'],
  [/microsoft|outlook|hotmail/i, 'https://login.live.com/'],
  [/apple|icloud/i, 'https://www.icloud.com/'],
];

function resolveSafeLoginUrl(service: string, title: string, explicitUrl?: string): string | null {
  const raw = (explicitUrl || '').trim();
  if (raw) {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(raw)) return `https://${raw}`;
  }
  const combined = `${service} ${title}`;
  for (const [re, target] of KNOWN_LOGIN_URLS) {
    if (re.test(combined)) return target;
  }
  return null;
}

function serviceAccent(name: string): string {
  const palette = ['#10e87a', '#22d3ee', '#38bdf8', '#f59e0b', '#a855f7', '#fb7185', '#34d399'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

function daysSince(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
}

export const PasswordsWorkspace: React.FC<PasswordsWorkspaceProps> = ({
  items,
  onCopySecret,
  onNewPassword,
  onImportPasswords,
  onEditItem,
  onToggleFavorite,
  onTrashItem,
}) => {
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const passwordItems = useMemo(
    () => items.filter((i) => !i.deletedAt && i.kind === 'password' && i.password),
    [items]
  );

  const handleCsvFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportPasswords) return;
    try {
      const text = await file.text();
      const { imported, skippedDuplicates } = parsePasswordCsvToVaultItems(text, items);
      onImportPasswords(imported, skippedDuplicates);
      if (imported.length > 0) retroSfx.success();
    } catch {}
  };

  const [healthTab, setHealthTab] = useState<HealthTab>('all');
  const [catFilter, setCatFilter] = useState<'all' | PasswordCategory>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(passwordItems[0]?.id || null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [showGenerator, setShowGenerator] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Built-in generator state
  const [genMode, setGenMode] = useState<'random' | 'passphrase'>('random');
  const [genLen, setGenLen] = useState(22);
  const [genSymbols, setGenSymbols] = useState(true);
  const [genOutput, setGenOutput] = useState(() =>
    generateSecurePassword({ length: 22, uppercase: true, lowercase: true, numbers: true, symbols: true })
  );

  const regenerate = () => {
    retroSfx.clipSnap();
    if (genMode === 'passphrase') {
      const picks: string[] = [];
      const arr = new Uint32Array(5);
      crypto.getRandomValues(arr);
      for (let i = 0; i < 4; i++) {
        const w = PASSPHRASE_WORDS[arr[i] % PASSPHRASE_WORDS.length];
        picks.push(w.charAt(0).toUpperCase() + w.slice(1));
      }
      setGenOutput(`${picks.join('-')}-${arr[4] % 900 + 100}`);
    } else {
      setGenOutput(
        generateSecurePassword({
          length: genLen,
          uppercase: true,
          lowercase: true,
          numbers: true,
          symbols: genSymbols,
        })
      );
    }
  };

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setRevealed({});
    setShowHistory(false);
  }, [selectedId]);

  // Compute reused password set
  const reusedSet = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of passwordItems) {
      const p = it.password?.password || '';
      if (p) counts.set(p, (counts.get(p) || 0) + 1);
    }
    return new Set(
      passwordItems
        .filter((it) => (counts.get(it.password?.password || '') || 0) > 1)
        .map((i) => i.id)
    );
  }, [passwordItems]);

  const weakSet = useMemo(
    () =>
      new Set(
        passwordItems
          .filter((it) => scorePasswordStrength(it.password?.password || '').score < 65)
          .map((i) => i.id)
      ),
    [passwordItems]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return passwordItems.filter((it) => {
      const p = it.password!;
      if (healthTab === '2fa' && !p.totpSecret) return false;
      if (healthTab === 'weak' && !weakSet.has(it.id)) return false;
      if (healthTab === 'reused' && !reusedSet.has(it.id)) return false;
      if (healthTab === 'starred' && !it.favorite) return false;
      if (catFilter !== 'all' && (p.category || 'other') !== catFilter) return false;
      if (!q) return true;
      return [it.title, p.service, p.username, p.email || '', p.url || '', ...it.tags]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [passwordItems, healthTab, catFilter, query, weakSet, reusedSet]);

  const activeItem =
    filtered.find((i) => i.id === selectedId) ||
    passwordItems.find((i) => i.id === selectedId) ||
    filtered[0] ||
    null;

  const activePwd = activeItem?.password;
  const strength = activePwd ? scorePasswordStrength(activePwd.password) : null;
  const totp = activePwd?.totpSecret ? generateTotp(activePwd.totpSecret, nowMs) : null;
  const ageDays = activeItem ? daysSince(activePwd?.passwordUpdatedAt || activeItem.updatedAt) : 0;

  const [loginAssistId, setLoginAssistId] = useState<string | null>(null);
  const resolvedLoginUrl = activeItem && activePwd
    ? resolveSafeLoginUrl(activePwd.service, activeItem.title, activePwd.url)
    : null;

  const handleLaunchLogin = () => {
    if (!activeItem || !activePwd) return;
    if (resolvedLoginUrl) {
      window.mvApi.openExternalUrl(resolvedLoginUrl);
    }
    const userToCopy = activePwd.username || activePwd.email;
    if (userToCopy) {
      onCopySecret(userToCopy, 'Username');
    } else {
      onCopySecret(activePwd.password, 'Password');
    }
    setLoginAssistId(activeItem.id);
    retroSfx.success();
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* LEFT PANE: Password List + Health Tabs */}
      <div className="w-[340px] shrink-0 border-r border-[var(--mv-border)] bg-black/20 flex flex-col overflow-hidden">
        <div className="p-4 space-y-3 border-b border-[var(--mv-border)]">
          <div className="flex items-center justify-between">
            <h2 className="mv-font-display text-base font-bold text-white m-0">Passwords</h2>
            <div className="flex items-center gap-1.5">
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={handleCsvFilePicked}
              />
              {onImportPasswords && (
                <button
                  type="button"
                  className="mv-btn py-1.5 px-2 text-xs"
                  onClick={() => csvInputRef.current?.click()}
                  title="Import Passwords CSV (Chrome, Edge, Bitwarden, 1Password, Apple)"
                >
                  <Upload size={13} />
                </button>
              )}
              <button
                className={`mv-btn py-1.5 px-2.5 text-xs ${showGenerator ? 'mv-btn-primary' : ''}`}
                onClick={() => {
                  retroSfx.click();
                  setShowGenerator((v) => !v);
                }}
                title="Password Generator"
              >
                <Wand2 size={13} />
              </button>
              <button className="mv-btn mv-btn-primary py-1.5 px-2.5 text-xs" onClick={onNewPassword}>
                <Plus size={14} /> Add
              </button>
            </div>
          </div>

          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)] pointer-events-none"
            />
            <input
              className="mv-input w-full py-1.5 pl-9 pr-3 text-xs"
              placeholder="Filter logins..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {/* Health Filter Pills */}
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['all', 'All', passwordItems.length],
                ['2fa', '2FA', passwordItems.filter((i) => i.password?.totpSecret).length],
                ['weak', 'Weak', weakSet.size],
                ['reused', 'Reused', reusedSet.size],
                ['starred', 'Starred', passwordItems.filter((i) => i.favorite).length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                onClick={() => setHealthTab(id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                  healthTab === id
                    ? 'bg-[color-mix(in_srgb,var(--mv-primary)_20%,transparent)] text-[var(--mv-primary-bright)]'
                    : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5'
                }`}
              >
                {label} <span className="opacity-60">{count}</span>
              </button>
            ))}
          </div>

          {/* Category Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5 mv-no-scrollbar">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => setCatFilter(c.id)}
                className={`px-2 py-1 rounded-md text-[11px] inline-flex items-center gap-1 shrink-0 border transition-colors ${
                  catFilter === c.id
                    ? 'border-[var(--mv-primary)] text-white bg-white/5'
                    : 'border-transparent text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                {c.icon} {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Slide-Down Built-In Generator */}
        {showGenerator && (
          <div className="p-3.5 border-b border-[var(--mv-primary)] bg-black/45 space-y-2.5 mv-fade-in">
            <div className="flex items-center justify-between text-xs">
              <div className="flex gap-1">
                <button
                  className={`px-2 py-0.5 rounded text-[11px] ${
                    genMode === 'random' ? 'bg-white/15 text-white' : 'text-[var(--mv-text-muted)]'
                  }`}
                  onClick={() => setGenMode('random')}
                >
                  Random
                </button>
                <button
                  className={`px-2 py-0.5 rounded text-[11px] ${
                    genMode === 'passphrase'
                      ? 'bg-white/15 text-white'
                      : 'text-[var(--mv-text-muted)]'
                  }`}
                  onClick={() => setGenMode('passphrase')}
                >
                  Passphrase
                </button>
              </div>
              <button
                className="text-xs text-[var(--mv-primary)] inline-flex items-center gap-1 hover:underline"
                onClick={regenerate}
              >
                <RefreshCw size={11} /> New
              </button>
            </div>

            <div className="p-2 rounded-lg bg-black/70 border border-[var(--mv-border)] font-mono text-xs text-[var(--mv-primary-bright)] break-all flex items-center justify-between gap-2">
              <span className="select-text">{genOutput}</span>
              <button
                className="mv-btn mv-btn-primary py-1 px-2 text-[11px] shrink-0"
                onClick={() => onCopySecret(genOutput, 'Generated Password')}
              >
                <Copy size={12} />
              </button>
            </div>

            {genMode === 'random' && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--mv-text-muted)]">
                <span>Len: {genLen}</span>
                <input
                  type="range"
                  min={12}
                  max={48}
                  value={genLen}
                  onChange={(e) => setGenLen(Number(e.target.value))}
                  className="mv-slider flex-1"
                />
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={genSymbols}
                    onChange={(e) => setGenSymbols(e.target.checked)}
                  />
                  Symbols
                </label>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Accounts List */}
        <div className="flex-1 overflow-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-[var(--mv-text-muted)]">
              No matching passwords.
            </div>
          ) : (
            filtered.map((it) => {
              const p = it.password!;
              const isSelected = activeItem?.id === it.id;
              const accent = serviceAccent(p.service || it.title);
              const isWeak = weakSet.has(it.id);
              const isReused = reusedSet.has(it.id);

              const [loginAssistId, setLoginAssistId] = useState<string | null>(null);
  const resolvedLoginUrl = activeItem && activePwd
    ? resolveSafeLoginUrl(activePwd.service, activeItem.title, activePwd.url)
    : null;

  const handleLaunchLogin = () => {
    if (!activeItem || !activePwd) return;
    if (resolvedLoginUrl) {
      window.mvApi.openExternalUrl(resolvedLoginUrl);
    }
    const userToCopy = activePwd.username || activePwd.email;
    if (userToCopy) {
      onCopySecret(userToCopy, 'Username');
    } else {
      onCopySecret(activePwd.password, 'Password');
    }
    setLoginAssistId(activeItem.id);
    retroSfx.success();
  };

  return (
                <div
                  key={it.id}
                  onClick={() => {
                    retroSfx.click();
                    setSelectedId(it.id);
                  }}
                  className={`group px-3 py-2.5 rounded-xl cursor-pointer flex items-center justify-between gap-2.5 transition-all ${
                    isSelected
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--mv-primary)_45%,transparent)]'
                      : 'hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shrink-0"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${accent} 18%, transparent)`,
                        color: accent,
                      }}
                    >
                      {(p.service || it.title).slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{it.title}</span>
                        {p.totpSecret && (
                          <span className="text-[10px] font-mono px-1 rounded bg-emerald-500/15 text-emerald-300 shrink-0">
                            2FA
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--mv-text-muted)] truncate flex items-center gap-1.5">
                        <span className="truncate">{p.username || p.email || p.service}</span>
                        {(isWeak || isReused) && (
                          <AlertTriangle size={11} className="text-amber-400 shrink-0" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Hover Copy Actions */}
                  <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 shrink-0 transition-opacity">
                    {p.username && (
                      <button
                        className="p-1.5 rounded-lg hover:bg-white/10 text-[var(--mv-text-muted)] hover:text-white"
                        title="Copy username"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCopySecret(p.username, 'Username');
                        }}
                      >
                        <User size={13} />
                      </button>
                    )}
                    <button
                      className="p-1.5 rounded-lg hover:bg-white/10 text-[var(--mv-primary)]"
                      title="Copy password"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCopySecret(p.password, 'Password');
                      }}
                    >
                      <Copy size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANE: Apple-Grade Keycard Inspector */}
      <div className="flex-1 min-w-0 overflow-auto p-6">
        {!activeItem || !activePwd ? (
          <div className="h-full flex flex-col items-center justify-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/12 text-amber-400 flex items-center justify-center mb-4">
              <KeyRound size={26} />
            </div>
            <div className="mv-font-display text-base font-bold text-white">No Password Selected</div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-4 max-w-xs">
              Store logins, live offline 2FA codes, and recovery keys with AES-256-GCM encryption.
            </p>
            <button className="mv-btn mv-btn-primary" onClick={onNewPassword}>
              <Plus size={15} /> Add First Password
            </button>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto space-y-5 mv-fade-in">
            {/* Keycard Header */}
            <div className="mv-glass mv-matrix-rim p-6 flex items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center mv-font-display text-xl font-bold shrink-0"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${serviceAccent(
                      activePwd.service || activeItem.title
                    )} 18%, transparent)`,
                    color: serviceAccent(activePwd.service || activeItem.title),
                  }}
                >
                  {(activePwd.service || activeItem.title).slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h1 className="mv-font-display text-xl font-bold text-white m-0 truncate">
                    {activeItem.title}
                  </h1>
                  <div className="flex items-center gap-2 text-xs text-[var(--mv-text-muted)] mt-1">
                    <span className="capitalize">{activePwd.category || 'Account'}</span>
                    <span>·</span>
                    <span>Updated {ageDays === 0 ? 'today' : `${ageDays}d ago`}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {resolvedLoginUrl && (
                  <button
                    type="button"
                    className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                    onClick={handleLaunchLogin}
                    title={`Open ${resolvedLoginUrl} & start safe 1-Click Login Assist`}
                  >
                    <ExternalLink size={13} /> Open &amp; Login
                  </button>
                )}
                <button
                  className={`mv-btn mv-btn-ghost p-2 ${
                    activeItem.favorite ? '!text-amber-400' : ''
                  }`}
                  onClick={() => onToggleFavorite(activeItem.id)}
                >
                  <Star size={16} fill={activeItem.favorite ? 'currentColor' : 'none'} />
                </button>
                <button className="mv-btn" onClick={() => onEditItem(activeItem)}>
                  <Edit3 size={14} /> Edit
                </button>
                <button
                  className="mv-btn mv-btn-ghost p-2 hover:!text-rose-400"
                  onClick={() => onTrashItem(activeItem.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>

            {/* Safe Step-by-Step Login Assist Strip (Zero browser injection / zero AV risk) */}
            {loginAssistId === activeItem.id && (
              <div className="rounded-xl border border-[var(--mv-primary)]/45 bg-[color-mix(in_srgb,var(--mv-primary)_9%,transparent)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 mv-fade-in">
                <div className="text-xs">
                  <div className="font-semibold text-white">Login Assist Active</div>
                  <div className="text-[11px] text-[var(--mv-text-muted)]">
                    Opened site &amp; copied username. Paste it, then click Step 2 below:
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {(activePwd.username || activePwd.email) && (
                    <button
                      type="button"
                      className="mv-btn py-1 px-2.5 text-xs"
                      onClick={() => onCopySecret(activePwd.username || activePwd.email || '', 'Username')}
                    >
                      1. Copy User
                    </button>
                  )}
                  <button
                    type="button"
                    className="mv-btn mv-btn-primary py-1 px-2.5 text-xs"
                    onClick={() => onCopySecret(activePwd.password, 'Password')}
                  >
                    2. Copy Password
                  </button>
                  {totp && (
                    <button
                      type="button"
                      className="mv-btn py-1 px-2.5 text-xs"
                      onClick={() => onCopySecret(totp.code, '2FA Code')}
                    >
                      3. Copy 2FA ({totp.remainingSec}s)
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Security Alert Banner (Reused / Weak / Old >180d) */}
            {(reusedSet.has(activeItem.id) || weakSet.has(activeItem.id) || ageDays >= 180) && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
                <ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-400" />
                <div className="space-y-0.5">
                  {reusedSet.has(activeItem.id) && (
                    <div>This password is reused on another saved account.</div>
                  )}
                  {weakSet.has(activeItem.id) && (
                    <div>Weak password detected ({strength?.issues.join(', ')}).</div>
                  )}
                  {ageDays >= 180 && (
                    <div>This password hasn&apos;t been rotated in {ageDays} days.</div>
                  )}
                </div>
              </div>
            )}

            {/* Secret Password Card + Circular Strength Ring */}
            <div className="mv-glass p-5 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-[var(--mv-text-muted)] uppercase tracking-wider">
                    Password
                  </div>
                  <div className="font-mono text-base text-white break-all select-text mt-1.5">
                    {revealed.main
                      ? activePwd.password
                      : '•'.repeat(Math.min(24, Math.max(12, activePwd.password.length)))}
                  </div>
                </div>

                {/* Circular SVG Strength Meter */}
                {strength && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <svg width="42" height="42" viewBox="0 0 42 42">
                      <circle
                        cx="21"
                        cy="21"
                        r="17"
                        fill="none"
                        stroke="rgba(255,255,255,0.1)"
                        strokeWidth="3.5"
                      />
                      <circle
                        cx="21"
                        cy="21"
                        r="17"
                        fill="none"
                        stroke={
                          strength.score < 50
                            ? '#f43f5e'
                            : strength.score < 75
                              ? '#f59e0b'
                              : '#10e87a'
                        }
                        strokeWidth="3.5"
                        strokeDasharray={`${(strength.score / 100) * 106.8} 106.8`}
                        strokeLinecap="round"
                        transform="rotate(-90 21 21)"
                      />
                      <text
                        x="21"
                        y="24"
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="10"
                        fontFamily="JetBrains Mono"
                      >
                        {strength.score}
                      </text>
                    </svg>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-[var(--mv-border)]">
                <button
                  className="mv-btn mv-btn-primary"
                  onClick={() => onCopySecret(activePwd.password, 'Password')}
                >
                  <Copy size={14} /> Copy Password
                </button>
                <button
                  className="mv-btn"
                  onClick={() => setRevealed((r) => ({ ...r, main: !r.main }))}
                >
                  {revealed.main ? <EyeOff size={14} /> : <Eye size={14} />}
                  {revealed.main ? 'Hide' : 'Reveal'}
                </button>
              </div>
            </div>

            {/* Live Offline 2FA / TOTP Circular Ring Card */}
            {totp && (
              <div className="mv-glass p-5 flex items-center justify-between gap-4 border-[color-mix(in_srgb,var(--mv-primary)_45%,var(--mv-border))]">
                <div className="flex items-center gap-4">
                  <svg width="52" height="52" viewBox="0 0 52 52">
                    <circle
                      cx="26"
                      cy="26"
                      r="21"
                      fill="none"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="4"
                    />
                    <circle
                      cx="26"
                      cy="26"
                      r="21"
                      fill="none"
                      stroke="var(--mv-primary)"
                      strokeWidth="4"
                      strokeDasharray={`${(totp.remainingSec / totp.periodSec) * 131.9} 131.9`}
                      strokeLinecap="round"
                      transform="rotate(-90 26 26)"
                      style={{ transition: 'stroke-dasharray 0.8s linear' }}
                    />
                    <text
                      x="26"
                      y="30"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="12"
                      fontFamily="JetBrains Mono"
                    >
                      {totp.remainingSec}s
                    </text>
                  </svg>
                  <div>
                    <div className="text-[11px] font-medium text-[var(--mv-primary)] uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldCheck size={13} /> One-Time Code (2FA)
                    </div>
                    <div className="font-mono text-2xl font-bold tracking-[0.18em] text-white mt-0.5">
                      {totp.code.slice(0, 3)} {totp.code.slice(3)}
                    </div>
                  </div>
                </div>
                <button
                  className="mv-btn mv-btn-primary"
                  onClick={() => onCopySecret(totp.code, '2FA Code')}
                >
                  <Copy size={14} /> Copy Code
                </button>
              </div>
            )}

            {/* Account Credentials Grid */}
            <div className="mv-glass divide-y divide-[var(--mv-border)] overflow-hidden">
              {activePwd.username && (
                <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-[var(--mv-text-muted)]">Username</div>
                    <div className="text-sm text-white select-text mt-0.5">{activePwd.username}</div>
                  </div>
                  <button
                    className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs"
                    onClick={() => onCopySecret(activePwd.username, 'Username')}
                  >
                    <Copy size={13} /> Copy
                  </button>
                </div>
              )}

              {activePwd.email && (
                <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-[var(--mv-text-muted)]">Email</div>
                    <div className="text-sm text-white select-text mt-0.5">{activePwd.email}</div>
                  </div>
                  <button
                    className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs"
                    onClick={() => onCopySecret(activePwd.email!, 'Email')}
                  >
                    <Copy size={13} /> Copy
                  </button>
                </div>
              )}

              {activePwd.url && (
                <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[var(--mv-text-muted)]">Website</div>
                    <div className="text-sm text-sky-300 truncate mt-0.5">{activePwd.url}</div>
                  </div>
                  <button
                    className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs shrink-0"
                    onClick={() => window.mvApi.openExternalUrl(activePwd.url!)}
                  >
                    <ExternalLink size={13} /> Open
                  </button>
                </div>
              )}
            </div>

            {/* Recovery Codes */}
            {activePwd.recoveryCodes.length > 0 && (
              <div className="mv-glass p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Recovery Codes ({activePwd.recoveryCodes.length})
                  </span>
                  <button
                    className="mv-btn mv-btn-ghost py-1 px-2 text-xs"
                    onClick={() => setRevealed((r) => ({ ...r, recovery: !r.recovery }))}
                  >
                    {revealed.recovery ? 'Hide' : 'Reveal'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                  {activePwd.recoveryCodes.map((c, idx) => (
                    <div
                      key={idx}
                      className="px-3 py-1.5 rounded-lg bg-black/40 border border-[var(--mv-border)] flex items-center justify-between"
                    >
                      <span>{revealed.recovery ? c : '••••-••••'}</span>
                      {revealed.recovery && (
                        <button
                          className="text-[var(--mv-text-muted)] hover:text-white"
                          onClick={() => onCopySecret(c, 'Recovery Code')}
                        >
                          <Check size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Password History */}
            {(activePwd.passwordHistory?.length || 0) > 0 && (
              <div className="mv-glass p-5 space-y-3">
                <button
                  className="w-full flex items-center justify-between text-xs font-semibold text-white"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  <span className="inline-flex items-center gap-2">
                    <History size={14} className="text-[var(--mv-primary)]" />
                    Password History ({activePwd.passwordHistory!.length})
                  </span>
                  <span className="text-[var(--mv-text-muted)]">
                    {showHistory ? 'Hide' : 'Show'}
                  </span>
                </button>
                {showHistory && (
                  <div className="space-y-2 pt-2 border-t border-[var(--mv-border)]">
                    {activePwd.passwordHistory!.map((h, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-black/35"
                      >
                        <span className="font-mono text-white/80">
                          {revealed[`hist-${i}`] ? h.password : '••••••••••••'}
                        </span>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--mv-text-muted)]">
                          <Clock size={11} />
                          <span>{new Date(h.changedAt).toLocaleDateString()}</span>
                          <button
                            className="hover:text-white"
                            onClick={() =>
                              setRevealed((r) => ({ ...r, [`hist-${i}`]: !r[`hist-${i}`] }))
                            }
                          >
                            {revealed[`hist-${i}`] ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeItem.notes && (
              <div className="mv-glass p-5 space-y-1.5">
                <div className="text-xs font-semibold text-white">Notes</div>
                <div className="text-xs text-[var(--mv-text-muted)] whitespace-pre-wrap leading-relaxed">
                  {activeItem.notes}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
