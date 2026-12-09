import React, { useState } from 'react';
import {
  ArrowDownLeft,
  Compass,
  Cpu,
  Flame,
  KeyRound,
  Lock,
  MessageSquare,
  Package,
  ShieldCheck,
  Sparkles,
  Tv,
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

const SecretChatMockup: React.FC = () => (
  <MiniWindowFrame title="MV · Secret Chat (Offline E2EE)" badge="SAFETY 482-910">
    <div className="space-y-2 text-[10.5px]">
      <div className="flex items-center justify-between rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
          <MessageSquare size={12} /> @omar · Android Nearby
        </span>
        <span className="inline-flex items-center gap-1 text-rose-300 font-mono text-[9.5px]">
          <Flame size={10} /> Burn
        </span>
      </div>
      <div className="rounded-lg bg-[#0a2117] border border-emerald-500/30 px-2.5 py-1.5 text-white flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5">
          <Package size={11} className="text-emerald-400" /> Shared 2 Vault Items
        </span>
        <span className="px-1.5 py-0.5 rounded bg-[var(--mv-primary)] text-[#04120a] text-[9px] font-bold">
          Save to Vault
        </span>
      </div>
    </div>
  </MiniWindowFrame>
);

const IqdDebtMockup: React.FC = () => (
  <MiniWindowFrame title="Money & Debt · IQD Default" badge="QUICK CHIPS">
    <div className="space-y-2">
      <div className="flex items-center gap-1 font-mono text-[9.5px] tabular-nums">
        {['+5,000', '+10,000', '+25,000', '+50,000'].map((c) => (
          <span
            key={c}
            className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300"
          >
            {c}
          </span>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-lg bg-[#0c1411] border border-white/[0.08] px-2.5 py-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-white font-medium">
          <ArrowDownLeft size={12} className="text-emerald-400" /> Ali · 50,000 IQD
        </span>
        <div className="flex items-center gap-1">
          <span className="px-1.5 py-0.5 rounded bg-white/10 text-white text-[9.5px]">Half</span>
          <span className="px-1.5 py-0.5 rounded bg-[var(--mv-primary)] text-[#04120a] text-[9.5px] font-bold">
            Settled
          </span>
        </div>
      </div>
    </div>
  </MiniWindowFrame>
);

const LowRamCrtMockup: React.FC = () => (
  <MiniWindowFrame title="Engine · Lower RAM & CRT Sweep" badge="LIGHTWEIGHT">
    <div className="space-y-2 font-mono text-[10px] tabular-nums">
      <div className="grid grid-cols-2 gap-1.5">
        <div className="rounded-lg bg-black/60 border border-white/[0.08] px-2 py-1.5 flex items-center gap-1.5 text-emerald-300">
          <Cpu size={11} /> Compact V8 + GC
        </div>
        <div className="rounded-lg bg-black/60 border border-white/[0.08] px-2 py-1.5 flex items-center gap-1.5 text-cyan-300">
          <Tv size={11} /> Matrix CRT Wipe
        </div>
      </div>
      <div className="h-1 w-full rounded-full bg-gradient-to-r from-transparent via-[var(--mv-primary)] to-transparent opacity-80" />
    </div>
  </MiniWindowFrame>
);

const PasswordsStabilityMockup: React.FC = () => (
  <MiniWindowFrame title="Passwords · Protected Workspace" badge="CRASH-PROOF">
    <div className="flex items-center justify-between rounded-lg bg-[#0b1310] border border-emerald-500/30 px-2.5 py-2 text-[11px]">
      <span className="inline-flex items-center gap-2 text-white font-medium">
        <KeyRound size={13} className="text-amber-400" /> Passwords + 2FA
      </span>
      <span className="inline-flex items-center gap-1 text-emerald-300 font-mono text-[10px]">
        <ShieldCheck size={12} /> Error Boundary Guard
      </span>
    </div>
  </MiniWindowFrame>
);

const WINDOWS_V170_GUIDES: PcFeatureGuide[] = [
  {
    title: 'Offline MV Secret Chat (PC <-> PC & PC <-> Phone)',
    tag: 'NEW FLAGSHIP',
    where: 'Sidebar > Vault > Secret Chat',
    steps: [
      'Open Secret Chat to appear automatically to other MV PCs and phones on the same Wi-Fi or hotspot — zero internet or cloud servers.',
      'Tap any nearby person to start an ECDH P-256 + Forward-Secret Ratchet chat with a 6-digit Safety Code, disappearing timer, and Mutual Burn.',
      'Click the paperclip icon inside chat to QuickShare encrypted files, photos, passwords, or money records with 1-click Save to Vault.',
    ],
    mockup: <SecretChatMockup />,
  },
  {
    title: 'Money & Debt Upgraded (IQD Default + Quick Chips)',
    tag: 'MONEY & DEBT',
    where: 'Sidebar > Vault > Money & Debt',
    steps: [
      'Iraqi Dinar (IQD) is now the default currency with 1-click +5,000 / +10,000 / +25,000 / +50,000 / +100,000 stack chips.',
      'Use the new Half button for instant 50% partial repayments, inline Edit on any entry, and live per-currency totals.',
      'Search entries instantly by person name, note, or currency.',
    ],
    mockup: <IqdDebtMockup />,
  },
  {
    title: 'Lower Backend RAM & Matrix CRT Section Transitions',
    tag: 'PERFORMANCE',
    where: 'Settings > Security & RAM · Automatic Everywhere',
    steps: [
      'Disabled unused Chromium HTTP/shader/extension caches, tightened V8 heap compaction, and added on-demand garbage collection on lock and minimize.',
      'Check live Heap & RSS memory or click Optimize RAM Now inside Settings.',
      'Switching between Overview, Passwords, Money, People, and Secret Chat now plays a subtle 235ms Matrix CRT scanline sweep.',
    ],
    mockup: <LowRamCrtMockup />,
  },
  {
    title: 'Passwords Black-Screen Fix & Crash Protection',
    tag: 'STABILITY FIX',
    where: 'Sidebar > Vault > Passwords',
    steps: [
      'Fixed the React hook ordering issue that caused a black screen when opening Passwords on Windows.',
      'Added a permanent Workspace Error Boundary around every workspace so an unexpected error can never blank the app.',
      'Secret Chat radar stays 100% unloaded (0 MB RAM) until opened and auto-wipes all keys on leave or lock.',
    ],
    mockup: <PasswordsStabilityMockup />,
  },
];

const WINDOWS_PREVIOUS_NOTES: Array<{ version: string; bullets: string[] }> = [
  {
    version: '1.6.0',
    bullets: [
      'Added encrypted Money & Debt ledger, safe 1-click Login Assist with quick app presets, and redesigned readable Intel Map.',
      'Curated 5 OLED studio themes, tactile studio audio engine, and automatic update notifications on first open.',
    ],
  },
  {
    version: '1.5.0',
    bullets: [
      'Windows Quick-Unlock PIN (DPAPI) with 5-attempt auto-wipe.',
      'Global Ctrl+Shift+Space Spotlight shortcut from anywhere on Windows.',
      'Trusted Devices 1-Tap Re-Sync without re-scanning QR codes + 100 MB fast sync.',
    ],
  },
  {
    version: '1.4.1',
    bullets: [
      'Anti-Slop desktop UI cleanup, embedded Windows PE metadata, and Portable ZIP release.',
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
              {WINDOWS_V170_GUIDES.map((guide, idx) => (
                <article
                  key={guide.title}
                  className={`rounded-xl border border-white/[0.08] bg-black/30 p-4 flex flex-col gap-3 ${
                    idx === WINDOWS_V170_GUIDES.length - 1 && WINDOWS_V170_GUIDES.length % 2 === 1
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
            <Lock size={12} className="text-[var(--mv-primary)]" />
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
