import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  Edit3,
  History,
  Image as ImageIcon,
  List,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { FinanceEntryType, FinancePaymentEntry, VaultItem } from '../../shared/types';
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

function isoDatePlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function describeDueDate(dueDate?: string): { label: string; tone: 'overdue' | 'soon' | 'normal' } | null {
  if (!dueDate) return null;
  const target = new Date(`${dueDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return { label: dueDate, tone: 'normal' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (diffDays < 0) return { label: `${Math.abs(diffDays)}d overdue`, tone: 'overdue' };
  if (diffDays === 0) return { label: 'Due today', tone: 'soon' };
  if (diffDays === 1) return { label: 'Due tomorrow', tone: 'soon' };
  if (diffDays <= 5) return { label: `Due in ${diffDays}d`, tone: 'soon' };
  return { label: `Due ${dueDate}`, tone: 'normal' };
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

  // Quick Entry State — IQD Default
  const [entryType, setEntryType] = useState<FinanceEntryType>('owed-to-me');
  const [counterparty, setCounterparty] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState('IQD');
  const [showOptional, setShowOptional] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');

  // View & Filter State
  const [viewMode, setViewMode] = useState<'entries' | 'people'>('entries');
  const [selectedCurrency, setSelectedCurrency] = useState<string>('IQD');
  const [filter, setFilter] = useState<'all' | 'owed-to-me' | 'i-owe' | 'cash' | 'expense' | 'settled'>('all');
  const [search, setSearch] = useState('');

  // Interactive Card States
  const [partialPayId, setPartialPayId] = useState<string | null>(null);
  const [partialAmountStr, setPartialAmountStr] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editWho, setEditWho] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editNote, setEditNote] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);

  // Money 2.0: Offline IQD <-> USD Rate + Combined Net Worth + Encrypted Receipt Viewer
  const [usdToIqdRate, setUsdToIqdRate] = useState<number>(() => {
    const saved = Number(localStorage.getItem('mv_usd_iqd_rate') || '1500');
    return Number.isFinite(saved) && saved > 0 ? saved : 1500;
  });
  const [editingRate, setEditingRate] = useState(false);
  const [rateDraft, setRateDraft] = useState(String(usdToIqdRate));
  const [showCombinedIqdUsd, setShowCombinedIqdUsd] = useState(false);
  const [receiptTargetId, setReceiptTargetId] = useState<string | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  // All currencies currently used in records (IQD always first!)
  const activeCurrencies = useMemo(() => {
    const set = new Set<string>(['IQD']);
    for (const it of financeItems) {
      if (it.finance?.currency) set.add(it.finance.currency);
    }
    return Array.from(set);
  }, [financeItems]);

  const effectiveCurrency = activeCurrencies.includes(selectedCurrency)
    ? selectedCurrency
    : activeCurrencies[0] || 'IQD';

  // Rich Balance Summary for the Selected Currency
  const summary = useMemo(() => {
    let owedToMe = 0;
    let owedToMeCount = 0;
    let iOwe = 0;
    let iOweCount = 0;
    let cash = 0;
    let expenses = 0;
    let overdueCount = 0;

    for (const it of financeItems) {
      const f = it.finance!;
      if ((f.currency || 'IQD') !== effectiveCurrency) continue;
      const rem = Math.max(0, f.amount - (f.paidAmount || 0));
      if (f.entryType === 'expense') {
        expenses += f.amount;
        continue;
      }
      if (f.settled) continue;
      if (f.entryType === 'owed-to-me') {
        owedToMe += rem;
        owedToMeCount += 1;
      } else if (f.entryType === 'i-owe') {
        iOwe += rem;
        iOweCount += 1;
      } else if (f.entryType === 'cash') {
        cash += rem;
      }
      if (describeDueDate(f.dueDate)?.tone === 'overdue') overdueCount += 1;
    }

    const net = cash + owedToMe - iOwe;
    const totalMagnitude = Math.max(1, cash + owedToMe + iOwe);
    return {
      owedToMe,
      owedToMeCount,
      iOwe,
      iOweCount,
      cash,
      expenses,
      net,
      overdueCount,
      cashPct: Math.round((cash / totalMagnitude) * 100),
      owedPct: Math.round((owedToMe / totalMagnitude) * 100),
      debtPct: Math.round((iOwe / totalMagnitude) * 100),
    };
  }, [financeItems, effectiveCurrency]);

  // Combined IQD + USD Net Worth (100% offline using local exchange rate)
  const combinedNetIqd = useMemo(() => {
    let totalIqd = 0;
    for (const it of financeItems) {
      const f = it.finance!;
      if (f.settled || f.entryType === 'expense') continue;
      const cur = f.currency || 'IQD';
      if (cur !== 'IQD' && cur !== 'USD') continue;
      const rem = Math.max(0, f.amount - (f.paidAmount || 0));
      const inIqd = cur === 'USD' ? rem * usdToIqdRate : rem;
      if (f.entryType === 'i-owe') totalIqd -= inIqd;
      else totalIqd += inIqd;
    }
    return totalIqd;
  }, [financeItems, usdToIqdRate]);

  // 6-Month Cashflow Mini-Chart (Inflow/Cash vs Outflow/Expenses)
  const monthlyCashflow = useMemo(() => {
    const months: Array<{ key: string; label: string; inflow: number; outflow: number }> = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleString(undefined, { month: 'short' });
      months.push({ key, label, inflow: 0, outflow: 0 });
    }
    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const it of financeItems) {
      const f = it.finance!;
      if ((f.currency || 'IQD') !== effectiveCurrency) continue;
      const ym = (it.createdAt || '').slice(0, 7);
      const bucket = byKey.get(ym);
      if (!bucket) continue;
      if (f.entryType === 'cash' || f.entryType === 'owed-to-me') bucket.inflow += f.amount;
      else bucket.outflow += f.amount;
    }
    const maxVal = Math.max(1, ...months.map((m) => Math.max(m.inflow, m.outflow)));
    return { months, maxVal, hasData: months.some((m) => m.inflow > 0 || m.outflow > 0) };
  }, [financeItems, effectiveCurrency]);

  const handleAttachReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = receiptTargetId;
    setReceiptTargetId(null);
    if (!file || !targetId) return;
    const item = financeItems.find((x) => x.id === targetId);
    if (!item || !item.finance) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const { blobId } = await window.mvApi.storeBufferBlob(buf);
      buf.fill(0);
      retroSfx.success();
      onUpdateItem({
        ...item,
        updatedAt: new Date().toISOString(),
        finance: { ...item.finance, receiptBlobId: blobId },
      });
    } catch {}
  };

  const handleViewReceipt = async (blobId: string) => {
    try {
      const bytes = await window.mvApi.readBlobBytes(blobId);
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'image/jpeg' }));
      setReceiptPreviewUrl(url);
      retroSfx.click();
    } catch {}
  };

  // Recent counterparty names for 1-click auto-suggest chips
  const recentPeople = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const it of financeItems) {
      const f = it.finance!;
      if (f.entryType === 'owed-to-me' || f.entryType === 'i-owe') {
        const clean = (f.counterparty || it.title).trim();
        const key = clean.toLowerCase();
        if (clean && !seen.has(key)) {
          seen.add(key);
          out.push(clean);
          if (out.length >= 6) break;
        }
      }
    }
    return out;
  }, [financeItems]);

  // Grouped Per-Person Debt Balances (for "By Person" view)
  const personBalances = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        owedToMe: number;
        iOwe: number;
        totalOriginal: number;
        totalPaid: number;
        activeItems: VaultItem[];
      }
    >();
    const q = search.trim().toLowerCase();
    for (const it of financeItems) {
      const f = it.finance!;
      if (f.settled || (f.currency || 'IQD') !== effectiveCurrency) continue;
      if (f.entryType !== 'owed-to-me' && f.entryType !== 'i-owe') continue;
      const name = (f.counterparty || it.title).trim();
      if (q && !name.toLowerCase().includes(q)) continue;
      const key = name.toLowerCase();
      const bucket = map.get(key) || {
        name,
        owedToMe: 0,
        iOwe: 0,
        totalOriginal: 0,
        totalPaid: 0,
        activeItems: [],
      };
      const rem = Math.max(0, f.amount - (f.paidAmount || 0));
      if (f.entryType === 'owed-to-me') bucket.owedToMe += rem;
      else bucket.iOwe += rem;
      bucket.totalOriginal += f.amount;
      bucket.totalPaid += Math.min(f.amount, f.paidAmount || 0);
      bucket.activeItems.push(it);
      map.set(key, bucket);
    }
    return Array.from(map.values())
      .map((b) => ({
        ...b,
        net: b.owedToMe - b.iOwe,
        paidPct: b.totalOriginal > 0 ? Math.min(100, Math.round((b.totalPaid / b.totalOriginal) * 100)) : 0,
      }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  }, [financeItems, effectiveCurrency, search]);

  // Filtered Entries List
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return financeItems.filter((it) => {
      const f = it.finance!;
      if ((f.currency || 'IQD') !== effectiveCurrency) return false;
      const passTab =
        filter === 'settled'
          ? f.settled
          : filter === 'all'
            ? !f.settled
            : filter === 'expense'
              ? f.entryType === 'expense'
              : !f.settled && f.entryType === filter;
      if (!passTab) return false;
      if (!q) return true;
      return `${f.counterparty} ${it.title} ${f.note || ''} ${f.currency}`.toLowerCase().includes(q);
    });
  }, [financeItems, effectiveCurrency, filter, search]);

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
        settled: entryType === 'expense',
        dueDate: dueDate || undefined,
        note: note.trim() || undefined,
        payments: [],
      },
    };
    onCreateItem(newItem);
    setSelectedCurrency(currency);
    retroSfx.success();
    setJustCreatedId(id);
    window.setTimeout(() => setJustCreatedId((cur) => (cur === id ? null : cur)), 1300);
    setCounterparty('');
    setAmountStr('');
    setDueDate('');
    setNote('');
    setShowOptional(false);
    if (filter === 'settled' && entryType !== 'expense') setFilter('all');
  };

  const handleToggleSettled = (item: VaultItem) => {
    const f = item.finance!;
    const nextSettled = !f.settled;
    const rem = Math.max(0, f.amount - (f.paidAmount || 0));
    const nextPayments: FinancePaymentEntry[] = [...(f.payments || [])];
    if (nextSettled && rem > 0) {
      nextPayments.unshift({
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        amount: rem,
        at: new Date().toISOString(),
        note: 'Settled in full',
      });
    }
    retroSfx.success();
    onUpdateItem({
      ...item,
      updatedAt: new Date().toISOString(),
      finance: {
        ...f,
        settled: nextSettled,
        paidAmount: nextSettled ? f.amount : Math.min(f.paidAmount || 0, f.amount),
        payments: nextPayments.slice(0, 30),
      },
    });
  };

  const handleRecordPartialPay = (item: VaultItem, overrideAmt?: number) => {
    const f = item.finance!;
    const add = overrideAmt ?? Number.parseFloat(partialAmountStr.replace(/,/g, ''));
    if (!Number.isFinite(add) || add <= 0) return;
    const rem = Math.max(0, f.amount - (f.paidAmount || 0));
    const applied = Math.min(rem, add);
    if (applied <= 0) return;
    const nextPaid = Math.min(f.amount, (f.paidAmount || 0) + applied);
    const settled = nextPaid >= f.amount;
    const nextPayments: FinancePaymentEntry[] = [
      {
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        amount: applied,
        at: new Date().toISOString(),
      },
      ...(f.payments || []),
    ].slice(0, 30);

    retroSfx.success();
    onUpdateItem({
      ...item,
      updatedAt: new Date().toISOString(),
      finance: { ...f, paidAmount: nextPaid, settled, payments: nextPayments },
    });
    setPartialPayId(null);
    setPartialAmountStr('');
  };

  const handleSettleAllForPerson = (itemsForPerson: VaultItem[]) => {
    for (const it of itemsForPerson) {
      if (!it.finance?.settled) handleToggleSettled(it);
    }
  };

  const copyStatement = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      retroSfx.click();
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {}
  };

  const startEditing = (item: VaultItem) => {
    const f = item.finance!;
    setEditingId(item.id);
    setEditWho(f.counterparty || item.title);
    setEditAmount(String(f.amount));
    setEditDueDate(f.dueDate || '');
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
        dueDate: editDueDate || undefined,
        note: editNote.trim() || undefined,
        settled: (f.paidAmount || 0) >= amt ? true : f.settled,
      },
    });
    setEditingId(null);
  };

  const quickChips = QUICK_AMOUNTS[currency] || [10, 25, 50, 100];

  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* TOP HEADER & CURRENCY PILLS */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="mv-font-display text-xl font-bold text-white tracking-tight flex items-center gap-2.5">
              <Coins size={20} className="text-[var(--mv-primary)]" />
              Money, Debt &amp; Balance
            </h1>
            <p className="text-xs text-[var(--mv-text-muted)] mt-0.5">
              Encrypted local ledger · Syncs offline with Android · Default Iraqi Dinar (IQD)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Offline IQD <-> USD Exchange Rate Pill */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/45 border border-white/[0.08] text-[11px] font-mono">
              <ArrowLeftRight size={12} className="text-[var(--mv-primary)]" />
              {editingRate ? (
                <form
                  className="flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = Number(rateDraft);
                    if (Number.isFinite(v) && v > 0) {
                      setUsdToIqdRate(v);
                      localStorage.setItem('mv_usd_iqd_rate', String(v));
                    }
                    setEditingRate(false);
                  }}
                >
                  <span className="text-[var(--mv-text-muted)]">1 USD =</span>
                  <input
                    value={rateDraft}
                    onChange={(e) => setRateDraft(e.target.value)}
                    className="w-16 bg-black/70 border border-emerald-400/40 rounded px-1 py-0.5 text-[11px] text-white outline-none"
                    autoFocus
                  />
                  <button type="submit" className="text-emerald-400 hover:underline">
                    OK
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setRateDraft(String(usdToIqdRate));
                    setEditingRate(true);
                  }}
                  className="text-white/85 hover:text-[var(--mv-primary)] tabular-nums"
                  title="Click to edit offline USD to IQD rate"
                >
                  1 USD = {usdToIqdRate.toLocaleString()} IQD
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                retroSfx.click();
                setShowCombinedIqdUsd((v) => !v);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold border transition-all ${
                showCombinedIqdUsd
                  ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-200'
                  : 'bg-black/45 border-white/[0.08] text-[var(--mv-text-muted)] hover:text-white'
              }`}
              title="Combine IQD + USD balances using your offline exchange rate"
            >
              IQD + USD
            </button>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-black/45 border border-white/[0.08]">
              {activeCurrencies.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    retroSfx.click();
                    setSelectedCurrency(c);
                    setCurrency(c);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold transition-all ${
                    effectiveCurrency === c
                      ? 'bg-[var(--mv-primary)] text-[#04120a]'
                      : 'text-[var(--mv-text-muted)] hover:text-white'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* HERO BALANCE DASHBOARD CARD */}
        <section className="rounded-2xl border border-white/[0.09] bg-[color-mix(in_srgb,var(--mv-bg-panel)_88%,transparent)] p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* NET WORTH / POSITION */}
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                {showCombinedIqdUsd ? 'Combined Net (IQD + USD)' : `Net Position (${effectiveCurrency})`}
              </div>
              <div
                className={`text-2xl font-mono font-bold tabular-nums tracking-tight ${
                  (showCombinedIqdUsd ? combinedNetIqd : summary.net) > 0
                    ? 'text-[var(--mv-primary-bright)]'
                    : (showCombinedIqdUsd ? combinedNetIqd : summary.net) < 0
                      ? 'text-rose-400'
                      : 'text-white'
                }`}
              >
                {(showCombinedIqdUsd ? combinedNetIqd : summary.net) > 0 ? '+' : ''}
                {formatMoney(showCombinedIqdUsd ? combinedNetIqd : summary.net, showCombinedIqdUsd ? 'IQD' : effectiveCurrency)}
              </div>
              <div className="text-[11px] text-[var(--mv-text-muted)] font-mono tabular-nums">
                {showCombinedIqdUsd
                  ? `≈ ${formatMoney(combinedNetIqd / usdToIqdRate, 'USD')} @ ${usdToIqdRate.toLocaleString()}`
                  : effectiveCurrency === 'IQD'
                    ? `≈ ${formatMoney(summary.net / usdToIqdRate, 'USD')}`
                    : effectiveCurrency === 'USD'
                      ? `≈ ${formatMoney(summary.net * usdToIqdRate, 'IQD')}`
                      : 'Wallet + Receivables − Debts'}
              </div>
            </div>

            {/* WALLET / CASH BALANCE */}
            <div className="space-y-1 sm:border-l sm:border-white/[0.07] sm:pl-4">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-cyan-300/85 flex items-center gap-1.5">
                <Wallet size={12} /> Wallet / Cash
              </div>
              <div className="text-xl font-mono font-bold tabular-nums text-white">
                {formatMoney(summary.cash, effectiveCurrency)}
              </div>
              <div className="text-[11px] text-[var(--mv-text-muted)]">
                {summary.expenses > 0
                  ? `Spent: ${formatMoney(summary.expenses, effectiveCurrency)}`
                  : 'Available cash on hand'}
              </div>
            </div>

            {/* OWED TO ME */}
            <div className="space-y-1 lg:border-l lg:border-white/[0.07] lg:pl-4">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-400/90 flex items-center gap-1.5">
                <ArrowDownLeft size={12} /> Owed to Me
              </div>
              <div className="text-xl font-mono font-bold tabular-nums text-emerald-400">
                +{formatMoney(summary.owedToMe, effectiveCurrency)}
              </div>
              <div className="text-[11px] text-[var(--mv-text-muted)] tabular-nums">
                {summary.owedToMeCount} active {summary.owedToMeCount === 1 ? 'record' : 'records'}
              </div>
            </div>

            {/* I OWE */}
            <div className="space-y-1 sm:border-l sm:border-white/[0.07] sm:pl-4">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-rose-400/90 flex items-center gap-1.5">
                <ArrowUpRight size={12} /> I Owe
              </div>
              <div className="text-xl font-mono font-bold tabular-nums text-rose-400">
                -{formatMoney(summary.iOwe, effectiveCurrency)}
              </div>
              <div className="text-[11px] text-[var(--mv-text-muted)] tabular-nums">
                {summary.iOweCount} active{summary.overdueCount > 0 ? ` · ${summary.overdueCount} overdue` : ''}
              </div>
            </div>
          </div>

          {/* PROPORTIONAL VISUAL BALANCE BAR */}
          <div className="space-y-1.5 pt-1">
            <div className="h-2 w-full rounded-full bg-black/55 overflow-hidden flex border border-white/[0.06]">
              {summary.cashPct > 0 && (
                <div
                  style={{ width: `${summary.cashPct}%` }}
                  className="h-full bg-cyan-400/85 transition-all duration-300"
                  title={`Wallet / Cash: ${summary.cashPct}%`}
                />
              )}
              {summary.owedPct > 0 && (
                <div
                  style={{ width: `${summary.owedPct}%` }}
                  className="h-full bg-emerald-400/90 transition-all duration-300"
                  title={`Owed to Me: ${summary.owedPct}%`}
                />
              )}
              {summary.debtPct > 0 && (
                <div
                  style={{ width: `${summary.debtPct}%` }}
                  className="h-full bg-rose-400/90 transition-all duration-300"
                  title={`I Owe: ${summary.debtPct}%`}
                />
              )}
            </div>
            <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--mv-text-muted)] tabular-nums">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-cyan-400" /> Cash {summary.cashPct}%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" /> Owed to Me {summary.owedPct}%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-400" /> I Owe {summary.debtPct}%
                </span>
              </div>
              <span>{personBalances.length} active {personBalances.length === 1 ? 'person' : 'people'}</span>
            </div>
          </div>

          {/* 6-MONTH CASHFLOW MINI-CHART */}
          {monthlyCashflow.hasData && (
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--mv-text-muted)]">
                <span className="inline-flex items-center gap-1.5 uppercase tracking-wider font-semibold">
                  <BarChart3 size={12} className="text-[var(--mv-primary)]" /> 6-Month Cashflow ({effectiveCurrency})
                </span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-emerald-400" /> In / Cash
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-rose-400/90" /> Out / Expense
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-6 gap-2 items-end h-16 px-1">
                {monthlyCashflow.months.map((m) => {
                  const inH = Math.max(m.inflow > 0 ? 12 : 4, Math.round((m.inflow / monthlyCashflow.maxVal) * 100));
                  const outH = Math.max(m.outflow > 0 ? 12 : 4, Math.round((m.outflow / monthlyCashflow.maxVal) * 100));
                  return (
                    <div key={m.key} className="flex flex-col items-center gap-1 h-full justify-end">
                      <div className="w-full flex items-end justify-center gap-1 h-11">
                        <div
                          style={{ height: `${inH}%` }}
                          className="w-2.5 rounded-t bg-emerald-400/85 transition-all"
                          title={`${m.label} Inflow: ${formatMoney(m.inflow, effectiveCurrency)}`}
                        />
                        <div
                          style={{ height: `${outH}%` }}
                          className="w-2.5 rounded-t bg-rose-400/80 transition-all"
                          title={`${m.label} Outflow: ${formatMoney(m.outflow, effectiveCurrency)}`}
                        />
                      </div>
                      <span className="text-[9.5px] font-mono text-[var(--mv-text-muted)]">{m.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <input
          ref={receiptInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleAttachReceiptFile}
        />

        {/* ULTRA-FAST SMART ENTRY COMPOSER */}
        <form
          onSubmit={handleQuickAdd}
          className="rounded-2xl border border-white/[0.08] bg-[color-mix(in_srgb,var(--mv-bg-panel)_82%,transparent)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'owed-to-me', label: 'Owes Me', icon: <ArrowDownLeft size={13} /> },
                  { id: 'i-owe', label: 'I Owe', icon: <ArrowUpRight size={13} /> },
                  { id: 'cash', label: 'Wallet / Cash', icon: <Wallet size={13} /> },
                  { id: 'expense', label: 'Expense', icon: <Receipt size={13} /> },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    retroSfx.click();
                    setEntryType(t.id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                    entryType === t.id
                      ? t.id === 'i-owe'
                        ? 'bg-rose-500/15 border-rose-400/50 text-rose-200'
                        : t.id === 'cash'
                          ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200'
                          : t.id === 'expense'
                            ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                            : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                      : 'bg-black/30 border-white/[0.06] text-[var(--mv-text-muted)] hover:text-white'
                  }`}
                >
                  {t.icon} {t.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="text-xs text-[var(--mv-text-muted)] hover:text-white inline-flex items-center gap-1"
            >
              <Calendar size={12} /> {showOptional ? 'Hide details' : '+ Due date / note'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder={
                entryType === 'cash'
                  ? 'Wallet / Safe / Bank label...'
                  : entryType === 'expense'
                    ? 'What did you spend on? (Coffee, Rent...)'
                    : 'Person name (e.g. Ali, Omar...)'
              }
              className="sm:col-span-5 mv-input py-2 text-sm"
            />
            <input
              type="text"
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder={`Amount (${currency})`}
              className="sm:col-span-3 mv-input py-2 text-sm font-mono tabular-nums"
            />
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="sm:col-span-2 mv-input py-2 text-sm font-mono bg-[#08100d]"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c} className="bg-[#08100d]">
                  {c}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!counterparty.trim() || !(Number.parseFloat(amountStr.replace(/,/g, '')) > 0)}
              className="sm:col-span-2 mv-btn mv-btn-primary py-2 text-xs justify-center"
            >
              <Plus size={14} /> Add
            </button>
          </div>

          {/* 1-Click Quick-Stack Chips + Recent People Chips */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {quickChips.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => handleBumpAmount(amt)}
                  className="px-2 py-1 rounded-md text-[11px] font-mono tabular-nums bg-white/[0.04] hover:bg-emerald-500/15 border border-white/[0.07] hover:border-emerald-400/40 text-white/85 transition-colors"
                >
                  +{amt.toLocaleString()}
                </button>
              ))}
              {amountStr && (
                <button
                  type="button"
                  onClick={() => setAmountStr('')}
                  className="px-2 py-1 rounded-md text-[11px] text-[var(--mv-text-muted)] hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>

            {recentPeople.length > 0 && (entryType === 'owed-to-me' || entryType === 'i-owe') && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10.5px] text-[var(--mv-text-muted)] mr-1">Quick pick:</span>
                {recentPeople.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setCounterparty(name)}
                    className="px-2 py-0.5 rounded-full text-[11px] bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-white/80 transition-colors"
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showOptional && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-white/[0.06]">
              <div className="sm:col-span-5 flex items-center gap-1.5">
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="flex-1 mv-input py-1.5 text-xs font-mono"
                />
                {[
                  { lbl: 'Tomorrow', d: 1 },
                  { lbl: '+7d', d: 7 },
                  { lbl: '+30d', d: 30 },
                ].map((opt) => (
                  <button
                    key={opt.lbl}
                    type="button"
                    onClick={() => setDueDate(isoDatePlusDays(opt.d))}
                    className="px-2 py-1.5 rounded-lg text-[10.5px] bg-white/[0.05] hover:bg-white/[0.1] text-[var(--mv-text-muted)] hover:text-white border border-white/[0.07] shrink-0"
                  >
                    {opt.lbl}
                  </button>
                ))}
              </div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note (e.g. Dinner split, Laptop deposit...)"
                className="sm:col-span-7 mv-input py-1.5 text-xs"
              />
            </div>
          )}
        </form>

        {/* VIEW SWITCHER + FILTERS + LIVE SEARCH */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Entries vs By Person Toggle */}
            <div className="flex p-0.5 rounded-lg bg-black/45 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setViewMode('entries');
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  viewMode === 'entries' ? 'bg-white/[0.12] text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                <List size={13} /> Entries
              </button>
              <button
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setViewMode('people');
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  viewMode === 'people' ? 'bg-white/[0.12] text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                <Users size={13} /> By Person ({personBalances.length})
              </button>
            </div>

            {viewMode === 'entries' && (
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['all', 'Active'],
                    ['owed-to-me', 'Owes Me'],
                    ['i-owe', 'I Owe'],
                    ['cash', 'Cash'],
                    ['expense', 'Expenses'],
                    ['settled', 'Settled'],
                  ] as const
                ).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      retroSfx.click();
                      setFilter(id);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                      filter === id
                        ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)]/45 text-white font-medium'
                        : 'bg-transparent border-white/[0.06] text-[var(--mv-text-muted)] hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative w-full sm:w-56">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search person or note..."
              className="mv-input py-1.5 pl-8 pr-3 text-xs w-full"
            />
          </div>
        </div>

        {/* BY PERSON BALANCES VIEW */}
        {viewMode === 'people' ? (
          personBalances.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.1] p-10 text-center space-y-1.5 text-xs text-[var(--mv-text-muted)]">
              <Users size={22} className="mx-auto text-[var(--mv-primary)]/60" />
              <div className="text-white/85 font-medium">No active per-person debts in {effectiveCurrency}</div>
              <div>Add an &ldquo;Owes Me&rdquo; or &ldquo;I Owe&rdquo; entry above to track net balances per person.</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {personBalances.map((p) => {
                const isOwedToMe = p.net >= 0;
                const stmt = `${p.name} — ${
                  p.net > 0
                    ? `Owes me ${formatMoney(p.net, effectiveCurrency)}`
                    : p.net < 0
                      ? `I owe ${formatMoney(Math.abs(p.net), effectiveCurrency)}`
                      : 'Balanced'
                } (${p.activeItems.length} active record${p.activeItems.length === 1 ? '' : 's'})`;
                return (
                  <div
                    key={p.name}
                    className="rounded-2xl border border-white/[0.08] bg-[color-mix(in_srgb,var(--mv-bg-panel)_82%,transparent)] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                            isOwedToMe
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                              : 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
                          }`}
                        >
                          {p.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{p.name}</div>
                          <div className="text-[11px] text-[var(--mv-text-muted)]">
                            {p.activeItems.length} open {p.activeItems.length === 1 ? 'entry' : 'entries'}
                            {p.totalPaid > 0 ? ` · ${p.paidPct}% repaid` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`text-base font-mono font-bold tabular-nums ${
                            isOwedToMe ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {p.net > 0 ? '+' : p.net < 0 ? '-' : ''}
                          {formatMoney(Math.abs(p.net), effectiveCurrency)}
                        </div>
                        <div className="text-[10.5px] text-[var(--mv-text-muted)]">
                          {p.net > 0 ? 'Owes you' : p.net < 0 ? 'You owe' : 'Even'}
                        </div>
                      </div>
                    </div>

                    {p.totalPaid > 0 && (
                      <div className="h-1.5 w-full rounded-full bg-black/50 overflow-hidden">
                        <div
                          style={{ width: `${p.paidPct}%` }}
                          className={`h-full rounded-full transition-all ${
                            isOwedToMe ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => copyStatement(`person-${p.name}`, stmt)}
                        className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs"
                      >
                        {copiedId === `person-${p.name}` ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                        {copiedId === `person-${p.name}` ? 'Copied' : 'Copy Statement'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSettleAllForPerson(p.activeItems)}
                        className="mv-btn mv-btn-primary py-1 px-3 text-xs"
                      >
                        <CheckCircle2 size={12} /> Settle All
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : /* ENTRIES LIST VIEW */
        filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.1] p-10 text-center space-y-1.5 text-xs text-[var(--mv-text-muted)]">
            <Coins size={22} className="mx-auto text-[var(--mv-primary)]/60" />
            <div className="text-white/85 font-medium">No entries match this filter in {effectiveCurrency}</div>
            <div>Use the quick bar above to log a debt, wallet cash balance, or expense in seconds.</div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((item) => {
              const f = item.finance!;
              const paid = Math.min(f.amount, f.paidAmount || 0);
              const rem = Math.max(0, f.amount - paid);
              const paidPct = f.amount > 0 ? Math.min(100, Math.round((paid / f.amount) * 100)) : 0;
              const due = !f.settled ? describeDueDate(f.dueDate) : null;
              const isEditing = editingId === item.id;
              const isPartial = partialPayId === item.id;
              const isHistOpen = expandedHistoryId === item.id;
              const payments = f.payments || [];

              const accentBadge =
                f.entryType === 'i-owe'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  : f.entryType === 'cash'
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    : f.entryType === 'expense'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';

              const stmt = `${f.counterparty || item.title} · ${
                f.entryType === 'i-owe' ? 'I owe' : f.entryType === 'owed-to-me' ? 'Owes me' : f.entryType
              }: Remaining ${formatMoney(rem, f.currency)} (Total ${formatMoney(f.amount, f.currency)}${
                paid > 0 ? `, Paid ${formatMoney(paid, f.currency)}` : ''
              })`;

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-4 transition-all space-y-3 ${
                    justCreatedId === item.id
                      ? 'border-[var(--mv-primary)] bg-emerald-500/[0.08]'
                      : 'border-white/[0.08] bg-[color-mix(in_srgb,var(--mv-bg-panel)_82%,transparent)] hover:border-white/[0.15]'
                  }`}
                >
                  {isEditing ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        value={editWho}
                        onChange={(e) => setEditWho(e.target.value)}
                        className="sm:col-span-4 mv-input py-1.5 text-xs"
                        placeholder="Name"
                      />
                      <input
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        className="sm:col-span-2 mv-input py-1.5 text-xs font-mono"
                        placeholder="Amount"
                      />
                      <input
                        type="date"
                        value={editDueDate}
                        onChange={(e) => setEditDueDate(e.target.value)}
                        className="sm:col-span-2 mv-input py-1.5 text-xs font-mono"
                      />
                      <input
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        className="sm:col-span-2 mv-input py-1.5 text-xs"
                        placeholder="Note"
                      />
                      <div className="sm:col-span-2 flex items-center justify-end gap-1">
                        <button type="button" onClick={() => saveEdit(item)} className="mv-btn mv-btn-primary py-1 px-2.5 text-xs">
                          Save
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} className="mv-btn mv-btn-ghost py-1 px-2 text-xs">
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${accentBadge}`}>
                            {f.entryType === 'i-owe' ? (
                              <ArrowUpRight size={16} />
                            ) : f.entryType === 'cash' ? (
                              <Wallet size={16} />
                            ) : f.entryType === 'expense' ? (
                              <Receipt size={16} />
                            ) : (
                              <ArrowDownLeft size={16} />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-sm font-semibold truncate ${f.settled && f.entryType !== 'expense' ? 'line-through text-[var(--mv-text-muted)]' : 'text-white'}`}>
                                {f.counterparty || item.title}
                              </span>
                              {due && (
                                <span
                                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                                    due.tone === 'overdue'
                                      ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                                      : due.tone === 'soon'
                                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                                        : 'bg-white/[0.05] border-white/[0.08] text-[var(--mv-text-muted)]'
                                  }`}
                                >
                                  {due.label}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[var(--mv-text-muted)] truncate">
                              {f.note || (f.entryType === 'cash' ? 'Wallet balance' : f.entryType === 'expense' ? 'Recorded expense' : f.settled ? 'Settled' : 'Open debt')}
                              {paid > 0 && !f.settled ? ` · Paid ${formatMoney(paid, f.currency)} (${paidPct}%)` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right mr-1">
                            <div
                              className={`text-sm font-mono font-bold tabular-nums ${
                                f.entryType === 'i-owe'
                                  ? 'text-rose-400'
                                  : f.entryType === 'cash'
                                    ? 'text-cyan-300'
                                    : f.entryType === 'expense'
                                      ? 'text-amber-300'
                                      : 'text-emerald-400'
                              }`}
                            >
                              {f.entryType === 'i-owe' || f.entryType === 'expense' ? '-' : f.entryType === 'owed-to-me' ? '+' : ''}
                              {formatMoney(f.settled || f.entryType === 'expense' ? f.amount : rem, f.currency)}
                            </div>
                            {paid > 0 && !f.settled && (
                              <div className="text-[10px] font-mono text-[var(--mv-text-muted)] tabular-nums">
                                of {formatMoney(f.amount, f.currency)}
                              </div>
                            )}
                          </div>

                          {!f.settled && f.entryType !== 'expense' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setPartialPayId(isPartial ? null : item.id);
                                  setPartialAmountStr('');
                                }}
                                className="mv-btn py-1 px-2.5 text-xs"
                              >
                                + Pay
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleSettled(item)}
                                className="mv-btn mv-btn-primary py-1 px-2.5 text-xs"
                              >
                                <CheckCircle2 size={12} /> Settled
                              </button>
                            </>
                          )}
                          {f.settled && f.entryType !== 'expense' && (
                            <button
                              type="button"
                              onClick={() => handleToggleSettled(item)}
                              className="mv-btn py-1 px-2.5 text-xs"
                            >
                              <RotateCcw size={12} /> Reopen
                            </button>
                          )}

                          {payments.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedHistoryId(isHistOpen ? null : item.id)}
                              className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
                              title="Payment history"
                            >
                              {isHistOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </button>
                          )}
                          {f.receiptBlobId ? (
                            <button
                              type="button"
                              onClick={() => handleViewReceipt(f.receiptBlobId!)}
                              className="p-1.5 rounded-lg text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20"
                              title="View encrypted receipt photo"
                            >
                              <ImageIcon size={14} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setReceiptTargetId(item.id);
                                receiptInputRef.current?.click();
                              }}
                              className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
                              title="Attach encrypted receipt photo"
                            >
                              <Camera size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => copyStatement(item.id, stmt)}
                            className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
                            title="Copy balance statement"
                          >
                            {copiedId === item.id ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditing(item)}
                            className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
                            title="Edit"
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onTrashItem(item.id)}
                            className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-rose-300 hover:bg-rose-500/10"
                            title="Move to Trash"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* REPAYMENT PROGRESS BAR */}
                      {paid > 0 && !f.settled && (
                        <div className="h-1.5 w-full rounded-full bg-black/50 overflow-hidden">
                          <div
                            style={{ width: `${paidPct}%` }}
                            className={`h-full rounded-full transition-all duration-300 ${
                              f.entryType === 'i-owe' ? 'bg-rose-400' : 'bg-emerald-400'
                            }`}
                          />
                        </div>
                      )}

                      {/* PARTIAL PAYMENT DRAWER */}
                      {isPartial && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.07]">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={partialAmountStr}
                            onChange={(e) => setPartialAmountStr(e.target.value)}
                            placeholder={`Payment (${f.currency})`}
                            className="mv-input py-1.5 text-xs font-mono w-40"
                          />
                          <button
                            type="button"
                            onClick={() => handleRecordPartialPay(item)}
                            className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                          >
                            Record
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRecordPartialPay(item, Math.round(rem / 2))}
                            className="mv-btn py-1.5 px-2.5 text-xs"
                          >
                            Half ({formatMoney(Math.round(rem / 2), f.currency)})
                          </button>
                          {(QUICK_AMOUNTS[f.currency] || [10, 25, 50]).slice(0, 3).map((q) => (
                            <button
                              key={q}
                              type="button"
                              onClick={() => handleRecordPartialPay(item, q)}
                              className="mv-btn mv-btn-ghost py-1.5 px-2 text-xs font-mono"
                            >
                              +{q.toLocaleString()}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* EXPANDABLE PAYMENT HISTORY LOG */}
                      {isHistOpen && payments.length > 0 && (
                        <div className="pt-2 border-t border-white/[0.07] space-y-1.5">
                          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center gap-1.5">
                            <History size={11} /> Payment History ({payments.length})
                          </div>
                          <div className="space-y-1">
                            {payments.map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-black/35 border border-white/[0.05] font-mono tabular-nums"
                              >
                                <span className="text-emerald-300">
                                  +{formatMoney(p.amount, f.currency)}
                                  {p.note ? <span className="text-[var(--mv-text-muted)] font-sans ml-2">({p.note})</span> : null}
                                </span>
                                <span className="text-[11px] text-[var(--mv-text-muted)]">
                                  {new Date(p.at).toLocaleDateString()}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Encrypted Receipt Photo Modal */}
      {receiptPreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-6 gap-3"
          onClick={() => {
            URL.revokeObjectURL(receiptPreviewUrl);
            setReceiptPreviewUrl(null);
          }}
        >
          <div className="flex items-center gap-3 text-xs font-mono text-emerald-300">
            <span>Encrypted Receipt Photo · Decrypted in RAM</span>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(receiptPreviewUrl);
                setReceiptPreviewUrl(null);
              }}
              className="p-1 rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <X size={14} />
            </button>
          </div>
          <img
            src={receiptPreviewUrl}
            alt="Encrypted Receipt"
            className="max-h-[78vh] max-w-[88vw] rounded-2xl border border-emerald-400/35 object-contain"
          />
        </div>
      )}
    </div>
  );
};
