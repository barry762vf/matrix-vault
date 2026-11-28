import React, { useMemo } from 'react';
import { Copy, ExternalLink, FileText, KeyRound, Star, Users } from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { buildStreamUrl, classifyFileViewer, formatBytes } from '../registries/viewerRegistry';
import { getItemVisual } from '../components/Icons';
import { retroSfx } from '../audio/retroSfx';

interface StarredWorkspaceProps {
  items: VaultItem[];
  streamToken: string;
  onOpenItem: (item: VaultItem) => void;
  onCopySecret: (value: string, label: string) => void;
  onToggleFavorite: (itemId: string) => void;
}

export const StarredWorkspace: React.FC<StarredWorkspaceProps> = ({
  items,
  streamToken,
  onOpenItem,
  onCopySecret,
  onToggleFavorite,
}) => {
  const starred = useMemo(
    () => items.filter((i) => !i.deletedAt && i.favorite),
    [items]
  );

  const pinnedPasswords = starred.filter((i) => i.kind === 'password' && i.password);
  const pinnedPeople = starred.filter((i) => i.kind === 'person' && i.person);
  const pinnedFiles = starred.filter((i) => i.kind === 'file' && i.file);
  const pinnedNotesLinks = starred.filter(
    (i) => i.kind === 'note' || i.kind === 'link' || i.kind === 'custom'
  );

  if (starred.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/12 text-amber-400 flex items-center justify-center mb-4">
          <Star size={26} />
        </div>
        <div className="mv-font-display text-base font-bold text-white">No Starred Items Yet</div>
        <p className="text-xs text-[var(--mv-text-muted)] mt-1 max-w-xs">
          Star your most important passwords, contacts, books, or notes to pin them to this
          executive quick-launch desk.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto px-6 py-5 space-y-8 mv-fade-in">
      {/* PINNED PASSWORDS WITH 1-CLICK COPY */}
      {pinnedPasswords.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
            <KeyRound size={14} className="text-amber-400" /> Pinned Passwords
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {pinnedPasswords.map((it) => (
              <div
                key={it.id}
                onClick={() => {
                  retroSfx.click();
                  onOpenItem(it);
                }}
                className="mv-pixel-card p-4 cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{it.title}</div>
                  <div className="text-xs text-[var(--mv-text-muted)] truncate mt-0.5">
                    {it.password!.username || it.password!.email || it.password!.service}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    className="mv-btn py-1.5 px-2.5 text-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCopySecret(it.password!.password, 'Password');
                    }}
                  >
                    <Copy size={13} /> Copy
                  </button>
                  <button
                    className="p-1.5 text-amber-400"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(it.id);
                    }}
                  >
                    <Star size={14} fill="currentColor" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* PINNED PEOPLE */}
      {pinnedPeople.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
            <Users size={14} className="text-sky-400" /> Pinned People
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {pinnedPeople.map((it) => {
              const p = it.person!;
              const primaryContact = p.phones[0] || p.emails[0];
              return (
                <div
                  key={it.id}
                  onClick={() => {
                    retroSfx.click();
                    onOpenItem(it);
                  }}
                  className="mv-pixel-card p-4 cursor-pointer flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {p.avatarBlobId ? (
                      <img
                        src={buildStreamUrl(p.avatarBlobId, streamToken, 'image/jpeg')}
                        alt=""
                        className="w-10 h-10 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-sky-500/15 text-sky-400 flex items-center justify-center font-bold text-xs shrink-0">
                        {(p.fullName || it.title).slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {p.fullName || it.title}
                      </div>
                      <div className="text-xs text-[var(--mv-text-muted)] truncate">
                        {primaryContact || p.organization || 'Contact'}
                      </div>
                    </div>
                  </div>
                  {primaryContact && (
                    <button
                      className="mv-btn py-1 px-2 text-xs shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCopySecret(primaryContact, 'Contact');
                      }}
                    >
                      <Copy size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* PINNED BOOKS & FILES */}
      {pinnedFiles.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
            <FileText size={14} className="text-emerald-400" /> Pinned Books &amp; Files
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {pinnedFiles.map((it) => {
              const vKind = classifyFileViewer(it);
              const isPhoto = vKind === 'photo-book' && Boolean(it.file);
              const visual = getItemVisual('file', vKind, 18);
              return (
                <div
                  key={it.id}
                  onClick={() => {
                    retroSfx.click();
                    onOpenItem(it);
                  }}
                  className="mv-pixel-card overflow-hidden cursor-pointer"
                >
                  {isPhoto && it.file && (
                    <img
                      src={buildStreamUrl(it.file.blobId, streamToken, it.file.mimeType)}
                      alt={it.title}
                      className="w-full h-32 object-cover"
                    />
                  )}
                  <div className="p-3.5 flex items-center gap-3">
                    {!isPhoto && (
                      <div
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: visual.bgTint, color: visual.color }}
                      >
                        {visual.icon}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-white truncate">{it.title}</div>
                      <div className="text-[11px] text-[var(--mv-text-muted)]">
                        {formatBytes(it.file!.size)} · {visual.label}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* PINNED NOTES & LINKS */}
      {pinnedNotesLinks.length > 0 && (
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
            Pinned Notes &amp; Links
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {pinnedNotesLinks.map((it) => {
              const visual = getItemVisual(it.kind, undefined, 17);
              return (
                <div
                  key={it.id}
                  onClick={() => {
                    retroSfx.click();
                    onOpenItem(it);
                  }}
                  className="mv-pixel-card p-4 cursor-pointer flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: visual.bgTint, color: visual.color }}
                    >
                      {visual.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-white truncate">{it.title}</div>
                      <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                        {it.link?.url || it.note?.content.slice(0, 48) || visual.label}
                      </div>
                    </div>
                  </div>
                  {it.link?.url && (
                    <button
                      className="mv-btn mv-btn-ghost p-1.5 shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        window.mvApi.openExternalUrl(it.link!.url);
                      }}
                    >
                      <ExternalLink size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
