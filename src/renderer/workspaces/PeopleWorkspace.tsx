import React, { useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Cake,
  Camera,
  Copy,
  Edit3,
  Globe,
  Link2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { buildStreamUrl } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface PeopleWorkspaceProps {
  items: VaultItem[];
  streamToken: string;
  onCopySecret: (value: string, label: string) => void;
  onNewPerson: () => void;
  onEditItem: (item: VaultItem) => void;
  onUpdateItem: (item: VaultItem) => void;
  onOpenItem: (item: VaultItem) => void;
  onToggleFavorite: (itemId: string) => void;
  onTrashItem: (itemId: string) => void;
}

const REL_GROUPS = ['All', 'Family', 'Friends', 'Work', 'VIP', 'Starred'] as const;

function personColor(name: string): string {
  const palette = ['#38bdf8', '#10e87a', '#a855f7', '#f59e0b', '#fb7185', '#2dd4bf'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

export const PeopleWorkspace: React.FC<PeopleWorkspaceProps> = ({
  items,
  streamToken,
  onCopySecret,
  onNewPerson,
  onEditItem,
  onUpdateItem,
  onOpenItem,
  onToggleFavorite,
  onTrashItem,
}) => {
  const activeAll = useMemo(() => items.filter((i) => !i.deletedAt), [items]);
  const people = useMemo(
    () =>
      activeAll
        .filter((i) => i.kind === 'person' && i.person)
        .sort((a, b) => (a.person?.fullName || a.title).localeCompare(b.person?.fullName || b.title)),
    [activeAll]
  );

  const [group, setGroup] = useState<(typeof REL_GROUPS)[number]>('All');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(people[0]?.id || null);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter((it) => {
      const p = it.person!;
      if (group === 'Starred' && !it.favorite) return false;
      if (group !== 'All' && group !== 'Starred') {
        const rel = `${p.relationship || ''} ${it.tags.join(' ')}`.toLowerCase();
        if (!rel.includes(group.toLowerCase())) return false;
      }
      if (!q) return true;
      return [
        it.title,
        p.fullName,
        ...p.aliases,
        ...p.phones,
        ...p.emails,
        p.organization || '',
        p.relationship || '',
        ...it.tags,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [people, group, query]);

  const activeItem =
    filtered.find((i) => i.id === selectedId) ||
    people.find((i) => i.id === selectedId) ||
    filtered[0] ||
    null;

  const activePerson = activeItem?.person;

  const handleAvatarPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeItem || !activePerson) return;
    setUploadingAvatar(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const stored = await window.mvApi.storeBufferBlob(buf);
      onUpdateItem({
        ...activeItem,
        updatedAt: new Date().toISOString(),
        person: { ...activePerson, avatarBlobId: stored.blobId },
      });
      retroSfx.success();
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const renderAvatar = (item: VaultItem, sizePx: number) => {
    const p = item.person!;
    const name = p.fullName || item.title;
    const initials = name
      .split(/\s+/)
      .map((s) => s[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    const col = personColor(name);

    if (p.avatarBlobId) {
      return (
        <img
          src={buildStreamUrl(p.avatarBlobId, streamToken, 'image/jpeg')}
          alt={name}
          className="rounded-full object-cover shrink-0 ring-1 ring-white/15"
          style={{ width: sizePx, height: sizePx }}
        />
      );
    }

    return (
      <div
        className="rounded-full flex items-center justify-center font-bold shrink-0"
        style={{
          width: sizePx,
          height: sizePx,
          fontSize: Math.max(12, Math.floor(sizePx * 0.36)),
          backgroundColor: `color-mix(in srgb, ${col} 18%, transparent)`,
          color: col,
        }}
      >
        {initials || 'P'}
      </div>
    );
  };

  const linkedRecords = useMemo(() => {
    if (!activeItem || !activePerson) return [] as Array<{ item: VaultItem; label?: string }>;
    const map = new Map<string, string | undefined>();
    for (const id of activePerson.linkedItemIds || []) map.set(id, undefined);
    for (const edge of activeItem.links || []) map.set(edge.targetId, edge.label);
    return Array.from(map.entries())
      .map(([id, label]) => {
        const found = activeAll.find((x) => x.id === id);
        return found ? { item: found, label } : null;
      })
      .filter((x): x is { item: VaultItem; label: string | undefined } => x !== null);
  }, [activeItem, activePerson, activeAll]);

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* LEFT PANE: Contacts Directory */}
      <div className="w-[330px] shrink-0 border-r border-[var(--mv-border)] bg-black/20 flex flex-col overflow-hidden">
        <div className="p-4 space-y-3 border-b border-[var(--mv-border)]">
          <div className="flex items-center justify-between">
            <h2 className="mv-font-display text-base font-bold text-white m-0">People</h2>
            <button className="mv-btn mv-btn-primary py-1.5 px-2.5 text-xs" onClick={onNewPerson}>
              <UserPlus size={14} /> Add
            </button>
          </div>

          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]"
            />
            <input
              className="mv-input w-full py-1.5 pl-8 text-xs"
              placeholder="Search people..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {REL_GROUPS.map((g) => (
              <button
                key={g}
                onClick={() => setGroup(g)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                  group === g
                    ? 'bg-[color-mix(in_srgb,var(--mv-primary)_20%,transparent)] text-[var(--mv-primary-bright)]'
                    : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-[var(--mv-text-muted)]">
              No people found.
            </div>
          ) : (
            filtered.map((it) => {
              const p = it.person!;
              const isSelected = activeItem?.id === it.id;
              return (
                <div
                  key={it.id}
                  onClick={() => {
                    retroSfx.click();
                    setSelectedId(it.id);
                  }}
                  className={`px-3 py-2.5 rounded-xl cursor-pointer flex items-center gap-3 transition-all ${
                    isSelected
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--mv-primary)_45%,transparent)]'
                      : 'hover:bg-white/5'
                  }`}
                >
                  {renderAvatar(it, 36)}
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-white truncate">
                      {p.fullName || it.title}
                    </div>
                    <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                      {p.organization || p.relationship || p.emails[0] || p.phones[0] || 'Contact'}
                    </div>
                  </div>
                  {it.favorite && <Star size={12} className="text-amber-400 shrink-0" fill="currentColor" />}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANE: Executive Dossier */}
      <div className="flex-1 min-w-0 overflow-auto p-6">
        {!activeItem || !activePerson ? (
          <div className="h-full flex flex-col items-center justify-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-sky-500/12 text-sky-400 flex items-center justify-center mb-4">
              <Users size={26} />
            </div>
            <div className="mv-font-display text-base font-bold text-white">No Person Selected</div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-4 max-w-xs">
              Keep private profiles, encrypted photos, phone numbers, relationships, and linked
              documents in one secure place.
            </p>
            <button className="mv-btn mv-btn-primary" onClick={onNewPerson}>
              <Plus size={15} /> Add First Person
            </button>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto space-y-5 mv-fade-in">
            {/* Hidden Encrypted Avatar Picker */}
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarPicked}
            />

            {/* Profile Hero Card */}
            <div className="mv-glass mv-matrix-rim p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="relative group">
                  {renderAvatar(activeItem, 68)}
                  <button
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    className="absolute inset-0 rounded-full bg-black/65 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity"
                    title="Upload encrypted profile photo"
                  >
                    <Camera size={18} />
                  </button>
                </div>
                <div className="min-w-0">
                  <h1 className="mv-font-display text-xl font-bold text-white m-0 truncate">
                    {activePerson.fullName || activeItem.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--mv-text-muted)] mt-1">
                    {activePerson.relationship && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 font-medium">
                        {activePerson.relationship}
                      </span>
                    )}
                    {activePerson.organization && (
                      <span className="inline-flex items-center gap-1">
                        <Briefcase size={12} /> {activePerson.organization}
                      </span>
                    )}
                    {activePerson.birthday && (
                      <span className="inline-flex items-center gap-1">
                        <Cake size={12} /> {activePerson.birthday}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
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

            {/* Contact Details Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="mv-glass p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[var(--mv-text-muted)] flex items-center gap-1.5">
                  <Phone size={13} className="text-emerald-400" /> Phones
                </div>
                {activePerson.phones.length === 0 ? (
                  <div className="text-xs text-[var(--mv-text-muted)] opacity-60">None saved</div>
                ) : (
                  activePerson.phones.map((ph, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 text-sm">
                      <span className="text-white select-text">{ph}</span>
                      <button
                        className="p-1.5 rounded-lg hover:bg-white/10 text-[var(--mv-text-muted)] hover:text-white"
                        onClick={() => onCopySecret(ph, 'Phone')}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="mv-glass p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[var(--mv-text-muted)] flex items-center gap-1.5">
                  <Mail size={13} className="text-sky-400" /> Emails
                </div>
                {activePerson.emails.length === 0 ? (
                  <div className="text-xs text-[var(--mv-text-muted)] opacity-60">None saved</div>
                ) : (
                  activePerson.emails.map((em, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 text-sm">
                      <span className="text-white truncate select-text">{em}</span>
                      <button
                        className="p-1.5 rounded-lg hover:bg-white/10 text-[var(--mv-text-muted)] hover:text-white shrink-0"
                        onClick={() => onCopySecret(em, 'Email')}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="mv-glass p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[var(--mv-text-muted)] flex items-center gap-1.5">
                  <Globe size={13} className="text-purple-400" /> Socials &amp; Handles
                </div>
                {activePerson.socials.length === 0 ? (
                  <div className="text-xs text-[var(--mv-text-muted)] opacity-60">None saved</div>
                ) : (
                  activePerson.socials.map((s, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        <strong className="text-white">{s.platform}:</strong>{' '}
                        <span className="text-[var(--mv-text-muted)]">{s.handle}</span>
                      </span>
                      <button
                        className="p-1.5 rounded-lg hover:bg-white/10 text-[var(--mv-text-muted)] hover:text-white shrink-0"
                        onClick={() => onCopySecret(s.handle, s.platform)}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="mv-glass p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[var(--mv-text-muted)] flex items-center gap-1.5">
                  <MapPin size={13} className="text-amber-400" /> Addresses
                </div>
                {activePerson.addresses.length === 0 ? (
                  <div className="text-xs text-[var(--mv-text-muted)] opacity-60">None saved</div>
                ) : (
                  activePerson.addresses.map((addr, i) => (
                    <div key={i} className="text-xs text-white select-text">
                      {addr}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Connections (Person-to-Person & Linked Files/Accounts -> Syncs with Intel Map!) */}
            <div className="mv-glass p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Link2 size={14} className="text-[var(--mv-primary)]" />
                  Relationships &amp; Linked Vault Items ({linkedRecords.length})
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  className="mv-input py-1.5 text-xs flex-1 min-w-[180px]"
                  value={linkTargetId}
                  onChange={(e) => setLinkTargetId(e.target.value)}
                >
                  <option value="">Select person, file, or account to link...</option>
                  {activeAll
                    .filter((c) => c.id !== activeItem.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        [{c.kind}] {c.title}
                      </option>
                    ))}
                </select>
                <input
                  className="mv-input py-1.5 text-xs w-36"
                  placeholder="Label (e.g. Colleague)"
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                />
                <button
                  className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                  disabled={!linkTargetId}
                  onClick={() => {
                    if (!linkTargetId) return;
                    retroSfx.clipSnap();
                    const nextLinks = [
                      ...(activeItem.links || []).filter((l) => l.targetId !== linkTargetId),
                      { targetId: linkTargetId, label: linkLabel.trim() || undefined },
                    ];
                    const nextIds = Array.from(
                      new Set([...activePerson.linkedItemIds, linkTargetId])
                    );
                    onUpdateItem({
                      ...activeItem,
                      updatedAt: new Date().toISOString(),
                      links: nextLinks,
                      person: { ...activePerson, linkedItemIds: nextIds },
                    });
                    setLinkTargetId('');
                    setLinkLabel('');
                  }}
                >
                  Connect
                </button>
              </div>

              {linkedRecords.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {linkedRecords.map(({ item: target, label }) => (
                    <div
                      key={target.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--mv-border)] bg-black/35 text-xs"
                    >
                      <button
                        className="text-white hover:text-[var(--mv-primary-bright)] font-medium"
                        onClick={() => onOpenItem(target)}
                      >
                        {target.title}
                      </button>
                      {label && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-[var(--mv-text-muted)]">
                          {label}
                        </span>
                      )}
                      <button
                        className="text-[var(--mv-text-muted)] hover:text-rose-400"
                        onClick={() => {
                          onUpdateItem({
                            ...activeItem,
                            updatedAt: new Date().toISOString(),
                            links: (activeItem.links || []).filter(
                              (l) => l.targetId !== target.id
                            ),
                            person: {
                              ...activePerson,
                              linkedItemIds: activePerson.linkedItemIds.filter(
                                (id) => id !== target.id
                              ),
                            },
                          });
                        }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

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
