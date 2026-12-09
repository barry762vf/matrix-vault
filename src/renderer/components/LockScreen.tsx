import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  FolderOpen,
  HardDriveDownload,
  Lock,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import type { KnownVaultEntry, ThemeConfig, UnlockResult } from '../../shared/types';
import { BUILTIN_THEMES } from '../registries/themeRegistry';
import { scorePasswordStrength } from '../../shared/totp';
import { retroSfx } from '../audio/retroSfx';
import { BrandLogo } from './Icons';
import { WindowControls } from './WindowControls';

interface LockScreenProps {
  theme: ThemeConfig;
  lockReason: string | null;
  onPreviewTheme: (themeId: string) => void;
  onUnlocked: (res: UnlockResult & { streamToken: string }) => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({
  theme,
  lockReason,
  onPreviewTheme,
  onUnlocked,
}) => {
  const [mode, setMode] = useState<'unlock' | 'create'>('unlock');
  const [knownVaults, setKnownVaults] = useState<KnownVaultEntry[]>([]);
  const [selectedVaultPath, setSelectedVaultPath] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [quickPinEnabled, setQuickPinEnabled] = useState(false);
  const [useQuickPin, setUseQuickPin] = useState(false);
  const [quickPin, setQuickPin] = useState('');

  const [newVaultName, setNewVaultName] = useState('Personal Vault');
  const [newVaultParentDir, setNewVaultParentDir] = useState('');
  const [masterPwd, setMasterPwd] = useState('');
  const [masterPwdConfirm, setMasterPwdConfirm] = useState('');
  const [enableDuress, setEnableDuress] = useState(false);
  const [duressPwd, setDuressPwd] = useState('');

  const [busy, setBusy] = useState(false);
  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadVaults = async () => {
    const [list, defaultDir] = await Promise.all([
      window.mvApi.listVaults(),
      window.mvApi.getDefaultVaultsDir(),
    ]);
    setKnownVaults(list);
    setNewVaultParentDir((prev) => prev || defaultDir);
    if (list.length > 0) {
      setSelectedVaultPath((prev) => prev || list[0].path);
      setMode('unlock');
    } else {
      setMode('create');
    }
  };

  useEffect(() => {
    loadVaults().catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedVaultPath) {
      setQuickPinEnabled(false);
      setUseQuickPin(false);
      return;
    }
    window.mvApi
      .quickUnlockStatus(selectedVaultPath)
      .then((st) => {
        setQuickPinEnabled(st.available && st.enabled);
        setUseQuickPin(st.available && st.enabled);
        setQuickPin('');
      })
      .catch(() => {
        setQuickPinEnabled(false);
        setUseQuickPin(false);
      });
  }, [selectedVaultPath]);

  const runUnlockFlow = async (
    label: string,
    action: () => Promise<UnlockResult & { streamToken: string }>
  ) => {
    setBusy(true);
    setError(null);
    setStatusStep(label);

    try {
      const res = await action();
      setStatusStep('Decrypting workspace...');
      retroSfx.unlock();
      await new Promise((r) => setTimeout(r, 140));
      setPassword('');
      setQuickPin('');
      setMasterPwd('');
      setMasterPwdConfirm('');
      setDuressPwd('');
      onUnlocked(res);
    } catch (err) {
      setStatusStep(null);
      retroSfx.error();
      setError(err instanceof Error ? err.message : 'Unable to unlock vault');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVaultPath) {
      setError('Select a vault folder to unlock.');
      return;
    }
    if (useQuickPin && quickPinEnabled) {
      await runUnlockFlow('Verifying Windows Quick PIN...', async () => {
        try {
          return await window.mvApi.unlockVaultWithPin({
            vaultDir: selectedVaultPath,
            pin: quickPin,
          });
        } catch (err) {
          const st = await window.mvApi.quickUnlockStatus(selectedVaultPath).catch(() => null);
          if (st && !st.enabled) {
            setQuickPinEnabled(false);
            setUseQuickPin(false);
          }
          setQuickPin('');
          throw err;
        }
      });
      return;
    }
    await runUnlockFlow('Verifying master key...', () =>
      window.mvApi.unlockVault({ vaultDir: selectedVaultPath, password })
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (masterPwd.length < 4) {
      setError('Use at least 4 characters for your master password.');
      return;
    }
    if (masterPwd !== masterPwdConfirm) {
      setError('Passwords do not match.');
      return;
    }
    if (enableDuress && (duressPwd.length < 4 || duressPwd === masterPwd)) {
      setError('Decoy password must be at least 4 characters and different.');
      return;
    }

    const safeFolder = `${newVaultName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'mv_vault'}.mvault`;
    const sep = newVaultParentDir.includes('\\') ? '\\' : '/';
    const vaultDir = `${newVaultParentDir.replace(/[\\/]+$/, '')}${sep}${safeFolder}`;

    await runUnlockFlow('Creating encrypted vault...', () =>
      window.mvApi.createVault({
        vaultDir,
        vaultName: newVaultName.trim() || 'Personal Vault',
        masterPassword: masterPwd,
        duressPassword: enableDuress ? duressPwd : undefined,
      })
    );
  };

  const masterStrength = scorePasswordStrength(masterPwd);

  return (
    <div className="relative z-10 h-full w-full flex flex-col">
      {/* Frameless Top Drag Bar */}
      <div className="mv-drag h-10 flex items-center justify-between pl-4 shrink-0">
        <div className="flex items-center gap-2 text-xs text-[var(--mv-text-muted)]">
          <Lock size={13} className="text-[var(--mv-primary)]" />
          <span className="mv-font-matrix text-[10px] tracking-widest opacity-80">MV VAULT</span>
        </div>
        <WindowControls />
      </div>

      {/* Centered Obsidian Lock Gateway */}
      <div className="flex-1 flex items-center justify-center p-6 overflow-auto">
        <div className="relative mv-glass mv-matrix-rim w-full max-w-[420px] p-7 space-y-6 mv-fade-in">
          {/* Emblem & Title */}
          <div className="flex flex-col items-center text-center space-y-2.5">
            <BrandLogo size={58} className="rounded-2xl border border-white/10" />
            <div>
              <h1 className="mv-font-display text-xl font-bold text-white m-0 tracking-tight">
                MV Vault
              </h1>
              <p className="text-xs text-[var(--mv-text-muted)] mt-0.5 mb-0">
                Local encrypted vault
              </p>
            </div>
          </div>

          {lockReason && lockReason !== 'manual' && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
              <ShieldCheck size={15} className="shrink-0" />
              <span>
                {lockReason === 'panic'
                  ? 'Panic lock triggered — RAM keys & clipboard cleared.'
                  : lockReason === 'sleep'
                    ? 'Locked automatically when your PC went to sleep.'
                    : lockReason === 'stealth'
                      ? 'Restored from stealth mode — enter your key to continue.'
                      : 'Locked automatically after inactivity.'}
              </span>
            </div>
          )}

          {/* Segmented Mode Control */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/45 border border-[var(--mv-border)]">
            <button
              type="button"
              onClick={() => {
                retroSfx.click();
                setMode('unlock');
                setError(null);
              }}
              className={`py-1.5 rounded-lg text-xs font-medium transition-all ${
                mode === 'unlock'
                  ? 'bg-[var(--mv-bg-elevated)] text-white shadow-sm ring-1 ring-white/10'
                  : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              Unlock
            </button>
            <button
              type="button"
              onClick={() => {
                retroSfx.click();
                setMode('create');
                setError(null);
              }}
              className={`py-1.5 rounded-lg text-xs font-medium transition-all flex items-center justify-center gap-1 ${
                mode === 'create'
                  ? 'bg-[var(--mv-bg-elevated)] text-white shadow-sm ring-1 ring-white/10'
                  : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              <Plus size={13} /> New
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await window.mvApi.importEncryptedBackup();
                  if (res?.vaultPath) {
                    await loadVaults();
                    setSelectedVaultPath(res.vaultPath);
                    setMode('unlock');
                    retroSfx.success();
                  }
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Restore failed');
                }
              }}
              className="py-1.5 rounded-lg text-xs font-medium text-[var(--mv-text-muted)] hover:text-white transition-all flex items-center justify-center gap-1"
            >
              <HardDriveDownload size={13} /> Restore
            </button>
          </div>

          {statusStep ? (
            <div className="py-10 flex flex-col items-center justify-center gap-4">
              <div className="w-44 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full w-2/3 rounded-full animate-pulse"
                  style={{ background: theme.primary }}
                />
              </div>
              <div className="text-xs font-medium text-[var(--mv-primary-bright)]">
                {statusStep}
              </div>
            </div>
          ) : mode === 'unlock' ? (
            <form onSubmit={handleUnlock} className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--mv-text-muted)] font-medium">Vault</span>
                  <button
                    type="button"
                    className="text-xs text-[var(--mv-primary)] hover:underline inline-flex items-center gap-1"
                    onClick={async () => {
                      const picked = await window.mvApi.pickFolder('Select Vault Folder');
                      if (picked) {
                        setSelectedVaultPath(picked);
                        setError(null);
                      }
                    }}
                  >
                    <FolderOpen size={12} /> Browse
                  </button>
                </div>

                {knownVaults.length > 0 ? (
                  <div className="space-y-1.5 max-h-32 overflow-auto">
                    {knownVaults.map((v) => {
                      const active = selectedVaultPath === v.path;
                      return (
                        <button
                          type="button"
                          key={v.path}
                          onClick={() => setSelectedVaultPath(v.path)}
                          className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                            active
                              ? 'border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_10%,transparent)]'
                              : 'border-[var(--mv-border)] bg-black/25 hover:border-white/20'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {v.label}
                            </div>
                            <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                              {v.path}
                            </div>
                          </div>
                          {active && (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ background: theme.primary }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-3 rounded-xl border border-dashed border-[var(--mv-border)] text-xs text-[var(--mv-text-muted)] text-center">
                    {selectedVaultPath || 'No vault selected yet.'}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-[var(--mv-text-muted)]">
                    {useQuickPin && quickPinEnabled ? 'Quick-Unlock PIN' : 'Master Password'}
                  </label>
                  {quickPinEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseQuickPin((v) => !v);
                        setError(null);
                      }}
                      className="text-[11px] font-medium text-[var(--mv-primary)] hover:underline"
                    >
                      {useQuickPin ? 'Use Master Password' : 'Use Quick PIN'}
                    </button>
                  )}
                </div>

                {useQuickPin && quickPinEnabled ? (
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    className="mv-input w-full py-2.5 text-center font-mono tracking-[0.35em] text-base"
                    value={quickPin}
                    onChange={(e) => setQuickPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••"
                    autoFocus
                    disabled={busy}
                  />
                ) : (
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      className="mv-input w-full pr-10 py-2.5"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      autoFocus
                      disabled={busy}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)] hover:text-white p-1"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy || (useQuickPin && quickPinEnabled ? quickPin.length < 4 : !password)}
                className="mv-btn mv-btn-primary w-full py-2.5 text-sm"
              >
                <span>{useQuickPin && quickPinEnabled ? 'Unlock with PIN' : 'Unlock Vault'}</span>
                <ArrowRight size={15} />
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <label className="flex flex-col gap-1.5">
                <span className="text-[var(--mv-text-muted)] font-medium">Vault Name</span>
                <input
                  className="mv-input"
                  value={newVaultName}
                  onChange={(e) => setNewVaultName(e.target.value)}
                  required
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[var(--mv-text-muted)] font-medium">Location</span>
                <div className="flex gap-2">
                  <input
                    className="mv-input flex-1 text-[11px]"
                    value={newVaultParentDir}
                    onChange={(e) => setNewVaultParentDir(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="mv-btn"
                    onClick={async () => {
                      const picked = await window.mvApi.pickFolder('Choose Folder for New Vault');
                      if (picked) setNewVaultParentDir(picked);
                    }}
                  >
                    Browse
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <label className="flex flex-col gap-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--mv-text-muted)] font-medium">Master Password</span>
                    {masterPwd && (
                      <span className="text-[var(--mv-primary)] font-medium">
                        {masterStrength.label}
                      </span>
                    )}
                  </div>
                  <input
                    type="password"
                    className="mv-input"
                    value={masterPwd}
                    onChange={(e) => setMasterPwd(e.target.value)}
                    placeholder="Choose a strong password"
                    required
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[var(--mv-text-muted)] font-medium">Confirm Password</span>
                  <input
                    type="password"
                    className="mv-input"
                    value={masterPwdConfirm}
                    onChange={(e) => setMasterPwdConfirm(e.target.value)}
                    placeholder="Repeat password"
                    required
                  />
                </label>
              </div>

              <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--mv-text-muted)]">Optional decoy password</span>
                  <button
                    type="button"
                    className="mv-switch"
                    data-checked={enableDuress}
                    onClick={() => setEnableDuress((v) => !v)}
                  >
                    <span className="mv-switch-thumb" />
                  </button>
                </div>
                {enableDuress && (
                  <input
                    type="password"
                    className="mv-input w-full"
                    value={duressPwd}
                    onChange={(e) => setDuressPwd(e.target.value)}
                    placeholder="Opens a separate decoy vault"
                  />
                )}
              </div>

              {error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <button type="submit" disabled={busy} className="mv-btn mv-btn-primary w-full py-2.5 text-sm">
                Create Encrypted Vault
              </button>
            </form>
          )}

          {/* Subtle Theme Palette Picker */}
          <div className="pt-3 border-t border-[var(--mv-border)] flex items-center justify-between">
            <span className="text-[11px] text-[var(--mv-text-muted)]">Accent Theme</span>
            <div className="flex items-center gap-2">
              {BUILTIN_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    retroSfx.click();
                    onPreviewTheme(t.id);
                  }}
                  title={t.name}
                  className={`w-4 h-4 rounded-full transition-transform ${
                    theme.id === t.id
                      ? 'scale-125 ring-2 ring-white ring-offset-2 ring-offset-black'
                      : 'opacity-70 hover:opacity-100 hover:scale-110'
                  }`}
                  style={{ backgroundColor: t.primary }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
