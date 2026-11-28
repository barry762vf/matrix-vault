import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  FileText,
  Folder as FolderIcon,
  KeyRound,
  Lock,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { VaultFolder, VaultItem } from '../../shared/types';
import { classifyFileViewer } from '../registries/viewerRegistry';
import { FolderBadgeIcon, getItemVisual } from './Icons';
import { retroSfx } from '../audio/retroSfx';

interface SpotlightSearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  items: VaultItem[];
  folders: VaultFolder[];
  onSelectItem: (item: VaultItem) => void;
  onSelectFolder: (folder: VaultFolder) => void;
  onCopySecret: (value: string, label: string) => void;
  onOpenCommandPalette: () => void;
}

type ResultEntry =
  | { kind: 'folder'; folder: VaultFolder }
  | { kind: 'item'; item: VaultItem };

export const SpotlightSearchBar: React.FC<SpotlightSearchBarProps> = ({
  query,
  onQueryChange,
  items,
  folders,
  onSelectItem,
  onSelectFolder,
  onCopySecret,
  onOpenCommandPalette,
}) => {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, []);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const activeFolders = folders.filter((f) => !f.deletedAt);
    const activeItems = items.filter((i) => !i.deletedAt);

    if (!q) {
      return {
        folders: activeFolders.slice(0, 3),
        passwords: activeItems.filter((i) => i.kind === 'password').slice(0, 3),
        people: activeItems.filter((i) => i.kind === 'person').slice(0, 3),
        other: activeItems
          .filter((i) => i.kind !== 'password' && i.kind !== 'person')
          .slice(0, 4),
      };
    }

    const matchItem = (it: VaultItem) => {
      const corpus = [
        it.title,
        ...it.tags,
        it.notes || '',
        it.file?.originalName || '',
        it.person?.fullName || '',
        it.person?.organization || '',
        ...(it.person?.phones || []),
        ...(it.person?.emails || []),
        it.password?.service || '',
        it.password?.username || '',
        it.password?.email || '',
        it.note?.content || '',
        it.link?.url || '',
      ]
        .join(' ')
        .toLowerCase();
      return corpus.includes(q);
    };

    const matchedFolders = activeFolders
      .filter((f) => f.name.toLowerCase().includes(q))
      .slice(0, 4);
    const matchedItems = activeItems.filter(matchItem);

    return {
      folders: matchedFolders,
      passwords: matchedItems.filter((i) => i.kind === 'password').slice(0, 4),
      people: matchedItems.filter((i) => i.kind === 'person').slice(0, 4),
      other: matchedItems
        .filter((i) => i.kind !== 'password' && i.kind !== 'person')
        .slice(0, 6),
    };
  }, [query, items, folders]);

  const flatEntries = useMemo<ResultEntry[]>(() => {
    const list: ResultEntry[] = [];
    for (const f of grouped.folders) list.push({ kind: 'folder', folder: f });
    for (const it of grouped.passwords) list.push({ kind: 'item', item: it });
    for (const it of grouped.people) list.push({ kind: 'item', item: it });
    for (const it of grouped.other) list.push({ kind: 'item', item: it });
    return list;
  }, [grouped]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  const triggerEntry = (entry: ResultEntry) => {
    retroSfx.click();
    setOpen(false);
    if (entry.kind === 'folder') {
      onSelectFolder(entry.folder);
    } else {
      onSelectItem(entry.item);
    }
  };

  let runningIndex = -1;

  return (
    <div ref={wrapRef} className="mv-no-drag relative flex-1 max-w-lg">
      <div
        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${
          open
            ? 'bg-[#0b1511] border-[var(--mv-primary)] shadow-[0_0_0_3px_rgba(16,232,122,0.12)]'
            : 'bg-black/45 border-[var(--mv-border)] hover:border-white/20'
        }`}
      >
        <Search size={14} className="text-[var(--mv-text-muted)] shrink-0" />
        <input
          ref={inputRef}
          className="bg-transparent text-[13px] text-white outline-none w-full placeholder:text-[var(--mv-text-muted)]"
          placeholder="Search passwords, people, files, notes..."
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onQueryChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => Math.min(flatEntries.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && flatEntries[activeIdx]) {
              e.preventDefault();
              triggerEntry(flatEntries[activeIdx]);
            } else if (e.key === 'Escape') {
              setOpen(false);
              inputRef.current?.blur();
            }
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus();
            }}
            className="p-0.5 rounded text-[var(--mv-text-muted)] hover:text-white"
            title="Clear search"
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            retroSfx.click();
            setOpen(false);
            onOpenCommandPalette();
          }}
          className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-white/5 border border-white/10 text-[var(--mv-text-muted)] hover:text-white shrink-0"
          title="Command Palette (Ctrl+K)"
        >
          Ctrl K
        </button>
      </div>

      {/* LIVE APPLE SPOTLIGHT DROPDOWN */}
      {open && (
        <div className="absolute left-0 right-0 top-full mt-2 z-50 mv-glass mv-matrix-rim p-2 max-h-[68vh] overflow-auto shadow-[0_24px_70px_rgba(0,0,0,0.85)] mv-fade-in">
          {flatEntries.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--mv-text-muted)]">
              No matches for "{query}"
            </div>
          ) : (
            <div className="space-y-3">
              {/* FOLDERS */}
              {grouped.folders.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center gap-1.5">
                    <FolderIcon size={11} /> Folders
                  </div>
                  <div className="space-y-0.5">
                    {grouped.folders.map((folder) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const isSel = idx === activeIdx;
                      return (
                        <button
                          key={folder.id}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => triggerEntry({ kind: 'folder', folder })}
                          className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                            isSel ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white' : 'text-[var(--mv-text)] hover:bg-white/5'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <FolderBadgeIcon variant={folder.icon} color={folder.color} size={15} />
                            <span className="truncate font-medium">{folder.name}</span>
                          </span>
                          {folder.pinHash && <Lock size={12} className="text-amber-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* PASSWORDS (WITH 1-CLICK COPY PASSWORD!) */}
              {grouped.passwords.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center gap-1.5">
                    <KeyRound size={11} className="text-amber-400" /> Passwords
                  </div>
                  <div className="space-y-0.5">
                    {grouped.passwords.map((item) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const isSel = idx === activeIdx;
                      return (
                        <div
                          key={item.id}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => triggerEntry({ kind: 'item', item })}
                          className={`px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                            isSel ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white' : 'text-[var(--mv-text)] hover:bg-white/5'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-white truncate">{item.title}</div>
                            <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                              {item.password?.username || item.password?.email || item.password?.service}
                            </div>
                          </div>
                          {item.password?.password && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCopySecret(item.password!.password, 'Password');
                                setOpen(false);
                              }}
                              className="mv-btn py-1 px-2 text-[11px] shrink-0"
                            >
                              <Copy size={11} /> Copy
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* PEOPLE */}
              {grouped.people.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center gap-1.5">
                    <Users size={11} className="text-sky-400" /> People
                  </div>
                  <div className="space-y-0.5">
                    {grouped.people.map((item) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const isSel = idx === activeIdx;
                      return (
                        <button
                          key={item.id}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => triggerEntry({ kind: 'item', item })}
                          className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                            isSel ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white' : 'text-[var(--mv-text)] hover:bg-white/5'
                          }`}
                        >
                          <span className="truncate font-medium text-white">{item.title}</span>
                          <span className="text-[11px] text-[var(--mv-text-muted)] truncate max-w-[140px]">
                            {item.person?.organization || item.person?.relationship || 'Contact'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* FILES, NOTES, LINKS */}
              {grouped.other.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center gap-1.5">
                    <FileText size={11} className="text-[var(--mv-primary)]" /> Files &amp; Notes
                  </div>
                  <div className="space-y-0.5">
                    {grouped.other.map((item) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const isSel = idx === activeIdx;
                      const vis = getItemVisual(
                        item.kind,
                        item.kind === 'file' ? classifyFileViewer(item) : undefined,
                        14
                      );
                      return (
                        <button
                          key={item.id}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => triggerEntry({ kind: 'item', item })}
                          className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                            isSel ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white' : 'text-[var(--mv-text)] hover:bg-white/5'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span style={{ color: vis.color }}>{vis.icon}</span>
                            <span className="truncate font-medium text-white">{item.title}</span>
                          </span>
                          <span className="text-[10px] text-[var(--mv-text-muted)] shrink-0">
                            {vis.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
