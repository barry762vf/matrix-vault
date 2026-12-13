import React, { useState } from 'react';
import {
  ArrowDownLeft,
  Bluetooth,
  Compass,
  Copy,
  Lock,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { MV_CURRENT_VERSION } from '../../shared/updater';
import { retroSfx } from '../audio/retroSfx';

interface PatchNotesModalProps {
  onClose: () => void;
  autoOpened?: boolean;
}

interface PcFeatureGuide {
  title: string;
  tag: string;
  where: string;
  steps: string[];
  mockup: React.ReactNode;
}

const MiniWindowFrame: React.FC<{ title: string; badge?: string; children: React.ReactNode }> = ({
  title,
  badge,
  children,
}) => (
  <div className="rounded-xl border border-white/[0.11] bg-[#050908] overflow-hidden shadow-lg select-none">
    <div className="px-3 py-1.5 bg-white/[0.03] border-b border-white/[0.07] flex items-center justify-between">
      <div className="flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-white/15" />
        <span className="w-2 h-2 rounded-full bg-white/15" />
        <span className="w-2 h-2 rounded-full bg-[var(--mv-primary)]/70" />
        <span className="ml-1.5 text-[10px] font-mono text-[var(--mv-text-muted)]">{title}</span>
      </div>
      {badge && (
        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-[var(--mv-primary-bright)]">
          {badge}
        </span>
      )}
    </div>
    <div className="p-3">{children}</div>
  </div>
);

const BluetoothChatMockup: React.FC = () => (
  <MiniWindowFrame title="MV · Secret Chat (Bluetooth)" badge="ZERO WI-FI">
    <div className="space-y-2 text-[10.5px]">
      <div className="flex items-center justify-between rounded-lg bg-cyan-500/10 border border-cyan-500/30 px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-cyan-300 font-semibold">
          <Bluetooth size={12} /> HONOR Magic V3 · Bluetooth
        </span>
        <span className="px-1.5 py-0.5 rounded bg-[var(--mv-primary)] text-[#04120a] text-[9px] font-bold">
          Chat
        </span>
      </div>
      <div className="flex items-center justify-between text-[10px] font-mono text-[var(--mv-text-muted)]">
        <span>Native RFCOMM + ECDH Ratchet</span>
        <span className="text-emerald-300">No Router Needed</span>
      </div>
    </div>
  </MiniWindowFrame>
);

const BalanceHeroMockup: React.FC = () => (
  <MiniWindowFrame title="Money, Debt & Balance" badge="IQD DEFAULT">
    <div className="space-y-2 font-mono text-[10px] tabular-nums">
      <div className="grid grid-cols-3 gap-1.5">
        <div className="rounded-lg bg-black/55 border border-white/[0.07] px-2 py-1">
          <div className="text-cyan-300 text-[9px]">CASH</div>
          <div className="text-white font-bold">250,000</div>
        </div>
        <div className="rounded-lg bg-black/55 border border-white/[0.07] px-2 py-1">
          <div className="text-emerald-400 text-[9px]">OWED TO ME</div>
          <div className="text-emerald-400 font-bold">+75,000</div>
        </div>
        <div className="rounded-lg bg-black/55 border border-white/[0.07] px-2 py-1">
          <div className="text-rose-400 text-[9px]">I OWE</div>
          <div className="text-rose-400 font-bold">-25,000</div>
        </div>
      </div>
      <div className="h-1.5 w-full rounded-full bg-black/60 overflow-hidden flex">
        <span className="h-full bg-cyan-400" style={{ width: '65%' }} />
        <span className="h-full bg-emerald-400" style={{ width: '25%' }} />
        <span className="h-full bg-rose-400" style={{ width: '10%' }} />
      </div>
    </div>
  </MiniWindowFrame>
);

const ByPersonMockup: React.FC = () => (
  <MiniWindowFrame title="By Person · Per-Contact Balance" badge="1-CLICK">
    <div className="space-y-2 text-[10.5px]">
      <div className="flex items-center justify-between rounded-lg bg-[#0c1411] border border-white/[0.08] px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-white font-semibold">
          <Users size={12} className="text-emerald-400" /> Ali · 2 open · 50% repaid
        </span>
        <span className="font-mono text-emerald-400 font-bold">+75,000 IQD</span>
      </div>
      <div className="flex items-center justify-between text-[10px]">
        <span className="inline-flex items-center gap-1 text-[var(--mv-text-muted)]">
          <Copy size={10} /> Copy Statement
        </span>
        <span className="px-2 py-0.5 rounded bg-[var(--mv-primary)] text-[#04120a] font-bold">
          Settle All
        </span>
      </div>
    </div>
  </MiniWindowFrame>
);

const PaymentTimelineMockup: React.FC = () => (
  <MiniWindowFrame title="Repayment Progress & History" badge="AUDITED">
    <div className="space-y-1.5 text-[10.5px]">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1 text-white">
          <ArrowDownLeft size={11} className="text-emerald-400" /> Omar · 60% paid
        </span>
        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
          Due tomorrow
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-black/60 overflow-hidden">
        <span className="block h-full bg-emerald-400" style={{ width: '60%' }} />
      </div>
      <div className="flex items-center justify-between text-[9.5px] font-mono text-[var(--mv-text-muted)]">
        <span>+30,000 IQD recorded</span>
        <span>Remaining 20,000 IQD</span>
      </div>
    </div>
  </MiniWindowFrame>
);

const WINDOWS_V180_GUIDES: PcFeatureGuide[] = [
  {
    title: 'Bluetooth-First Secret Chat & Nearby Search (Zero Wi-Fi)',
    tag: 'NEW BLUETOOTH',
    where: 'Sidebar > Vault > Secret Chat > Search Nearby via Bluetooth',
    steps: [
      'Upgraded MV’s native Rust Windows Bluetooth bridge (mv-bt-bridge.exe) to scan nearby phones/PCs and send encrypted Secret Chat messages & Vault QuickShare over direct Bluetooth RFCOMM.',
      'Click Search Nearby via Bluetooth to discover nearby phones or PCs with zero Wi-Fi or router required.',
      'Tap Connect on any listed Bluetooth device (or scan the QR) — Wi-Fi LAN stays available automatically as backup.',
    ],
    mockup: <BluetoothChatMockup />,
  },
  {
    title: 'Redesigned Money, Debt & Balance Dashboard',
    tag: 'MONEY & BALANCE',
    where: 'Sidebar > Vault > Money & Debt',
    steps: [
      'See Net Position, Wallet / Cash Balance, Owed to Me, and I Owe in one clean hero card with a proportional visual cashflow bar.',
      'Switch cleanly between currencies (IQD default, USD, SAR, EUR) without mixing totals.',
      'Track Wallet Cash, Expenses, and Debts from the same fast 4-type composer with 1-click amount chips.',
    ],
    mockup: <BalanceHeroMockup />,
  },
  {
    title: 'Per-Person Debt Balances & 1-Click Statements',
    tag: 'BY PERSON',
    where: 'Money & Debt > By Person Tab',
    steps: [
      'Switch to By Person to automatically group multiple debts under each person and see your exact net balance with them.',
      'Click Copy Statement to copy a clean balance summary ready to paste into Secret Chat.',
      'Click Settle All to close every open record for that person in one click.',
    ],
    mockup: <ByPersonMockup />,
  },
  {
    title: 'Repayment Progress Bars, Payment History & Due Alerts',
    tag: 'TRACKING',
    where: 'Money & Debt > Any Active Entry',
    steps: [
      'Every partial payment now logs a timestamped Payment History entry and updates a visual progress bar.',
      'Set quick due dates (Tomorrow, +7d, +30d) to see Due Soon and Overdue urgency badges automatically.',
      'Use Recent People chips when logging new debts so you never have to retype names.',
    ],
    mockup: <PaymentTimelineMockup />,
  },
];

const WINDOWS_PREVIOUS_NOTES: Array<{ version: string; bullets: string[] }> = [
  {
    version: '1.7.1',
    bullets: [
      'Hardened Secret Chat forward-secret ratchet, added Firewall-proof reverse outbox pull, Quick Connect QR, and kept active chats alive across tab switches.',
    ],
  },
  {
    version: '1.7.0',
    bullets: [
      'Launched Offline MV Secret Chat (ECDH P-256 + Ratchet + Vault QuickShare), IQD default currency, lower PC backend RAM, CRT section sweeps, and Passwords crash fix.',
    ],
  },
  {
    version: '1.6.0',
    bullets: [
      'Encrypted Money & Debt ledger, safe 1-click Login Assist, readable Intel Map, and 5 OLED studio themes.',
    ],
  },
];

export const PatchNotesModal: React.FC<PatchNotesModalProps> = ({ onClose, autoOpened = false }) => {
  const [tab, setTab] = useState<'latest' | 'history'>('latest');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="mv-glass mv-matrix-rim w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden mv-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border border-[var(--mv-primary)]/40 flex items-center justify-center text-[var(--mv-primary)] shrink-0">
              <Sparkles size={17} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="mv-font-display text-base font-bold text-white m-0 tracking-tight">
                  What’s New in MV Desktop
                </h2>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] text-[var(--mv-primary-bright)] tabular-nums">
                  v{MV_CURRENT_VERSION} · Windows
                </span>
              </div>
              <p className="text-xs text-[var(--mv-text-muted)] m-0 mt-0.5">
                {autoOpened
                  ? 'Updated successfully — visual guide to the new Windows features.'
                  : 'Visual walkthrough of Windows features and how to reach them.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex rounded-lg border border-white/[0.09] bg-black/45 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setTab('latest');
                }}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tab === 'latest'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                v{MV_CURRENT_VERSION}
              </button>
              <button
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setTab('history');
                }}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tab === 'history'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                Earlier
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-colors"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-auto p-6 space-y-4">
          {tab === 'latest' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {WINDOWS_V180_GUIDES.map((guide, idx) => (
                <article
                  key={guide.title}
                  className={`rounded-xl border border-white/[0.08] bg-black/30 p-4 flex flex-col gap-3 ${
                    idx === WINDOWS_V180_GUIDES.length - 1 && WINDOWS_V180_GUIDES.length % 2 === 1
                      ? 'md:col-span-2'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white m-0">{guide.title}</h3>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-[var(--mv-text-muted)] shrink-0">
                      {guide.tag}
                    </span>
                  </div>

                  {guide.mockup}

                  <div className="rounded-lg border border-[var(--mv-primary)]/25 bg-[color-mix(in_srgb,var(--mv-primary)_7%,transparent)] px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
                    <Compass size={12} className="text-[var(--mv-primary)] shrink-0" />
                    <span className="text-[var(--mv-text-muted)] font-semibold shrink-0">
                      WHERE:
                    </span>
                    <span className="text-white font-mono truncate">{guide.where}</span>
                  </div>

                  <ol className="m-0 pl-4 space-y-1 text-xs text-[var(--mv-text-muted)] leading-relaxed">
                    {guide.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {WINDOWS_PREVIOUS_NOTES.map((rel) => (
                <div
                  key={rel.version}
                  className="rounded-xl border border-white/[0.08] bg-black/30 p-4 space-y-2"
                >
                  <div className="font-mono text-xs font-bold text-[var(--mv-primary-bright)]">
                    Windows Desktop v{rel.version}
                  </div>
                  <ul className="m-0 pl-4 space-y-1 text-xs text-[var(--mv-text-muted)] leading-relaxed">
                    {rel.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <footer className="px-6 py-3.5 border-t border-white/[0.08] bg-black/25 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[var(--mv-text-muted)] inline-flex items-center gap-1.5">
            <Wallet size={12} className="text-[var(--mv-primary)]" />
            <Lock size={11} className="text-cyan-400" />
            Windows Desktop release notes · Android Mobile shows its own mobile-only guide
          </span>
          <button
            type="button"
            className="mv-btn mv-btn-primary py-1.5 px-5 text-xs"
            onClick={() => {
              retroSfx.click();
              onClose();
            }}
          >
            Got It
          </button>
        </footer>
      </div>
    </div>
  );
};
