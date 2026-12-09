import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Coins,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { FinanceEntryType, VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface FinanceWorkspaceProps {
  items: VaultItem[];
  onCreateItem: (item: VaultItem) => void;
  onUpdateItem: (item: VaultItem) => void;
  onTrashItem: (itemId: string) => void;
}

const CURRENCIES = ['IQD', 'USD', 'EUR', 'SAR', 'AED', 'JOD', 'EGP', 'GBP'];

const QUICK_AMOUNTS: Record<string, number[]> = {
  IQD: [5000, 10000, 25000, 50000, 100000],
  USD: [10, 25, 50, 100, 500],
  EUR: [10, 25, 50, 100, 500],
};

function formatMoney(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const maxFrac = currency === 'IQD' ? 0 : 2;
  return `${safe.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: maxFrac })} ${currency}`;
}

export const FinanceWorkspace: React.FC<FinanceWorkspaceProps> = ({
  items,
  onCreateItem,
  onUpdateItem,
  onTrashItem,
}) => {
  const financeItems = useMemo(
    () => items.filter((i) => !i.deletedAt && i.kind === 'finance' && i.finance),
    [items]
  );

  // Quick 3-field entry — IQD default!
  const [entryType, setEntryType] = useState<FinanceEntryType>('owed-to-me');
  const [counterparty, setCounterparty] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState('IQD');
  const [showOptional, setShowOptional] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');

  const [filter, setFilter] = useState<'all' | 'owed-to-me' | 'i-owe' | 'cash' | 'settled'>('all');
  const [search, setSearch] = useState('');
  const [partialPayId, setPartialPayId] = useState<string | null>(null);
  const [partialAmountStr, setPartialAmountStr] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editWho, setEditWho] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editNote, setEditNote] = useState('');
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);

  // Per-currency accurate balance totals (never falsely adds IQD + USD!)
  const balancesByCurrency = useMemo(() => {
    const map = new Map<string, { owedToMe: number; iOwe: number; cash: number }>();
    for (const it of financeItems) {
      const f = it.finance!;
      if (f.settled) continue;
      const cur = f.currency || 'IQD';
      const bucket = map.get(cur) || { owedToMe: 0, iOwe: 0, cash: 0 };
      const rem = Math.max(0, f.amount - (f.paidAmount || 0));
      if (f.entryType === 'owed-to-me') bucket.owedToMe += rem;
      else if (f.entryType === 'i-owe') bucket.iOwe += rem;
      else if (f.entryType === 'cash') bucket.cash += rem;
      map.set(cur, bucket);
    }
    if (map.size === 0) {
      map.set(currency, { owedToMe: 0, iOwe: 0, cash: 0 });
    }
    return Array.from(map.entries()).map(([curr, b]) => ({
      currency: curr,
      ...b,
      net: b.owedToMe + b.cash - b.iOwe,
    }));
  }, [financeItems, currency]);

  const primaryBalance = balancesByCurrency[0];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return financeItems.filter((it) => {
      const f = it.finance!;
      const passTab =
        filter === 'settled'
          ? f.settled
          : filter === 'all'
            ? !f.settled
            : !f.settled && f.entryType === filter;
      if (!passTab) return false;
      if (!q) return true;
      return `${f.counterparty} ${it.title} ${f.note || ''} ${f.currency}`.toLowerCase().includes(q);
    });
  }, [financeItems, filter, search]);

  const handleBumpAmount = (delta: number) => {
    retroSfx.click();
    const cur = Number.parseFloat(amountStr.replace(/,/g, '')) || 0;
    setAmountStr(String(cur + delta));
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number.parseFloat(amountStr.replace(/,/g, ''));
    if (!counterparty.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) return;

    const now = new Date().toISOString();
    const id = `fin-${crypto.randomUUID().slice(0, 12)}`;
    const newItem: VaultItem = {
      id,
      kind: 'finance',
      folderId: null,
      title: counterparty.trim(),
      tags: [entryType, currency],
      favorite: false,
      notes: note.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      finance: {
        entryType,
        counterparty: counterparty.trim(),
        amount: parsedAmount,
        paidAmount: 0,
        currency,
        settled: false,
        dueDate: dueDate || undefined,
        note: note.trim() || undefined,
      },
    };
    onCreateItem(newItem);
    retroSfx.success();
    setJustCreatedId(id);
    window.setTimeout(() => setJustCreatedId((cur) => (cur === id ? null : cur)), 1300);
    setCounterparty('');
    setAmountStr('');
    setDueDate('');
    setNote('');
    setShowOptional(false);
    if (filter === 'settled') setFilter('all');
  };

  const handleToggleSettled = (item: VaultItem) => {
    const f = item.finance!;
    const nextSettled = !f.settled;
    retroSfx.success();
    onUpdateItem({
      ...item,
      updatedAt: new Date().toISOString(),
      finance: {
        ...f,
        settled: nextSettled,
        paidAmount: nextSettled ? f.amount : Math.min(f.paidAmount || 0, f.amount),
      },
    });
  };

  const handleRecordPartialPay = (item: VaultItem, overrideAmt?: number) => {
    const f = item.finance!;
    const add = overrideAmt ?? Number.parseFloat(partialAmountStr.replace(/,/g, ''));
    if (!Number.isFinite(add) || add <= 0) return;
    const nextPaid = Math.min(f.amount, (f.paidAmount || 0) + add);
    const settled = nextPaid >= f.amount;
    retroSfx.success();
    onUpdateItem({
      ...item,
      updatedAt: new Date().toISOString(),
      finance: { ...f, paidAmount: nextPaid, settled },
    });
    setPartialPayId(null);
    setPartialAmountStr('');
  };

  const startEditing = (item: VaultItem) => {
    const f = item.finance!;
    setEditingId(item.id);
    setEditWho(f.counterparty || item.title);
    setEditAmount(String(f.amount));
    setEditNote(f.note || '');
    setPartialPayId(null);
  };

  const saveEdit = (item: VaultItem) => {
    const f = item.finance!;
    const amt = Number.parseFloat(editAmount.replace(/,/g, ''));
    if (!editWho.trim() || !Number.isFinite(amt) || amt <= 0) return;
    retroSfx.success();
    onUpdateItem({
      ...item,
      title: editWho.trim(),
      notes: editNote.trim() || undefined,
      updatedAt: new Date().toISOString(),
      finance: {
        ...f,
        counterparty: editWho.trim(),
        amount: amt,
        note: editNote.trim() || undefined,
        settled: (f.paidAmount || 0) >= amt ? true : f.settled,
      },
    });
    setEditingId(null);
  };

  const quickChips = QUICK_AMOUNTS[currency] || [10, 25, 50, 100];

  return (
    <div className="flex-1 overflow-auto px-7 py-6">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Clean Header & Per-Currency Live Balances */}
        <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <h1 className="mv-font-display text-xl font-bold text-white m-0 tracking-tight">
              Money &amp; Debt
            </h1>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-0">
              Encrypted personal ledger · Default currency IQD · Syncs with Android
            </p>
          </div>
          {primaryBalance && (
            <div className="flex items-center gap-5 font-mono tabular-nums text-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--mv-text-muted)]">
                  Owed to Me
                </div>
                <div className="text-sm font-bold text-emerald-400">
                  +{formatMoney(primaryBalance.owedToMe, primaryBalance.currency)}
                </div>
              </div>
              <div className="w-px h-7 bg-white/[0.08]" />
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--mv-text-muted)]">
                  I Owe
                </div>
                <div className="text-sm font-bold text-rose-400">
                  -{formatMoney(primaryBalance.iOwe, primaryBalance.currency)}
                </div>
              </div>
              <div className="w-px h-7 bg-white/[0.08]" />
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--mv-text-muted)]">
                  Net
                </div>
                <div className="text-sm font-bold text-white">
                  {primaryBalance.net >= 0 ? '+' : ''}
                  {formatMoney(primaryBalance.net, primaryBalance.currency)}
                </div>
              </div>
            </div>
          )}
        </header>

        {/* Secondary currencies strip if user mixes IQD + USD etc. */}
        {balancesByCurrency.length > 1 && (
          <div className="flex flex-wrap gap-2 text-[11px] font-mono tabular-nums">
            {balancesByCurrency.slice(1).map((b) => (
              <div
                key={b.currency}
                className="px-3 py-1 rounded-lg border border-white/[0.08] bg-black/35 text-[var(--mv-text-muted)]"
              >
                <span className="text-white font-semibold">{b.currency}:</span>{' '}
                <span className="text-emerald-400">+{b.owedToMe.toLocaleString()}</span> ·{' '}
                <span className="text-rose-400">-{b.iOwe.toLocaleString()}</span> · Net{' '}
                <span className="text-white">{b.net.toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}

        {/* Ultra-Smooth Quick-Add Strip */}
        <form onSubmit={handleQuickAdd} className="mv-glass p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['owed-to-me', 'Owes Me', ArrowDownLeft, 'text-emerald-400'],
                ['i-owe', 'I Owe', ArrowUpRight, 'text-rose-400'],
                ['cash', 'Cash / Savings', Wallet, 'text-sky-400'],
              ] as const
            ).map(([id, label, Icon, col]) => {
              const active = entryType === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    retroSfx.click();
                    setEntryType(id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all inline-flex items-center gap-1.5 ${
                    active
                      ? 'border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white'
                      : 'border-white/[0.08] bg-black/30 text-[var(--mv-text-muted)] hover:text-white'
                  }`}
                >
                  <Icon size={13} className={active ? col : ''} />
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="ml-auto text-[11px] text-[var(--mv-text-muted)] hover:text-white transition-colors"
            >
              {showOptional ? 'Hide optional' : '+ Due date / note'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              className="mv-input sm:col-span-5"
              placeholder={
                entryType === 'cash'
                  ? 'Label (e.g. Safe Cash, Savings)'
                  : 'Person or place (e.g. Ali, Phone Repair)'
              }
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              required
            />
            <input
              type="number"
              step="any"
              min="1"
              className="mv-input sm:col-span-3 font-mono tabular-nums"
              placeholder={currency === 'IQD' ? 'Amount (e.g. 25000)' : 'Amount'}
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              required
            />
            <select
              className="mv-input sm:col-span-2 font-mono text-xs"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!counterparty.trim() || !amountStr}
              className="mv-btn mv-btn-primary sm:col-span-2"
            >
              <Plus size={14} /> Add
            </button>
          </div>

          {/* 1-Click Quick Amount Stack Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] text-[var(--mv-text-muted)] mr-1">Quick add:</span>
            {quickChips.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => handleBumpAmount(v)}
                className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-black/40 hover:border-[var(--mv-primary)]/50 text-[11px] font-mono text-[var(--mv-text-muted)] hover:text-white transition-colors tabular-nums"
              >
                +{v.toLocaleString()}
              </button>
            ))}
            {amountStr && (
              <button
                type="button"
                onClick={() => setAmountStr('')}
                className="px-2 py-0.5 text-[10.5px] text-rose-400 hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          {showOptional && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <input
                type="date"
                className="mv-input text-xs"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
              <input
                className="mv-input text-xs"
                placeholder="Short note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          )}
        </form>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `Active (${financeItems.filter((i) => !i.finance?.settled).length})`],
                ['owed-to-me', 'Owes Me'],
                ['i-owe', 'I Owe'],
                ['cash', 'Cash'],
                ['settled', `Settled (${financeItems.filter((i) => i.finance?.settled).length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setFilter(id);
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  filter === id
                    ? 'bg-white/[0.1] text-white'
                    : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)] pointer-events-none"
            />
            <input
              className="mv-input py-1 pl-8 pr-3 text-xs w-44"
              placeholder="Search person..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {/* Clean Ledger List */}
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.09] py-12 text-center space-y-1.5">
            <Coins size={24} className="mx-auto text-[var(--mv-text-muted)] opacity-60" />
            <div className="text-sm font-semibold text-white">No entries here yet</div>
            <div className="text-xs text-[var(--mv-text-muted)]">
              Enter a person and tap a quick IQD chip above to log an entry in 2 seconds.
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => {
              const f = item.finance!;
              const paid = f.paidAmount || 0;
              const remaining = Math.max(0, f.amount - paid);
              const pct = f.amount > 0 ? Math.min(100, Math.round((paid / f.amount) * 100)) : 0;
              const isOwed = f.entryType === 'owed-to-me';
              const isIOwe = f.entryType === 'i-owe';
              const accentClass = isOwed
                ? 'text-emerald-400'
                : isIOwe
                  ? 'text-rose-400'
                  : 'text-sky-400';

              return (
                <div
                  key={item.id}
                  className={`mv-pixel-card px-4 py-3.5 flex flex-col gap-2.5 ${
                    justCreatedId === item.id ? 'mv-created-flash' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg bg-black/45 border border-white/[0.08] flex items-center justify-center shrink-0 ${accentClass}`}
                      >
                        {isOwed ? (
                          <ArrowDownLeft size={16} />
                        ) : isIOwe ? (
                          <ArrowUpRight size={16} />
                        ) : (
                          <Wallet size={16} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-semibold truncate ${
                              f.settled ? 'line-through text-[var(--mv-text-muted)]' : 'text-white'
                            }`}
                          >
                            {f.counterparty || item.title}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-[var(--mv-text-muted)]">
                            {isOwed ? 'OWES ME' : isIOwe ? 'I OWE' : 'CASH'}
                          </span>
                          {f.dueDate && !f.settled && (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-amber-300">
                              <Calendar size={10} /> {f.dueDate}
                            </span>
                          )}
                        </div>
                        {(f.note || paid > 0) && (
                          <div className="text-xs text-[var(--mv-text-muted)] truncate mt-0.5">
                            {paid > 0 && !f.settled
                              ? `Paid ${formatMoney(paid, f.currency)} of ${formatMoney(f.amount, f.currency)}`
                              : ''}
                            {paid > 0 && !f.settled && f.note ? ' · ' : ''}
                            {f.note || ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        className={`font-mono text-sm font-bold tabular-nums ${
                          f.settled ? 'text-[var(--mv-text-muted)]' : accentClass
                        }`}
                      >
                        {isOwed ? '+' : isIOwe ? '-' : ''}
                        {formatMoney(f.settled ? f.amount : remaining, f.currency)}
                      </div>

                      {!f.settled && f.entryType !== 'cash' && (
                        <button
                          type="button"
                          className="mv-btn py-1 px-2.5 text-xs"
                          onClick={() => {
                            setPartialPayId((cur) => (cur === item.id ? null : item.id));
                            setEditingId(null);
                            setPartialAmountStr('');
                          }}
                        >
                          + Pay
                        </button>
                      )}

                      <button
                        type="button"
                        className={`mv-btn py-1 px-2.5 text-xs ${f.settled ? '' : 'mv-btn-primary'}`}
                        onClick={() => handleToggleSettled(item)}
                      >
                        {f.settled ? (
                          <>
                            <RotateCcw size={12} /> Reopen
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={12} /> Settled
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/[0.05] transition-colors"
                        onClick={() => startEditing(item)}
                        title="Edit entry"
                      >
                        <Edit3 size={14} />
                      </button>

                      <button
                        type="button"
                        className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-rose-400 hover:bg-white/[0.05] transition-colors"
                        onClick={() => onTrashItem(item.id)}
                        title="Move to Trash"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {paid > 0 && !f.settled && (
                    <div className="w-full h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-[var(--mv-primary)] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}

                  {partialPayId === item.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.07]">
                      <input
                        type="number"
                        step="any"
                        min="1"
                        className="mv-input py-1 text-xs font-mono w-36"
                        placeholder={`Amount (${f.currency})`}
                        value={partialAmountStr}
                        onChange={(e) => setPartialAmountStr(e.target.value)}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="mv-btn py-1 px-2.5 text-xs"
                        onClick={() => handleRecordPartialPay(item, Math.round(remaining / 2))}
                      >
                        Half ({formatMoney(Math.round(remaining / 2), f.currency)})
                      </button>
                      <button
                        type="button"
                        className="mv-btn mv-btn-primary py-1 px-3 text-xs"
                        onClick={() => handleRecordPartialPay(item)}
                      >
                        Record
                      </button>
                      <button
                        type="button"
                        className="mv-btn mv-btn-ghost py-1 px-2 text-xs"
                        onClick={() => setPartialPayId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {editingId === item.id && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-white/[0.07]">
                      <input
                        className="mv-input py-1 text-xs sm:col-span-4"
                        value={editWho}
                        onChange={(e) => setEditWho(e.target.value)}
                        placeholder="Person / label"
                      />
                      <input
                        type="number"
                        step="any"
                        className="mv-input py-1 text-xs font-mono sm:col-span-3"
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        placeholder="Total amount"
                      />
                      <input
                        className="mv-input py-1 text-xs sm:col-span-3"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="Note"
                      />
                      <div className="flex gap-1.5 sm:col-span-2">
                        <button
                          type="button"
                          className="mv-btn mv-btn-primary py-1 px-2.5 text-xs flex-1"
                          onClick={() => saveEdit(item)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="mv-btn mv-btn-ghost py-1 px-2 text-xs"
                          onClick={() => setEditingId(null)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
