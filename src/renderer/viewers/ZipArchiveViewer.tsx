import React, { useEffect, useMemo, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import JSZip from 'jszip';
import type { VaultItem } from '../../shared/types';
import { formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface ZipEntryMeta {
  name: string;
  size: number;
  isDir: boolean;
  ext: string;
}

interface ZipArchiveViewerProps {
  item: VaultItem;
  focusMode: boolean;
  onToggleFocusMode: () => void;
}

const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'json', 'js', 'ts', 'tsx', 'jsx', 'py', 'css', 'xml', 'yaml', 'yml', 'csv', 'log', 'ini', 'sql', 'sh', 'bat', 'ps1', 'c', 'cpp', 'h', 'java', 'go', 'rs',
]);

export const ZipArchiveViewer: React.FC<ZipArchiveViewerProps> = ({
  item,
  focusMode,
  onToggleFocusMode,
}) => {
  const [zipObj, setZipObj] = useState<JSZip | null>(null);
  const [entries, setEntries] = useState<ZipEntryMeta[]>([]);
  const [query, setQuery] = useState('');
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    kind: 'image' | 'html' | 'text' | 'binary';
    content: string;
    size: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedName(null);
    setPreview(null);

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted ZIP blob');
        const bytes = await window.mvApi.readBlobBytes(item.file.blobId);
        if (cancelled) return;
        const loaded = await JSZip.loadAsync(bytes);
        if (cancelled) return;

        const list: ZipEntryMeta[] = [];
        loaded.forEach((relPath, entry) => {
          if (entry.dir) return;
          const ext = relPath.split('.').pop()?.toLowerCase() || '';
          const rawSize = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
            ?.uncompressedSize;
          list.push({
            name: relPath,
            size: typeof rawSize === 'number' ? rawSize : 0,
            isDir: false,
            ext,
          });
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setZipObj(loaded);
        setEntries(list);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to inspect ZIP archive');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [item.id, item.file?.blobId]);

  // Load selected entry strictly in RAM
  useEffect(() => {
    if (!zipObj || !selectedName) return;
    let cancelled = false;
    let revokeUrl: string | null = null;

    (async () => {
      const entry = zipObj.file(selectedName);
      if (!entry) return;
      const ext = selectedName.split('.').pop()?.toLowerCase() || '';
      const bytes = await entry.async('uint8array');
      if (cancelled) return;

      if (IMG_EXTS.has(ext)) {
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : `image/${ext}`;
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
        revokeUrl = url;
        setPreview({ kind: 'image', content: url, size: bytes.length });
      } else if (ext === 'html' || ext === 'htm') {
        const text = new TextDecoder('utf-8').decode(bytes);
        setPreview({ kind: 'html', content: text, size: bytes.length });
      } else if (TEXT_EXTS.has(ext) || bytes.length < 150_000) {
        const text = new TextDecoder('utf-8').decode(bytes);
        const looksBinary = text.includes('\u0000');
        if (looksBinary) {
          setPreview({ kind: 'binary', content: '', size: bytes.length });
        } else {
          setPreview({ kind: 'text', content: text, size: bytes.length });
        }
      } else {
        setPreview({ kind: 'binary', content: '', size: bytes.length });
      }
    })();

    return () => {
      cancelled = true;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [zipObj, selectedName]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  }, [entries, query]);

  return (
    <div className="flex flex-col h-full gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-warning)]">
            RAM ZIP INSPECTOR
          </span>
          <span className="text-xs font-mono text-[var(--mv-text-muted)]">
            {entries.length} FILES • ZERO DISK EXTRACTION
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            className="mv-input py-1 text-xs w-52"
            placeholder="Filter archive entries..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${focusMode ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              onToggleFocusMode();
            }}
          >
            {focusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {focusMode ? 'EXIT FULL' : 'FULL VIEW'}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex gap-2 overflow-hidden">
        {/* Archive File List */}
        <div className="w-80 shrink-0 mv-pixel-box flex flex-col overflow-hidden">
          <div className="px-3 py-1.5 border-b border-[var(--mv-border)] mv-font-ui text-[10px] text-[var(--mv-text-muted)] bg-black/50">
            ARCHIVE CONTENTS ({filtered.length})
          </div>
          <div className="flex-1 overflow-auto divide-y divide-[color-mix(in_srgb,var(--mv-border)_40%,transparent)]">
            {loading && (
              <div className="p-4 mv-font-pixel text-[10px] animate-pulse">
                DECRYPTING ZIP IN RAM...
              </div>
            )}
            {error && <div className="p-4 text-xs text-[var(--mv-danger)]">{error}</div>}
            {!loading &&
              !error &&
              filtered.map((entry) => (
                <button
                  key={entry.name}
                  onClick={() => {
                    retroSfx.click();
                    setSelectedName(entry.name);
                  }}
                  className={`w-full px-3 py-2 text-left font-mono text-xs flex items-center justify-between gap-2 ${
                    selectedName === entry.name
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_22%,black)] text-[var(--mv-primary-bright)]'
                      : 'hover:bg-black/45'
                  }`}
                >
                  <span className="truncate" title={entry.name}>
                    {entry.name}
                  </span>
                  <span className="text-[10px] text-[var(--mv-text-muted)] shrink-0">
                    {entry.size > 0 ? formatBytes(entry.size) : entry.ext.toUpperCase()}
                  </span>
                </button>
              ))}
          </div>
        </div>

        {/* In-RAM Entry Preview Pane */}
        <div className="flex-1 min-w-0 mv-pixel-box flex flex-col overflow-hidden bg-black/60">
          {!selectedName || !preview ? (
            <div className="m-auto text-center p-6">
              <div className="mv-font-pixel text-xs text-[var(--mv-primary-bright)] mb-2">
                SELECT ANY FILE INSIDE THIS ENCRYPTED ZIP
              </div>
              <div className="text-xs font-mono text-[var(--mv-text-muted)]">
                Images, HTML pages, code, JSON, CSV, and text preview strictly inside RAM without
                extracting to your hard drive.
              </div>
            </div>
          ) : (
            <>
              <div className="px-3 py-2 border-b border-[var(--mv-border)] flex items-center justify-between bg-black/60 text-xs font-mono shrink-0">
                <span className="text-[var(--mv-primary-bright)] truncate">{selectedName}</span>
                <span className="text-[var(--mv-text-muted)] shrink-0 ml-2">
                  {formatBytes(preview.size)}
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-auto p-4 flex">
                {preview.kind === 'image' && (
                  <img
                    src={preview.content}
                    alt={selectedName}
                    className="m-auto max-h-full max-w-full object-contain border border-[var(--mv-border)]"
                  />
                )}
                {preview.kind === 'html' && (
                  <iframe
                    title={selectedName}
                    sandbox="allow-scripts allow-forms"
                    srcDoc={preview.content}
                    className="w-full h-full border-0 bg-white"
                  />
                )}
                {preview.kind === 'text' && (
                  <pre className="mv-readable whitespace-pre-wrap break-words m-0 w-full select-text">
                    {preview.content}
                  </pre>
                )}
                {preview.kind === 'binary' && (
                  <div className="m-auto text-center font-mono text-xs text-[var(--mv-text-muted)]">
                    <div className="mv-font-pixel text-xs text-[var(--mv-warning)] mb-2">
                      BINARY ENTRY ({formatBytes(preview.size)})
                    </div>
                    Binary file inside encrypted ZIP archive (not plain text or image).
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
