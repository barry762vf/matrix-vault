import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Folder, Search, Sparkles } from 'lucide-react';
import type { VaultFolder, VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface CommandPaletteProps {
  items: VaultItem[];
  folders: VaultFolder[];
  onSelectItem: (item: VaultItem) => void;
  onSelectFolder: (folderId: string | null) => void;
  onAction: (
    action:
      | 'import'
      | 'theme'
      | 'security'
      | 'lock'
      | 'stealth'
      | 'graph'
      | 'logs'
      | 'new-password'
      | 'new-person'
      | 'new-note'
  ) => void;
  onClose: () => void;
}

function buildItemSearchCorpus(it: VaultItem): { full: string; snippetSource: string } {
  const fields: string[] = [
    it.title,
    it.kind,
    ...it.tags,
    it.notes || '',
    it.file?.originalName || '',
    it.file?.caption || '',
    it.file?.originalSourcePath || '',
    it.person?.fullName || '',
    ...(it.person?.aliases || []),
    ...(it.person?.phones || []),
    ...(it.person?.emails || []),
    ...(it.person?.addresses || []),
    ...(it.person?.socials.map((s) => `${s.platform} ${s.handle}`) || []),
    it.person?.organization || '',
    it.person?.relationship || '',
    ...(it.person?.customFields.map((f) => `${f.label}: ${f.value}`) || []),
    it.password?.service || '',
    it.password?.username || '',
    it.password?.email || '',
    it.password?.url || '',
    ...(it.password?.customFields.map((f) => `${f.label}: ${f.value}`) || []),
    it.note?.content || '',
    it.link?.url || '',
    it.link?.description || '',
    it.link?.category || '',
    ...Object.values(it.custom?.values || {}),
  ];
  const joined = fields.filter(Boolean).join(' · ');
  return { full: joined.toLowerCase(), snippetSource: joined };
}

function extractMatchSnippet(source: string, query: string): string {
  const idx = source.toLowerCase().indexOf(query);
  if (idx === -1) return source.slice(0, 72);
  const start = Math.max(0, idx - 20);
  const end = Math.min(source.length, idx + query.length + 52);
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  items,
  folders,
  onSelectItem,
  onSelectFolder,
  onAction,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: Array<{
      id: string;
      badge: string;
      kind: 'cmd' | 'folder' | 'item';
      title: string;
      subtitle: string;
      run: () => void;
    }> = [];

    const quickCommands = [
      { id: 'cmd-import', title: 'Import or Move from PC', subtitle: 'Encrypt files or whole folders', act: 'import' as const },
      { id: 'cmd-pwd', title: 'New Password & 2FA', subtitle: 'Save encrypted account credentials', act: 'new-password' as const },
      { id: 'cmd-person', title: 'New Person Dossier', subtitle: 'Create contact record', act: 'new-person' as const },
      { id: 'cmd-note', title: 'New Note / Checklist', subtitle: 'Create encrypted note', act: 'new-note' as const },
      { id: 'cmd-graph', title: 'Open Intel Map', subtitle: 'Visual connections between items', act: 'graph' as const },
      { id: 'cmd-logs', title: 'Transfers & Return to PC', subtitle: 'Restore moved files to PC', act: 'logs' as const },
      { id: 'cmd-theme', title: 'Appearance & Themes', subtitle: 'Customize Matrix look & rain', act: 'theme' as const },
      { id: 'cmd-sec', title: 'Privacy & Screen Shield', subtitle: 'Configure lock & anti-AI shield', act: 'security' as const },
      { id: 'cmd-stealth', title: 'Hide to System Tray', subtitle: 'Ctrl+Shift+H', act: 'stealth' as const },
      { id: 'cmd-lock', title: 'Lock Vault Now', subtitle: 'Ctrl+Shift+L', act: 'lock' as const },
    ];

    for (const c of quickCommands) {
      if (!q || c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)) {
        out.push({
          id: c.id,
          badge: 'Action',
          kind: 'cmd',
          title: c.title,
          subtitle: c.subtitle,
          run: () => onAction(c.act),
        });
      }
    }

    for (const f of folders) {
      if (f.deletedAt) continue;
      if (!q || f.name.toLowerCase().includes(q)) {
        out.push({
          id: `fld-${f.id}`,
          badge: 'Folder',
          kind: 'folder',
          title: f.name,
          subtitle: 'Open folder',
          run: () => onSelectFolder(f.id),
        });
      }
    }

    for (const it of items) {
      if (it.deletedAt) continue;
      const { full, snippetSource } = buildItemSearchCorpus(it);
      if (!q || full.includes(q)) {
        out.push({
          id: `itm-${it.id}`,
          badge: it.kind,
          kind: 'item',
          title: it.title,
          subtitle: q
            ? extractMatchSnippet(snippetSource, q)
            : it.tags.length > 0
              ? `#${it.tags.join(' #')}`
              : it.file?.originalName || it.kind,
          run: () => onSelectItem(it),
        });
      }
    }

    return out.slice(0, 35);
  }, [query, items, folders, onAction, onSelectFolder, onSelectItem]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && results[selectedIndex]) {
      e.preventDefault();
      retroSfx.click();
      results[selectedIndex].run();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="mv-glass w-full max-w-2xl overflow-hidden flex flex-col max-h-[68vh] mv-fade-in"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="px-4 py-3.5 border-b border-[var(--mv-border)] flex items-center gap-3">
          <Search size={16} className="text-[var(--mv-primary)] shrink-0" />
          <input
            ref={inputRef}
            className="flex-1 bg-transparent outline-none text-white text-sm"
            placeholder="Search notes, people, passwords, files, or type a command..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-[var(--mv-text-muted)]">
            Esc
          </kbd>
        </div>

        <div className="overflow-auto p-2 space-y-0.5">
          {results.map((r, idx) => (
            <button
              key={r.id}
              onClick={() => {
                retroSfx.click();
                r.run();
                onClose();
              }}
              className={`w-full px-3 py-2.5 rounded-lg text-left flex items-center justify-between gap-3 transition-colors ${
                idx === selectedIndex
                  ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-white'
                  : 'hover:bg-white/5 text-[var(--mv-text)]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-[var(--mv-text-muted)] shrink-0">
                  {r.kind === 'folder' ? (
                    <Folder size={15} className="text-[var(--mv-primary)]" />
                  ) : (
                    <Sparkles size={15} className="text-[var(--mv-accent)]" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium truncate">{r.title}</div>
                  <div className="text-xs text-[var(--mv-text-muted)] truncate">{r.subtitle}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] capitalize px-2 py-0.5 rounded-md bg-white/5 text-[var(--mv-text-muted)]">
                  {r.badge}
                </span>
                {idx === selectedIndex && (
                  <CornerDownLeft size={13} className="text-[var(--mv-primary)]" />
                )}
              </div>
            </button>
          ))}
          {results.length === 0 && (
            <div className="py-10 text-center text-xs text-[var(--mv-text-muted)]">
              No matching records found.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
