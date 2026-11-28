import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Code2,
  Columns2,
  Eye,
  FileText,
  PenLine,
  Plus,
  Save,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface NotesWorkspaceProps {
  items: VaultItem[];
  onNewNote: () => void;
  onUpdateItem: (item: VaultItem) => void;
  onToggleFavorite: (itemId: string) => void;
  onTrashItem: (itemId: string) => void;
}

function countChecklist(content: string): { done: number; total: number } {
  const lines = content.split('\n');
  let done = 0;
  let total = 0;
  for (const l of lines) {
    if (/^\s*-\s*\[\s\]\s*/.test(l)) total++;
    else if (/^\s*-\s*\[[xX]\]\s*/.test(l)) {
      total++;
      done++;
    }
  }
  return { done, total };
}

export const NotesWorkspace: React.FC<NotesWorkspaceProps> = ({
  items,
  onNewNote,
  onUpdateItem,
  onToggleFavorite,
  onTrashItem,
}) => {
  const notes = useMemo(
    () =>
      items
        .filter((i) => !i.deletedAt && i.kind === 'note' && i.note)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [items]
  );

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(notes[0]?.id || null);
  const [viewMode, setViewMode] = useState<'preview' | 'edit' | 'split'>('split');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [dirty, setDirty] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) =>
      `${n.title} ${n.note?.content || ''} ${n.tags.join(' ')}`.toLowerCase().includes(q)
    );
  }, [notes, query]);

  const activeNote =
    filtered.find((n) => n.id === selectedId) ||
    notes.find((n) => n.id === selectedId) ||
    filtered[0] ||
    null;

  useEffect(() => {
    if (activeNote) {
      setDraftTitle(activeNote.title);
      setDraftContent(activeNote.note?.content || '');
      setDirty(false);
    }
  }, [activeNote?.id]);

  const commitSave = (nextTitle = draftTitle, nextContent = draftContent) => {
    if (!activeNote || !activeNote.note) return;
    onUpdateItem({
      ...activeNote,
      title: nextTitle.trim() || 'Untitled Note',
      updatedAt: new Date().toISOString(),
      note: { ...activeNote.note, content: nextContent },
    });
    setDirty(false);
    retroSfx.success();
  };

  const toggleChecklistLine = (lineIdx: number) => {
    const lines = draftContent.split('\n');
    const line = lines[lineIdx];
    if (/^\s*-\s*\[\s\]\s*/.test(line)) {
      lines[lineIdx] = line.replace(/^(\s*-\s*)\[\s\]/, '$1[x]');
    } else if (/^\s*-\s*\[[xX]\]\s*/.test(line)) {
      lines[lineIdx] = line.replace(/^(\s*-\s*)\[[xX]\]/, '$1[ ]');
    } else {
      return;
    }
    const updated = lines.join('\n');
    setDraftContent(updated);
    retroSfx.clipSnap();
    commitSave(draftTitle, updated);
  };

  const insertChecklistItem = () => {
    const prefix = draftContent && !draftContent.endsWith('\n') ? '\n' : '';
    const updated = `${draftContent}${prefix}- [ ] New task`;
    setDraftContent(updated);
    setDirty(true);
    if (viewMode === 'preview') setViewMode('split');
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* LEFT PANE: Notes List */}
      <div className="w-[300px] shrink-0 border-r border-[var(--mv-border)] bg-black/20 flex flex-col overflow-hidden">
        <div className="p-4 space-y-3 border-b border-[var(--mv-border)]">
          <div className="flex items-center justify-between">
            <h2 className="mv-font-display text-base font-bold text-white m-0">Notes</h2>
            <button className="mv-btn mv-btn-primary py-1.5 px-2.5 text-xs" onClick={onNewNote}>
              <Plus size={14} /> New
            </button>
          </div>
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]"
            />
            <input
              className="mv-input w-full py-1.5 pl-8 text-xs"
              placeholder="Search notes..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-[var(--mv-text-muted)]">
              No notes yet.
            </div>
          ) : (
            filtered.map((n) => {
              const isSelected = activeNote?.id === n.id;
              const checks = countChecklist(n.note?.content || '');
              return (
                <div
                  key={n.id}
                  onClick={() => {
                    retroSfx.click();
                    setSelectedId(n.id);
                  }}
                  className={`px-3 py-2.5 rounded-xl cursor-pointer transition-all space-y-1 ${
                    isSelected
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--mv-primary)_45%,transparent)]'
                      : 'hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-white truncate">{n.title}</span>
                    {n.favorite && (
                      <Star size={12} className="text-amber-400 shrink-0" fill="currentColor" />
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                    {(n.note?.content || '').replace(/[#\-*\[\]x]/g, '').trim().slice(0, 56) ||
                      'Empty note'}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--mv-text-muted)]">
                    <span className="uppercase">{n.note?.format || 'markdown'}</span>
                    {checks.total > 0 && (
                      <span className="text-emerald-400">
                        {checks.done}/{checks.total} done
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANE: Apple Notes × Obsidian Distraction-Free Workspace */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!activeNote ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 text-emerald-400 flex items-center justify-center mb-4">
              <FileText size={26} />
            </div>
            <div className="mv-font-display text-base font-bold text-white">No Note Selected</div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-4 max-w-xs">
              Write encrypted notes, interactive checklists, or private code snippets.
            </p>
            <button className="mv-btn mv-btn-primary" onClick={onNewNote}>
              <Plus size={15} /> Create First Note
            </button>
          </div>
        ) : (
          <>
            {/* Note Toolbar */}
            <div className="px-5 py-3 border-b border-[var(--mv-border)] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <input
                className="bg-transparent outline-none mv-font-display text-lg font-bold text-white flex-1 min-w-[200px]"
                value={draftTitle}
                onChange={(e) => {
                  setDraftTitle(e.target.value);
                  setDirty(true);
                }}
              />

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="flex rounded-lg border border-[var(--mv-border)] overflow-hidden bg-black/30">
                  <button
                    className={`px-2.5 py-1 text-xs inline-flex items-center gap-1 ${
                      viewMode === 'edit' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)]'
                    }`}
                    onClick={() => setViewMode('edit')}
                  >
                    <PenLine size={12} /> Edit
                  </button>
                  <button
                    className={`px-2.5 py-1 text-xs inline-flex items-center gap-1 border-x border-[var(--mv-border)] ${
                      viewMode === 'split'
                        ? 'bg-white/10 text-white'
                        : 'text-[var(--mv-text-muted)]'
                    }`}
                    onClick={() => setViewMode('split')}
                  >
                    <Columns2 size={12} /> Split
                  </button>
                  <button
                    className={`px-2.5 py-1 text-xs inline-flex items-center gap-1 ${
                      viewMode === 'preview'
                        ? 'bg-white/10 text-white'
                        : 'text-[var(--mv-text-muted)]'
                    }`}
                    onClick={() => setViewMode('preview')}
                  >
                    <Eye size={12} /> Read
                  </button>
                </div>

                <button
                  className="mv-btn py-1.5 px-2.5 text-xs"
                  onClick={insertChecklistItem}
                  title="Add checklist task"
                >
                  <CheckSquare size={13} /> Task
                </button>

                {dirty && (
                  <button
                    className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                    onClick={() => commitSave()}
                  >
                    <Save size={13} /> Save
                  </button>
                )}

                <button
                  className={`mv-btn mv-btn-ghost p-2 ${
                    activeNote.favorite ? '!text-amber-400' : ''
                  }`}
                  onClick={() => onToggleFavorite(activeNote.id)}
                >
                  <Star size={15} fill={activeNote.favorite ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="mv-btn mv-btn-ghost p-2 hover:!text-rose-400"
                  onClick={() => onTrashItem(activeNote.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>

            {/* Editor / Split / Rich Preview */}
            <div className="flex-1 min-h-0 flex divide-x divide-[var(--mv-border)] overflow-hidden">
              {(viewMode === 'edit' || viewMode === 'split') && (
                <textarea
                  className="flex-1 h-full bg-transparent p-6 outline-none resize-none font-mono text-[13px] leading-relaxed text-[var(--mv-text)]"
                  value={draftContent}
                  onChange={(e) => {
                    setDraftContent(e.target.value);
                    setDirty(true);
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                      e.preventDefault();
                      commitSave();
                    }
                  }}
                  placeholder="Write Markdown, # headings, or - [ ] checklist tasks..."
                  spellCheck={false}
                />
              )}

              {(viewMode === 'preview' || viewMode === 'split') && (
                <div className="flex-1 h-full overflow-auto p-6 bg-black/15">
                  {activeNote.note?.format === 'code' ? (
                    <pre className="font-mono text-xs whitespace-pre-wrap text-emerald-200 bg-black/45 p-4 rounded-xl border border-[var(--mv-border)]">
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--mv-text-muted)] mb-2 pb-2 border-b border-[var(--mv-border)]">
                        <Code2 size={13} /> Code Snippet
                      </div>
                      {draftContent}
                    </pre>
                  ) : (
                    <div className="mv-readable space-y-2 max-w-2xl select-text">
                      {draftContent.split('\n').map((line, idx) => {
                        const check = /^(\s*)-\s*\[(\s|x|X)\]\s*(.*)$/.exec(line);
                        if (check) {
                          const checked = check[2].toLowerCase() === 'x';
                          return (
                            <label
                              key={idx}
                              className="flex items-start gap-2.5 cursor-pointer px-2.5 py-1.5 rounded-lg hover:bg-white/5"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleChecklistLine(idx)}
                                className="mt-1 accent-[var(--mv-primary)] cursor-pointer"
                              />
                              <span className={checked ? 'line-through opacity-50' : 'text-white'}>
                                {check[3]}
                              </span>
                            </label>
                          );
                        }
                        if (line.startsWith('### ')) {
                          return (
                            <h3 key={idx} className="mv-font-display text-sm font-bold text-emerald-300 pt-2">
                              {line.slice(4)}
                            </h3>
                          );
                        }
                        if (line.startsWith('## ')) {
                          return (
                            <h2 key={idx} className="mv-font-display text-base font-bold text-white pt-3">
                              {line.slice(3)}
                            </h2>
                          );
                        }
                        if (line.startsWith('# ')) {
                          return (
                            <h1
                              key={idx}
                              className="mv-font-display text-xl font-bold text-white pb-2 border-b border-[var(--mv-border)]"
                            >
                              {line.slice(2)}
                            </h1>
                          );
                        }
                        if (/^\s*[-*]\s+/.test(line)) {
                          return (
                            <div key={idx} className="flex items-start gap-2 pl-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--mv-primary)] mt-2 shrink-0" />
                              <span>{line.replace(/^\s*[-*]\s+/, '')}</span>
                            </div>
                          );
                        }
                        if (!line.trim()) return <div key={idx} className="h-2" />;
                        return (
                          <p key={idx} className="m-0 leading-relaxed text-[var(--mv-text)]">
                            {line}
                          </p>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
