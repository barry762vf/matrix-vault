import type { PasswordCategory, VaultItem } from './types';

/**
 * Offline RFC-4180 Password CSV Importer supporting:
 * Chrome, Edge, Brave, Bitwarden, 1Password, Apple Passwords, Firefox & KeePass CSV exports.
 */

export function parseCsvMatrix(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) {
    rows.push(row);
  }
  return rows;
}

function inferCategory(service: string, url: string): PasswordCategory {
  const s = `${service} ${url}`.toLowerCase();
  if (/(gmail|outlook|hotmail|yahoo|proton|icloud|mail)/.test(s)) return 'email';
  if (/(bank|paypal|stripe|visa|mastercard|chase|binance|coinbase|wallet)/.test(s)) return 'banking';
  if (/(instagram|facebook|twitter|x\.com|tiktok|snapchat|discord|reddit|telegram|linkedin)/.test(s))
    return 'social';
  if (/(github|gitlab|bitbucket|vercel|cloudflare|aws|azure|docker|npm|figma)/.test(s)) return 'dev';
  if (/(steam|epicgames|playstation|xbox|riot|roblox|twitch|nintendo)/.test(s)) return 'gaming';
  if (/(slack|notion|jira|zoom|teams|office|salesforce)/.test(s)) return 'work';
  return 'other';
}

function extractTotpSecret(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = trimmed.match(/[?&]secret=([A-Z2-7=]+)/i);
  if (match && match[1]) return match[1].toUpperCase();
  const clean = trimmed.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z2-7=]{8,}$/.test(clean) ? clean : undefined;
}

function deriveServiceTitle(name: string, url: string, username: string): string {
  if (name.trim()) return name.trim().slice(0, 80);
  if (url.trim()) {
    try {
      const host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
        /^www\./i,
        ''
      );
      if (host) return host;
    } catch {
      return url.trim().slice(0, 60);
    }
  }
  return username.trim().slice(0, 60) || 'Imported Login';
}

export function parsePasswordCsvToVaultItems(
  csvText: string,
  existingItems: VaultItem[],
  folderId: string | null = 'fld-passwords'
): { imported: VaultItem[]; skippedDuplicates: number } {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) return { imported: [], skippedDuplicates: 0 };

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const findCol = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const nameIdx = findCol(['name', 'title', 'service', 'site']);
  const urlIdx = findCol(['url', 'login_uri', 'website', 'uri', 'origin']);
  const userIdx = findCol(['username', 'login_username', 'user', 'email', 'login']);
  const passIdx = findCol(['password', 'login_password', 'pass']);
  const noteIdx = findCol(['note', 'notes', 'extra', 'comment']);
  const totpIdx = findCol(['totp', 'login_totp', 'otp', '2fa']);

  if (passIdx < 0 && userIdx < 0) {
    return { imported: [], skippedDuplicates: 0 };
  }

  const dedupe = new Set<string>();
  for (const it of existingItems) {
    if (it.deletedAt || it.kind !== 'password' || !it.password) continue;
    dedupe.add(
      `${it.password.service.toLowerCase()}|${it.password.username.toLowerCase()}|${it.password.password}`
    );
  }

  const now = new Date().toISOString();
  const imported: VaultItem[] = [];
  let skippedDuplicates = 0;

  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    const rawName = nameIdx >= 0 ? (cols[nameIdx] || '').trim() : '';
    const rawUrl = urlIdx >= 0 ? (cols[urlIdx] || '').trim() : '';
    const rawUser = userIdx >= 0 ? (cols[userIdx] || '').trim() : '';
    const rawPass = passIdx >= 0 ? (cols[passIdx] || '').trim() : '';
    const rawNote = noteIdx >= 0 ? (cols[noteIdx] || '').trim() : '';
    const rawTotp = totpIdx >= 0 ? (cols[totpIdx] || '').trim() : '';

    if (!rawPass && !rawUser) continue;
    const service = deriveServiceTitle(rawName, rawUrl, rawUser);
    const key = `${service.toLowerCase()}|${rawUser.toLowerCase()}|${rawPass}`;
    if (dedupe.has(key)) {
      skippedDuplicates++;
      continue;
    }
    dedupe.add(key);

    const id = `csv-${Math.random().toString(36).slice(2, 10)}${r}`;
    imported.push({
      id,
      kind: 'password',
      folderId,
      title: service,
      tags: ['imported-csv'],
      favorite: false,
      notes: rawNote || undefined,
      createdAt: now,
      updatedAt: now,
      password: {
        service,
        username: rawUser,
        email: rawUser.includes('@') ? rawUser : undefined,
        password: rawPass,
        url: rawUrl || undefined,
        category: inferCategory(service, rawUrl),
        totpSecret: extractTotpSecret(rawTotp),
        recoveryCodes: [],
        customFields: [],
        passwordUpdatedAt: now,
      },
    });
  }

  return { imported, skippedDuplicates };
}
