import React, { useState } from 'react';
import {
  ArrowDownLeft,
  Bell,
  CheckCircle2,
  Coins,
  Compass,
  Cpu,
  ExternalLink,
  KeyRound,
  Network,
  Sparkles,
  Volume2,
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

/** Realistic miniature MV Desktop window chrome wrapper for crisp semi-photo previews */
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

const MoneyDebtMockup: React.FC = () => (
  <MiniWindowFrame title="MV · Money & Debt" badge="SYNCED">
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
        <div className="rounded-lg bg-black/60 border border-white/[0.07] px-2 py-1.5">
          <div className="text-[var(--mv-text-muted)]">OWES ME</div>
          <div className="text-emerald-400 font-bold">+450 USD</div>
        </div>
        <div className="rounded-lg bg-black/60 border border-white/[0.07] px-2 py-1.5">
          <div className="text-[var(--mv-text-muted)]">I OWE</div>
          <div className="text-rose-400 font-bold">-120 USD</div>
        </div>
        <div className="rounded-lg bg-black/60 border border-white/[0.07] px-2 py-1.5">
          <div className="text-[var(--mv-text-muted)]">NET</div>
          <div className="text-white font-bold">+330 USD</div>
        </div>
      </div>
      <div className="flex items-center justify-between rounded-lg bg-[#0c1411] border border-white/[0.08] px-2.5 py-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-white font-medium">
          <ArrowDownLeft size={12} className="text-emerald-400" /> Omar · Laptop Split
        </span>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-emerald-400 font-semibold">+200 USD</span>
          <span className="px-1.5 py-0.5 rounded bg-[var(--mv-primary)] text-[#04120a] text-[9.5px] font-bold">
            Settled
          </span>
        </div>
      </div>
    </div>
  </MiniWindowFrame>
);

const LoginAssistMockup: React.FC = () => (
  <MiniWindowFrame title="Passwords · Instagram" badge="SAFE LOGIN">
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center">
            <KeyRound size={13} />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">Instagram</div>
            <div className="text-[10px] text-[var(--mv-text-muted)]">@alex.studio</div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--mv-primary)] text-[#04120a] text-[10px] font-bold">
          <ExternalLink size={10} /> Open &amp; Login
        </span>
      </div>
      <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.07] text-[10px]">
        <span className="px-2 py-0.5 rounded bg-white/[0.07] text-white">1. Copy User</span>
        <span className="px-2 py-0.5 rounded bg-[color-mix(in_srgb,var(--mv-primary)_20%,transparent)] text-[var(--mv-primary-bright)] font-semibold">
          2. Copy Password
        </span>
        <span className="px-2 py-0.5 rounded bg-white/[0.07] text-white">3. 2FA</span>
      </div>
    </div>
  </MiniWindowFrame>
);

const ReadableIntelMapMockup: React.FC = () => (
  <MiniWindowFrame title="Intel Map · Structured Graph" badge="READABLE">
    <div className="relative py-1">
      <div className="grid grid-cols-2 gap-3 items-center">
        <div className="rounded-lg border-l-[3px] border-l-amber-400 border border-white/[0.12] bg-[#0b1210] px-2.5 py-1.5">
          <div className="text-[11px] font-semibold text-white">GitHub</div>
          <div className="text-[9.5px] font-mono text-[var(--mv-text-muted)]">dev@mail.com</div>
        </div>
        <div className="rounded-lg border-l-[3px] border-l-emerald-400 border border-emerald-400/50 bg-[#0b1210] px-2.5 py-1.5">
          <div className="text-[11px] font-semibold text-white">Server Keys</div>
          <div className="text-[9.5px] font-mono text-emerald-300">NOTE · Linked</div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--mv-text-muted)]">
        <span className="inline-flex items-center gap-1 text-emerald-300">
          <Network size={11} /> Zero overlapping labels
        </span>
        <span>Filter by Folder or Type</span>
      </div>
    </div>
  </MiniWindowFrame>
);

const ThemesAudioRamMockup: React.FC = () => (
  <MiniWindowFrame title="Studio Craft · Low RAM" badge="OPTIMIZED">
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5">
        {[
          ['Obsidian', '#10e87a'],
          ['Cobalt', '#38bdf8'],
          ['Amber', '#f59e0b'],
          ['Crimson', '#f43f5e'],
          ['Mono', '#e4e4e7'],
        ].map(([name, col]) => (
          <div
            key={name}
            className="flex-1 rounded-md border border-white/[0.09] bg-black/60 px-1.5 py-1 text-center"
          >
            <span
              className="block w-2.5 h-2.5 rounded-full mx-auto mb-0.5"
              style={{ backgroundColor: col }}
            />
            <span className="text-[9px] text-[var(--mv-text-muted)]">{name}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
        <div className="rounded-md bg-black/55 border border-white/[0.07] px-2 py-1 flex items-center gap-1.5 text-white">
          <Volume2 size={11} className="text-[var(--mv-primary)]" /> Tactile Audio
        </div>
        <div className="rounded-md bg-black/55 border border-white/[0.07] px-2 py-1 flex items-center gap-1.5 text-emerald-300">
          <Cpu size={11} /> Capped V8 RAM
        </div>
      </div>
    </div>
  </MiniWindowFrame>
);

const AutoUpdateNotifMockup: React.FC = () => (
  <MiniWindowFrame title="Windows Update Notification" badge="AUTO-CHECK ON">
    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <Bell size={14} className="text-emerald-400 shrink-0" />
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-white truncate">
            MV Vault v{MV_CURRENT_VERSION} Ready
          </div>
          <div className="text-[10px] text-emerald-200/80 truncate">
            Smart Delta (~2.5 MB) · Click to open Updates
          </div>
        </div>
      </div>
      <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
    </div>
  </MiniWindowFrame>
);

const WINDOWS_V160_GUIDES: PcFeatureGuide[] = [
  {
    title: 'Encrypted Money & Debt Ledger',
    tag: 'NEW WORKSPACE',
    where: 'Sidebar > Vault > Money & Debt',
    steps: [
      'Open Money & Debt from the reorganized Vault sidebar.',
      'Enter who owes you or who you owe, type the amount, and press Add — done in 2 seconds.',
      'Use + Pay for partial repayments or Settled to close a debt. Syncs automatically with Android.',
    ],
    mockup: <MoneyDebtMockup />,
  },
  {
    title: 'Safe 1-Click Login Assist & Quick App Presets',
    tag: 'PASSWORDS',
    where: 'Sidebar > Passwords > Open & Login',
    steps: [
      'When adding a login, tap a quick preset (Instagram, Facebook, Gmail, GitHub, Discord) to pre-fill URLs.',
      'Only 3 fields appear upfront — extra fields (2FA, Recovery Codes) stay neatly tucked under More options.',
      'Click Open & Login to launch the real site safely, copy your username, and step through Password & 2FA.',
    ],
    mockup: <LoginAssistMockup />,
  },
  {
    title: 'Readable Structured Intel Map',
    tag: 'REDESIGNED',
    where: 'Sidebar > Vault > Intel Map',
    steps: [
      'Replaced crowded tiny dots with crisp high-contrast pill cards arranged cleanly by Folder or Type.',
      'Filter instantly by Passwords, Money, People, Notes, or Files.',
      'Click any card to dim unrelated items and clearly see its direct relationships.',
    ],
    mockup: <ReadableIntelMapMockup />,
  },
  {
    title: 'Curated Themes, Tactile Audio & Low-RAM Engine',
    tag: 'CRAFT & SPEED',
    where: 'Settings > Appearance · Automatic in Background',
    steps: [
      '5 calibrated OLED studio themes (Obsidian Matrix flagship, Midnight Cobalt, Carbon Amber, Crimson, Mono).',
      'Replaced 8-bit beeps with a warm, filtered studio audio engine + smooth section transitions.',
      'Capped V8 heap & automatic cache purges on lock/minimize dramatically lower backend RAM usage.',
    ],
    mockup: <ThemesAudioRamMockup />,
  },
  {
    title: 'Auto-Check Updates & Windows Notifications',
    tag: 'UPDATES',
    where: 'Sidebar > Updates > Notification Toggle',
    steps: [
      'Checking for updates on first open is now ON by default so you never miss a Smart Delta release.',
      'Control native Windows update notifications anytime from Sidebar > Updates.',
      'Clicking a Windows notification jumps straight to the Updates tab.',
    ],
    mockup: <AutoUpdateNotifMockup />,
  },
];

const WINDOWS_PREVIOUS_NOTES: Array<{ version: string; bullets: string[] }> = [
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
              {WINDOWS_V160_GUIDES.map((guide, idx) => (
                <article
                  key={guide.title}
                  className={`rounded-xl border border-white/[0.08] bg-black/30 p-4 flex flex-col gap-3 ${
                    idx === WINDOWS_V160_GUIDES.length - 1 && WINDOWS_V160_GUIDES.length % 2 === 1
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
            <Coins size={12} className="text-[var(--mv-primary)]" />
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
