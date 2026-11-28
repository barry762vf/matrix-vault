import React, { useState } from 'react';
import type { MatrixGlyphSet, ThemeConfig, VaultSettings } from '../../shared/types';
import { BUILTIN_THEMES } from '../registries/themeRegistry';
import { retroSfx } from '../audio/retroSfx';

interface ThemeStudioModalProps {
  settings: VaultSettings;
  customThemes: ThemeConfig[];
  onUpdateSettings: (partial: Partial<VaultSettings>) => void;
  onSaveCustomTheme: (theme: ThemeConfig) => void;
  onDeleteCustomTheme: (themeId: string) => void;
  onClose: () => void;
}

export const ThemeStudioModal: React.FC<ThemeStudioModalProps> = ({
  settings,
  customThemes,
  onUpdateSettings,
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onClose,
}) => {
  const [tab, setTab] = useState<'presets' | 'creator' | 'fx'>('presets');
  const [draft, setDraft] = useState<ThemeConfig>({
    id: `custom-${Date.now()}`,
    name: 'MY MATRIX',
    description: 'Custom forged Matrix theme',
    bg: '#03080a',
    bgPanel: '#07141a',
    bgElevated: '#0d232e',
    primary: '#00ffaa',
    primaryBright: '#99ffdd',
    primaryDim: '#0f664a',
    accent: '#00e5ff',
    danger: '#ff3366',
    warning: '#ffcc00',
    border: '#17825f',
    text: '#d6fff0',
    textMuted: '#5ca38b',
    rainColor: '#00ffaa',
    rainHead: '#e6fff7',
    glyphSet: 'katakana',
    glowStrength: 80,
  });
  const [importJson, setImportJson] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const allThemes = [...BUILTIN_THEMES, ...customThemes];

  const handleSaveTheme = () => {
    const clean: ThemeConfig = {
      ...draft,
      id: `custom-${crypto.randomUUID().slice(0, 8)}`,
      name: draft.name.trim().toUpperCase() || 'CUSTOM MATRIX',
      builtin: false,
    };
    onSaveCustomTheme(clean);
    onUpdateSettings({ activeThemeId: clean.id });
    retroSfx.success();
    setStatusMsg(`Saved & activated theme "${clean.name}"`);
    setTab('presets');
  };

  const handleExportTheme = (t: ThemeConfig) => {
    const blob = new Blob([JSON.stringify(t, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t.id}.mvtheme.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = () => {
    try {
      const parsed = JSON.parse(importJson) as ThemeConfig;
      if (!parsed.primary || !parsed.bg || !parsed.name) {
        throw new Error('Missing required theme fields (name, bg, primary)');
      }
      const imported: ThemeConfig = {
        ...draft,
        ...parsed,
        id: `custom-${crypto.randomUUID().slice(0, 8)}`,
        builtin: false,
      };
      onSaveCustomTheme(imported);
      onUpdateSettings({ activeThemeId: imported.id });
      setImportJson('');
      setStatusMsg(`Imported theme "${imported.name}"`);
      retroSfx.success();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Invalid JSON');
      retroSfx.error();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="mv-pixel-box w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--mv-border)] bg-black/50">
          <div className="flex items-center gap-3">
            <span className="mv-font-pixel text-xs text-[var(--mv-primary-bright)]">
              MATRIX THEME & FX STUDIO
            </span>
          </div>
          <button className="mv-btn py-1 px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="flex gap-2 px-4 pt-3 border-b border-[var(--mv-border)] pb-3">
          <button
            className={`mv-btn ${tab === 'presets' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('presets')}
          >
            THEMES ({allThemes.length})
          </button>
          <button
            className={`mv-btn ${tab === 'fx' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('fx')}
          >
            RAIN, CRT & AUDIO FX
          </button>
          <button
            className={`mv-btn ${tab === 'creator' ? 'mv-btn-primary' : ''}`}
            onClick={() => setTab('creator')}
          >
            + CUSTOM THEME CREATOR
          </button>
        </div>

        {statusMsg && (
          <div className="mx-4 mt-3 px-3 py-1.5 border border-[var(--mv-primary)] text-xs font-mono text-[var(--mv-primary-bright)]">
            {statusMsg}
          </div>
        )}

        <div className="p-4 overflow-auto flex-1">
          {tab === 'presets' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {allThemes.map((t) => {
                const active = settings.activeThemeId === t.id;
                return (
                  <div
                    key={t.id}
                    onClick={() => {
                      retroSfx.click();
                      onUpdateSettings({ activeThemeId: t.id });
                    }}
                    className={`p-3 border-2 cursor-pointer transition-all ${
                      active ? 'border-white' : 'border-[var(--mv-border)] hover:border-[var(--mv-primary)]'
                    }`}
                    style={{ backgroundColor: t.bgPanel }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="mv-font-pixel text-[10px]" style={{ color: t.primaryBright }}>
                        {t.name}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="w-3.5 h-3.5 inline-block border border-black" style={{ background: t.primary }} />
                        <span className="w-3.5 h-3.5 inline-block border border-black" style={{ background: t.accent }} />
                        <span className="w-3.5 h-3.5 inline-block border border-black" style={{ background: t.bg }} />
                      </div>
                    </div>
                    <div className="text-xs font-mono mt-1.5" style={{ color: t.textMuted }}>
                      {t.description}
                    </div>
                    <div className="flex items-center justify-between mt-3">
                      <span className="text-[10px] font-mono uppercase" style={{ color: t.primary }}>
                        GLYPHS: {t.glyphSet} {active ? '• ACTIVE' : ''}
                      </span>
                      <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="mv-btn py-0.5 px-1.5 text-[9px]"
                          onClick={() => handleExportTheme(t)}
                        >
                          JSON
                        </button>
                        {!t.builtin && (
                          <button
                            className="mv-btn mv-btn-danger py-0.5 px-1.5 text-[9px]"
                            onClick={() => onDeleteCustomTheme(t.id)}
                          >
                            DEL
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'fx' && (
            <div className="space-y-4 mv-readable text-xs max-w-xl">
              <div className="bg-black/50 border border-[var(--mv-border)] p-4 space-y-3">
                <label className="flex flex-col gap-1">
                  <div className="flex justify-between">
                    <span>MATRIX FX & GLOW INTENSITY</span>
                    <span className="text-[var(--mv-primary-bright)]">{settings.fxIntensity}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={settings.fxIntensity}
                    onChange={(e) => onUpdateSettings({ fxIntensity: Number(e.target.value) })}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex justify-between">
                    <span>CODE RAIN SPEED</span>
                    <span className="text-[var(--mv-primary-bright)]">{settings.rainSpeed} / 10</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={settings.rainSpeed}
                    onChange={(e) => onUpdateSettings({ rainSpeed: Number(e.target.value) })}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex justify-between">
                    <span>CODE RAIN DENSITY</span>
                    <span className="text-[var(--mv-primary-bright)]">{settings.rainDensity} / 10</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={settings.rainDensity}
                    onChange={(e) => onUpdateSettings({ rainDensity: Number(e.target.value) })}
                  />
                </label>
              </div>

              <div className="bg-black/50 border border-[var(--mv-border)] p-4 space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>CRT SCANLINES OVERLAY</span>
                  <input
                    type="checkbox"
                    checked={settings.scanlinesEnabled}
                    onChange={(e) => onUpdateSettings({ scanlinesEnabled: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>HIGH-LEGIBILITY BODY FONT (DOCUMENTS / EXCEL / NOTES)</span>
                  <input
                    type="checkbox"
                    checked={settings.readableBodyFont}
                    onChange={(e) => onUpdateSettings({ readableBodyFont: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>8-BIT RETRO SOUND FX (CLICKS, PAGE FLIPS, UNLOCK CHIME)</span>
                  <input
                    type="checkbox"
                    checked={settings.soundEnabled}
                    onChange={(e) => {
                      retroSfx.enabled = e.target.checked;
                      onUpdateSettings({ soundEnabled: e.target.checked });
                      if (e.target.checked) retroSfx.success();
                    }}
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'creator' && (
            <div className="space-y-4 mv-readable text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span>THEME NAME</span>
                  <input
                    className="mv-input"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>MATRIX RAIN GLYPHS</span>
                  <select
                    className="mv-input"
                    value={draft.glyphSet}
                    onChange={(e) =>
                      setDraft({ ...draft, glyphSet: e.target.value as MatrixGlyphSet })
                    }
                  >
                    <option value="katakana">Katakana (Classic Matrix)</option>
                    <option value="hex">Hexadecimal</option>
                    <option value="binary">Binary 0/1</option>
                    <option value="blocks">Pixel Blocks</option>
                    <option value="cipher">Cipher Runes</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 bg-black/50 p-3 border border-[var(--mv-border)]">
                {(
                  [
                    ['bg', 'Background'],
                    ['bgPanel', 'Panel BG'],
                    ['bgElevated', 'Card BG'],
                    ['primary', 'Primary'],
                    ['primaryBright', 'Bright Glow'],
                    ['accent', 'Accent'],
                    ['border', 'Pixel Border'],
                    ['rainColor', 'Rain Glyphs'],
                  ] as Array<[keyof ThemeConfig, string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex flex-col gap-1">
                    <span className="text-[10px] text-[var(--mv-text-muted)]">{label}</span>
                    <input
                      type="color"
                      value={String(draft[key])}
                      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                      className="w-full h-8 bg-black border border-[var(--mv-border)] cursor-pointer"
                    />
                  </label>
                ))}
              </div>

              <button className="mv-btn mv-btn-primary" onClick={handleSaveTheme}>
                SAVE & APPLY CUSTOM THEME
              </button>

              <div className="border-t border-[var(--mv-border)] pt-3 space-y-2">
                <span className="mv-font-ui text-[10px] text-[var(--mv-text-muted)]">
                  IMPORT .MVTHEME.JSON
                </span>
                <textarea
                  className="mv-input w-full h-24 font-mono"
                  placeholder="Paste theme JSON here..."
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                />
                <button className="mv-btn" onClick={handleImportJson} disabled={!importJson.trim()}>
                  IMPORT THEME JSON
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
