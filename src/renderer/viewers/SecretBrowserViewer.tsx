import React, { useEffect, useState } from 'react';
import { Maximize2, Minimize2, RotateCw } from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface SecretBrowserViewerProps {
  item: VaultItem;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onSaveTextFile: (itemId: string, newText: string) => Promise<void>;
}

export const SecretBrowserViewer: React.FC<SecretBrowserViewerProps> = ({
  item,
  focusMode,
  onToggleFocusMode,
  onSaveTextFile,
}) => {
  const [rawHtml, setRawHtml] = useState('');
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setMode('preview');

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted HTML/SVG blob');
        const text = await window.mvApi.readBlobText(item.file.blobId);
        if (cancelled) return;
        setRawHtml(text);
        setDraft(text);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to decrypt HTML file');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [item.id, item.file?.blobId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveTextFile(item.id, draft);
      setRawHtml(draft);
      setReloadNonce((n) => n + 1);
      setMode('preview');
      retroSfx.success();
    } finally {
      setSaving(false);
    }
  };

  const isSvg = item.file?.extension.toLowerCase() === 'svg';
  const renderedDoc = isSvg
    ? `<!doctype html><html><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050b07;">${rawHtml}</body></html>`
    : rawHtml;

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Secret Sandbox Browser Chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="mv-font-pixel text-[9px] px-2 py-1 border border-[var(--mv-primary)] text-[var(--mv-primary-bright)] shrink-0">
            SECRET BROWSER
          </span>
          <div className="bg-black/75 border border-[var(--mv-border)] px-2.5 py-1 font-mono text-xs text-[var(--mv-text-muted)] truncate flex-1 max-w-xl">
            mv-sandbox://encrypted/{item.file?.originalName || item.title}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${mode === 'preview' ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              setMode('preview');
            }}
          >
            LIVE PREVIEW
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${mode === 'source' ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              setMode('source');
            }}
          >
            SOURCE / EDIT
          </button>
          {mode === 'preview' && (
            <button
              className="mv-btn py-1 px-2 text-[10px]"
              onClick={() => {
                retroSfx.click();
                setReloadNonce((n) => n + 1);
              }}
            >
              <RotateCw size={12} /> RELOAD
            </button>
          )}
          {mode === 'source' && (
            <button
              className="mv-btn mv-btn-primary py-1 px-2 text-[10px]"
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? 'SAVING...' : 'SAVE & ENCRYPT'}
            </button>
          )}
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

      {/* Sandboxed Viewport */}
      <div className="flex-1 min-h-0 mv-pixel-box overflow-hidden flex flex-col bg-black">
        {loading && (
          <div className="m-auto mv-font-pixel text-xs animate-pulse">
            DECRYPTING SANDBOXED DOCUMENT IN RAM...
          </div>
        )}
        {error && <div className="m-auto text-[var(--mv-danger)] mv-readable">{error}</div>}

        {!loading && !error && mode === 'preview' && (
          <iframe
            key={`${item.id}-${reloadNonce}`}
            title={item.title}
            sandbox="allow-scripts allow-forms"
            srcDoc={renderedDoc}
            className="w-full h-full border-0 bg-white"
          />
        )}

        {!loading && !error && mode === 'source' && (
          <textarea
            className="w-full h-full mv-input mv-readable resize-none border-0 leading-relaxed"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
          />
        )}
      </div>
    </div>
  );
};
