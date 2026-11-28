import React, { useState } from 'react';
import type { VaultItem, VaultTransaction } from '../../shared/types';
import { formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface TransactionLogModalProps {
  transactions: VaultTransaction[];
  items: VaultItem[];
  onReturnTransaction: (transactionId: string, removeFromVault: boolean) => Promise<void>;
  onClose: () => void;
}

export const TransactionLogModal: React.FC<TransactionLogModalProps> = ({
  transactions,
  items,
  onReturnTransaction,
  onClose,
}) => {
  const [busyTxId, setBusyTxId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'MOVE_IN' | 'COPY_IN' | 'RETURN_TO_PC'>('all');

  const existingItemIds = new Set(items.filter((i) => !i.deletedAt).map((i) => i.id));

  const filtered = transactions.filter((t) => (filter === 'all' ? true : t.action === filter));

  const badgeStyle = (action: VaultTransaction['action']) => {
    switch (action) {
      case 'MOVE_IN':
        return 'border-[var(--mv-warning)] text-[var(--mv-warning)]';
      case 'RETURN_TO_PC':
        return 'border-[var(--mv-accent)] text-[var(--mv-accent)]';
      case 'SHRED_FOREVER':
        return 'border-[var(--mv-danger)] text-[var(--mv-danger)]';
      default:
        return 'border-[var(--mv-primary)] text-[var(--mv-primary-bright)]';
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="mv-pixel-box w-full max-w-4xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--mv-border)] bg-black/50">
          <div>
            <span className="mv-font-pixel text-xs text-[var(--mv-primary-bright)]">
              ENCRYPTED TRANSACTION LOG & RETURN-TO-PC
            </span>
            <div className="text-[11px] font-mono text-[var(--mv-text-muted)] mt-0.5">
              Every file/folder moved or copied into MV is logged here. Click RETURN TO PC to put it
              right back where it came from.
            </div>
          </div>
          <button className="mv-btn py-1 px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-[var(--mv-border)]">
          {(
            [
              ['all', `ALL (${transactions.length})`],
              ['MOVE_IN', 'MOVED FROM PC'],
              ['COPY_IN', 'COPIED IN'],
              ['RETURN_TO_PC', 'RETURNED TO PC'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              className={`mv-btn py-1 px-2 text-[10px] ${filter === k ? 'mv-btn-primary' : ''}`}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-2.5 mv-readable text-xs">
          {filtered.length === 0 ? (
            <div className="p-8 text-center border border-dashed border-[var(--mv-border)] text-[var(--mv-text-muted)]">
              No transactions logged yet. Use &quot;+ IMPORT / MOVE PC&quot; or drag-and-drop files
              into MV to start tracking transfers.
            </div>
          ) : (
            filtered.map((tx) => {
              const availableCount = tx.itemIds.filter((id) => existingItemIds.has(id)).length;
              const canReturn =
                (tx.action === 'MOVE_IN' || tx.action === 'COPY_IN') && availableCount > 0;
              const isBusy = busyTxId === tx.id;

              return (
                <div
                  key={tx.id}
                  className="bg-black/60 border-2 border-[var(--mv-border)] p-3.5 flex flex-col gap-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`mv-font-pixel text-[8px] px-2 py-0.5 border shrink-0 ${badgeStyle(
                          tx.action
                        )}`}
                      >
                        {tx.action.replace(/_/g, ' ')}
                      </span>
                      <span className="font-bold text-[var(--mv-primary-bright)] truncate">
                        {tx.title}
                      </span>
                      <span className="text-[11px] text-[var(--mv-text-muted)] shrink-0">
                        ({tx.totalFiles} file{tx.totalFiles === 1 ? '' : 's'} •{' '}
                        {formatBytes(tx.totalBytes)})
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--mv-text-muted)]">
                      {new Date(tx.timestamp).toLocaleString()}
                    </span>
                  </div>

                  {tx.sourcePath && (
                    <div className="font-mono text-[11px] text-[var(--mv-text-muted)] break-all bg-black/50 px-2.5 py-1 border border-[color-mix(in_srgb,var(--mv-border)_50%,transparent)]">
                      PC PATH: <span className="text-[var(--mv-text)]">{tx.sourcePath}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="text-[11px] text-[var(--mv-text-muted)]">
                      {tx.verified ? '✓ SHA-256 VERIFIED' : '⚠ PARTIAL'}
                      {tx.notes ? ` • ${tx.notes}` : ''}
                      {tx.returnedAt && (
                        <span className="ml-2 text-[var(--mv-accent)]">
                          • LAST RETURNED {new Date(tx.returnedAt).toLocaleTimeString()}
                        </span>
                      )}
                    </div>

                    {canReturn && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          className="mv-btn py-1 px-2.5 text-[10px]"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyTxId(tx.id);
                            try {
                              retroSfx.click();
                              await onReturnTransaction(tx.id, false);
                            } finally {
                              setBusyTxId(null);
                            }
                          }}
                        >
                          {isBusy ? 'RESTORING...' : '↩ RETURN TO PC (KEEP COPY)'}
                        </button>
                        <button
                          className="mv-btn mv-btn-primary py-1 px-2.5 text-[10px]"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyTxId(tx.id);
                            try {
                              retroSfx.click();
                              await onReturnTransaction(tx.id, true);
                            } finally {
                              setBusyTxId(null);
                            }
                          }}
                        >
                          {isBusy ? 'RESTORING...' : '↩ RETURN & REMOVE FROM MV'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
