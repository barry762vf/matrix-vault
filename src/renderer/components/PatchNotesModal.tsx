import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BadgeCheck,
  BarChart3,
  Compass,
  EyeOff,
  KeyRound,
  Lock,
  Mic,
  Sparkles,
  Upload,
  Wallet,
  Wifi,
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

const Chat20Mockup: React.FC = () => (
  <MiniWindowFrame title="Secret Chat 2.0 · Persistent BT Daemon" badge="VERIFIED">
    <div className="space-y-2 text-[10.5px]">
      <div className="flex items-center justify-between rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-white font-semibold">
          <BadgeCheck size={12} className="text-emerald-400" /> Verified · 482-910
        </span>
        <span className="font-mono text-[9.5px] text-emerald-300">Read ✓✓</span>
      </div>
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.06] text-emerald-300">
          <Mic size={10} /> Voice Note (0:08)
        </span>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-200">
          <EyeOff size={10} /> View-Once 1x
        </span>
      </div>
    </div>
  </MiniWindowFrame>
);

const Money20Mockup: React.FC = () => (
  <MiniWindowFrame title="Money 2.0 · IQD + USD & Cashflow" badge="OFFLINE RATE">
    <div className="space-y-2 font-mono text-[10px] tabular-nums">
      <div className="flex items-center justify-between rounded-lg bg-black/55 border border-white/[0.07] px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1 text-emerald-300">
          <ArrowLeftRight size={10} /> 1 USD = 1,500 IQD
        </span>
        <span className="text-white font-bold">+425,000 IQD</span>
      </div>
      <div className="flex items-end gap-1.5 h-8 px-1">
        {[40, 65, 50, 85, 60, 95].map((h, i) => (
          <div key={i} className="flex-1 flex items-end gap-0.5 h-full">
            <span className="flex-1 rounded-t bg-emerald-400/80" style={{ height: `${h}%` }} />
            <span className="flex-1 rounded-t bg-rose-400/75" style={{ height: `${Math.max(20, h - 30)}%` }} />
          </div>
        ))}
      </div>
    </div>
  </MiniWindowFrame>
);

const RecoveryHardeningMockup: React.FC = () => (
  <MiniWindowFrame title="Vault & Keys · Recovery Key + PBKDF2" badge="HARDENED">
    <div className="space-y-1.5 text-[10.5px]">
      <div className="font-mono text-[10px] text-emerald-300 bg-black/60 border border-emerald-500/30 rounded-lg px-2 py-1.5">
        XK7M-92PQ-4LRT-8VBN-3WDF-...
      </div>
      <div className="flex items-center justify-between text-[9.5px] font-mono text-[var(--mv-text-muted)]">
        <span className="inline-flex items-center gap-1">
          <KeyRound size={10} className="text-emerald-400" /> Printable Recovery Slot
        </span>
        <span>PBKDF2 100k PINs</span>
      </div>
    </div>
  </MiniWindowFrame>
);

const CsvWifiSeedMockup: React.FC = () => (
  <MiniWindowFrame title="Import CSV · Wi-Fi QR · Crypto Seed" badge="NEW CARDS">
    <div className="grid grid-cols-3 gap-1.5 text-[9.5px] font-mono">
      <div className="rounded-lg bg-black/55 border border-white/[0.07] p-2 text-center space-y-1">
        <Upload size={12} className="mx-auto text-cyan-300" />
        <div className="text-white">CSV Import</div>
      </div>
      <div className="rounded-lg bg-black/55 border border-white/[0.07] p-2 text-center space-y-1">
        <Wifi size={12} className="mx-auto text-sky-400" />
        <div className="text-white">Wi-Fi QR</div>
      </div>
      <div className="rounded-lg bg-black/55 border border-white/[0.07] p-2 text-center space-y-1">
        <BarChart3 size={12} className="mx-auto text-amber-400" />
        <div className="text-white">Seed Grid</div>
      </div>
    </div>
  </MiniWindowFrame>
);

const WINDOWS_V200_GUIDES: PcFeatureGuide[] = [
  {
    title: 'Secret Chat 2.0 + Persistent Rust Bluetooth Daemon',
    tag: 'FASTER CHAT',
    where: 'Sidebar > Secret Chat',
    steps: [
      'Upgraded mv-bt-bridge.exe with a persistent --daemon mode so Windows never spawns a new process per message — cutting Bluetooth latency dramatically.',
      'Send end-to-end encrypted Voice Notes, View-Once 1x Photos (wiped from RAM on close), Live Typing indicators, and ✓✓ Read Receipts.',
      'Click any active Safety Code chip to save a Verified Contact badge for trusted peers.',
    ],
    mockup: <Chat20Mockup />,
  },
  {
    title: 'Money 2.0: Offline IQD ↔ USD, Cashflow & Receipts',
    tag: 'MONEY 2.0',
    where: 'Sidebar > Money & Debt',
    steps: [
      'Tap the offline exchange rate pill (default 1 USD = 1,500 IQD) to customize your rate and toggle Combined IQD + USD Net Worth.',
      'Inspect your 6-Month Inflow vs Expense cashflow mini-chart inside the balance card.',
      'Attach encrypted Receipt Photos to any entry and receive automatic due-date alerts when unlocking your vault.',
    ],
    mockup: <Money20Mockup />,
  },
  {
    title: 'Emergency Recovery Key & PBKDF2 Hardened Folder PINs',
    tag: 'SECURITY',
    where: 'Settings > Vault & Keys > Emergency Recovery Key',
    steps: [
      'Generate a printable 32-character offline Emergency Recovery Key stored in an indistinguishable encrypted key slot — recover full access if you forget your master password.',
      'All per-folder PIN locks now use salted 100,000-iteration PBKDF2-SHA256 (with 100% compatibility for existing locked folders).',
      'Purged 2,000+ lines of dead legacy modal code for a leaner, faster desktop bundle.',
    ],
    mockup: <RecoveryHardeningMockup />,
  },
  {
    title: '1-Click Password CSV Importer + Wi-Fi QR & Crypto Seed Cards',
    tag: 'VAULT CARDS',
    where: 'Passwords > Upload CSV  |  + New > Wi-Fi QR / Crypto Seed',
    steps: [
      'Import logins in one click from Chrome, Edge, Bitwarden, 1Password, or Apple Passwords CSV exports with automatic duplicate filtering.',
      'Create Wi-Fi QR Cards that generate an offline scannable QR code so phones join your network instantly.',
      'Store 12/24-word Crypto Seed Phrases in a masked numbered grid with optional 25th-word BIP-39 passphrase.',
    ],
    mockup: <CsvWifiSeedMockup />,
  },
];

const WINDOWS_PREVIOUS_NOTES: Array<{ version: string; bullets: string[] }> = [
  {
    version: '1.8.0',
    bullets: [
      'Launched Bluetooth-First Secret Chat & Nearby Search (zero Wi-Fi) and redesigned Money, Debt & Balance with By Person view, repayment progress bars, and payment history.',
    ],
  },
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
              {WINDOWS_V200_GUIDES.map((guide, idx) => (
                <article
                  key={guide.title}
                  className={`rounded-xl border border-white/[0.08] bg-black/30 p-4 flex flex-col gap-3 ${
                    idx === WINDOWS_V200_GUIDES.length - 1 && WINDOWS_V200_GUIDES.length % 2 === 1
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
