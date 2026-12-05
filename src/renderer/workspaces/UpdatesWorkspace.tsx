import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  MV_CURRENT_VERSION,
  MV_GITHUB_REPO,
  type GitHubUpdateCheckResult,
  type MvUpdateProgressEvent,
} from '../../shared/updater';
import type { VaultSettings } from '../../shared/types';
import { formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface UpdatesWorkspaceProps {
  settings: VaultSettings;
  onUpdateSettings: (patch: Partial<VaultSettings>) => void;
  onUpdateFound?: (version: string | null) => void;
  onToast: (msg: string) => void;
}

export const UpdatesWorkspace: React.FC<UpdatesWorkspaceProps> = ({
  settings,
  onUpdateSettings,
  onUpdateFound,
  onToast,
}) => {
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [checkResult, setCheckResult] = useState<GitHubUpdateCheckResult | null>(null);
  const [progress, setProgress] = useState<MvUpdateProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    const off = window.mvApi.onUpdateProgress((ev) => {
      setProgress(ev);
      if (ev.stage === 'error') {
        setError(ev.message);
        setInstalling(false);
      }
    });
    return () => off();
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await window.mvApi.checkForUpdates();
      setCheckResult(res);
      onUpdateFound?.(res.updateAvailable ? res.latestVersion : null);
      retroSfx.success();
      onToast(
        res.updateAvailable
          ? `New version available: v${res.latestVersion}`
          : `MV is up to date (v${res.currentVersion})`
      );
    } catch (err) {
      retroSfx.error();
      const msg = err instanceof Error ? err.message : 'Could not reach GitHub Releases';
      setError(msg);
      onToast(msg);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!checkResult) return;
    setInstalling(true);
    setError(null);
    setStatusMessage(null);
    setProgress({
      stage: 'downloading',
      percent: 5,
      downloadedBytes: 0,
      totalBytes: checkResult.windowsDeltaSize || checkResult.windowsFullSize || 0,
      message: 'Preparing verified update...',
      mode: checkResult.windowsDeltaMode || 'full',
    });
    try {
      const res = await window.mvApi.installUpdate(checkResult);
      retroSfx.success();
      setStatusMessage(res.message);
      onToast(res.message);
    } catch (err) {
      retroSfx.error();
      const msg = err instanceof Error ? err.message : 'Update installation failed';
      setError(msg);
      onToast(msg);
    } finally {
      setInstalling(false);
    }
  };

  const hasSmartDelta =
    Boolean(checkResult?.updateAvailable) &&
    checkResult?.windowsDeltaMode !== 'full' &&
    Boolean(checkResult?.windowsDeltaSize);

  return (
    <div className="flex-1 overflow-auto px-6 py-6 space-y-6 mv-fade-in">
      {/* HERO HEADER */}
      <section className="relative mv-glass mv-matrix-rim p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] border border-[var(--mv-primary)]/40 text-[var(--mv-primary)] flex items-center justify-center shrink-0">
            <Download size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="mv-font-display text-xl font-bold text-white m-0">
                Software Updates
              </h1>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                Installed: v{MV_CURRENT_VERSION}
              </span>
            </div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 max-w-2xl">
              Download only what changed with verified Smart Delta updates (~2–3 MB instead of re-downloading the full installer). Zero background tracking — checks GitHub Releases only when you ask.
            </p>
          </div>
        </div>

        <button
          type="button"
          className="mv-btn mv-btn-primary py-2.5 px-5 text-xs font-semibold shrink-0"
          disabled={checking || installing}
          onClick={handleCheck}
        >
          <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
          {checking ? 'Checking...' : 'Check for Updates'}
        </button>
      </section>

      {error && (
        <div className="mv-glass border-rose-500/50 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="mv-glass border-emerald-500/50 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* MAIN UPDATE CARD */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 mv-glass p-6 space-y-5">
          {!checkResult ? (
            <div className="py-10 px-6 rounded-2xl border border-dashed border-[var(--mv-border)] bg-black/25 flex flex-col items-center text-center gap-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-[var(--mv-primary)]">
                <Sparkles size={24} />
              </div>
              <div className="mv-font-display text-base font-bold text-white">
                MV Matrix Vault v{MV_CURRENT_VERSION}
              </div>
              <p className="text-xs text-[var(--mv-text-muted)] max-w-md">
                Click <strong>Check for Updates</strong> to see if a newer version is available on GitHub Releases. If an update exists, MV will automatically patch your app in-place using a tiny Smart Delta download.
              </p>
              <button
                type="button"
                className="mv-btn mv-btn-primary py-2 px-5 text-xs mt-1"
                disabled={checking}
                onClick={handleCheck}
              >
                <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
                {checking ? 'Checking GitHub...' : 'Check Now'}
              </button>
            </div>
          ) : checkResult.updateAvailable ? (
            <div className="space-y-4 mv-sync-pop">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-wider font-mono text-[var(--mv-primary)]">
                    New Update Ready
                  </div>
                  <div className="mv-font-display text-2xl font-bold text-white mt-0.5">
                    MV v{checkResult.latestVersion}
                  </div>
                </div>
                <button
                  type="button"
                  className="mv-btn py-1.5 px-3 text-xs"
                  onClick={() => window.mvApi.openExternalUrl(checkResult.releaseUrl)}
                >
                  <ExternalLink size={13} /> View on GitHub
                </button>
              </div>

              {hasSmartDelta && checkResult.windowsDeltaSize && (
                <div className="p-4 rounded-xl bg-emerald-500/12 border border-emerald-400/45 flex items-center gap-3">
                  <Zap size={18} className="text-emerald-400 shrink-0" />
                  <div className="text-xs text-emerald-100">
                    <div className="font-semibold">
                      Smart Update Size: {formatBytes(checkResult.windowsDeltaSize)}
                      {checkResult.windowsSavedPercent != null
                        ? ` (Saves ${checkResult.windowsSavedPercent}% bandwidth)`
                        : ''}
                    </div>
                    <div className="text-[11px] text-emerald-200/80 mt-0.5">
                      Downloads only the changed files instead of the full{' '}
                      {checkResult.windowsFullSize ? formatBytes(checkResult.windowsFullSize) : ''}{' '}
                      installer, verified with SHA-256 before applying.
                    </div>
                  </div>
                </div>
              )}

              {progress && installing && (
                <div className="p-4 rounded-xl bg-black/45 border border-[var(--mv-primary)]/40 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">{progress.message}</span>
                    <span className="font-mono text-[var(--mv-primary)]">
                      {Math.round(progress.percent)}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[var(--mv-primary)] transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="mv-btn mv-btn-primary py-2.5 px-5 text-xs font-bold"
                  disabled={installing}
                  onClick={handleInstall}
                >
                  <Download size={14} />
                  {installing
                    ? 'Updating MV...'
                    : hasSmartDelta && checkResult.windowsDeltaSize
                      ? `Install Smart Update (${formatBytes(checkResult.windowsDeltaSize)})`
                      : `Download & Install v${checkResult.latestVersion}`}
                </button>
                <button
                  type="button"
                  className="mv-btn py-2.5 px-4 text-xs"
                  disabled={checking || installing}
                  onClick={handleCheck}
                >
                  <RefreshCw size={13} /> Recheck
                </button>
              </div>

              {checkResult.releaseNotes && (
                <div className="p-4 rounded-xl bg-black/35 border border-white/10 space-y-1.5">
                  <div className="text-xs font-semibold text-white">What&apos;s New</div>
                  <pre className="text-[11.5px] text-[var(--mv-text-muted)] whitespace-pre-wrap font-sans max-h-56 overflow-auto m-0 leading-relaxed">
                    {checkResult.releaseNotes}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="py-10 px-6 rounded-2xl bg-emerald-500/8 border border-emerald-400/35 flex flex-col items-center text-center gap-2.5 mv-sync-pop">
              <CheckCircle2 size={36} className="text-emerald-400" />
              <div className="mv-font-display text-lg font-bold text-white">
                You&apos;re Up to Date!
              </div>
              <p className="text-xs text-[var(--mv-text-muted)] max-w-md">
                You are running the latest version of MV Matrix Vault (<strong>v{checkResult.currentVersion}</strong>).
              </p>
              <button
                type="button"
                className="mv-btn py-1.5 px-3.5 text-xs mt-1"
                onClick={() => window.mvApi.openExternalUrl(checkResult.releaseUrl)}
              >
                <ExternalLink size={12} /> View Release Notes on GitHub
              </button>
            </div>
          )}
        </div>

        {/* RIGHT: PRIVACY & SETTINGS CARD */}
        <div className="lg:col-span-4 mv-glass p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck size={16} className="text-[var(--mv-primary)]" />
            Update Privacy
          </div>

          <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 space-y-3 text-xs">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-white">Check on Unlock</div>
                <div className="text-[11px] text-[var(--mv-text-muted)] mt-0.5">
                  Optional: check GitHub once when you unlock your vault.
                </div>
              </div>
              <button
                type="button"
                className="mv-switch shrink-0"
                data-checked={Boolean(settings.autoCheckUpdates)}
                onClick={() => onUpdateSettings({ autoCheckUpdates: !settings.autoCheckUpdates })}
              >
                <span className="mv-switch-thumb" />
              </button>
            </label>
          </div>

          <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 space-y-2 text-[11px] text-[var(--mv-text-muted)] leading-relaxed">
            <div className="font-semibold text-white">How Smart Updates Work</div>
            <p className="m-0">
              1. MV verifies your installed app locally and downloads only the tiny delta patch.
            </p>
            <p className="m-0">
              2. Every file is cryptographically checked with <strong>SHA-256</strong> before replacing a single byte.
            </p>
            <p className="m-0">
              3. Your encrypted vaults are completely untouched during updates.
            </p>
          </div>

          <button
            type="button"
            className="mv-btn w-full justify-center py-2 text-xs"
            onClick={() => window.mvApi.openExternalUrl(`https://github.com/${MV_GITHUB_REPO}/releases`)}
          >
            <ExternalLink size={13} /> Open All GitHub Releases
          </button>
        </div>
      </div>
    </div>
  );
};
