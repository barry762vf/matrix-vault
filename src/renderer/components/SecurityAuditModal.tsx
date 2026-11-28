import React, { useEffect, useState } from 'react';
import type {
  IntegrityAuditReport,
  ProcessMemoryTelemetry,
  VaultRole,
  VaultSettings,
} from '../../shared/types';
import { formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface SecurityAuditModalProps {
  vaultPath: string;
  role: VaultRole;
  hasDuressSlot: boolean;
  settings: VaultSettings;
  onUpdateSettings: (partial: Partial<VaultSettings>) => void;
  onDuressConfigured: () => void;
  onClose: () => void;
}

export const SecurityAuditModal: React.FC<SecurityAuditModalProps> = ({
  vaultPath,
  role,
  hasDuressSlot,
  settings,
  onUpdateSettings,
  onDuressConfigured,
  onClose,
}) => {
  const [tab, setTab] = useState<'audit' | 'keys' | 'backup'>('audit');
  const [auditReport, setAuditReport] = useState<IntegrityAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [memStats, setMemStats] = useState<ProcessMemoryTelemetry | null>(null);

  useEffect(() => {
    window.mvApi.getMemoryTelemetry().then(setMemStats).catch(() => {});
  }, []);

  // Change password state
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [newPwd2, setNewPwd2] = useState('');

  // Duress state
  const [verifyMaster, setVerifyMaster] = useState('');
  const [newDuress, setNewDuress] = useState('');

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const runAudit = async () => {
    setAuditing(true);
    setNotice(null);
    try {
      const report = await window.mvApi.runIntegrityAudit();
      setAuditReport(report);
      retroSfx.success();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Audit failed' });
      retroSfx.error();
    } finally {
      setAuditing(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (newPwd !== newPwd2) {
      setNotice({ type: 'err', text: 'New passwords do not match' });
      return;
    }
    try {
      await window.mvApi.changePassword(curPwd, newPwd);
      setCurPwd('');
      setNewPwd('');
      setNewPwd2('');
      retroSfx.success();
      setNotice({ type: 'ok', text: 'Master key slot re-encrypted successfully.' });
    } catch (err) {
      retroSfx.error();
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Password change failed' });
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
      setNotice({
        type: 'ok',
        text: 'Duress / Decoy key slot installed! Unlocking with it opens a separate decoy vault.',
      });
    } catch (err) {
      retroSfx.error();
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Duress setup failed' });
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
          text: `Exported ${res.blobCount} encrypted blobs (${formatBytes(res.bytes)}) to ${res.savedPath}`,
        });
      }
    } catch (err) {
      retroSfx.error();
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="mv-pixel-box w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--mv-border)] bg-black/50">
          <span className="mv-font-pixel text-xs text-[var(--mv-primary-bright)]">
            SECURITY & VAULT INTEGRITY HUD
          </span>
          <button className="mv-btn py-1 px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="flex gap-2 px-4 py-3 border-b border-[var(--mv-border)]">
          <button
            className={`mv-btn ${tab === 'audit' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('audit')}
          >
            INTEGRITY AUDIT & LOCKS
          </button>
          <button
            className={`mv-btn ${tab === 'keys' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('keys')}
          >
            MASTER & DURESS KEYS
          </button>
          <button
            className={`mv-btn ${tab === 'backup' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('backup')}
          >
            ENCRYPTED BACKUP / SYNC
          </button>
        </div>

        {notice && (
          <div
            className={`mx-4 mt-3 px-3 py-2 border-2 text-xs font-mono ${
              notice.type === 'ok'
                ? 'border-[var(--mv-primary)] text-[var(--mv-primary-bright)]'
                : 'border-[var(--mv-danger)] text-[var(--mv-danger)]'
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="p-4 overflow-auto flex-1 space-y-4 mv-readable text-xs">
          {tab === 'audit' && (
            <>
              <div className="bg-black/55 border border-[var(--mv-border)] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="mv-font-ui text-[10px] text-[var(--mv-accent)]">
                    LIVE ENCRYPTION TELEMETRY
                  </span>
                  <span className="mv-font-pixel text-[9px] text-[var(--mv-primary)]">
                    ZERO-DISK-LEAKAGE ACTIVE
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[var(--mv-text-muted)] break-all">
                  VAULT PATH: {vaultPath}
                </div>
                <div className="font-mono text-[11px]">
                  CIPHER: AES-256-GCM (1MB CHUNKED) • KDF: SCRYPT (N=131072) • PANIC HOTKEY: Ctrl+Shift+L
                </div>
                {memStats && (
                  <div className="font-mono text-[11px] text-[var(--mv-primary-bright)]">
                    LIVE BACKEND RAM: {memStats.rssMb} MB RSS • {memStats.heapUsedMb} MB HEAP (ZERO DISK TEMP FILES)
                  </div>
                )}
              </div>

              <div className="bg-black/55 border border-[var(--mv-border)] p-4 space-y-3">
                <div className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">
                  ACTIVE DEFENSE &amp; ANTI-AI SHIELD CONTROLS
                </div>

                <label className="flex items-start justify-between gap-3 cursor-pointer p-2.5 border border-[var(--mv-primary)] bg-black/50">
                  <div>
                    <div className="font-bold text-[var(--mv-primary-bright)]">
                      ANTI-SCREENSHOT &amp; ANTI-AI SCREEN SHIELD
                    </div>
                    <div className="text-[11px] text-[var(--mv-text-muted)]">
                      Blocks Windows screenshots, screen recorders, and AI screen-readers (they capture a solid black box instead of MV).
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.screenShieldEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      window.mvApi.setScreenShield(next);
                      onUpdateSettings({ screenShieldEnabled: next });
                    }}
                    className="mt-1"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer p-2 border border-[var(--mv-border)] bg-black/40">
                  <span>AUTO-LOCK ON WINDOWS SLEEP / WIN+L SCREEN LOCK</span>
                  <input
                    type="checkbox"
                    checked={settings.lockOnSleepEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      window.mvApi.setSleepAutoLock(next);
                      onUpdateSettings({ lockOnSleepEnabled: next });
                    }}
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1">
                    <span>OPERATOR CALLSIGN</span>
                    <input
                      className="mv-input uppercase"
                      value={settings.operatorCallsign}
                      onChange={(e) =>
                        onUpdateSettings({ operatorCallsign: e.target.value.slice(0, 24) })
                      }
                      placeholder="NEO"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>IDLE AUTO-LOCK (MIN, 0=OFF)</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      className="mv-input"
                      value={settings.autoLockMinutes}
                      onChange={(e) =>
                        onUpdateSettings({ autoLockMinutes: Math.max(0, Number(e.target.value)) })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>CLIPBOARD WIPE (SEC)</span>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      className="mv-input"
                      value={settings.clipboardClearSeconds}
                      onChange={(e) =>
                        onUpdateSettings({
                          clipboardClearSeconds: Math.max(5, Number(e.target.value)),
                        })
                      }
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[var(--mv-text-muted)]">
                    STEALTH TRAY SHORTCUT: <strong>Ctrl+Shift+H</strong> (locks &amp; hides MV to Windows Tray)
                  </span>
                  <button
                    className="mv-btn"
                    onClick={() => window.mvApi.hideToTray()}
                  >
                    HIDE TO TRAY NOW
                  </button>
                </div>
              </div>

              <div className="bg-black/55 border border-[var(--mv-border)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="mv-font-ui text-[10px] text-[var(--mv-primary-bright)]">
                      CRYPTOGRAPHIC INTEGRITY & PASSWORD AUDIT
                    </div>
                    <div className="text-[var(--mv-text-muted)] mt-0.5">
                      Verifies every AES-256-GCM chunk tag + SHA-256 hash & flags weak/reused passwords.
                    </div>
                  </div>
                  <button
                    className="mv-btn mv-btn-primary"
                    onClick={runAudit}
                    disabled={auditing}
                  >
                    {auditing ? 'SCANNING...' : 'RUN FULL AUDIT'}
                  </button>
                </div>

                {auditReport && (
                  <div className="border-t border-[var(--mv-border)] pt-3 space-y-3 font-mono text-[11px]">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="bg-black/70 p-2.5 border border-[var(--mv-primary)]">
                        <div className="text-[var(--mv-text-muted)]">VERIFIED BLOBS</div>
                        <div className="text-lg text-[var(--mv-primary-bright)]">
                          {auditReport.verifiedBlobs} / {auditReport.totalReferencedBlobs}
                        </div>
                      </div>
                      <div className="bg-black/70 p-2.5 border border-[var(--mv-border)]">
                        <div className="text-[var(--mv-text-muted)]">CHUNKS AUTHENTICATED</div>
                        <div className="text-lg">{auditReport.totalChunksVerified}</div>
                      </div>
                      <div
                        className={`bg-black/70 p-2.5 border ${
                          auditReport.corruptedBlobs.length + auditReport.missingBlobs.length > 0
                            ? 'border-[var(--mv-danger)] text-[var(--mv-danger)]'
                            : 'border-[var(--mv-primary)] text-[var(--mv-primary)]'
                        }`}
                      >
                        <div className="text-[var(--mv-text-muted)]">TAMPER / CORRUPT</div>
                        <div className="text-lg">
                          {auditReport.corruptedBlobs.length + auditReport.missingBlobs.length}
                        </div>
                      </div>
                    </div>

                    {auditReport.passwordFindings.length > 0 && (
                      <div className="border border-[var(--mv-warning)] p-2.5 space-y-1">
                        <div className="text-[var(--mv-warning)] font-bold">
                          WEAK PASSWORDS FLAGGED ({auditReport.passwordFindings.length}):
                        </div>
                        {auditReport.passwordFindings.map((f) => (
                          <div key={f.itemId}>
                            • {f.title} ({f.score}%) — {f.issues.join(', ')}
                          </div>
                        ))}
                      </div>
                    )}

                    {auditReport.reusedPasswordGroups.length > 0 && (
                      <div className="border border-[var(--mv-danger)] p-2.5 space-y-1 text-[var(--mv-danger)]">
                        <div className="font-bold">REUSED PASSWORDS DETECTED:</div>
                        {auditReport.reusedPasswordGroups.map((g, idx) => (
                          <div key={idx}>• Shared across: {g.itemTitles.join(', ')}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'keys' && (
            <div className="space-y-4">
              <form
                onSubmit={handleChangePassword}
                className="bg-black/55 border border-[var(--mv-border)] p-4 space-y-3"
              >
                <div className="mv-font-ui text-[10px] text-[var(--mv-primary-bright)]">
                  CHANGE CURRENT ACCESS PASSWORD (INSTANT KEY-SLOT REWRAP)
                </div>
                <input
                  type="password"
                  className="mv-input w-full"
                  placeholder="Current Password"
                  value={curPwd}
                  onChange={(e) => setCurPwd(e.target.value)}
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="password"
                    className="mv-input"
                    placeholder="New Password"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    required
                  />
                  <input
                    type="password"
                    className="mv-input"
                    placeholder="Confirm New Password"
                    value={newPwd2}
                    onChange={(e) => setNewPwd2(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="mv-btn mv-btn-primary">
                  UPDATE PASSWORD
                </button>
              </form>

              {role === 'primary' && (
                <form
                  onSubmit={handleSetDuress}
                  className="bg-black/55 border border-[var(--mv-warning)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="mv-font-ui text-[10px] text-[var(--mv-warning)]">
                      DURESS / DECOY PASSWORD SLOT
                    </span>
                    <span className="font-mono text-[10px]">
                      STATUS: {hasDuressSlot ? 'CONFIGURED' : 'NOT SET'}
                    </span>
                  </div>
                  <div className="text-[var(--mv-text-muted)]">
                    Entering the duress password opens an independent harmless decoy vault stored
                    indistinguishably in the same encrypted blob pool.
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      className="mv-input"
                      placeholder="Verify Master Password"
                      value={verifyMaster}
                      onChange={(e) => setVerifyMaster(e.target.value)}
                      required
                    />
                    <input
                      type="password"
                      className="mv-input"
                      placeholder="New Duress Password"
                      value={newDuress}
                      onChange={(e) => setNewDuress(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="mv-btn">
                    {hasDuressSlot ? 'REPLACE DURESS PASSWORD' : 'ENABLE DURESS PASSWORD'}
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'backup' && (
            <div className="bg-black/55 border border-[var(--mv-border)] p-5 space-y-4">
              <div className="mv-font-ui text-xs text-[var(--mv-primary-bright)]">
                PORTABLE ENCRYPTED .MVBACKUP ARCHIVE (ANDROID OFFLINE SYNC READY)
              </div>
              <p className="text-[var(--mv-text-muted)] leading-relaxed">
                Exports your entire vault header and all chunked AES-256-GCM blobs into a single
                portable <code>.mvbackup</code> bundle. Zero plaintext ever leaves MV — safe to copy
                to a USB drive or transfer offline via Bluetooth / Quick Share to the future MV
                Android companion app.
              </p>
              <button className="mv-btn mv-btn-primary py-2.5 px-4" onClick={handleExportBackup}>
                EXPORT 100% ENCRYPTED .MVBACKUP
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
