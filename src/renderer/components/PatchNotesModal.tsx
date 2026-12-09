import React, { useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Cpu,
  Download,
  KeyRound,
  Lock,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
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

const QuickPinMockup: React.FC = () => (
  <div className="rounded-xl border border-white/[0.09] bg-[#060b09] p-3.5 space-y-2.5 select-none">
    <div className="flex items-center justify-between text-[11px]">
      <span className="inline-flex items-center gap-1.5 text-white font-semibold">
        <Lock size={12} className="text-[var(--mv-primary)]" />
        Quick-Unlock PIN
      </span>
      <span className="text-[10px] font-mono text-[var(--mv-primary-bright)] px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)]">
        DPAPI SEALED
      </span>
    </div>
    <div className="rounded-lg border border-[var(--mv-primary)]/45 bg-black/60 py-2 text-center font-mono text-sm tracking-[0.45em] text-white">
      ••••••
    </div>
    <div className="flex items-center justify-between text-[10px] text-[var(--mv-text-muted)]">
      <span>Bound to Windows account</span>
      <span className="text-[var(--mv-primary)] font-mono">0.2s unlock</span>
    </div>
  </div>
);

const GlobalShortcutMockup: React.FC = () => (
  <div className="rounded-xl border border-white/[0.09] bg-[#060b09] p-3.5 space-y-2.5 select-none">
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--mv-primary)]/45 bg-black/70 px-2.5 py-1.5">
      <div className="flex items-center gap-2 text-xs text-white">
        <Search size={12} className="text-[var(--mv-primary)]" />
        <span>github</span>
        <span className="w-px h-3.5 bg-[var(--mv-primary)] animate-pulse" />
      </div>
      <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/15 bg-white/5 text-[var(--mv-text-muted)]">
        Ctrl+Shift+Space
      </kbd>
    </div>
    <div className="flex items-center justify-between rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-[11px]">
      <span className="inline-flex items-center gap-1.5 text-white font-medium">
        <KeyRound size={11} className="text-amber-400" />
        GitHub · Personal
      </span>
      <span className="text-[10px] font-mono text-emerald-300">Enter to open</span>
    </div>
  </div>
);

const TrustedSyncMockup: React.FC = () => (
  <div className="rounded-xl border border-white/[0.09] bg-[#060b09] p-3.5 space-y-2.5 select-none">
    <div className="flex items-center justify-between text-[11px]">
      <span className="inline-flex items-center gap-1.5 text-white font-semibold">
        <ShieldCheck size={12} className="text-[var(--mv-primary)]" />
        Trusted Devices
      </span>
      <span className="text-[10px] text-[var(--mv-text-muted)]">No QR needed</span>
    </div>
    <div className="flex items-center gap-2">
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--mv-primary)]/50 bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] px-2.5 py-1.5 text-xs font-medium text-white">
        <Smartphone size={12} className="text-[var(--mv-primary)]" />
        Honor Phone
      </div>
      <div className="inline-flex items-center gap-1 text-[10.5px] font-mono text-emerald-300">
        <CheckCircle2 size={11} /> 1-Tap E2EE
      </div>
    </div>
  </div>
);

const IdlePerformanceMockup: React.FC = () => (
  <div className="rounded-xl border border-white/[0.09] bg-[#060b09] p-3.5 space-y-2 select-none">
    <div className="flex items-center justify-between text-[11px]">
      <span className="inline-flex items-center gap-1.5 text-white font-semibold">
        <Cpu size={12} className="text-sky-400" />
        Background Engine
      </span>
      <span className="text-[10px] font-mono text-emerald-300 tabular-nums">0.0% IDLE CPU</span>
    </div>
    <div className="grid grid-cols-2 gap-2 text-[10.5px] font-mono">
      <div className="rounded-lg bg-black/55 border border-white/[0.07] px-2.5 py-1.5">
        <div className="text-[var(--mv-text-muted)]">Window Unfocused</div>
        <div className="text-white font-semibold mt-0.5">Rain Paused</div>
      </div>
      <div className="rounded-lg bg-black/55 border border-white/[0.07] px-2.5 py-1.5">
        <div className="text-[var(--mv-text-muted)]">Max Sync File</div>
        <div className="text-[var(--mv-primary-bright)] font-semibold mt-0.5 tabular-nums">100 MB Fast</div>
      </div>
    </div>
  </div>
);

const UpdatesDeltaMockup: React.FC = () => (
  <div className="rounded-xl border border-white/[0.09] bg-[#060b09] p-3.5 space-y-2 select-none">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-white font-semibold">Updates</span>
      <span className="font-mono text-[10px] text-[var(--mv-primary-bright)] tabular-nums">
        v{MV_CURRENT_VERSION}
      </span>
    </div>
    <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-black/55 px-2.5 py-2">
      <div>
        <div className="text-[11px] font-semibold text-white">Smart Delta Patch</div>
        <div className="text-[10px] font-mono text-[var(--mv-text-muted)] tabular-nums">
          ~2.4 MB vs 87 MB full
        </div>
      </div>
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--mv-primary)] text-[#04120a] px-2 py-1 text-[10px] font-bold">
        <Download size={10} /> Update
      </span>
    </div>
  </div>
);

const WINDOWS_V150_GUIDES: PcFeatureGuide[] = [
  {
    title: 'Windows Quick-Unlock PIN',
    tag: 'WINDOWS ONLY',
    where: 'Settings > Privacy & Lock > Windows Quick-Unlock PIN',
    steps: [
      'Open Settings from the top bar and switch to Privacy & Lock.',
      'Click Set Quick PIN, confirm your Master Password once, and enter a 4–8 digit PIN.',
      'Next time MV locks, unlock in 0.2 seconds with your PIN. Auto-wipes after 5 wrong tries.',
    ],
    mockup: <QuickPinMockup />,
  },
  {
    title: 'Global Quick-Copy Spotlight',
    tag: 'SHORTCUT',
    where: 'Anywhere on Windows > Ctrl + Shift + Space',
    steps: [
      'While working in Chrome, VS Code, or any app, press Ctrl + Shift + Space.',
      'MV restores immediately and opens the Spotlight search bar.',
      'Type any site or item name to jump right to it and copy secrets in seconds.',
    ],
    mockup: <GlobalShortcutMockup />,
  },
  {
    title: 'Trusted Devices — 1-Tap Re-Sync',
    tag: 'SYNC',
    where: 'Sidebar > Sync > Trusted Devices',
    steps: [
      'Pair your phone or second PC once via QR code as usual.',
      'MV exchanges an encrypted 256-bit device key inside the AES-256-GCM tunnel.',
      'Next time, click your saved device chip in Sync to re-sync in 1 click without scanning QR.',
    ],
    mockup: <TrustedSyncMockup />,
  },
  {
    title: 'Zero-Idle Rain & 100 MB Smart Sync',
    tag: 'SPEED',
    where: 'Automatic in background & Device Sync',
    steps: [
      'Matrix rain now cancels its animation frame whenever MV is unfocused or minimized (0% idle CPU).',
      'Single-file sync limit increased 4x from 25 MB to 100 MB.',
      'Already-compressed videos, photos, and PDFs automatically skip wasted GZIP compression.',
    ],
    mockup: <IdlePerformanceMockup />,
  },
  {
    title: 'Visual Patch Notes & Smart Delta Updates',
    tag: 'UPDATES',
    where: 'Sidebar > Updates > What’s New',
    steps: [
      'After every Windows update, MV automatically shows what changed for desktop.',
      'Re-open this visual guide anytime from Sidebar > Updates > What’s New.',
      'Smart Delta updates download only the small changed bytes instead of the entire installer.',
    ],
    mockup: <UpdatesDeltaMockup />,
  },
];

const WINDOWS_PREVIOUS_NOTES: Array<{ version: string; bullets: string[] }> = [
  {
    version: '1.4.1',
    bullets: [
      'Anti-Slop desktop redesign: crisp editorial headers, zero box-in-box clutter, clean typography.',
      'Windows PE version metadata embedded in MV.exe & mv-bt-bridge.exe + Portable ZIP release.',
      'Removed antivirus-triggering firewall PowerShell call.',
    ],
  },
  {
    version: '1.4.0',
    bullets: [
      'Added dedicated Updates tab with Smart Delta updater.',
      'Added GZIP compression, Smart Diff inventory sync, 3-way direction controls, and MV1: Sync Codes for PC ↔ PC.',
      'Added live animated Give/Get transfer beam visualizer.',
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
        className="mv-glass mv-matrix-rim w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden mv-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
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
                  ? 'Updated successfully — here is how to find and use the new Windows features.'
                  : 'Visual walkthrough of desktop features and where to find them.'}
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-auto p-6 space-y-4">
          {tab === 'latest' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {WINDOWS_V150_GUIDES.map((guide, idx) => (
                <article
                  key={guide.title}
                  className={`rounded-xl border border-white/[0.08] bg-black/30 p-4 flex flex-col gap-3 ${
                    idx === WINDOWS_V150_GUIDES.length - 1 && WINDOWS_V150_GUIDES.length % 2 === 1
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

                  {/* In-App Miniature UI Mockup */}
                  {guide.mockup}

                  {/* Where to Find It */}
                  <div className="rounded-lg border border-[var(--mv-primary)]/25 bg-[color-mix(in_srgb,var(--mv-primary)_7%,transparent)] px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
                    <Compass size={12} className="text-[var(--mv-primary)] shrink-0" />
                    <span className="text-[var(--mv-text-muted)] font-semibold shrink-0">
                      WHERE:
                    </span>
                    <span className="text-white font-mono truncate">{guide.where}</span>
                  </div>

                  {/* How to Use It */}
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

        {/* Footer */}
        <footer className="px-6 py-3.5 border-t border-white/[0.08] bg-black/25 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[var(--mv-text-muted)]">
            Windows Desktop release notes · Android Mobile has its own separate mobile patch notes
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
