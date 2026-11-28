import React, { useEffect, useState } from 'react';
import mammoth from 'mammoth';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface NotebookViewerProps {
  item: VaultItem;
  onSaveTextFile: (itemId: string, newText: string) => Promise<void>;
}

export const NotebookViewer: React.FC<NotebookViewerProps> = ({ item, onSaveTextFile }) => {
  const isDocx = item.file?.extension.toLowerCase() === 'docx';
  const [docxHtml, setDocxHtml] = useState('');
  const [textContent, setTextContent] = useState('');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEditing(false);

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted document blob');
        if (isDocx) {
          const bytes = await window.mvApi.readBlobBytes(item.file.blobId);
          if (cancelled) return;
          const arrayBuffer = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ) as ArrayBuffer;
          const result = await mammoth.convertToHtml({ arrayBuffer });
          setDocxHtml(result.value);
        } else {
          const text = await window.mvApi.readBlobText(item.file.blobId);
          if (cancelled) return;
          setTextContent(text);
          setDraft(text);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to decode document');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [item.id, item.file?.blobId, isDocx]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveTextFile(item.id, draft);
      setTextContent(draft);
      setEditing(false);
      retroSfx.success();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full gap-3">
      <div className="flex items-center justify-between gap-2 px-3 py-2 mv-pixel-box">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-primary-bright)]">
            {isDocx ? 'WORD DOSSIER' : 'DOSSIER NOTEBOOK'}
          </span>
          <span className="text-xs text-[var(--mv-text-muted)] uppercase">
            .{item.file?.extension || 'txt'}
          </span>
        </div>

        {!isDocx && !loading && !error && (
          <div className="flex items-center gap-2">
            {editing ? (
              <>
                <button
                  className="mv-btn"
                  onClick={() => {
                    setDraft(textContent);
                    setEditing(false);
                  }}
                >
                  CANCEL
                </button>
                <button className="mv-btn mv-btn-primary" onClick={handleSave} disabled={saving}>
                  {saving ? 'ENCRYPTING...' : 'SAVE & ENCRYPT'}
                </button>
              </>
            ) : (
              <button
                className="mv-btn mv-btn-primary"
                onClick={() => {
                  retroSfx.click();
                  setEditing(true);
                }}
              >
                EDIT IN VAULT
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bound Pixel Spiral Notebook Surface */}
      <div className="flex-1 min-h-0 flex mv-pixel-box overflow-hidden">
        {/* Left Pixel Binding Spine */}
        <div className="w-7 bg-black/70 border-r-2 border-[var(--mv-border)] flex flex-col items-center justify-around py-4 shrink-0">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="w-4 h-2 bg-[var(--mv-border)] border border-black" />
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-6">
          {loading && (
            <div className="mv-font-pixel text-xs animate-pulse">
              DECRYPTING DOCUMENT IN RAM...
            </div>
          )}
          {error && <div className="text-[var(--mv-danger)] mv-readable">{error}</div>}

          {!loading && !error && isDocx && (
            <div
              className="mv-readable prose-invert max-w-none space-y-3 [&_h1]:text-xl [&_h1]:text-[var(--mv-primary-bright)] [&_h2]:text-lg [&_h2]:text-[var(--mv-primary)] [&_p]:leading-relaxed [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--mv-border)] [&_td]:p-2 [&_ul]:list-disc [&_ul]:pl-6"
              dangerouslySetInnerHTML={{ __html: docxHtml }}
            />
          )}

          {!loading && !error && !isDocx && editing && (
            <textarea
              className="w-full h-full min-h-[420px] mv-input mv-readable resize-none leading-relaxed"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
            />
          )}

          {!loading && !error && !isDocx && !editing && (
            <pre className="mv-readable whitespace-pre-wrap break-words m-0 leading-relaxed select-text">
              {textContent || '(Empty document)'}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
