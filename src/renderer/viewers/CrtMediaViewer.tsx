import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { VaultItem } from '../../shared/types';
import { buildStreamUrl, formatBytes } from '../registries/viewerRegistry';
import { retroSfx } from '../audio/retroSfx';

interface CrtMediaViewerProps {
  item: VaultItem;
  mode: 'video' | 'audio';
  streamToken: string;
  focusMode: boolean;
  onToggleFocusMode: () => void;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const mins = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CrtMediaViewer: React.FC<CrtMediaViewerProps> = ({
  item,
  mode,
  streamToken,
  focusMode,
  onToggleFocusMode,
}) => {
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [phosphorFilter, setPhosphorFilter] = useState(false);
  const [isAudioOnly, setIsAudioOnly] = useState(mode === 'audio');

  const mediaUrl = item.file
    ? buildStreamUrl(item.file.blobId, streamToken, item.file.mimeType)
    : '';

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setIsAudioOnly(mode === 'audio');
  }, [item.id, mode]);

  // Connect live Web Audio FFT analyzer for real-time Matrix spectrum visualizer
  const ensureAudioGraph = () => {
    const el = mediaRef.current;
    if (!el || audioCtxRef.current) return;
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaElementSource(el);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    } catch {
      // Fallback gracefully if MediaElementSource already attached
    }
  };

  useEffect(() => {
    return () => {
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [item.id]);

  // Real-time pixel spectrum animation loop when audio-only
  useEffect(() => {
    if (!isAudioOnly) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas || document.hidden) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#030805';
      ctx.fillRect(0, 0, w, h);

      // Grid lines
      ctx.strokeStyle = 'rgba(0, 255, 65, 0.12)';
      ctx.lineWidth = 1;
      for (let y = 20; y < h; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const primary = getComputedStyle(document.documentElement)
        .getPropertyValue('--mv-primary')
        .trim() || '#00ff41';
      const bright = getComputedStyle(document.documentElement)
        .getPropertyValue('--mv-primary-bright')
        .trim() || '#80ff9f';

      const analyser = analyserRef.current;
      const barCount = 24;
      const gap = 6;
      const barW = Math.floor((w - gap * (barCount + 1)) / barCount);

      let data: Uint8Array<ArrayBuffer>;
      if (analyser && playing) {
        data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        analyser.getByteFrequencyData(data);
      } else {
        data = new Uint8Array(new ArrayBuffer(barCount));
        const t = Date.now() / 320;
        for (let i = 0; i < barCount; i++) {
          data[i] = playing
            ? Math.floor(80 + Math.sin(t + i * 0.5) * 60 + Math.random() * 50)
            : Math.floor(14 + Math.sin(t * 0.4 + i * 0.4) * 8);
        }
      }

      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const barH = Math.max(8, Math.floor(val * (h - 24)));
        const x = gap + i * (barW + gap);
        const segments = Math.max(1, Math.floor(barH / 10));
        for (let s = 0; s < segments; s++) {
          const sy = h - 10 - (s + 1) * 10;
          ctx.fillStyle = s >= segments - 2 ? bright : primary;
          ctx.fillRect(x, sy, barW, 7);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [isAudioOnly, playing]);

  const togglePlay = async () => {
    const el = mediaRef.current;
    if (!el) return;
    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    if (el.paused) {
      await el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const seekTo = (sec: number) => {
    const el = mediaRef.current;
    if (!el || !Number.isFinite(duration)) return;
    el.currentTime = Math.max(0, Math.min(duration, sec));
  };

  const cycleRate = () => {
    const rates = [0.75, 1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(rate) + 1) % rates.length];
    setRate(next);
    if (mediaRef.current) mediaRef.current.playbackRate = next;
    retroSfx.click();
  };

  if (!item.file) return null;

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Top CRT Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2 h-2 bg-[var(--mv-primary)] animate-pulse" />
          <span className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
            {isAudioOnly ? 'CRT MATRIX AUDIO DECK' : 'CRT MATRIX VIDEO'}
          </span>
          <span className="text-xs text-[var(--mv-text-muted)] font-mono">
            RAM STREAM • ZERO DISK TEMP • {formatBytes(item.file.size)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!isAudioOnly && (
            <button
              className={`mv-btn py-1 px-2 text-[10px] ${phosphorFilter ? 'mv-btn-primary' : ''}`}
              onClick={() => setPhosphorFilter((v) => !v)}
            >
              {phosphorFilter ? 'PHOSPHOR FX: ON' : 'PHOSPHOR FX: OFF'}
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

      {/* Main CRT Viewport + 100% Custom Matrix Controls */}
      <div className="flex-1 min-h-0 mv-crt-bezel p-4 flex flex-col gap-3 overflow-hidden">
        <div className="flex-1 min-h-0 flex items-center justify-center relative overflow-hidden">
          <video
            ref={mediaRef}
            key={mediaUrl}
            src={mediaUrl}
            loop={loop}
            playsInline
            onClick={togglePlay}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDuration(v.duration || 0);
              v.volume = volume;
              v.playbackRate = rate;
              if (v.videoWidth === 0 || v.videoHeight === 0) {
                setIsAudioOnly(true);
              } else {
                setIsAudioOnly(false);
              }
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            className={
              isAudioOnly
                ? 'hidden'
                : 'max-h-full max-w-full w-auto h-full object-contain border-2 border-[var(--mv-border)] bg-black cursor-pointer'
            }
            style={
              phosphorFilter
                ? { filter: 'sepia(100%) hue-rotate(70deg) saturate(260%) contrast(1.1)' }
                : undefined
            }
          />

          {isAudioOnly && (
            <div className="w-full max-w-2xl mv-pixel-box p-6 flex flex-col items-center gap-4">
              <div className="w-full flex items-center justify-between text-[10px] mv-font-ui text-[var(--mv-text-muted)]">
                <span>MV-AUDIO // AES-256-GCM STREAM</span>
                <span>{playing ? '● DECODING SIGNAL' : '■ STANDBY'}</span>
              </div>
              <canvas
                ref={canvasRef}
                width={560}
                height={180}
                className="w-full h-44 border-2 border-[var(--mv-border)] bg-black"
                style={{ imageRendering: 'pixelated' }}
              />
              <div className="mv-font-ui text-sm text-[var(--mv-primary-bright)] text-center break-all mv-glow-text">
                {item.title}
              </div>
            </div>
          )}
        </div>

        {/* Custom Matrix Transport Controls (Zero Ugly White Browser Controls!) */}
        <div className="mv-pixel-box p-3 space-y-2.5 shrink-0">
          {/* Clickable Pixel Seek Bar */}
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-[var(--mv-primary-bright)] w-12">
              {fmtTime(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.05}
              value={currentTime}
              onChange={(e) => seekTo(Number(e.target.value))}
              className="mv-slider flex-1"
            />
            <span className="font-mono text-xs text-[var(--mv-text-muted)] w-12 text-right">
              {fmtTime(duration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button className="mv-btn mv-btn-primary px-4" onClick={togglePlay}>
                {playing ? '❚❚ PAUSE' : '▶ PLAY'}
              </button>
              <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => seekTo(currentTime - 10)}>
                -10s
              </button>
              <button className="mv-btn py-1 px-2 text-[10px]" onClick={() => seekTo(currentTime + 10)}>
                +10s
              </button>
              <button className="mv-btn py-1 px-2 text-[10px]" onClick={cycleRate}>
                {rate}x
              </button>
              <button
                className={`mv-btn py-1 px-2 text-[10px] ${loop ? 'mv-btn-primary' : ''}`}
                onClick={() => setLoop((v) => !v)}
              >
                {loop ? 'LOOP: ON' : 'LOOP: OFF'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                className="mv-btn py-1 px-2 text-[10px]"
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  if (mediaRef.current) mediaRef.current.muted = next;
                }}
              >
                {muted || volume === 0 ? 'VOL: MUTE' : `VOL: ${Math.round(volume * 100)}%`}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setMuted(v === 0);
                  if (mediaRef.current) {
                    mediaRef.current.volume = v;
                    mediaRef.current.muted = v === 0;
                  }
                }}
                className="mv-slider w-28"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
