import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, RotateCw } from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { buildStreamUrl, formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface PhotoBookViewerProps {
  item: VaultItem;
  albumPhotos: VaultItem[];
  streamToken: string;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onSelectPhoto: (photo: VaultItem) => void;
  onUpdateCaption: (itemId: string, caption: string) => void;
}

export const PhotoBookViewer: React.FC<PhotoBookViewerProps> = ({
  item,
  albumPhotos,
  streamToken,
  focusMode,
  onToggleFocusMode,
  onSelectPhoto,
  onUpdateCaption,
}) => {
  const photos = useMemo(
    () => (albumPhotos.length > 0 ? albumPhotos : [item]),
    [albumPhotos, item]
  );

  const activeIdx = Math.max(0, photos.findIndex((p) => p.id === item.id));
  const [spreadMode, setSpreadMode] = useState(photos.length > 1);
  const [flipKey, setFlipKey] = useState(0);
  const [flipDir, setFlipDir] = useState<'next' | 'prev' | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [albumMat, setAlbumMat] = useState<'dark' | 'cream'>('dark');
  const [showFooter, setShowFooter] = useState(true);
  const [slideshow, setSlideshow] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(item.file?.caption || '');

  useEffect(() => {
    setCaptionDraft(item.file?.caption || '');
    setZoom(1);
    setRotation(0);
  }, [item.id, item.file?.caption]);

  const leftIndex = spreadMode ? Math.floor(activeIdx / 2) * 2 : activeIdx;
  const leftPhoto = photos[leftIndex];
  const rightPhoto = spreadMode ? photos[leftIndex + 1] : undefined;

  const goStep = (delta: number) => {
    const step = spreadMode ? delta * 2 : delta;
    const nextIdx = Math.max(0, Math.min(photos.length - 1, leftIndex + step));
    if (nextIdx === leftIndex && !spreadMode) return;
    setFlipDir(delta > 0 ? 'next' : 'prev');
    setFlipKey((k) => k + 1);
    retroSfx.pageFlip();
    onSelectPhoto(photos[nextIdx]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') goStep(1);
      if (e.key === 'ArrowLeft') goStep(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!slideshow || photos.length <= 1) return;
    const timer = setInterval(() => {
      const next = (leftIndex + (spreadMode ? 2 : 1)) % photos.length;
      setFlipDir('next');
      setFlipKey((k) => k + 1);
      retroSfx.pageFlip();
      onSelectPhoto(photos[next]);
    }, 3500);
    return () => clearInterval(timer);
  }, [slideshow, leftIndex, spreadMode, photos, onSelectPhoto]);

  const renderPage = (photo: VaultItem | undefined, pageNum: number) => {
    if (!photo || !photo.file) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-6 border border-dashed border-[var(--mv-border)] opacity-45">
          <div className="mv-font-pixel text-xs">END OF ALBUM</div>
          <div className="text-sm mt-2">ADD MORE PHOTOS TO THIS FOLDER TO FILL THE BOOK</div>
        </div>
      );
    }

    const src = buildStreamUrl(photo.file.blobId, streamToken, photo.file.mimeType);
    const isCurrent = photo.id === item.id;

    return (
      <div
        onClick={() => onSelectPhoto(photo)}
        className={`flex-1 flex flex-col min-w-0 p-3 cursor-pointer transition-colors ${
          albumMat === 'cream'
            ? 'bg-[#e8e3d5] text-[#1a1a1a]'
            : isCurrent
              ? 'bg-[color-mix(in_srgb,var(--mv-primary)_6%,transparent)]'
              : ''
        }`}
      >
        <div
          className={`flex items-center justify-between text-xs mb-1.5 ${
            albumMat === 'cream' ? 'text-black/70' : 'text-[var(--mv-text-muted)]'
          }`}
        >
          <span className="truncate font-mono">{photo.title}</span>
          <span className="mv-font-ui text-[10px] shrink-0 ml-2">
            PG.{String(pageNum).padStart(2, '0')} • {formatBytes(photo.file.size)}
          </span>
        </div>

        <div
          className={`flex-1 min-h-0 flex items-center justify-center overflow-auto p-2 relative ${
            albumMat === 'cream'
              ? 'bg-[#d9d2bf] border-2 border-[#a89f87]'
              : 'bg-black/80 border-2 border-[var(--mv-border)]'
          }`}
        >
          <img
            src={src}
            alt={photo.title}
            draggable={false}
            className="max-h-full max-w-full object-contain transition-transform duration-150 shadow-xl"
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
            }}
          />
        </div>

        {photo.file.caption && (
          <div
            className={`mt-1.5 text-center text-xs italic truncate ${
              albumMat === 'cream' ? 'text-black/80' : 'text-[var(--mv-primary-bright)]'
            }`}
          >
            “{photo.file.caption}”
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-primary-bright)]">
            PHOTO BOOK
          </span>
          <span className="text-xs text-[var(--mv-text-muted)] font-mono">
            {spreadMode && rightPhoto
              ? `PAGES ${leftIndex + 1}–${leftIndex + 2} / ${photos.length}`
              : `PAGE ${activeIdx + 1} / ${photos.length}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${spreadMode ? 'mv-btn-primary' : ''}`}
            onClick={() => setSpreadMode((v) => !v)}
            disabled={photos.length <= 1}
          >
            {spreadMode ? '2-PAGE' : '1-PAGE'}
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate 90 degrees"
          >
            <RotateCw size={12} /> ROTATE
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setAlbumMat((m) => (m === 'dark' ? 'cream' : 'dark'))}
          >
            {albumMat === 'dark' ? 'ALBUM PAPER' : 'MATRIX DARK'}
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          >
            −
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setZoom(1)}
            title="Reset zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.25).toFixed(2))))}
          >
            +
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${slideshow ? 'mv-btn-primary' : ''}`}
            onClick={() => setSlideshow((v) => !v)}
            disabled={photos.length <= 1}
          >
            {slideshow ? 'STOP' : 'SHOW'}
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => setShowFooter((v) => !v)}
          >
            {showFooter ? 'HIDE BAR' : 'CAPTION'}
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
          <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => goStep(-1)} disabled={leftIndex <= 0}>
            <ChevronLeft size={13} /> PREV
          </button>
          <button
            className="mv-btn py-1 px-2 text-[10px]"
            onClick={() => goStep(1)}
            disabled={spreadMode ? leftIndex + 2 >= photos.length : leftIndex + 1 >= photos.length}
          >
            NEXT <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* Physical Photo Book */}
      <div className="flex-1 min-h-0 mv-book-shell relative overflow-hidden flex">
        <div
          key={flipKey}
          className={`flex-1 min-h-0 flex ${
            flipDir === 'next' ? 'mv-flip-next' : flipDir === 'prev' ? 'mv-flip-prev' : ''
          }`}
        >
          {renderPage(leftPhoto, leftIndex + 1)}
          {spreadMode && (
            <>
              <div className="mv-book-spine" />
              {renderPage(rightPhoto, leftIndex + 2)}
            </>
          )}
        </div>
      </div>

      {/* Collapsible Caption + Filmstrip */}
      {showFooter && (
        <div className="flex flex-col gap-2 mv-pixel-box p-2 shrink-0">
          <div className="flex items-center gap-2">
            <span className="mv-font-ui text-[10px] text-[var(--mv-text-muted)] shrink-0">
              CAPTION:
            </span>
            <input
              className="mv-input flex-1 py-1 text-xs"
              value={captionDraft}
              onChange={(e) => setCaptionDraft(e.target.value)}
              placeholder="Write an encrypted photo caption for this page..."
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onUpdateCaption(item.id, captionDraft);
                  retroSfx.success();
                }
              }}
            />
            <button
              className="mv-btn mv-btn-primary py-1"
              onClick={() => {
                onUpdateCaption(item.id, captionDraft);
                retroSfx.success();
              }}
            >
              SAVE
            </button>
          </div>

          {photos.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {photos.map((p, idx) => {
                const isVisible =
                  idx === leftIndex || (spreadMode && idx === leftIndex + 1);
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      setFlipDir(idx > leftIndex ? 'next' : 'prev');
                      setFlipKey((k) => k + 1);
                      retroSfx.pageFlip();
                      onSelectPhoto(p);
                    }}
                    className={`shrink-0 w-14 h-11 border-2 overflow-hidden bg-black relative ${
                      isVisible
                        ? 'border-[var(--mv-primary)] shadow-[0_0_8px_var(--mv-primary)]'
                        : 'border-[var(--mv-border)] opacity-65 hover:opacity-100'
                    }`}
                    title={p.title}
                  >
                    {p.file && (
                      <img
                        src={buildStreamUrl(p.file.blobId, streamToken, p.file.mimeType)}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span className="absolute bottom-0 right-0 bg-black/80 text-[9px] px-1 font-mono">
                      {idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
