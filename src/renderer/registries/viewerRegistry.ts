import type { VaultItem } from '../../shared/types';

export type ViewerKind =
  | 'photo-book'
  | 'pdf-book'
  | 'pptx-book'
  | 'excel-clip'
  | 'secret-browser'
  | 'zip-archive'
  | 'notebook'
  | 'crt-video'
  | 'crt-audio'
  | 'cartridge';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']);
const PDF_EXTS = new Set(['pdf']);
const PPTX_EXTS = new Set(['pptx']);
const EXCEL_EXTS = new Set(['xlsx', 'xls', 'csv', 'ods']);
const BROWSER_EXTS = new Set(['html', 'htm', 'svg']);
const NOTEBOOK_EXTS = new Set([
  'docx',
  'txt',
  'md',
  'markdown',
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'css',
  'xml',
  'yaml',
  'yml',
  'log',
  'ini',
  'cfg',
  'env',
  'sql',
  'sh',
  'bat',
  'ps1',
  'c',
  'cpp',
  'h',
  'cs',
  'java',
  'go',
  'rs',
]);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);

export function classifyFileViewer(item: VaultItem): ViewerKind {
  const ext = (item.file?.extension || '').toLowerCase();
  const mime = (item.file?.mimeType || '').toLowerCase();

  if (ext === 'zip' || mime === 'application/zip') return 'zip-archive';
  if (BROWSER_EXTS.has(ext) || mime === 'text/html') return 'secret-browser';
  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'photo-book';
  if (PDF_EXTS.has(ext) || mime === 'application/pdf') return 'pdf-book';
  if (PPTX_EXTS.has(ext)) return 'pptx-book';
  if (EXCEL_EXTS.has(ext)) return 'excel-clip';
  if (NOTEBOOK_EXTS.has(ext) || mime.startsWith('text/')) return 'notebook';
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) return 'crt-video';
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) return 'crt-audio';
  return 'cartridge';
}

export function viewerBadgeLabel(kind: ViewerKind): string {
  switch (kind) {
    case 'photo-book':
      return 'PHOTO BOOK';
    case 'pdf-book':
      return 'PDF BOOK';
    case 'pptx-book':
      return 'SLIDE BOOK';
    case 'excel-clip':
      return 'CLIPPED SHEET';
    case 'secret-browser':
      return 'SECRET BROWSER';
    case 'zip-archive':
      return 'ZIP ARCHIVE';
    case 'notebook':
      return 'DOSSIER DOC';
    case 'crt-video':
      return 'CRT VIDEO';
    case 'crt-audio':
      return 'CRT AUDIO';
    default:
      return 'DATA CARTRIDGE';
  }
}

export function buildStreamUrl(blobId: string, streamToken: string, mimeType: string): string {
  return `mv-stream://blob/${encodeURIComponent(blobId)}?token=${encodeURIComponent(streamToken)}&mime=${encodeURIComponent(mimeType)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  return `${val.toFixed(val < 10 ? 2 : 1)} ${units[u]}`;
}
