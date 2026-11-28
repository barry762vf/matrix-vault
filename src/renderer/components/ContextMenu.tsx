import React, { useEffect } from 'react';
import { retroSfx } from '../audio/retroSfx';

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, title, items, onClose }) => {
  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [onClose]);

  const menuW = 240;
  const estH = items.length * 34 + (title ? 34 : 14);
  const left = Math.min(x, Math.max(8, window.innerWidth - menuW - 10));
  const top = Math.min(y, Math.max(8, window.innerHeight - estH - 10));

  return (
    <div
      className="fixed z-[100] mv-glass p-1.5 min-w-[224px] max-w-[260px] mv-fade-in"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {title && (
        <div className="px-2.5 py-1.5 mb-1 border-b border-[var(--mv-border)] text-[11px] font-semibold text-[var(--mv-text-muted)] truncate">
          {title}
        </div>
      )}
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && <div className="my-1 border-t border-[var(--mv-border)]" />}
          <button
            disabled={item.disabled}
            onClick={() => {
              retroSfx.click();
              item.onClick();
              onClose();
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[12.5px] flex items-center justify-between gap-2 transition-colors disabled:opacity-40 ${
              item.danger
                ? 'text-rose-400 hover:bg-rose-500/15'
                : 'text-[var(--mv-text)] hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="truncate">{item.label}</span>
            {item.shortcut && (
              <span className="text-[11px] text-[var(--mv-text-muted)] shrink-0">
                {item.shortcut}
              </span>
            )}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};
