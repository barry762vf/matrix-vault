import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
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
  onOpenPatchNotes?: () => void;
  onToast: (msg: string) => void;
}

export const UpdatesWorkspace: React.FC<UpdatesWorkspaceProps> = ({
  settings,
  onUpdateSettings,
  onUpdateFound,
  onOpenPatchNotes,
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
          ? `Update available: v${res.latestVersion}`
          : `Up to date (v${res.currentVersion})`
      );
    } catch (err) {
      retroSfx.error();
      const msg = err instanceof Error ? err.message : 'Could not check GitHub Releases';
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
      message: 'Preparing update...',
      mode: checkResult.windowsDeltaMode || 'full',
    });
    try {
      const res = await window.mvApi.installUpdate(checkResult);
      retroSfx.success();
      setStatusMessage(res.message);
      onToast(res.message);
    } catch (err) {
      retroSfx.error();
      const msg = err instanceof Error ? err.message : 'Update failed';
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
    <div className="flex-1 overflow-auto px-7 py-6 mv-fade-in">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Clean Editorial Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <h1 className="mv-font-display text-xl font-bold text-white m-0 tracking-tight">
              Updates
            </h1>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-0 font-mono">
              Installed v{MV_CURRENT_VERSION} · GitHub Releases
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenPatchNotes && (
              <button
                type="button"
                className="mv-btn py-2 px-3.5 text-xs"
                onClick={() => {
                  retroSfx.click();
                  onOpenPatchNotes();
                }}
              >
                <Sparkles size={13} className="text-[var(--mv-primary)]" />
                What’s New
              </button>
            )}
            <button
              type="button"
              className="mv-btn mv-btn-primary py-2 px-4 text-xs"
              disabled={checking || installing}
              onClick={handleCheck}
            >
              <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
              {checking ? 'Checking...' : 'Check for Updates'}
            </button>
          </div>
        </header>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {statusMessage && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Primary Update Panel */}
        <section className="mv-glass p-6 space-y-5">
          {!checkResult ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-white">MV v{MV_CURRENT_VERSION}</div>
                <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                  Manual check only — zero background telemetry.
                </div>
              </div>
              <button
                type="button"
                className="mv-btn py-1.5 px-3 text-xs"
                onClick={() => window.mvApi.openExternalUrl(`https://github.com/${MV_GITHUB_REPO}/releases`)}
              >
                <ExternalLink size={12} /> Releases
              </button>
            </div>
          ) : checkResult.updateAvailable ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="mv-font-display text-lg font-bold text-white">
                    v{checkResult.latestVersion} available
                  </div>
                  <div className="text-xs text-[var(--mv-text-muted)] mt-0.5 font-mono tabular-nums">
                    {hasSmartDelta && checkResult.windowsDeltaSize
                      ? `Smart Delta: ${formatBytes(checkResult.windowsDeltaSize)}${checkResult.windowsSavedPercent != null ? ` (${checkResult.windowsSavedPercent}% smaller)` : ''}`
                      : checkResult.windowsFullSize
                        ? `Installer: ${formatBytes(checkResult.windowsFullSize)}`
                        : 'Verified release'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="mv-btn mv-btn-primary py-2 px-4 text-xs"
                    disabled={installing}
                    onClick={handleInstall}
                  >
                    <Download size={13} />
                    {installing
                      ? 'Updating...'
                      : hasSmartDelta && checkResult.windowsDeltaSize
                        ? `Update (${formatBytes(checkResult.windowsDeltaSize)})`
                        : `Install v${checkResult.latestVersion}`}
                  </button>
                  <button
                    type="button"
                    className="mv-btn py-2 px-3 text-xs"
                    onClick={() => window.mvApi.openExternalUrl(checkResult.releaseUrl)}
                  >
                    <ExternalLink size={12} /> Notes
                  </button>
                </div>
              </div>

              {progress && installing && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.07]">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--mv-text-muted)]">{progress.message}</span>
                    <span className="font-mono text-white tabular-nums">
                      {Math.round(progress.percent)}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[var(--mv-primary)] transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {checkResult.releaseNotes && (
                <pre className="pt-3 border-t border-white/[0.07] text-xs text-[var(--mv-text-muted)] whitespace-pre-wrap font-sans max-h-60 overflow-auto m-0 leading-relaxed">
                  {checkResult.releaseNotes}
                </pre>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">Up to date</div>
                  <div className="text-xs text-[var(--mv-text-muted)] font-mono">
                    Running latest release v{checkResult.currentVersion}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="mv-btn py-1.5 px-3 text-xs"
                onClick={() => window.mvApi.openExternalUrl(checkResult.releaseUrl)}
              >
                <ExternalLink size={12} /> Release Notes
              </button>
            </div>
          )}

          {/* Quiet Preference Rows */}
          <div className="pt-4 border-t border-white/[0.07] space-y-3.5 text-xs">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="font-medium text-white">Check automatically on open</div>
                <div className="text-[11px] text-[var(--mv-text-muted)] mt-0.5">
                  On by default. Checks only the public GitHub release tag when you unlock.
                </div>
              </div>
              <button
                type="button"
                className="mv-switch shrink-0"
                data-checked={settings.autoCheckUpdates !== false}
                onClick={() =>
                  onUpdateSettings({ autoCheckUpdates: !(settings.autoCheckUpdates !== false) })
                }
              >
                <span className="mv-switch-thumb" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/[0.06]">
              <div>
                <div className="font-medium text-white">Windows update notifications</div>
                <div className="text-[11px] text-[var(--mv-text-muted)] mt-0.5">
                  Show a native Windows notification when a new release is ready.
                </div>
              </div>
              <button
                type="button"
                className="mv-switch shrink-0"
                data-checked={settings.updateNotificationsEnabled !== false}
                onClick={() =>
                  onUpdateSettings({
                    updateNotificationsEnabled: !(settings.updateNotificationsEnabled !== false),
                  })
                }
              >
                <span className="mv-switch-thumb" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
