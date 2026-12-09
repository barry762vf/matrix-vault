import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';

interface StoredQuickPinEntry {
  vaultPath: string;
  saltHex: string;
  pinHashHex: string;
  failedAttempts: number;
  encryptedPasswordBase64: string;
  createdAt: string;
}

const MAX_FAILED_ATTEMPTS = 5;

function normalizeVaultPath(p: string): string {
  return path.resolve(p).toLowerCase();
}

function hashPin(pin: string, saltHex: string): string {
  const derived = crypto.scryptSync(pin, Buffer.from(saltHex, 'hex'), 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return derived.toString('hex');
}

export class WindowsQuickUnlockStore {
  private readonly storePath: string;

  constructor(userDataDir: string) {
    this.storePath = path.join(userDataDir, 'mv-quick-unlock.json');
  }

  public isAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private readAll(): StoredQuickPinEntry[] {
    try {
      if (!fs.existsSync(this.storePath)) return [];
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as StoredQuickPinEntry[]) : [];
    } catch {
      return [];
    }
  }

  private writeAll(entries: StoredQuickPinEntry[]): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(this.storePath, JSON.stringify(entries, null, 2), 'utf8');
    } catch {
      // Ignore write failures
    }
  }

  public getStatus(vaultPath: string): { available: boolean; enabled: boolean; attemptsLeft: number } {
    const available = this.isAvailable();
    if (!available || !vaultPath) return { available, enabled: false, attemptsLeft: MAX_FAILED_ATTEMPTS };
    const norm = normalizeVaultPath(vaultPath);
    const found = this.readAll().find((e) => normalizeVaultPath(e.vaultPath) === norm);
    return {
      available,
      enabled: Boolean(found),
      attemptsLeft: found ? Math.max(0, MAX_FAILED_ATTEMPTS - found.failedAttempts) : MAX_FAILED_ATTEMPTS,
    };
  }

  public enable(vaultPath: string, masterPassword: string, pin: string): void {
    if (!this.isAvailable()) {
      throw new Error('Windows OS credential protection (DPAPI) is unavailable on this machine.');
    }
    const cleanPin = pin.trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      throw new Error('Quick-Unlock PIN must be 4 to 8 digits.');
    }
    const saltHex = crypto.randomBytes(16).toString('hex');
    const pinHashHex = hashPin(cleanPin, saltHex);
    const encBuf = safeStorage.encryptString(masterPassword);

    const norm = normalizeVaultPath(vaultPath);
    const next = this.readAll().filter((e) => normalizeVaultPath(e.vaultPath) !== norm);
    next.push({
      vaultPath: path.resolve(vaultPath),
      saltHex,
      pinHashHex,
      failedAttempts: 0,
      encryptedPasswordBase64: encBuf.toString('base64'),
      createdAt: new Date().toISOString(),
    });
    this.writeAll(next);
  }

  public disable(vaultPath: string): void {
    const norm = normalizeVaultPath(vaultPath);
    const next = this.readAll().filter((e) => normalizeVaultPath(e.vaultPath) !== norm);
    this.writeAll(next);
  }

  public verifyAndDecrypt(vaultPath: string, pin: string): string {
    if (!this.isAvailable()) {
      throw new Error('Quick-Unlock is unavailable on this system.');
    }
    const norm = normalizeVaultPath(vaultPath);
    const entries = this.readAll();
    const idx = entries.findIndex((e) => normalizeVaultPath(e.vaultPath) === norm);
    if (idx < 0) {
      throw new Error('Quick-Unlock PIN is not enabled for this vault.');
    }

    const entry = entries[idx];
    const providedHex = hashPin(pin.trim(), entry.saltHex);
    const expectedBuf = Buffer.from(entry.pinHashHex, 'hex');
    const providedBuf = Buffer.from(providedHex, 'hex');
    const matches =
      expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);

    if (!matches) {
      entry.failedAttempts += 1;
      if (entry.failedAttempts >= MAX_FAILED_ATTEMPTS) {
        entries.splice(idx, 1);
        this.writeAll(entries);
        throw new Error(
          'Too many wrong PIN attempts — Quick-Unlock was wiped. Use your Master Password.'
        );
      }
      this.writeAll(entries);
      const left = MAX_FAILED_ATTEMPTS - entry.failedAttempts;
      throw new Error(`Incorrect PIN (${left} attempt${left === 1 ? '' : 's'} remaining).`);
    }

    if (entry.failedAttempts !== 0) {
      entry.failedAttempts = 0;
      this.writeAll(entries);
    }

    try {
      const encBuf = Buffer.from(entry.encryptedPasswordBase64, 'base64');
      return safeStorage.decryptString(encBuf);
    } catch {
      entries.splice(idx, 1);
      this.writeAll(entries);
      throw new Error('Windows credential key changed — please unlock with your Master Password.');
    }
  }
}
