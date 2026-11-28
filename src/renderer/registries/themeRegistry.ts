import type { MatrixGlyphSet, ThemeConfig } from '../../shared/types';

export const BUILTIN_THEMES: ThemeConfig[] = [
  {
    id: 'phosphor-green',
    name: 'Emerald Matrix',
    description: 'Deep obsidian glass with refined emerald phosphor accents',
    builtin: true,
    bg: '#060908',
    bgPanel: '#0b110e',
    bgElevated: '#111a16',
    primary: '#10e87a',
    primaryBright: '#7effb8',
    primaryDim: '#0f4c2e',
    accent: '#2dd4bf',
    danger: '#f43f5e',
    warning: '#f59e0b',
    border: '#1c2d25',
    text: '#eef6f2',
    textMuted: '#81988d',
    rainColor: '#00e676',
    rainHead: '#d4ffe8',
    glyphSet: 'katakana',
    glowStrength: 65,
  },
  {
    id: 'neo-cyan',
    name: 'Ice Construct',
    description: 'Midnight slate glass illuminated by cool cyan highlights',
    builtin: true,
    bg: '#060a0e',
    bgPanel: '#0b1218',
    bgElevated: '#111c24',
    primary: '#22d3ee',
    primaryBright: '#a5f3fc',
    primaryDim: '#124e5e',
    accent: '#38bdf8',
    danger: '#fb7185',
    warning: '#fbbf24',
    border: '#1c2e3b',
    text: '#edf7fb',
    textMuted: '#7f99aa',
    rainColor: '#06b6d4',
    rainHead: '#cffafe',
    glyphSet: 'hex',
    glowStrength: 65,
  },
  {
    id: 'amber-crt',
    name: 'Amber Glass',
    description: 'Warm carbon dark surface with luminous vintage gold',
    builtin: true,
    bg: '#0a0806',
    bgPanel: '#13100c',
    bgElevated: '#1c1711',
    primary: '#f59e0b',
    primaryBright: '#fde68a',
    primaryDim: '#61410b',
    accent: '#fb923c',
    danger: '#f43f5e',
    warning: '#facc15',
    border: '#2e251b',
    text: '#f8f3eb',
    textMuted: '#a2927d',
    rainColor: '#f59e0b',
    rainHead: '#fef3c7',
    glyphSet: 'binary',
    glowStrength: 60,
  },
  {
    id: 'red-pill',
    name: 'Crimson Sentinel',
    description: 'Stealth charcoal paired with sharp crimson telemetry',
    builtin: true,
    bg: '#0a0607',
    bgPanel: '#130c0e',
    bgElevated: '#1c1215',
    primary: '#f43f5e',
    primaryBright: '#fda4af',
    primaryDim: '#631827',
    accent: '#fb7185',
    danger: '#ef4444',
    warning: '#f59e0b',
    border: '#311d22',
    text: '#f9eff1',
    textMuted: '#a08389',
    rainColor: '#e11d48',
    rainHead: '#ffe4e6',
    glyphSet: 'cipher',
    glowStrength: 65,
  },
  {
    id: 'ghost-void',
    name: 'Ultraviolet',
    description: 'Deep cosmic graphite with vivid amethyst accents',
    builtin: true,
    bg: '#08070c',
    bgPanel: '#100e18',
    bgElevated: '#181524',
    primary: '#a855f7',
    primaryBright: '#e9d5ff',
    primaryDim: '#47226b',
    accent: '#ec4899',
    danger: '#f43f5e',
    warning: '#fbbf24',
    border: '#29223c',
    text: '#f3effa',
    textMuted: '#8f84a8',
    rainColor: '#9333ea',
    rainHead: '#f3e8ff',
    glyphSet: 'katakana',
    glowStrength: 65,
  },
  {
    id: 'golden-cipher',
    name: 'Architect Gold',
    description: 'Refined obsidian black with champagne gold precision',
    builtin: true,
    bg: '#090907',
    bgPanel: '#12110d',
    bgElevated: '#1b1913',
    primary: '#eab308',
    primaryBright: '#fef08a',
    primaryDim: '#5c4709',
    accent: '#2dd4bf',
    danger: '#f43f5e',
    warning: '#f97316',
    border: '#2d2a1e',
    text: '#f7f5ee',
    textMuted: '#99927e',
    rainColor: '#ca8a04',
    rainHead: '#fef9c3',
    glyphSet: 'blocks',
    glowStrength: 58,
  },
  {
    id: 'monochrome-hacker',
    name: 'Obsidian Mono',
    description: 'Pure minimal black, graphite, and razor-sharp white',
    builtin: true,
    bg: '#070707',
    bgPanel: '#0f0f10',
    bgElevated: '#171719',
    primary: '#e4e4e7',
    primaryBright: '#ffffff',
    primaryDim: '#3f3f46',
    accent: '#a1a1aa',
    danger: '#f43f5e',
    warning: '#eab308',
    border: '#27272a',
    text: '#fafafa',
    textMuted: '#8a8a93',
    rainColor: '#a1a1aa',
    rainHead: '#ffffff',
    glyphSet: 'binary',
    glowStrength: 35,
  },
  {
    id: 'biohazard-emerald',
    name: 'Acid Pulse',
    description: 'Deep forest slate with high-voltage lime-emerald energy',
    builtin: true,
    bg: '#060a07',
    bgPanel: '#0c130d',
    bgElevated: '#131f15',
    primary: '#84cc16',
    primaryBright: '#d9f99d',
    primaryDim: '#3b5c0c',
    accent: '#10b981',
    danger: '#f43f5e',
    warning: '#f59e0b',
    border: '#233425',
    text: '#f2f9ee',
    textMuted: '#889e85',
    rainColor: '#84cc16',
    rainHead: '#ecfccb',
    glyphSet: 'blocks',
    glowStrength: 65,
  },
];

export const GLYPH_SETS: Record<MatrixGlyphSet, string> = {
  katakana: 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789MV',
  hex: '0123456789ABCDEF',
  binary: '01',
  blocks: '▪▫■□◆●01',
  cipher: '∆ΩΣΦΨ0123456789ABCDEF',
};

export function resolveTheme(themeId: string, customThemes: ThemeConfig[] = []): ThemeConfig {
  const all = [...BUILTIN_THEMES, ...customThemes];
  return all.find((t) => t.id === themeId) || BUILTIN_THEMES[0];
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
  root.style.setProperty('--mv-glow-px', `${Math.round(18 * glowFactor)}px`);
  root.style.setProperty(
    '--mv-scanline-opacity',
    opts.scanlinesEnabled ? String(0.06 * (opts.fxIntensity / 100)) : '0'
  );
  root.dataset.readableFont = opts.readableBodyFont ? 'true' : 'false';
}
