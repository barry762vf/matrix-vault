import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, Unlock, X } from 'lucide-react';
import type { VaultFolder } from '../../shared/types';
import { hashFolderPin, verifyFolderPin } from '../../shared/folderPin';
import { retroSfx } from '../audio/retroSfx';

interface FolderPinModalProps {
  mode: 'unlock' | 'set' | 'remove';
  folder: VaultFolder;
  onUnlocked: (folderId: string) => void;
  onSavePinHash: (folderId: string, pinHash: string | undefined) => void;
  onClose: () => void;
}

export const FolderPinModal: React.FC<FolderPinModalProps> = ({
  mode,
  folder,
  onUnlocked,
  onSavePinHash,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (mode === 'unlock') {
      if (!folder.pinHash) {
        onUnlocked(folder.id);
        onClose();
        return;
      }
      setBusy(true);
      const ok = await verifyFolderPin(folder.id, pin, folder.pinHash);
      setBusy(false);
      if (!ok) {
        retroSfx.error();
        setError('Incorrect folder PIN');
        setPin('');
        return;
      }
      retroSfx.success();
      onUnlocked(folder.id);
      onClose();
      return;
    }

    if (mode === 'set') {
      if (pin.trim().length < 4) {
        setError('PIN must be at least 4 characters');
        return;
      }
      if (pin !== confirmPin) {
        setError('PINs do not match');
        return;
      }
      setBusy(true);
      const hashed = await hashFolderPin(folder.id, pin);
      setBusy(false);
      retroSfx.success();
      onSavePinHash(folder.id, hashed);
      onUnlocked(folder.id);
      onClose();
      return;
    }

    if (mode === 'remove') {
      if (folder.pinHash) {
        setBusy(true);
        const ok = await verifyFolderPin(folder.id, pin, folder.pinHash);
        setBusy(false);
        if (!ok) {
          retroSfx.error();
          setError('Enter current PIN to remove lock');
          return;
        }
      }
      retroSfx.success();
      onSavePinHash(folder.id, undefined);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 mv-fade-in"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="relative mv-glass mv-matrix-rim w-full max-w-sm p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
              {mode === 'unlock' ? (
                <Lock size={19} />
              ) : mode === 'set' ? (
                <ShieldCheck size={19} />
              ) : (
                <Unlock size={19} />
              )}
            </div>
            <div>
              <div className="mv-font-display text-base font-bold text-white">
                {mode === 'unlock'
                  ? 'Unlock Sealed Folder'
                  : mode === 'set'
                    ? 'Set Folder PIN'
                    : 'Remove Folder PIN'}
              </div>
              <div className="text-xs text-[var(--mv-text-muted)] truncate max-w-[200px]">
                {folder.name}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[var(--mv-text-muted)] hover:text-white"
          >
            <X size={15} />
          </button>
        </div>

        <p className="text-xs text-[var(--mv-text-muted)] leading-relaxed">
          {mode === 'unlock'
            ? 'This folder is sealed with a secondary PIN. Enter it to access contents for this session.'
            : mode === 'set'
              ? 'Protect this folder with a secondary PIN (4+ digits or characters). It re-locks automatically whenever MV locks.'
              : 'Verify the current PIN to remove the secondary lock from this folder.'}
        </p>

        <div className="space-y-3">
          <div className="relative">
            <KeyRound
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]"
            />
            <input
              type="password"
              className="mv-input w-full pl-9 font-mono tracking-widest"
              placeholder={mode === 'set' ? 'Enter new PIN (4+ chars)' : 'Enter PIN'}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoFocus
              required
            />
          </div>

          {mode === 'set' && (
            <div className="relative">
              <KeyRound
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]"
              />
              <input
                type="password"
                className="mv-input w-full pl-9 font-mono tracking-widest"
                placeholder="Confirm PIN"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                required
              />
            </div>
          )}
        </div>

        {error && (
          <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="mv-btn mv-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className="mv-btn mv-btn-primary">
            {mode === 'unlock' ? 'Unlock' : mode === 'set' ? 'Seal Folder' : 'Remove PIN'}
          </button>
        </div>
      </form>
    </div>
  );
};
