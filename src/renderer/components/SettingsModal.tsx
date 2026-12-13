import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  KeyRound,
  Keyboard,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  IntegrityAuditReport,
  ProcessMemoryTelemetry,
  ThemeConfig,
  VaultItem,
  VaultRole,
  VaultSettings,
  VaultTransaction,
} from '../../shared/types';
import {
  MV_CURRENT_VERSION,
  MV_GITHUB_REPO,
  type GitHubUpdateCheckResult,
  type MvUpdateProgressEvent,
} from '../../shared/updater';
import { BUILTIN_THEMES } from '../registries/themeRegistry';
import { formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

export type SettingsTabId = 'appearance' | 'privacy' | 'vault' | 'transfers' | 'shortcuts';

interface SettingsModalProps {
  initialTab?: SettingsTabId;
  vaultPath: string;
  role: VaultRole;
  hasDuressSlot: boolean;
  settings: VaultSettings;
  customThemes: ThemeConfig[];
  transactions: VaultTransaction[];
  items: VaultItem[];
  onUpdateSettings: (partial: Partial<VaultSettings>) => void;
  onSaveCustomTheme: (theme: ThemeConfig) => void;
  onDeleteCustomTheme: (themeId: string) => void;
  onDuressConfigured: () => void;
  onReturnTransaction: (transactionId: string, removeFromVault: boolean) => Promise<void>;
  onClose: () => void;
}

const ToggleRow: React.FC<{
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ title, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
    <div>
      <div className="text-sm font-medium text-white">{title}</div>
      {description && <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">{description}</div>}
    </div>
    <button
      type="button"
      className="mv-switch"
      data-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="mv-switch-thumb" />
    </button>
  </div>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = 'appearance',
  vaultPath,
  role,
  hasDuressSlot,
  settings,
  customThemes,
  transactions,
  items,
  onUpdateSettings,
  onDuressConfigured,
  onReturnTransaction,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [memStats, setMemStats] = useState<ProcessMemoryTelemetry | null>(null);
  const [auditReport, setAuditReport] = useState<IntegrityAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<GitHubUpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [busyTxId, setBusyTxId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<MvUpdateProgressEvent | null>(null);

  useEffect(() => {
    const off = window.mvApi.onUpdateProgress((ev) => {
      setUpdateProgress(ev);
    });
    return () => off();
  }, []);

  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [newPwd2, setNewPwd2] = useState('');
  const [verifyMaster, setVerifyMaster] = useState('');
  const [newDuress, setNewDuress] = useState('');
  const [recMaster, setRecMaster] = useState('');
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [generatingRecovery, setGeneratingRecovery] = useState(false);
  const [quickPinState, setQuickPinState] = useState<{
    available: boolean;
    enabled: boolean;
  }>({ available: false, enabled: false });
  const [quickPinMaster, setQuickPinMaster] = useState('');
  const [quickPinValue, setQuickPinValue] = useState('');
  const [quickPinOpen, setQuickPinOpen] = useState(false);

  useEffect(() => {
    window.mvApi.getMemoryTelemetry().then(setMemStats).catch(() => {});
    if (vaultPath) {
      window.mvApi
        .quickUnlockStatus(vaultPath)
        .then((s) => setQuickPinState({ available: s.available, enabled: s.enabled }))
        .catch(() => {});
    }
  }, [vaultPath]);

  const allThemes = BUILTIN_THEMES;
  const existingItemIds = new Set(items.filter((i) => !i.deletedAt).map((i) => i.id));

  const runAudit = async () => {
    setAuditing(true);
    setNotice(null);
    try {
      const report = await window.mvApi.runIntegrityAudit();
      setAuditReport(report);
      retroSfx.success();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Verification failed' });
    } finally {
      setAuditing(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (newPwd !== newPwd2) {
      setNotice({ type: 'err', text: 'New passwords do not match.' });
      return;
    }
    try {
      await window.mvApi.changePassword(curPwd, newPwd);
      setCurPwd('');
      setNewPwd('');
      setNewPwd2('');
      retroSfx.success();
      setNotice({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      retroSfx.error();
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const handleSetDuress = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await window.mvApi.configureDuressPassword(verifyMaster, newDuress);
      setVerifyMaster('');
      setNewDuress('');
      onDuressConfigured();
      retroSfx.success();
      setNotice({ type: 'ok', text: 'Decoy password saved.' });
    } catch (err) {
      retroSfx.error();
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Setup failed' });
    }
  };

  const handleExportBackup = async () => {
    setNotice(null);
    try {
      const res = await window.mvApi.exportEncryptedBackup();
      if (res) {
        retroSfx.success();
        setNotice({
          type: 'ok',
          text: `Backup saved (${res.blobCount} files, ${formatBytes(res.bytes)})`,
        });
      }
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Backup failed' });
    }
  };

  const navItems: Array<{ id: SettingsTabId; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
    { id: 'privacy', label: 'Privacy & Lock', icon: <ShieldCheck size={15} /> },
    { id: 'vault', label: 'Vault & Keys', icon: <KeyRound size={15} /> },
    { id: 'transfers', label: 'Transfers', icon: <ArrowLeftRight size={15} />, count: transactions.length },
    { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard size={15} /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="mv-glass w-full max-w-4xl h-[82vh] flex overflow-hidden mv-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation */}
        <aside className="w-56 shrink-0 border-r border-[var(--mv-border)] bg-black/25 p-3.5 flex flex-col justify-between">
          <div className="space-y-1">
            <div className="px-3 py-2 mb-1 mv-font-display text-sm font-bold text-white">
              Settings
            </div>
            {navItems.map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  retroSfx.click();
                  setTab(n.id);
                  setNotice(null);
                }}
                className={`w-full px-3 py-2 rounded-lg text-left text-[13px] font-medium flex items-center justify-between transition-all ${
                  tab === n.id
                    ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-[var(--mv-primary-bright)]'
                    : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {n.icon}
                  {n.label}
                </span>
                {typeof n.count === 'number' && n.count > 0 && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-white/10">{n.count}</span>
                )}
              </button>
            ))}
          </div>

          <div className="px-3 pt-3 border-t border-[var(--mv-border)] text-[11px] text-[var(--mv-text-muted)] space-y-1.5">
            <div className="font-medium text-white/80">MV Vault v{MV_CURRENT_VERSION}</div>
            {memStats && (
              <div className="font-mono text-[10.5px] tabular-nums space-y-0.5">
                <div>Heap: {memStats.heapUsedMb} MB · RSS: {memStats.rssMb} MB</div>
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                const updated = await window.mvApi.trimMemory();
                setMemStats(updated);
                retroSfx.click();
                setNotice({
                  type: 'ok',
                  text: `RAM trimmed — Heap ${updated.heapUsedMb} MB · RSS ${updated.rssMb} MB`,
                });
              }}
              className="text-[11px] font-medium text-[var(--mv-primary)] hover:underline"
            >
              Optimize RAM Now
            </button>
          </div>
        </aside>

        {/* Right Content */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--mv-border)] flex items-center justify-between shrink-0">
            <h2 className="mv-font-display text-base font-bold text-white m-0">
              {navItems.find((n) => n.id === tab)?.label}
            </h2>
            <button className="mv-btn mv-btn-ghost p-1.5" onClick={onClose}>
              <X size={16} />
            </button>
          </div>

          {notice && (
            <div
              className={`mx-6 mt-4 px-4 py-2.5 rounded-lg border text-xs ${
                notice.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          <div className="flex-1 overflow-auto p-6 space-y-6">
            {/* APPEARANCE */}
            {tab === 'appearance' && (
              <>
                <section className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">Curated Studio Themes</div>
                      <div className="text-xs text-[var(--mv-text-muted)]">
                        5 calibrated obsidian palettes tuned for long-session readability.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    {allThemes.map((t) => {
                      const active = settings.activeThemeId === t.id;
                      return (
                        <button
                          type="button"
                          key={t.id}
                          onClick={() => {
                            retroSfx.click();
                            onUpdateSettings({ activeThemeId: t.id });
                          }}
                          className={`text-left p-3 rounded-xl border cursor-pointer transition-all ${
                            active
                              ? 'border-[var(--mv-primary)] ring-1 ring-[var(--mv-primary)]/40'
                              : 'border-white/[0.08] hover:border-white/25'
                          }`}
                          style={{ backgroundColor: t.bgElevated }}
                        >
                          <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-3.5 h-3.5 rounded-full"
                                style={{ background: t.primary }}
                              />
                              <span
                                className="w-3.5 h-3.5 rounded-full opacity-80"
                                style={{ background: t.accent }}
                              />
                            </div>
                            {active && <CheckCircle2 size={13} style={{ color: t.primary }} />}
                          </div>
                          <div className="text-xs font-semibold text-white truncate">{t.name}</div>
                          <div className="text-[10.5px] text-[var(--mv-text-muted)] capitalize mt-0.5">
                            {t.glyphSet}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-4">
                  <div className="text-sm font-semibold text-white">Matrix Motion &amp; Glow</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                    <label className="flex flex-col gap-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[var(--mv-text-muted)]">Rain &amp; Glow</span>
                        <span className="font-mono">{settings.fxIntensity}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        className="mv-slider"
                        value={settings.fxIntensity}
                        onChange={(e) => onUpdateSettings({ fxIntensity: Number(e.target.value) })}
                      />
                    </label>
                    <label className="flex flex-col gap-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[var(--mv-text-muted)]">Rain Speed</span>
                        <span className="font-mono">{settings.rainSpeed}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        className="mv-slider"
                        value={settings.rainSpeed}
                        onChange={(e) => onUpdateSettings({ rainSpeed: Number(e.target.value) })}
                      />
                    </label>
                    <label className="flex flex-col gap-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[var(--mv-text-muted)]">Rain Density</span>
                        <span className="font-mono">{settings.rainDensity}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        className="mv-slider"
                        value={settings.rainDensity}
                        onChange={(e) => onUpdateSettings({ rainDensity: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                </section>

                <section className="rounded-xl border border-[var(--mv-border)] bg-black/25 px-4 py-2 divide-y divide-[var(--mv-border)]">
                  <ToggleRow
                    title="Subtle CRT Scanlines"
                    description="Adds a very faint Matrix monitor texture over the app."
                    checked={settings.scanlinesEnabled}
                    onChange={(v) => onUpdateSettings({ scanlinesEnabled: v })}
                  />
                  <ToggleRow
                    title="Modern Sans Reading Font"
                    description="Use crisp Inter for notes and documents (turn off for monospace)."
                    checked={settings.readableBodyFont}
                    onChange={(v) => onUpdateSettings({ readableBodyFont: v })}
                  />
                  <ToggleRow
                    title="Tactile Studio Audio"
                    description="Soft, filtered acoustic feedback for clicks, unlocks, and saved items."
                    checked={settings.soundEnabled}
                    onChange={(v) => {
                      retroSfx.enabled = v;
                      onUpdateSettings({ soundEnabled: v });
                      if (v) retroSfx.success();
                    }}
                  />
                </section>
              </>
            )}

            {/* PRIVACY & LOCK */}
            {tab === 'privacy' && (
              <div className="space-y-5">
                <section className="rounded-xl border border-[var(--mv-border)] bg-black/25 px-4 py-2 divide-y divide-[var(--mv-border)]">
                  <ToggleRow
                    title="Anti-Screenshot & AI Screen Shield"
                    description="Screen recorders, screenshots, and AI vision tools capture only a solid black box."
                    checked={settings.screenShieldEnabled}
                    onChange={(next) => {
                      window.mvApi.setScreenShield(next);
                      onUpdateSettings({ screenShieldEnabled: next });
                    }}
                  />
                  <ToggleRow
                    title="Auto-Lock on Sleep or Win+L"
                    description="Clears keys from RAM automatically when Windows locks or sleeps."
                    checked={settings.lockOnSleepEnabled}
                    onChange={(next) => {
                      window.mvApi.setSleepAutoLock(next);
                      onUpdateSettings({ lockOnSleepEnabled: next });
                    }}
                  />
                </section>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-[var(--mv-border)] bg-black/25 p-4">
                  <label className="flex flex-col gap-1.5 text-xs">
                    <span className="font-medium text-white">Idle Auto-Lock</span>
                    <select
                      className="mv-input"
                      value={settings.autoLockMinutes}
                      onChange={(e) =>
                        onUpdateSettings({ autoLockMinutes: Number(e.target.value) })
                      }
                    >
                      <option value={1}>After 1 minute</option>
                      <option value={5}>After 5 minutes</option>
                      <option value={15}>After 15 minutes</option>
                      <option value={30}>After 30 minutes</option>
                      <option value={0}>Never</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs">
                    <span className="font-medium text-white">Auto-Clear Copied Passwords</span>
                    <select
                      className="mv-input"
                      value={settings.clipboardClearSeconds}
                      onChange={(e) =>
                        onUpdateSettings({ clipboardClearSeconds: Number(e.target.value) })
                      }
                    >
                      <option value={10}>After 10 seconds</option>
                      <option value={20}>After 20 seconds</option>
                      <option value={45}>After 45 seconds</option>
                      <option value={90}>After 90 seconds</option>
                    </select>
                  </label>
                </div>

                <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-white flex items-center gap-2">
                        Windows Quick-Unlock PIN
                        {quickPinState.enabled && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-[var(--mv-primary-bright)]">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                        Unlock this vault in 0.2s with a 4–8 digit PIN sealed to your Windows account (DPAPI). Auto-wipes after 5 wrong tries.
                      </div>
                    </div>
                    {quickPinState.available &&
                      (quickPinState.enabled ? (
                        <button
                          type="button"
                          className="mv-btn shrink-0"
                          onClick={async () => {
                            await window.mvApi.disableQuickUnlock(vaultPath);
                            setQuickPinState((s) => ({ ...s, enabled: false }));
                            setQuickPinOpen(false);
                            setNotice({ type: 'ok', text: 'Quick-Unlock PIN removed.' });
                          }}
                        >
                          Disable PIN
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="mv-btn mv-btn-primary shrink-0"
                          onClick={() => setQuickPinOpen((v) => !v)}
                        >
                          {quickPinOpen ? 'Cancel' : 'Set Quick PIN'}
                        </button>
                      ))}
                  </div>
                  {quickPinOpen && !quickPinState.enabled && (
                    <form
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--mv-border)]"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setNotice(null);
                        try {
                          await window.mvApi.enableQuickUnlock({
                            vaultPath,
                            masterPassword: quickPinMaster,
                            pin: quickPinValue,
                          });
                          setQuickPinState((s) => ({ ...s, enabled: true }));
                          setQuickPinMaster('');
                          setQuickPinValue('');
                          setQuickPinOpen(false);
                          retroSfx.success();
                          setNotice({ type: 'ok', text: 'Windows Quick-Unlock PIN enabled.' });
                        } catch (err) {
                          retroSfx.error();
                          setNotice({
                            type: 'err',
                            text: err instanceof Error ? err.message : 'Could not set Quick PIN',
                          });
                        }
                      }}
                    >
                      <input
                        type="password"
                        className="mv-input text-xs"
                        placeholder="Master password"
                        value={quickPinMaster}
                        onChange={(e) => setQuickPinMaster(e.target.value)}
                        required
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        className="mv-input text-xs font-mono tracking-widest"
                        placeholder="4–8 digit PIN"
                        value={quickPinValue}
                        onChange={(e) =>
                          setQuickPinValue(e.target.value.replace(/\D/g, '').slice(0, 8))
                        }
                        required
                      />
                      <button
                        type="submit"
                        disabled={!quickPinMaster || quickPinValue.length < 4}
                        className="mv-btn mv-btn-primary text-xs"
                      >
                        Save PIN
                      </button>
                    </form>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">Stealth System Tray</div>
                    <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                      Press <strong>Ctrl+Shift+H</strong> anytime to lock and hide MV silently.
                    </div>
                  </div>
                  <button className="mv-btn" onClick={() => window.mvApi.hideToTray()}>
                    <EyeOff size={14} /> Hide to Tray
                  </button>
                </div>

                {/* OPEN-SOURCE GITHUB RELEASES UPDATER */}
                <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Updates &amp; Open Source (v{MV_CURRENT_VERSION})
                      </div>
                      <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                        Zero silent phone-home. Checks{' '}
                        <button
                          type="button"
                          className="text-[var(--mv-primary)] hover:underline font-mono"
                          onClick={() =>
                            window.mvApi.openExternalUrl(`https://github.com/${MV_GITHUB_REPO}`)
                          }
                        >
                          github.com/{MV_GITHUB_REPO}
                        </button>{' '}
                        only when requested.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                      disabled={checkingUpdates}
                      onClick={async () => {
                        setCheckingUpdates(true);
                        setNotice(null);
                        try {
                          const res = await window.mvApi.checkForUpdates();
                          setUpdateCheck(res);
                          retroSfx.success();
                        } catch (err) {
                          retroSfx.error();
                          setNotice({
                            type: 'err',
                            text: err instanceof Error ? err.message : 'Update check failed',
                          });
                        } finally {
                          setCheckingUpdates(false);
                        }
                      }}
                    >
                      <RefreshCw size={13} className={checkingUpdates ? 'animate-spin' : ''} />
                      {checkingUpdates ? 'Checking...' : 'Check for Updates'}
                    </button>
                  </div>

                  <div className="border-t border-[var(--mv-border)] pt-2">
                    <ToggleRow
                      title="Opt-in: Check GitHub Releases on Unlock"
                      description="Off by default for maximum offline privacy. Only reads the public release tag."
                      checked={Boolean(settings.autoCheckUpdates)}
                      onChange={(next) => onUpdateSettings({ autoCheckUpdates: next })}
                    />
                  </div>

                  {updateCheck && (
                    <div className="rounded-lg border border-[var(--mv-border)] bg-black/40 p-3 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={
                            updateCheck.updateAvailable
                              ? 'text-emerald-300 font-semibold'
                              : 'text-white font-medium'
                          }
                        >
                          {updateCheck.updateAvailable
                            ? `Update available: v${updateCheck.latestVersion}`
                            : `You are up to date (v${updateCheck.currentVersion})`}
                        </span>
                        <button
                          type="button"
                          className="mv-btn py-1 px-2 text-[11px]"
                          onClick={() => window.mvApi.openExternalUrl(updateCheck.releaseUrl)}
                        >
                          <ExternalLink size={11} /> Release Page
                        </button>
                      </div>
                      {updateCheck.updateAvailable &&
                        updateCheck.windowsDeltaMode !== 'full' &&
                        updateCheck.windowsDeltaSize && (
                          <div className="px-2.5 py-1.5 rounded-md bg-emerald-500/12 border border-emerald-400/35 text-emerald-200 font-mono text-[11px]">
                            Smart Delta ({updateCheck.windowsDeltaMode}):{' '}
                            <strong>{formatBytes(updateCheck.windowsDeltaSize)}</strong>
                            {updateCheck.windowsSavedPercent != null && updateCheck.windowsFullSize
                              ? ` · saves ${updateCheck.windowsSavedPercent}% vs ${formatBytes(updateCheck.windowsFullSize)}`
                              : ''}
                          </div>
                        )}
                      {updateCheck.windowsSha256 && (
                        <div className="font-mono text-[10px] text-[var(--mv-text-muted)] break-all">
                          SHA-256: {updateCheck.windowsSha256}
                        </div>
                      )}
                      {updateProgress && installingUpdate && (
                        <div className="space-y-1">
                          <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[var(--mv-primary)] transition-all duration-200"
                              style={{ width: `${Math.min(100, Math.max(4, updateProgress.percent))}%` }}
                            />
                          </div>
                          <div className="text-[11px] font-mono text-emerald-300">
                            {updateProgress.message}
                          </div>
                        </div>
                      )}
                      {updateCheck.updateAvailable &&
                        (updateCheck.windowsDeltaUrl || updateCheck.windowsAssetUrl) && (
                          <button
                            type="button"
                            className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                            disabled={installingUpdate}
                            onClick={async () => {
                              setInstallingUpdate(true);
                              setNotice(null);
                              try {
                                const res = await window.mvApi.installUpdate(updateCheck);
                                retroSfx.success();
                                setNotice({ type: 'ok', text: res.message });
                              } catch (err) {
                                retroSfx.error();
                                setNotice({
                                  type: 'err',
                                  text: err instanceof Error ? err.message : 'Smart update failed',
                                });
                              } finally {
                                setInstallingUpdate(false);
                              }
                            }}
                          >
                            <Download size={13} />{' '}
                            {installingUpdate
                              ? 'Updating...'
                              : updateCheck.windowsDeltaMode !== 'full' && updateCheck.windowsDeltaSize
                                ? `Install Smart Update (${formatBytes(updateCheck.windowsDeltaSize)})`
                                : `Install Full Update${updateCheck.windowsFullSize ? ` (${formatBytes(updateCheck.windowsFullSize)})` : ''}`}
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* VAULT & KEYS */}
            {tab === 'vault' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">Integrity Check</span>
                    <button
                      className="mv-btn mv-btn-primary"
                      onClick={runAudit}
                      disabled={auditing}
                    >
                      <CheckCircle2 size={14} />
                      {auditing ? 'Checking...' : 'Verify All Files'}
                    </button>
                  </div>
                  <div className="text-xs text-[var(--mv-text-muted)] break-all font-mono">
                    {vaultPath}
                  </div>
                  {auditReport && (
                    <div className="pt-3 mt-2 border-t border-[var(--mv-border)] space-y-1.5 text-xs">
                      <div className="flex gap-4">
                        <span className="text-emerald-400 font-medium">
                          {auditReport.verifiedBlobs} / {auditReport.totalReferencedBlobs} files verified
                        </span>
                        <span className="text-[var(--mv-text-muted)]">
                          Corrupted: {auditReport.corruptedBlobs.length + auditReport.missingBlobs.length}
                        </span>
                      </div>
                      {auditReport.passwordFindings.length > 0 && (
                        <div className="text-amber-300">
                          Weak passwords: {auditReport.passwordFindings.map((f) => f.title).join(', ')}
                        </div>
                      )}
                      {auditReport.reusedPasswordGroups.length > 0 && (
                        <div className="text-rose-300">
                          Reused passwords found in {auditReport.reusedPasswordGroups.length} group(s).
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-white">Encrypted Backup</div>
                    <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                      Save a single encrypted <code>.mvbackup</code> archive for USB or Android sync.
                    </div>
                  </div>
                  <button className="mv-btn" onClick={handleExportBackup}>
                    <Download size={14} /> Export Backup
                  </button>
                </div>

                <form
                  onSubmit={handleChangePassword}
                  className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-3"
                >
                  <div className="text-sm font-semibold text-white">Change Master Password</div>
                  <input
                    type="password"
                    className="mv-input w-full"
                    placeholder="Current password"
                    value={curPwd}
                    onChange={(e) => setCurPwd(e.target.value)}
                    required
                  />
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="password"
                      className="mv-input"
                      placeholder="New password"
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      required
                    />
                    <input
                      type="password"
                      className="mv-input"
                      placeholder="Confirm new password"
                      value={newPwd2}
                      onChange={(e) => setNewPwd2(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="mv-btn">
                    Update Password
                  </button>
                </form>

                {role === 'primary' && (
                  <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">
                          Emergency Recovery Key
                        </div>
                        <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                          Creates a 32-character offline recovery code that unlocks your vault if
                          you ever forget your master password. Print or store it safely offline.
                        </div>
                      </div>
                    </div>
                    {!generatedRecoveryKey ? (
                      <form
                        className="flex flex-col sm:flex-row gap-2.5"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setNotice(null);
                          setGeneratingRecovery(true);
                          try {
                            const res = await window.mvApi.generateRecoveryKey(recMaster);
                            setGeneratedRecoveryKey(res.recoveryKey);
                            setRecMaster('');
                            retroSfx.success();
                            setNotice({
                              type: 'ok',
                              text: 'Emergency Recovery Key generated — copy or print it now (shown only once).',
                            });
                          } catch (err) {
                            retroSfx.error();
                            setNotice({
                              type: 'err',
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Recovery key generation failed',
                            });
                          } finally {
                            setGeneratingRecovery(false);
                          }
                        }}
                      >
                        <input
                          type="password"
                          className="mv-input flex-1"
                          placeholder="Confirm Master Password"
                          value={recMaster}
                          onChange={(e) => setRecMaster(e.target.value)}
                          required
                        />
                        <button
                          type="submit"
                          disabled={generatingRecovery || !recMaster}
                          className="mv-btn mv-btn-primary shrink-0"
                        >
                          <KeyRound size={14} />
                          {generatingRecovery ? 'Generating...' : 'Generate Recovery Key'}
                        </button>
                      </form>
                    ) : (
                      <div className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-3.5 space-y-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                          Shown Once — Save Offline Immediately
                        </div>
                        <div className="font-mono text-sm tracking-wider text-white bg-black/60 border border-white/10 rounded-lg px-3 py-2.5 select-all break-all">
                          {generatedRecoveryKey}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                            onClick={() => {
                              window.mvApi.copySecret(generatedRecoveryKey, 60);
                              retroSfx.clipSnap();
                              setNotice({
                                type: 'ok',
                                text: 'Recovery Key copied (auto-clears clipboard in 60s).',
                              });
                            }}
                          >
                            <Copy size={13} /> Copy Key
                          </button>
                          <button
                            type="button"
                            className="mv-btn py-1.5 px-3 text-xs"
                            onClick={() => {
                              const w = window.open('', '_blank', 'width=640,height=420');
                              if (w) {
                                w.document.write(
                                  `<html><head><title>MV Vault Emergency Recovery Key</title><style>body{font-family:monospace;padding:36px;background:#fff;color:#111}h1{font-size:20px;margin-bottom:8px}p{font-size:13px;color:#444}.key{font-size:18px;font-weight:700;letter-spacing:2px;border:2px solid #111;padding:18px;margin:20px 0;background:#f6f6f6;word-break:break-all}</style></head><body><h1>MV — Matrix Vault Emergency Recovery Key</h1><p>Keep this printed sheet in a physically locked location. Enter this exact key in the Master Password field to recover full vault access.</p><div class="key">${generatedRecoveryKey}</div><p>Generated: ${new Date().toISOString()}</p></body></html>`
                                );
                                w.document.close();
                                w.print();
                              }
                            }}
                          >
                            <Printer size={13} /> Print Sheet
                          </button>
                          <button
                            type="button"
                            className="mv-btn mv-btn-ghost py-1.5 px-3 text-xs"
                            onClick={() => setGeneratedRecoveryKey(null)}
                          >
                            I Saved It — Hide
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {role === 'primary' && (
                  <form
                    onSubmit={handleSetDuress}
                    className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-white">Decoy Password</span>
                      <span className="text-xs text-[var(--mv-text-muted)]">
                        {hasDuressSlot ? 'Configured' : 'Not set'}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--mv-text-muted)]">
                      Unlocks a separate harmless vault if you are ever pressured to open MV.
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <input
                        type="password"
                        className="mv-input"
                        placeholder="Master password"
                        value={verifyMaster}
                        onChange={(e) => setVerifyMaster(e.target.value)}
                        required
                      />
                      <input
                        type="password"
                        className="mv-input"
                        placeholder="Decoy password"
                        value={newDuress}
                        onChange={(e) => setNewDuress(e.target.value)}
                        required
                      />
                    </div>
                    <button type="submit" className="mv-btn">
                      {hasDuressSlot ? 'Update Decoy Password' : 'Enable Decoy Password'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* TRANSFERS */}
            {tab === 'transfers' && (
              <div className="space-y-3">
                <p className="text-xs text-[var(--mv-text-muted)] m-0">
                  Every file or folder moved from your PC is recorded below so you can restore it to
                  its original Windows folder anytime.
                </p>

                {transactions.length === 0 ? (
                  <div className="py-12 text-center rounded-xl border border-dashed border-[var(--mv-border)] text-xs text-[var(--mv-text-muted)]">
                    No transfers logged yet.
                  </div>
                ) : (
                  transactions.map((tx) => {
                    const available = tx.itemIds.some((id) => existingItemIds.has(id));
                    const canReturn =
                      (tx.action === 'MOVE_IN' || tx.action === 'COPY_IN') && available;
                    const busy = busyTxId === tx.id;
                    return (
                      <div
                        key={tx.id}
                        className="p-4 rounded-xl border border-[var(--mv-border)] bg-black/25 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-sm text-white truncate">
                            {tx.title}{' '}
                            <span className="font-normal text-xs text-[var(--mv-text-muted)]">
                              ({tx.totalFiles} file{tx.totalFiles === 1 ? '' : 's'} ·{' '}
                              {formatBytes(tx.totalBytes)})
                            </span>
                          </div>
                          <span className="text-[11px] text-[var(--mv-text-muted)] shrink-0">
                            {new Date(tx.timestamp).toLocaleString()}
                          </span>
                        </div>
                        {tx.sourcePath && (
                          <div className="text-xs font-mono text-[var(--mv-text-muted)] break-all">
                            {tx.sourcePath}
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-xs text-[var(--mv-text-muted)]">
                            {tx.action.replace(/_/g, ' ')} {tx.verified ? '· Verified' : ''}
                          </span>
                          {canReturn && (
                            <div className="flex gap-2">
                              <button
                                className="mv-btn py-1 px-2.5 text-xs"
                                disabled={busy}
                                onClick={async () => {
                                  setBusyTxId(tx.id);
                                  try {
                                    await onReturnTransaction(tx.id, false);
                                  } finally {
                                    setBusyTxId(null);
                                  }
                                }}
                              >
                                <RotateCcw size={13} />
                                {busy ? 'Restoring...' : 'Return to PC'}
                              </button>
                              <button
                                className="mv-btn mv-btn-primary py-1 px-2.5 text-xs"
                                disabled={busy}
                                onClick={async () => {
                                  setBusyTxId(tx.id);
                                  try {
                                    await onReturnTransaction(tx.id, true);
                                  } finally {
                                    setBusyTxId(null);
                                  }
                                }}
                              >
                                Return &amp; Remove
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* SHORTCUTS */}
            {tab === 'shortcuts' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  ['Ctrl + Shift + Space', 'Global Quick-Copy Spotlight (Anywhere)'],
                  ['Ctrl + K', 'Quick Search & Commands'],
                  ['Ctrl + Shift + L', 'Instant Panic Lock'],
                  ['Ctrl + Shift + H', 'Hide to System Tray'],
                  ['Right-Click', 'Context Menu on Any Item or Folder'],
                  ['Ctrl + Click', 'Multi-Select Items'],
                  ['Drag → Folder', 'Move Item into Folder'],
                  ['← / → Arrows', 'Turn Book & Slide Pages'],
                  ['Ctrl + Wheel', 'Zoom Inside PDF Books'],
                ].map(([key, desc]) => (
                  <div
                    key={key}
                    className="p-3.5 rounded-xl border border-[var(--mv-border)] bg-black/25 flex items-center justify-between gap-3"
                  >
                    <span className="text-xs text-[var(--mv-text-muted)]">{desc}</span>
                    <kbd className="text-[11px] font-mono px-2 py-1 rounded-md border border-[var(--mv-border)] bg-black/60 text-white shrink-0">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
