export const MV_GITHUB_REPO = 'barry762vf/matrix-vault';
export const MV_CURRENT_VERSION = '1.0.0';

export interface GitHubUpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string | null;
  windowsAssetUrl: string | null;
  windowsAssetName: string | null;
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
