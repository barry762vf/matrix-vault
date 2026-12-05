export const MV_GITHUB_REPO = 'barry762vf/matrix-vault';
export const MV_CURRENT_VERSION = '1.3.1';

export type PcDeltaMode = 'in-place-delta' | 'blockmap-delta' | 'full';

export interface MvUpdateProgressEvent {
  stage: 'downloading' | 'verifying' | 'patching' | 'applying' | 'done' | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
  mode: PcDeltaMode;
}

export interface MvReleaseDeltaManifest {
  schemaVersion: number;
  version: string;
  windows?: {
    fullAsset?: string;
    fullSize?: number;
    fullSha256?: string;
    blockmapAsset?: string | null;
    blockmapSize?: number | null;
    blockmapSha256?: string | null;
    deltas?: Array<{
      fromVersion: string;
      assetName: string;
      size: number;
      sha256: string;
      baseHashes: Record<string, string>;
    }>;
  };
  android?: {
    fullAsset?: string;
    fullSize?: number;
    fullSha256?: string;
    deltas?: Array<{
      fromVersion: string;
      fromSha256: string;
      toSha256: string;
      assetName: string;
      size: number;
      sha256: string;
    }>;
  };
}

export interface GitHubUpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string | null;
  windowsAssetUrl: string | null;
  windowsAssetName: string | null;
  windowsFullSize: number | null;
  windowsDeltaUrl: string | null;
  windowsDeltaName: string | null;
  windowsDeltaSize: number | null;
  windowsDeltaSha256: string | null;
  windowsBlockmapUrl: string | null;
  windowsDeltaMode: PcDeltaMode;
  windowsSavedPercent: number | null;
  androidAssetUrl: string | null;
  androidAssetName: string | null;
  windowsSha256: string | null;
  androidSha256: string | null;
  checkedAt: string;
}

export function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^v/i, '');
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersionTag(a)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersionTag(b)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parseSha256Sums(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const m = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m) {
      out[m[2].trim()] = m[1].toLowerCase();
    }
  }
  return out;
}
