import React, { useState } from 'react';
import { FileUp, FolderInput, ShieldCheck, Trash2, X } from 'lucide-react';
import type { ImportTransferMode, VaultFolder } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface VaultIntakeModalProps {
  folders: VaultFolder[];
  defaultFolderId: string | null;
  onExecute: (paths: string[], folderId: string | null, mode: ImportTransferMode) => Promise<void>;
  onClose: () => void;
}

export const VaultIntakeModal: React.FC<VaultIntakeModalProps> = ({
  folders,
  defaultFolderId,
  onExecute,
  onClose,
}) => {
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [folderId, setFolderId] = useState<string | null>(defaultFolderId);
  const [mode, setMode] = useState<ImportTransferMode>('copy');
  const [busy, setBusy] = useState(false);

  const pickFiles = async () => {
    const picked = await window.mvApi.pickFilesToImport();
    if (picked.length > 0) {
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const pickFolders = async () => {
    const picked = await window.mvApi.pickFoldersToImport();
    if (picked.length > 0) {
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const handleRun = async () => {
    if (selectedPaths.length === 0) return;
    setBusy(true);
    try {
      await onExecute(selectedPaths, folderId, mode);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="mv-glass w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden mv-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--mv-border)]">
          <div>
            <h2 className="mv-font-display text-base font-bold text-white m-0">
              Import or Move from PC
            </h2>
            <p className="text-xs text-[var(--mv-text-muted)] m-0 mt-0.5">
              Encrypted with AES-256-GCM and verified via SHA-256 before any source change.
            </p>
          </div>
          <button className="mv-btn mv-btn-ghost p-1.5" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div className="p-6 overflow-auto space-y-5 text-xs">
          {/* Step 1: Select files or folders */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="mv-btn mv-btn-primary"
                onClick={() => {
                  retroSfx.click();
                  pickFiles();
                }}
              >
                <FileUp size={15} /> Pick Files
              </button>
              <button
                type="button"
                className="mv-btn"
                onClick={() => {
                  retroSfx.click();
                  pickFolders();
                }}
              >
                <FolderInput size={15} /> Pick Folder(s)
              </button>
              {selectedPaths.length > 0 && (
                <button
                  type="button"
                  className="mv-btn mv-btn-ghost"
                  onClick={() => setSelectedPaths([])}
                >
                  Clear all
                </button>
              )}
            </div>

            {selectedPaths.length > 0 ? (
              <div className="max-h-36 overflow-auto rounded-xl border border-[var(--mv-border)] bg-black/35 divide-y divide-[var(--mv-border)]">
                {selectedPaths.map((p) => (
                  <div
                    key={p}
                    className="px-3.5 py-2 flex items-center justify-between gap-2 font-mono text-[11px]"
                  >
                    <span className="truncate text-white/90">{p}</span>
                    <button
                      className="text-rose-400 hover:text-rose-300 shrink-0"
                      onClick={() => setSelectedPaths((prev) => prev.filter((x) => x !== p))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-7 rounded-xl border border-dashed border-[var(--mv-border)] text-center text-[var(--mv-text-muted)]">
                Choose files or whole folders from your PC to encrypt into MV.
              </div>
            )}
          </div>

          {/* Step 2: Destination */}
          <label className="flex flex-col gap-1.5">
            <span className="font-medium text-white">Destination Folder</span>
            <select
              className="mv-input w-full"
              value={folderId || ''}
              onChange={(e) => setFolderId(e.target.value || null)}
            >
              <option value="">Home (Root)</option>
              {folders
                .filter((f) => !f.deletedAt)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </label>

          {/* Step 3: Mode */}
          <div className="space-y-2">
            <div className="font-medium text-white">Transfer Mode</div>

            {[
              {
                id: 'copy' as const,
                title: 'Copy into Vault (Safest)',
                desc: 'Encrypts a copy inside MV and leaves your original files untouched on PC.',
              },
              {
                id: 'move' as const,
                title: 'Safe Move into Vault (Returnable)',
                desc: 'Encrypts, verifies SHA-256 integrity, removes the original from PC, and logs the path so you can Return it anytime.',
              },
              {
                id: 'move-shred' as const,
                title: 'Safe Move + 3-Pass Shred Original',
                desc: 'Overwrites original bytes 3x after verification so disk recovery tools cannot recover them. Still returnable from MV.',
              },
            ].map((opt) => (
              <button
                type="button"
                key={opt.id}
                onClick={() => setMode(opt.id)}
                className={`w-full text-left p-3.5 rounded-xl border transition-all ${
                  mode === opt.id
                    ? 'border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_10%,transparent)]'
                    : 'border-[var(--mv-border)] bg-black/25 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{opt.title}</span>
                  {mode === opt.id && (
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--mv-primary)]" />
                  )}
                </div>
                <div className="text-[var(--mv-text-muted)] mt-1">{opt.desc}</div>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[var(--mv-border)]">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
              <ShieldCheck size={14} /> Windows system folders are automatically protected
            </span>
            <div className="flex gap-2">
              <button className="mv-btn mv-btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="mv-btn mv-btn-primary"
                onClick={handleRun}
                disabled={busy || selectedPaths.length === 0}
              >
                {busy
                  ? 'Encrypting...'
                  : mode === 'copy'
                    ? `Copy ${selectedPaths.length} Item(s)`
                    : `Safe Move ${selectedPaths.length} Item(s)`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
