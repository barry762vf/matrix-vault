import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Star } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfBookViewerProps {
  item: VaultItem;
  bookmarks: number[];
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onToggleBookmark: (page: number) => void;
}

type FitMode = 'fit-height' | 'fit-width' | 'manual';

export const PdfBookViewer: React.FC<PdfBookViewerProps> = ({
  item,
  bookmarks,
  focusMode,
  onToggleFocusMode,
  onToggleBookmark,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [spreadMode, setSpreadMode] = useState(true);
  const [fitMode, setFitMode] = useState<FitMode>('fit-height');
  const [scale, setScale] = useState(1.25);
  const [nightInk, setNightInk] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flipKey, setFlipKey] = useState(0);
  const [flipDir, setFlipDir] = useState<'next' | 'prev' | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageSize, setStageSize] = useState({ w: 1000, h: 700 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 100 && r.height > 100) {
        setStageSize({ w: r.width, h: r.height });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError(null);
    setPage(1);
    setPageInput('1');

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted PDF blob');
        const bytes = await window.mvApi.readBlobBytes(item.file.blobId);
        if (cancelled) return;
        const task = pdfjsLib.getDocument({ data: bytes });
        loadedDoc = await task.promise;
        if (cancelled) {
          loadedDoc.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setSpreadMode(loadedDoc.numPages > 1);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to decrypt/render PDF');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      loadedDoc?.destroy();
    };
  }, [item.id, item.file?.blobId]);

  const leftPage = spreadMode ? (page % 2 === 0 ? page - 1 : page) : page;
  const rightPage = spreadMode ? leftPage + 1 : 0;

  useEffect(() => {
    setPageInput(String(leftPage));
  }, [leftPage]);

  // HiDPI crisp rendering with automatic Fit-to-Height / Fit-to-Width calculation
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    const renderTasks: pdfjsLib.RenderTask[] = [];

    const renderSingle = async (
      pageNum: number,
      canvas: HTMLCanvasElement | null,
      displayScale: number
    ) => {
      if (!canvas) return;
      if (pageNum < 1 || pageNum > pdfDoc.numPages) {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      const pdfPage = await pdfDoc.getPage(pageNum);
      if (cancelled) return;

      // Render at >= 2x HiDPI pixel density so PDF text is ALWAYS razor-sharp!
      const dpr = Math.max(2, window.devicePixelRatio || 1);
      const cssViewport = pdfPage.getViewport({ scale: displayScale });
      const renderViewport = pdfPage.getViewport({ scale: displayScale * dpr });

      canvas.width = Math.floor(renderViewport.width);
      canvas.height = Math.floor(renderViewport.height);
      canvas.style.width = `${Math.floor(cssViewport.width)}px`;
      canvas.style.height = `${Math.floor(cssViewport.height)}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const task = pdfPage.render({ canvasContext: ctx, viewport: renderViewport });
      renderTasks.push(task);
      await task.promise.catch(() => {});
    };

    (async () => {
      const refPage = await pdfDoc.getPage(leftPage);
      if (cancelled) return;
      const baseVp = refPage.getViewport({ scale: 1 });
      const availW = Math.max(300, stageSize.w - (spreadMode ? 96 : 64));
      const availH = Math.max(300, stageSize.h - 68);

      let effectiveScale = scale;
      if (fitMode === 'fit-height') {
        const scaleH = availH / baseVp.height;
        const scaleW = spreadMode ? availW / (baseVp.width * 2) : availW / baseVp.width;
        effectiveScale = Math.max(0.45, Math.min(scaleH, scaleW));
      } else if (fitMode === 'fit-width') {
        effectiveScale = Math.max(
          0.5,
          spreadMode ? availW / (baseVp.width * 2) : availW / baseVp.width
        );
      }

      if (fitMode !== 'manual') {
        setScale(Number(effectiveScale.toFixed(2)));
      }

      await Promise.all([
        renderSingle(leftPage, leftCanvasRef.current, effectiveScale),
        spreadMode && rightPage <= pdfDoc.numPages
          ? renderSingle(rightPage, rightCanvasRef.current, effectiveScale)
          : Promise.resolve(),
      ]);
    })();

    return () => {
      cancelled = true;
      for (const t of renderTasks) {
        try {
          t.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, leftPage, rightPage, spreadMode, fitMode, scale, stageSize.w, stageSize.h]);

  const turnPage = useCallback(
    (delta: number) => {
      const step = spreadMode ? delta * 2 : delta;
      const target = Math.max(1, Math.min(numPages, leftPage + step));
      if (target === leftPage) return;
      setFlipDir(delta > 0 ? 'next' : 'prev');
      setFlipKey((k) => k + 1);
      retroSfx.pageFlip();
      setPage(target);
    },
    [spreadMode, numPages, leftPage]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') turnPage(1);
      if (e.key === 'ArrowLeft') turnPage(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [turnPage]);

  const adjustZoom = (delta: number) => {
    setFitMode('manual');
    setScale((s) => Math.max(0.5, Math.min(3.0, Number((s + delta).toFixed(2)))));
  };

  const isBookmarked = bookmarks.includes(leftPage);

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Crisp Compact PDF Book Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-primary-bright)]">PDF BOOK</span>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number.parseInt(pageInput, 10);
              if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= numPages) {
                setFlipDir(parsed > leftPage ? 'next' : 'prev');
                setFlipKey((k) => k + 1);
                retroSfx.pageFlip();
                setPage(parsed);
              }
            }}
            className="flex items-center gap-1 text-xs font-mono"
          >
            <span className="text-[var(--mv-text-muted)]">PG</span>
            <input
              className="mv-input py-0.5 px-1.5 w-12 text-center text-xs"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
            />
            <span className="text-[var(--mv-text-muted)]">/ {numPages}</span>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${spreadMode ? 'mv-btn-primary' : ''}`}
            onClick={() => setSpreadMode((v) => !v)}
            disabled={numPages <= 1}
          >
            {spreadMode ? '2-PAGE' : '1-PAGE'}
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${fitMode === 'fit-height' ? 'mv-btn-primary' : ''}`}
            onClick={() => setFitMode('fit-height')}
            title="Fit full page height cleanly inside window"
          >
            FIT PAGE
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${fitMode === 'fit-width' ? 'mv-btn-primary' : ''}`}
            onClick={() => setFitMode('fit-width')}
            title="Fill full reading width"
          >
            FIT WIDTH
          </button>
          <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => adjustZoom(-0.2)}>
            −
          </button>
          <span className="text-xs font-mono w-11 text-center">{Math.round(scale * 100)}%</span>
          <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => adjustZoom(0.2)}>
            +
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${nightInk ? 'mv-btn-primary' : ''}`}
            onClick={() => setNightInk((v) => !v)}
            title="Invert white paper to dark Matrix reading ink"
          >
            {nightInk ? 'MATRIX INK' : 'PAPER INK'}
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${isBookmarked ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              onToggleBookmark(leftPage);
            }}
            disabled={numPages === 0}
            title="Bookmark page"
          >
            <Star size={12} fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${focusMode ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              onToggleFocusMode();
            }}
            title="Expand PDF Book to fill the full app window"
          >
            {focusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {focusMode ? 'EXIT FULL' : 'FULL VIEW'}
          </button>
          <button
            className="mv-btn py-1 px-2.5 text-[10px]"
            onClick={() => turnPage(-1)}
            disabled={leftPage <= 1}
          >
            <ChevronLeft size={13} /> PREV
          </button>
          <button
            className="mv-btn py-1 px-2.5 text-[10px]"
            onClick={() => turnPage(1)}
            disabled={spreadMode ? leftPage + 2 > numPages : leftPage >= numPages}
          >
            NEXT <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* Bookmarks Bar */}
      {bookmarks.length > 0 && (
        <div className="flex items-center gap-1.5 px-3 py-1 mv-pixel-box overflow-x-auto shrink-0">
          <span className="mv-font-ui text-[9px] text-[var(--mv-text-muted)]">BOOKMARKS:</span>
          {bookmarks.map((p) => (
            <button
              key={p}
              className="mv-btn py-0.5 px-2 text-[9px]"
              onClick={() => {
                setFlipDir(p > leftPage ? 'next' : 'prev');
                setFlipKey((k) => k + 1);
                retroSfx.pageFlip();
                setPage(p);
              }}
            >
              PG.{p}
            </button>
          ))}
        </div>
      )}

      {/* Physical Book Reader Surface */}
      <div
        ref={stageRef}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            adjustZoom(e.deltaY < 0 ? 0.15 : -0.15);
          }
        }}
        className="flex-1 min-h-0 mv-book-shell overflow-auto p-4 flex"
      >
        {loading && (
          <div className="m-auto mv-font-pixel text-xs animate-pulse text-[var(--mv-primary)]">
            DECRYPTING HIDPI PDF IN RAM...
          </div>
        )}
        {error && (
          <div className="m-auto text-center text-[var(--mv-danger)] mv-readable">
            <div className="mv-font-pixel text-xs mb-2">PDF DECODE ERROR</div>
            {error}
          </div>
        )}
        {!loading && !error && (
          <div
            key={flipKey}
            className={`m-auto flex items-stretch justify-center ${
              flipDir === 'next' ? 'mv-flip-next' : flipDir === 'prev' ? 'mv-flip-prev' : ''
            }`}
          >
            <div
              className={`flex flex-col items-center p-2 border-2 border-[var(--mv-border)] shadow-2xl ${
                nightInk ? 'bg-[#0b120d]' : 'bg-[#fafbf8]'
              }`}
            >
              <canvas
                ref={leftCanvasRef}
                className="block"
                style={
                  nightInk
                    ? { filter: 'invert(0.92) hue-rotate(110deg) contrast(1.06)' }
                    : undefined
                }
              />
              <div
                className={`text-[11px] font-mono mt-1 ${
                  nightInk ? 'text-[var(--mv-text-muted)]' : 'text-black/70'
                }`}
              >
                — {leftPage} —
              </div>
            </div>

            {spreadMode && rightPage <= numPages && (
              <>
                <div className="mv-book-spine" />
                <div
                  className={`flex flex-col items-center p-2 border-2 border-[var(--mv-border)] shadow-2xl ${
                    nightInk ? 'bg-[#0b120d]' : 'bg-[#fafbf8]'
                  }`}
                >
                  <canvas
                    ref={rightCanvasRef}
                    className="block"
                    style={
                      nightInk
                        ? { filter: 'invert(0.92) hue-rotate(110deg) contrast(1.06)' }
                        : undefined
                    }
                  />
                  <div
                    className={`text-[11px] font-mono mt-1 ${
                      nightInk ? 'text-[var(--mv-text-muted)]' : 'text-black/70'
                    }`}
                  >
                    — {rightPage} —
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
