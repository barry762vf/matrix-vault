import React, { useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Mail,
  Phone,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { buildStreamUrl, classifyFileViewer, formatBytes } from '../registries/viewerRegistry';
import { generateTotp, scorePasswordStrength } from '../../shared/totp';
import { getItemVisual } from './Icons';

interface QuickLookModalProps {
  item: VaultItem;
  streamToken: string;
  onOpenFull: (item: VaultItem) => void;
  onCopySecret: (value: string, label: string) => void;
  onToggleFavorite: (itemId: string) => void;
  onClose: () => void;
}

export const QuickLookModal: React.FC<QuickLookModalProps> = ({
  item,
  streamToken,
  onOpenFull,
  onCopySecret,
  onToggleFavorite,
  onClose,
}) => {
  const [showPwd, setShowPwd] = useState(false);
  const [totp, setTotp] = useState<{ code: string; remainingSec: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onOpenFull(item);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onOpenFull, onClose]);

  useEffect(() => {
    if (item.kind !== 'password' || !item.password?.totpSecret) return;
    let active = true;
    const refresh = async () => {
      try {
        const res = await generateTotp(item.password!.totpSecret!);
        if (active) setTotp(res);
      } catch {
        if (active) setTotp(null);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [item]);

  const vKind = item.kind === 'file' ? classifyFileViewer(item) : undefined;
  const visual = getItemVisual(item.kind, vKind, 18);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6 mv-fade-in"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative mv-glass mv-matrix-rim w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.9)]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--mv-border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: visual.bgTint, color: visual.color }}
            >
              {visual.icon}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{item.title}</div>
              <div className="text-[11px] text-[var(--mv-text-muted)]">
                Quick Look · {visual.label}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              className={`mv-btn mv-btn-ghost p-2 ${item.favorite ? '!text-amber-400' : ''}`}
              onClick={() => onToggleFavorite(item.id)}
              title="Star"
            >
              <Star size={15} fill={item.favorite ? 'currentColor' : 'none'} />
            </button>
            <button
              className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
              onClick={() => {
                onOpenFull(item);
                onClose();
              }}
            >
              <ExternalLink size={13} /> Open Full
            </button>
            <button className="mv-btn mv-btn-ghost p-2" onClick={onClose} title="Close (Space / Esc)">
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="flex-1 overflow-auto p-5">
          {item.kind === 'file' && item.file && vKind === 'photo-book' ? (
            <div className="flex flex-col items-center gap-3">
              <img
                src={buildStreamUrl(item.file.blobId, streamToken, item.file.mimeType)}
                alt={item.title}
                className="max-h-[55vh] rounded-xl object-contain bg-black/50 border border-white/10"
              />
              {item.file.caption && (
                <div className="text-xs text-[var(--mv-text-muted)] italic">
                  "{item.file.caption}"
                </div>
              )}
            </div>
          ) : item.kind === 'password' && item.password ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[11px] text-[var(--mv-text-muted)]">Username / Email</div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="text-sm text-white font-mono truncate">
                      {item.password.username || item.password.email || '—'}
                    </span>
                    {(item.password.username || item.password.email) && (
                      <button
                        className="mv-btn mv-btn-ghost p-1"
                        onClick={() =>
                          onCopySecret(
                            item.password!.username || item.password!.email || '',
                            'Username'
                          )
                        }
                      >
                        <Copy size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[11px] text-[var(--mv-text-muted)] flex items-center justify-between">
                    <span>Password</span>
                    <span className="text-[var(--mv-primary)] font-mono">
                      {scorePasswordStrength(item.password.password).label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="text-sm text-white font-mono truncate">
                      {showPwd ? item.password.password : '••••••••••••••••'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        className="mv-btn mv-btn-ghost p-1"
                        onClick={() => setShowPwd((v) => !v)}
                      >
                        {showPwd ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                      <button
                        className="mv-btn mv-btn-primary py-1 px-2 text-xs"
                        onClick={() => onCopySecret(item.password!.password, 'Password')}
                      >
                        <Copy size={12} /> Copy
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {totp && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-[var(--mv-primary)] flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-[var(--mv-primary)] flex items-center gap-1.5">
                      <ShieldCheck size={13} /> Live 2FA Authenticator
                    </div>
                    <div className="text-2xl font-mono font-bold tracking-[0.25em] text-white mt-1">
                      {totp.code.slice(0, 3)} {totp.code.slice(3)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono text-[var(--mv-text-muted)]">
                      {totp.remainingSec}s
                    </span>
                    <button
                      className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                      onClick={() => onCopySecret(totp.code, '2FA Code')}
                    >
                      <Copy size={12} /> Copy Code
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : item.kind === 'person' && item.person ? (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                {item.person.avatarBlobId ? (
                  <img
                    src={buildStreamUrl(item.person.avatarBlobId, streamToken, 'image/png')}
                    alt={item.person.fullName}
                    className="w-16 h-16 rounded-2xl object-cover border border-white/15"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-sky-500/15 text-sky-400 flex items-center justify-center text-xl font-bold">
                    {(item.person.fullName || item.title).slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <div className="mv-font-display text-lg font-bold text-white">
                    {item.person.fullName || item.title}
                  </div>
                  <div className="text-xs text-[var(--mv-text-muted)]">
                    {[item.person.relationship, item.person.organization]
                      .filter(Boolean)
                      .join(' · ') || 'Encrypted Contact'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {item.person.phones.map((ph, i) => (
                  <button
                    key={`p-${i}`}
                    onClick={() => onCopySecret(ph, 'Phone')}
                    className="p-3 rounded-xl bg-black/35 border border-white/10 hover:border-[var(--mv-primary)] flex items-center justify-between text-xs text-white"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Phone size={13} className="text-[var(--mv-primary)]" /> {ph}
                    </span>
                    <Copy size={12} className="text-[var(--mv-text-muted)]" />
                  </button>
                ))}
                {item.person.emails.map((em, i) => (
                  <button
                    key={`e-${i}`}
                    onClick={() => onCopySecret(em, 'Email')}
                    className="p-3 rounded-xl bg-black/35 border border-white/10 hover:border-[var(--mv-primary)] flex items-center justify-between text-xs text-white"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Mail size={13} className="text-sky-400" /> {em}
                    </span>
                    <Copy size={12} className="text-[var(--mv-text-muted)]" />
                  </button>
                ))}
              </div>
            </div>
          ) : item.kind === 'note' && item.note ? (
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--mv-text)] bg-black/35 border border-white/10 rounded-xl p-4 max-h-[52vh] overflow-auto">
              {item.note.content || 'Empty note'}
            </pre>
          ) : item.kind === 'link' && item.link ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-sky-400 truncate">{item.link.url}</span>
                <button
                  className="mv-btn py-1 px-2.5 text-xs shrink-0"
                  onClick={() => onCopySecret(item.link!.url, 'URL')}
                >
                  <Copy size={12} /> Copy
                </button>
              </div>
              {item.link.description && (
                <p className="text-xs text-[var(--mv-text-muted)] leading-relaxed">
                  {item.link.description}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[var(--mv-text-muted)]">Size</div>
                  <div className="text-sm font-semibold text-white mt-0.5">
                    {item.file ? formatBytes(item.file.size) : 'Structured Record'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[var(--mv-text-muted)]">Encryption</div>
                  <div className="text-sm font-semibold text-[var(--mv-primary)] mt-0.5">
                    AES-256-GCM
                  </div>
                </div>
              </div>
              {item.file?.sha256 && (
                <div className="p-3 rounded-xl bg-black/35 border border-white/10 font-mono text-[11px] text-[var(--mv-text-muted)] break-all">
                  SHA-256: {item.file.sha256}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Hint */}
        <div className="px-5 py-2.5 border-t border-[var(--mv-border)] flex items-center justify-between text-[11px] text-[var(--mv-text-muted)] bg-black/25">
          <span>Press Enter to open full viewer</span>
          <span>Space or Esc to dismiss</span>
        </div>
      </div>
    </div>
  );
};
