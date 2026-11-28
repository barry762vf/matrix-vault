import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2 } from 'lucide-react';
import JSZip from 'jszip';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface ParsedSlide {
  index: number;
  title: string;
  paragraphs: string[];
  tables: string[][][];
  images: string[];
  notes: string;
}

interface PptxBookViewerProps {
  item: VaultItem;
  focusMode: boolean;
  onToggleFocusMode: () => void;
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

export const PptxBookViewer: React.FC<PptxBookViewerProps> = ({
  item,
  focusMode,
  onToggleFocusMode,
}) => {
  const [slides, setSlides] = useState<ParsedSlide[]>([]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [spreadMode, setSpreadMode] = useState(false);
  const [showNotes, setShowNotes] = useState(true);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flipKey, setFlipKey] = useState(0);
  const [flipDir, setFlipDir] = useState<'next' | 'prev' | null>(null);

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    setLoading(true);
    setError(null);
    setActiveSlide(0);
    setLightboxImg(null);

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted PPTX blob');
        const bytes = await window.mvApi.readBlobBytes(item.file.blobId);
        if (cancelled) return;

        const zip = await JSZip.loadAsync(bytes);
        const slideFiles = Object.keys(zip.files)
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
          .sort((a, b) => {
            const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
            const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
            return na - nb;
          });

        if (slideFiles.length === 0) {
          throw new Error('No slides found inside this PowerPoint deck');
        }

        const parser = new DOMParser();
        const parsed: ParsedSlide[] = [];

        for (let i = 0; i < slideFiles.length; i++) {
          const fileName = slideFiles[i];
          const slideNum = fileName.match(/slide(\d+)\.xml/i)?.[1] || String(i + 1);
          const xmlText = await zip.file(fileName)!.async('text');
          const doc = parser.parseFromString(xmlText, 'application/xml');

          // Detect explicit title placeholder if present
          let explicitTitle = '';
          const spEls = getElementsByLocalName(doc, 'sp');
          const bodyParas: string[] = [];
          for (const sp of spEls) {
            const ph = getElementsByLocalName(sp, 'ph')[0];
            const phType = ph?.getAttribute('type') || '';
            const spLines = getElementsByLocalName(sp, 'p')
              .map((p) =>
                getElementsByLocalName(p, 't')
                  .map((t) => t.textContent || '')
                  .join('')
                  .trim()
              )
              .filter(Boolean);

            if ((phType === 'title' || phType === 'ctrTitle') && !explicitTitle && spLines.length > 0) {
              explicitTitle = spLines.join(' ');
            } else {
              bodyParas.push(...spLines);
            }
          }

          const title = explicitTitle || bodyParas[0] || `SLIDE ${i + 1}`;
          const paragraphs = explicitTitle ? bodyParas : bodyParas.slice(1);

          // Extract tables
          const tables: string[][][] = [];
          for (const tbl of getElementsByLocalName(doc, 'tbl')) {
            const rows: string[][] = [];
            for (const tr of getElementsByLocalName(tbl, 'tr')) {
              const cells: string[] = [];
              for (const tc of getElementsByLocalName(tr, 'tc')) {
                const text = getElementsByLocalName(tc, 't')
                  .map((t) => t.textContent || '')
                  .join(' ')
                  .trim();
                cells.push(text);
              }
              if (cells.length > 0) rows.push(cells);
            }
            if (rows.length > 0) tables.push(rows);
          }

          // Extract embedded images & speaker notes via rels
          const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
          const images: string[] = [];
          let notes = '';

          const relsFile = zip.file(relsPath);
          if (relsFile) {
            const relsXml = await relsFile.async('text');
            const relsDoc = parser.parseFromString(relsXml, 'application/xml');
            const relEls = getElementsByLocalName(relsDoc, 'Relationship');
            for (const rel of relEls) {
              const type = rel.getAttribute('Type') || '';
              const target = rel.getAttribute('Target') || '';
              const normalized = target.replace(/^(\.\.\/)+/, 'ppt/');

              if (type.includes('/image') && zip.file(normalized)) {
                const imgBytes = await zip.file(normalized)!.async('uint8array');
                const ext = normalized.split('.').pop()?.toLowerCase() || 'png';
                const mime =
                  ext === 'jpg' || ext === 'jpeg'
                    ? 'image/jpeg'
                    : ext === 'svg'
                      ? 'image/svg+xml'
                      : `image/${ext}`;
                const url = URL.createObjectURL(
                  new Blob([new Uint8Array(imgBytes)], { type: mime })
                );
                objectUrls.push(url);
                images.push(url);
              } else if (type.includes('/notesSlide') && zip.file(normalized)) {
                const notesXml = await zip.file(normalized)!.async('text');
                const notesDoc = parser.parseFromString(notesXml, 'application/xml');
                notes = getElementsByLocalName(notesDoc, 't')
                  .map((t) => t.textContent || '')
                  .join(' ')
                  .trim();
              }
            }
          }

          parsed.push({ index: i + 1, title, paragraphs, tables, images, notes });
        }

        if (!cancelled) {
          setSlides(parsed);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to parse PPTX offline');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      for (const u of objectUrls) URL.revokeObjectURL(u);
    };
  }, [item.id, item.file?.blobId]);

  const leftIndex = spreadMode ? Math.floor(activeSlide / 2) * 2 : activeSlide;
  const rightIndex = spreadMode && leftIndex + 1 < slides.length ? leftIndex + 1 : null;

  const turn = (delta: number) => {
    const step = spreadMode ? delta * 2 : delta;
    const next = Math.max(0, Math.min(slides.length - 1, leftIndex + step));
    if (next === leftIndex) return;
    setFlipDir(delta > 0 ? 'next' : 'prev');
    setFlipKey((k) => k + 1);
    retroSfx.pageFlip();
    setActiveSlide(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') turn(1);
      if (e.key === 'ArrowLeft') turn(-1);
      if (e.key === 'Escape' && lightboxImg) setLightboxImg(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const renderSlidePage = (slide: ParsedSlide | undefined) => {
    if (!slide) {
      return (
        <div className="flex-1 flex items-center justify-center border border-dashed border-[var(--mv-border)] opacity-45 p-6">
          <span className="mv-font-pixel text-xs">END OF DECK</span>
        </div>
      );
    }

    const isImageHero = slide.images.length > 0 && slide.paragraphs.length <= 2;

    return (
      <div className="flex-1 min-w-0 flex flex-col bg-[color-mix(in_srgb,var(--mv-bg-panel)_96%,#000)] border-2 border-[var(--mv-border)] p-4 overflow-auto shadow-xl">
        {/* Slide Header */}
        <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--mv-border)] pb-2 mb-3 shrink-0">
          <h2 className="mv-font-ui text-sm md:text-base text-[var(--mv-primary-bright)] mv-glow-text truncate">
            {slide.title}
          </h2>
          <span className="mv-font-pixel text-[9px] px-2 py-1 border border-[var(--mv-border)] text-[var(--mv-warning)] shrink-0">
            #{String(slide.index).padStart(2, '0')}
          </span>
        </div>

        {/* Slide Content */}
        <div className="flex-1 min-h-0 flex flex-col gap-3 mv-readable">
          {slide.paragraphs.length > 0 && (
            <ul className="space-y-1.5 list-none pl-0 m-0">
              {slide.paragraphs.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <ChevronRight size={14} className="text-[var(--mv-primary)] mt-0.5 shrink-0" />
                  <span className="break-words">{line}</span>
                </li>
              ))}
            </ul>
          )}

          {slide.images.length > 0 && (
            <div
              className={`grid gap-3 ${
                slide.images.length === 1 || spreadMode ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
              } ${isImageHero ? 'flex-1 min-h-0' : ''}`}
            >
              {slide.images.map((src, i) => (
                <div
                  key={i}
                  onClick={() => setLightboxImg(src)}
                  className="border-2 border-[var(--mv-border)] bg-black/80 p-2 flex items-center justify-center cursor-zoom-in hover:border-[var(--mv-primary)] transition-colors"
                  title="Click to zoom image full-size"
                >
                  <img
                    src={src}
                    alt=""
                    className={`w-full object-contain ${isImageHero ? 'max-h-[58vh]' : 'max-h-[38vh]'}`}
                  />
                </div>
              ))}
            </div>
          )}

          {slide.tables.map((table, ti) => (
            <div key={ti} className="overflow-x-auto border-2 border-[var(--mv-border)]">
              <table className="w-full text-left border-collapse text-xs">
                <tbody>
                  {table.map((row, ri) => (
                    <tr
                      key={ri}
                      className={
                        ri === 0
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_18%,transparent)] font-bold'
                          : 'border-t border-[var(--mv-border)]'
                      }
                    >
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className="p-2 border-r border-[var(--mv-border)] last:border-r-0"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

          {slide.paragraphs.length === 0 &&
            slide.images.length === 0 &&
            slide.tables.length === 0 && (
              <div className="m-auto text-sm text-[var(--mv-text-muted)] italic">
                (Visual / title-only slide)
              </div>
            )}
        </div>
      </div>
    );
  };

  const currentSlideObj = slides[leftIndex];
  const slideCounterText =
    slides.length === 0
      ? '0 / 0'
      : spreadMode && rightIndex !== null
        ? `SLIDES ${leftIndex + 1}–${rightIndex + 1} / ${slides.length}`
        : `SLIDE ${leftIndex + 1} / ${slides.length}`;

  return (
    <div className="flex flex-col h-full gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-warning)]">SLIDE BOOK</span>
          <span className="text-xs text-[var(--mv-text-muted)] font-mono">{slideCounterText}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${spreadMode ? 'mv-btn-primary' : ''}`}
            onClick={() => setSpreadMode((v) => !v)}
            disabled={slides.length <= 1}
          >
            {spreadMode ? '2-SLIDE BOOK' : '1-SLIDE BOOK'}
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setShowNotes((v) => !v)}
          >
            {showNotes ? 'HIDE NOTES' : 'NOTES'}
          </button>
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
          <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => turn(-1)} disabled={leftIndex <= 0}>
            <ChevronLeft size={13} /> PREV
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => turn(1)}
            disabled={spreadMode ? leftIndex + 2 >= slides.length : leftIndex + 1 >= slides.length}
          >
            NEXT <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* Book-Sized PowerPoint Flipbook */}
      <div className="flex-1 min-h-0 mv-book-shell p-3 flex overflow-hidden">
        {loading && (
          <div className="m-auto mv-font-pixel text-xs animate-pulse">
            UNPACKING ENCRYPTED SLIDES IN RAM...
          </div>
        )}
        {error && (
          <div className="m-auto text-center text-[var(--mv-danger)] mv-readable">
            <div className="mv-font-pixel text-xs mb-2">SLIDE DECK ERROR</div>
            {error}
          </div>
        )}
        {!loading && !error && (
          <div
            key={flipKey}
            className={`flex-1 min-h-0 flex gap-2 ${
              flipDir === 'next' ? 'mv-flip-next' : flipDir === 'prev' ? 'mv-flip-prev' : ''
            }`}
          >
            {renderSlidePage(slides[leftIndex])}
            {spreadMode && (
              <>
                <div className="mv-book-spine" />
                {renderSlidePage(slides[leftIndex + 1])}
              </>
            )}
          </div>
        )}
      </div>

      {/* Speaker Notes & Synchronized Slide Strip */}
      {!loading && !error && (
        <div className="mv-pixel-box p-2 flex flex-col gap-1.5 shrink-0">
          {showNotes && currentSlideObj?.notes && (
            <div className="text-xs mv-readable border-b border-[var(--mv-border)] pb-1.5 text-[var(--mv-text-muted)]">
              <span className="mv-font-ui text-[10px] text-[var(--mv-primary)] mr-2">NOTES:</span>
              {currentSlideObj.notes}
            </div>
          )}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {slides.map((s, idx) => {
              const isVisible = idx === leftIndex || (spreadMode && idx === rightIndex);
              return (
                <button
                  key={s.index}
                  onClick={() => {
                    setFlipDir(idx > leftIndex ? 'next' : 'prev');
                    setFlipKey((k) => k + 1);
                    retroSfx.pageFlip();
                    setActiveSlide(idx);
                  }}
                  className={`shrink-0 px-2.5 py-1 border-2 text-left max-w-[155px] ${
                    isVisible
                      ? 'border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_22%,black)] text-[var(--mv-primary-bright)]'
                      : 'border-[var(--mv-border)] opacity-65 hover:opacity-100'
                  }`}
                >
                  <div className="mv-font-pixel text-[8px] text-[var(--mv-warning)]">#{s.index}</div>
                  <div className="text-xs truncate font-mono">{s.title}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Full-Size Slide Image Lightbox */}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-6 cursor-zoom-out"
          onClick={() => setLightboxImg(null)}
        >
          <div className="mb-2 mv-font-pixel text-[10px] text-[var(--mv-primary)]">
            CLICK ANYWHERE OR PRESS ESC TO CLOSE ZOOM
          </div>
          <img
            src={lightboxImg}
            alt=""
            className="max-h-[88vh] max-w-[92vw] object-contain border-2 border-[var(--mv-primary)] shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
