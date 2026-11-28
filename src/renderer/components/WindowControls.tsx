import React, { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';

export const WindowControls: React.FC = () => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    window.mvApi.windowIsMaximized().then(setMaximized).catch(() => {});
    return window.mvApi.onWindowMaximizedChange(setMaximized);
  }, []);

  return (
    <div className="mv-no-drag flex items-center h-full ml-1">
      <button
        onClick={() => window.mvApi.windowMinimize()}
        className="w-10 h-full flex items-center justify-center text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-colors"
        title="Minimize"
      >
        <Minus size={14} />
      </button>
      <button
        onClick={async () => {
          const isMax = await window.mvApi.windowToggleMaximize();
          setMaximized(isMax);
        }}
        className="w-10 h-full flex items-center justify-center text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-colors"
        title={maximized ? 'Restore' : 'Maximize'}
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button
        onClick={() => window.mvApi.windowClose()}
        className="w-10 h-full flex items-center justify-center text-[var(--mv-text-muted)] hover:text-white hover:bg-rose-600/90 transition-colors"
        title="Close"
      >
        <X size={15} />
      </button>
    </div>
  );
};
