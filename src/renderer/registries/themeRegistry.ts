import type { MatrixGlyphSet, ThemeConfig } from '../../shared/types';

/**
 * 5 Curated Studio-Grade Obsidian Matrix Palettes (zero neon glare, calibrated OLED contrast).
 */
export const BUILTIN_THEMES: ThemeConfig[] = [
  {
    id: 'phosphor-green',
    name: 'Obsidian Matrix',
    description: 'Flagship true-black obsidian with calm emerald signal accents',
    builtin: true,
    bg: '#050807',
    bgPanel: '#0a100e',
    bgElevated: '#101815',
    primary: '#10e87a',
    primaryBright: '#6ef5ae',
    primaryDim: '#0d4429',
    accent: '#2dd4bf',
    danger: '#f43f5e',
    warning: '#f59e0b',
    border: '#192922',
    text: '#eef5f1',
    textMuted: '#7d9489',
    rainColor: '#10b981',
    rainHead: '#c6f8df',
    glyphSet: 'katakana',
    glowStrength: 48,
  },
  {
    id: 'neo-cyan',
    name: 'Midnight Cobalt',
    description: 'Deep studio navy paired with crisp glacial blue telemetry',
    builtin: true,
    bg: '#060910',
    bgPanel: '#0b111b',
    bgElevated: '#111a28',
    primary: '#38bdf8',
    primaryBright: '#93ddfd',
    primaryDim: '#123e57',
    accent: '#22d3ee',
    danger: '#fb7185',
    warning: '#fbbf24',
    border: '#1a2a3e',
    text: '#eef5fc',
    textMuted: '#7f97ae',
    rainColor: '#0ea5e9',
    rainHead: '#d8f1fe',
    glyphSet: 'hex',
    glowStrength: 46,
  },
  {
    id: 'amber-crt',
    name: 'Carbon Amber',
    description: 'Warm carbon graphite balanced with refined gold highlights',
    builtin: true,
    bg: '#090806',
    bgPanel: '#110f0c',
    bgElevated: '#191611',
    primary: '#f59e0b',
    primaryBright: '#fcd34d',
    primaryDim: '#573a0a',
    accent: '#fb923c',
    danger: '#f43f5e',
    warning: '#facc15',
    border: '#2b2419',
    text: '#f7f3eb',
    textMuted: '#9e907b',
    rainColor: '#d97706',
    rainHead: '#fef3c7',
    glyphSet: 'binary',
    glowStrength: 44,
  },
  {
    id: 'red-pill',
    name: 'Crimson Cipher',
    description: 'Matte charcoal obsidian with disciplined ruby accents',
    builtin: true,
    bg: '#090607',
    bgPanel: '#120c0e',
    bgElevated: '#1a1114',
    primary: '#f43f5e',
    primaryBright: '#fda4af',
    primaryDim: '#5c1826',
    accent: '#fb7185',
    danger: '#ef4444',
    warning: '#f59e0b',
    border: '#2e1b21',
    text: '#f8eff1',
    textMuted: '#9e8188',
    rainColor: '#e11d48',
    rainHead: '#ffe4e6',
    glyphSet: 'cipher',
    glowStrength: 46,
  },
  {
    id: 'monochrome-hacker',
    name: 'Graphite Mono',
    description: 'Pure neutral dark slate and razor-sharp monochrome contrast',
    builtin: true,
    bg: '#08080a',
    bgPanel: '#101013',
    bgElevated: '#18181c',
    primary: '#e4e4e7',
    primaryBright: '#ffffff',
    primaryDim: '#3f3f46',
    accent: '#a1a1aa',
    danger: '#f43f5e',
    warning: '#eab308',
    border: '#26262b',
    text: '#fafafa',
    textMuted: '#8a8a94',
    rainColor: '#71717a',
    rainHead: '#f4f4f5',
    glyphSet: 'binary',
    glowStrength: 28,
  },
];

const LEGACY_THEME_FALLBACKS: Record<string, string> = {
  'ghost-void': 'neo-cyan',
  'golden-cipher': 'amber-crt',
  'biohazard-emerald': 'phosphor-green',
};

export const GLYPH_SETS: Record<MatrixGlyphSet, string> = {
  katakana: 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789MV',
  hex: '0123456789ABCDEF',
  binary: '01',
  blocks: '▪▫■□◆●01',
  cipher: '∆ΩΣΦΨ0123456789ABCDEF',
};

export function resolveTheme(themeId: string, _customThemes: ThemeConfig[] = []): ThemeConfig {
  const mappedId = LEGACY_THEME_FALLBACKS[themeId] || themeId;
  return BUILTIN_THEMES.find((t) => t.id === mappedId) || BUILTIN_THEMES[0];
}

export function applyThemeToDocument(
  theme: ThemeConfig,
  opts: { readableBodyFont: boolean; fxIntensity: number; scanlinesEnabled: boolean }
): void {
  const root = document.documentElement;
  root.style.setProperty('--mv-bg', theme.bg);
  root.style.setProperty('--mv-bg-panel', theme.bgPanel);
  root.style.setProperty('--mv-bg-elevated', theme.bgElevated);
  root.style.setProperty('--mv-primary', theme.primary);
  root.style.setProperty('--mv-primary-bright', theme.primaryBright);
  root.style.setProperty('--mv-primary-dim', theme.primaryDim);
  root.style.setProperty('--mv-accent', theme.accent);
  root.style.setProperty('--mv-danger', theme.danger);
  root.style.setProperty('--mv-warning', theme.warning);
  root.style.setProperty('--mv-border', theme.border);
  root.style.setProperty('--mv-text', theme.text);
  root.style.setProperty('--mv-text-muted', theme.textMuted);
  const glowFactor = (theme.glowStrength / 100) * (opts.fxIntensity / 100);
  root.style.setProperty('--mv-glow-px', `${Math.round(16 * glowFactor)}px`);
  root.style.setProperty(
    '--mv-scanline-opacity',
    opts.scanlinesEnabled ? String(0.045 * (opts.fxIntensity / 100)) : '0'
  );
  root.dataset.readableFont = opts.readableBodyFont ? 'true' : 'false';
}
