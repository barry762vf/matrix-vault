import React from 'react';
import { PixelWhiteRabbit } from './PixelIcons';

interface QuickGuideModalProps {
  onClose: () => void;
}

export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="mv-pixel-box w-full max-w-2xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--mv-border)] bg-black/55">
          <div className="flex items-center gap-2.5">
            <PixelWhiteRabbit size={24} className="text-[var(--mv-primary-bright)]" />
            <span className="mv-font-pixel text-xs text-[var(--mv-primary-bright)] mv-glow-text">
              WAKE UP, OPERATOR // MV QUICK GUIDE
            </span>
          </div>
          <button className="mv-btn py-1 px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="p-5 overflow-auto space-y-4 mv-readable text-xs">
          <div className="bg-black/60 border border-[var(--mv-primary)] p-3 font-mono text-[var(--mv-primary-bright)]">
            &quot;Follow the white rabbit. Everything inside MV is encrypted with AES-256-GCM &amp;
            scrypt — no person or AI scanning your disk can read filenames, folders, or files.&quot;
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-black/50 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-pixel text-[9px] text-[var(--mv-accent)]">
                1. ADDING OR MOVING FROM PC
              </div>
              <p className="text-[var(--mv-text-muted)] m-0">
                Click <strong>+ IMPORT / MOVE PC</strong> (or drag-and-drop) to encrypt any file or
                entire folder. Choose <strong>Safe Move</strong> to verify SHA-256 and cleanly
                remove the original from your PC — you can always restore it back via{' '}
                <strong>LOGS / RETURN</strong>.
              </p>
            </div>

            <div className="bg-black/50 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-pixel text-[9px] text-[var(--mv-accent)]">
                2. RIGHT-CLICK EVERYTHING
              </div>
              <p className="text-[var(--mv-text-muted)] m-0">
                Right-click any <strong>item</strong>, <strong>folder</strong>, or empty space to
                Rename, Move to another folder, Return to PC, Star, Export, or Trash. You can also{' '}
                <strong>drag any item card directly onto a sidebar folder</strong> to move it!
              </p>
            </div>

            <div className="bg-black/50 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-pixel text-[9px] text-[var(--mv-accent)]">
                3. PHYSICAL VIEWERS &amp; FULL VIEW
              </div>
              <p className="text-[var(--mv-text-muted)] m-0">
                Photos open as Photo Books, PDFs &amp; PPTX as Flipbooks, Excel as Clipped Sheets,
                HTML in a <strong>Secret Offline Browser</strong>, and Audio/Video in a custom
                Matrix CRT Deck. Click <strong>⤢ FULL VIEW</strong> inside any viewer to expand to
                full window!
              </p>
            </div>

            <div className="bg-black/50 border border-[var(--mv-border)] p-3 space-y-1.5">
              <div className="mv-font-pixel text-[9px] text-[var(--mv-accent)]">
                4. SHORTCUTS &amp; PANIC LOCK
              </div>
              <p className="text-[var(--mv-text-muted)] m-0">
                <strong>Ctrl+K</strong>: Instant Search Command Palette
                <br />
                <strong>Ctrl+Shift+L</strong>: Global Panic Lock (wipes RAM keys &amp; clipboard)
                <br />
                <strong>← / →</strong>: Flip Book &amp; Slide pages
                <br />
                <strong>Ctrl + Wheel</strong>: Zoom HiDPI PDF pages
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button className="mv-btn mv-btn-primary px-5 py-2" onClick={onClose}>
              ENTER THE CONSTRUCT
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
