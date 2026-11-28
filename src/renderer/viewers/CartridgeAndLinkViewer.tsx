import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { formatBytes } from '../registries/viewerRegistry';
import { PixelArtifactIcon } from '../components/PixelIcons';
import { retroSfx } from '../audio/retroSfx';

interface CartridgeViewerProps {
  item: VaultItem;
  onExportDecrypted: (itemId: string) => void;
  onCopyText: (value: string, label: string) => void;
}

export const CartridgeViewer: React.FC<CartridgeViewerProps> = ({
  item,
  onExportDecrypted,
  onCopyText,
}) => {
  if (!item.file) return null;
  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="mv-pixel-box max-w-lg w-full p-6 flex flex-col items-center gap-4 text-center">
        <div className="p-4 border-2 border-[var(--mv-primary)] bg-black/60">
          <PixelArtifactIcon type="cartridge" size={56} className="text-[var(--mv-primary)]" />
        </div>
        <div className="mv-font-pixel text-xs text-[var(--mv-primary-bright)]">
          ENCRYPTED DATA CARTRIDGE
        </div>
        <div className="mv-readable text-base font-bold break-all">{item.file.originalName}</div>

        <div className="w-full text-left mv-readable text-xs space-y-2 bg-black/50 p-3 border border-[var(--mv-border)]">
          <div className="flex justify-between">
            <span className="text-[var(--mv-text-muted)]">EXTENSION:</span>
            <span className="uppercase">.{item.file.extension || 'BIN'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--mv-text-muted)]">SIZE:</span>
            <span>{formatBytes(item.file.size)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[var(--mv-text-muted)] shrink-0">SHA-256:</span>
            <button
              className="truncate text-right hover:text-[var(--mv-primary-bright)]"
              onClick={() => onCopyText(item.file!.sha256, 'SHA-256 hash')}
              title="Click to copy SHA-256"
            >
              {item.file.sha256}
            </button>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--mv-text-muted)]">STORAGE:</span>
            <span className="text-[var(--mv-primary)]">AES-256-GCM CHUNKED BLOB</span>
          </div>
        </div>

        <button
          className="mv-btn mv-btn-primary w-full py-2.5"
          onClick={() => {
            retroSfx.click();
            onExportDecrypted(item.id);
          }}
        >
          DECRYPT & EXPORT COPY TO DISK
        </button>
      </div>
    </div>
  );
};

interface LinkDossierViewerProps {
  item: VaultItem;
  onCopyText: (value: string, label: string) => void;
  onEdit: () => void;
}

export const LinkDossierViewer: React.FC<LinkDossierViewerProps> = ({
  item,
  onCopyText,
  onEdit,
}) => {
  if (!item.link) return null;
  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="mv-pixel-box max-w-xl w-full p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b-2 border-[var(--mv-border)] pb-3">
          <div className="flex items-center gap-3">
            <PixelArtifactIcon type="link" size={32} className="text-[var(--mv-primary)]" />
            <div>
              <div className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
                SMART LINK DOSSIER
              </div>
              <div className="text-lg font-bold text-[var(--mv-primary-bright)]">{item.title}</div>
            </div>
          </div>
          <button className="mv-btn" onClick={onEdit}>
            EDIT
          </button>
        </div>

        <div className="bg-black/60 border-2 border-[var(--mv-border)] p-3 mv-readable text-xs break-all select-text">
          {item.link.url}
        </div>

        {item.link.category && (
          <div className="text-xs text-[var(--mv-text-muted)]">
            CATEGORY: <span className="text-[var(--mv-text)]">{item.link.category}</span>
          </div>
        )}

        {item.link.description && (
          <div className="mv-readable whitespace-pre-wrap bg-black/40 p-3 border border-[var(--mv-border)]">
            {item.link.description}
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-2">
          <button
            className="mv-btn mv-btn-primary"
            onClick={() => {
              retroSfx.click();
              window.mvApi.openExternalUrl(item.link!.url);
            }}
          >
            <ExternalLink size={13} /> OPEN IN BROWSER
          </button>
          <button
            className="mv-btn"
            onClick={() => {
              retroSfx.clipSnap();
              onCopyText(item.link!.url, 'URL');
            }}
          >
            COPY URL
          </button>
        </div>
      </div>
    </div>
  );
};
