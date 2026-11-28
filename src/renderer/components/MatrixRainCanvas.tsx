import React, { useEffect, useRef } from 'react';
import type { ThemeConfig } from '../../shared/types';
import { GLYPH_SETS } from '../registries/themeRegistry';

interface MatrixRainCanvasProps {
  theme: ThemeConfig;
  speed: number;
  density: number;
  intensity: number;
  opacity?: number;
}

export const MatrixRainCanvas: React.FC<MatrixRainCanvasProps> = ({
  theme,
  speed,
  density,
  intensity,
  opacity = 0.28,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || intensity <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const fontSize = Math.max(12, Math.round(24 - density));
    let cols = Math.ceil(width / fontSize);
    let drops: number[] = Array.from({ length: cols }, () => Math.random() * -50);
    let colSpeeds: number[] = Array.from({ length: cols }, () => 0.6 + Math.random() * 0.9);

    const handleResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      cols = Math.ceil(width / fontSize);
      drops = Array.from({ length: cols }, (_, i) => drops[i] ?? Math.random() * -50);
      colSpeeds = Array.from({ length: cols }, (_, i) => colSpeeds[i] ?? 0.6 + Math.random() * 0.9);
    };
    window.addEventListener('resize', handleResize);

    const glyphs = GLYPH_SETS[theme.glyphSet] || GLYPH_SETS.katakana;
    let lastTime = 0;
    const frameIntervalMs = Math.max(30, 130 - speed * 10);

    const draw = (time: number) => {
      animId = requestAnimationFrame(draw);
      // Pause rendering when window is minimized/hidden to keep CPU/RAM ultra-light
      if (document.hidden) return;
      if (time - lastTime < frameIntervalMs) return;
      lastTime = time;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
      ctx.fillRect(0, 0, width, height);

      ctx.font = `bold ${fontSize}px "VT323", "JetBrains Mono", monospace`;

      for (let i = 0; i < cols; i++) {
        if (density < 5 && i % 2 === 1) continue;

        const ch = glyphs[Math.floor(Math.random() * glyphs.length)];
        const x = i * fontSize;
        const y = Math.floor(drops[i]) * fontSize;

        if (y > 0 && y < height + fontSize) {
          ctx.fillStyle = Math.random() > 0.72 ? theme.rainHead : theme.rainColor;
          ctx.fillText(ch, x, y);
        }

        drops[i] += colSpeeds[i];
        if (y > height && Math.random() > 0.972) {
          drops[i] = Math.random() * -20;
        }
      }
    };

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    animId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', handleResize);
    };
  }, [theme.rainColor, theme.rainHead, theme.glyphSet, speed, density, intensity]);

  if (intensity <= 0) return null;

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none z-0"
      style={{
        opacity: Math.max(0.05, opacity * (intensity / 100)),
        imageRendering: 'pixelated',
      }}
    />
  );
};
