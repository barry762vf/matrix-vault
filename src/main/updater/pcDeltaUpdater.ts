import { app } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  applyBinaryPatch,
  MV_PC_DELTA_FORMAT,
  sha256Buffer,
  sha256File,
  type PcDeltaPackage,
} from '../../shared/binaryDelta';
import type {
  GitHubUpdateCheckResult,
  MvReleaseDeltaManifest,
  MvUpdateProgressEvent,
  PcDeltaMode,
} from '../../shared/updater';

interface BlockmapData {
  files: Array<{
    name: string;
    offset: number;
    checksums: string[];
    sizes: number[];
  }>;
}

function getUpdaterCacheDir(): string {
  const base = process.env.LOCALAPPDATA || app.getPath('userData');
  const dir = path.join(base, 'mv-vault-updater');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function getInstalledFilesHashes(): Promise<Record<string, string> | null> {
  if (!app.isPackaged) return null;
  try {
    const exePath = process.execPath;
    const asarPath = path.join(process.resourcesPath, 'app.asar');
    const bridgePath = path.join(process.resourcesPath, 'mv-bt-bridge.exe');
    if (!fs.existsSync(exePath) || !fs.existsSync(asarPath)) return null;
    const hashes: Record<string, string> = {
      'MV.exe': await sha256File(exePath),
      'resources/app.asar': await sha256File(asarPath),
    };
    if (fs.existsSync(bridgePath)) {
      hashes['resources/mv-bt-bridge.exe'] = await sha256File(bridgePath);
    }
    return hashes;
  } catch {
    return null;
  }
}

export async function detectBestPcUpdateStrategy(args: {
  assets: Array<{ name: string; browser_download_url: string; size?: number }>;
  manifest: MvReleaseDeltaManifest | null;
}): Promise<{
  mode: PcDeltaMode;
  deltaUrl: string | null;
  deltaName: string | null;
  deltaSize: number | null;
  deltaSha256: string | null;
  blockmapUrl: string | null;
  fullSize: number | null;
  savedPercent: number | null;
}> {
  const winFullAsset = args.assets.find((a) => /\.exe$/i.test(a.name)) || null;
  const blockmapAsset = args.assets.find((a) => /\.exe\.blockmap$/i.test(a.name)) || null;
  const fullSize = args.manifest?.windows?.fullSize ?? winFullAsset?.size ?? null;

  // Priority 1: In-place MVPTCH01 delta directly matching installed MV.exe & app.asar
  const installedHashes = await getInstalledFilesHashes();
  if (installedHashes && args.manifest?.windows?.deltas?.length) {
    for (const d of args.manifest.windows.deltas) {
      const exeMatch = d.baseHashes['MV.exe'] === installedHashes['MV.exe'];
      const asarMatch = d.baseHashes['resources/app.asar'] === installedHashes['resources/app.asar'];
      const bridgeMatch =
        !d.baseHashes['resources/mv-bt-bridge.exe'] ||
        !installedHashes['resources/mv-bt-bridge.exe'] ||
        d.baseHashes['resources/mv-bt-bridge.exe'] === installedHashes['resources/mv-bt-bridge.exe'];
      if (exeMatch && asarMatch && bridgeMatch) {
        const asset = args.assets.find((a) => a.name === d.assetName);
        if (asset) {
          const deltaSize = d.size || asset.size || null;
          const savedPercent =
            fullSize && deltaSize ? Math.max(0, Math.round(((fullSize - deltaSize) / fullSize) * 100)) : null;
          return {
            mode: 'in-place-delta',
            deltaUrl: asset.browser_download_url,
            deltaName: d.assetName,
            deltaSize,
            deltaSha256: d.sha256,
            blockmapUrl: blockmapAsset?.browser_download_url || null,
            fullSize,
            savedPercent,
          };
        }
      }
    }
  }

  // Priority 2: Cached Installer + Blockmap HTTP Range Delta (~4-5 MB)
  const cacheDir = getUpdaterCacheDir();
  const cachedExe = path.join(cacheDir, 'base-installer.exe');
  const cachedMap = path.join(cacheDir, 'base-installer.blockmap');
  if (blockmapAsset && fs.existsSync(cachedExe) && fs.existsSync(cachedMap)) {
    const estDelta = fullSize ? Math.round(fullSize * 0.07) : null;
    return {
      mode: 'blockmap-delta',
      deltaUrl: null,
      deltaName: null,
      deltaSize: estDelta,
      deltaSha256: null,
      blockmapUrl: blockmapAsset.browser_download_url,
      fullSize,
      savedPercent: 93,
    };
  }

  return {
    mode: 'full',
    deltaUrl: null,
    deltaName: null,
    deltaSize: null,
    deltaSha256: null,
    blockmapUrl: blockmapAsset?.browser_download_url || null,
    fullSize,
    savedPercent: null,
  };
}

async function downloadToBufferOrFile(args: {
  url: string;
  outPath: string;
  totalHint: number;
  mode: PcDeltaMode;
  stageLabel: string;
  onProgress: (ev: MvUpdateProgressEvent) => void;
}): Promise<void> {
  const res = await fetch(args.url, {
    headers: { 'User-Agent': `MV-Vault/${app.getVersion()}` },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status})`);
  }
  const total = Number(res.headers.get('content-length') || 0) || args.totalHint || 0;
  const ws = fs.createWriteStream(args.outPath);
  const reader = res.body.getReader();
  let downloaded = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        downloaded += value.byteLength;
        ws.write(value);
        const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 50;
        args.onProgress({
          stage: 'downloading',
          percent: pct,
          downloadedBytes: downloaded,
          totalBytes: total,
          message: `${args.stageLabel} (${(downloaded / 1048576).toFixed(1)} MB${total > 0 ? ` / ${(total / 1048576).toFixed(1)} MB` : ''})`,
          mode: args.mode,
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.end(() => resolve());
      ws.on('error', reject);
    });
  } catch (err) {
    ws.destroy();
    fs.rmSync(args.outPath, { force: true });
    throw err;
  }
}

async function fetchRangeBytes(url: string, start: number, endInclusive: number): Promise<Buffer> {
  const res = await fetch(url, {
    headers: {
      Range: `bytes=${start}-${endInclusive}`,
      'User-Agent': `MV-Vault/${app.getVersion()}`,
    },
    redirect: 'follow',
  });
  if (!res.ok && res.status !== 206) {
    throw new Error(`HTTP Range fetch failed (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function applyInPlaceDeltaUpdate(
  check: GitHubUpdateCheckResult,
  onProgress: (ev: MvUpdateProgressEvent) => void,
  onBeforeRestart: () => void
): Promise<{ ok: boolean; message: string }> {
  if (!check.windowsDeltaUrl) throw new Error('Missing delta patch URL');
  const cacheDir = getUpdaterCacheDir();
  const patchPath = path.join(cacheDir, 'update.mvdelta');
  const stagingDir = path.join(cacheDir, 'staging');
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  await downloadToBufferOrFile({
    url: check.windowsDeltaUrl,
    outPath: patchPath,
    totalHint: check.windowsDeltaSize || 0,
    mode: 'in-place-delta',
    stageLabel: 'Downloading Smart Delta',
    onProgress,
  });

  onProgress({
    stage: 'verifying',
    percent: 100,
    downloadedBytes: check.windowsDeltaSize || 0,
    totalBytes: check.windowsDeltaSize || 0,
    message: 'Verifying Smart Delta SHA-256 checksum...',
    mode: 'in-place-delta',
  });

  const deltaBytes = fs.readFileSync(patchPath);
  const actualDeltaSha = sha256Buffer(deltaBytes);
  if (check.windowsDeltaSha256 && actualDeltaSha.toLowerCase() !== check.windowsDeltaSha256.toLowerCase()) {
    throw new Error('Delta package SHA-256 verification failed');
  }

  onProgress({
    stage: 'patching',
    percent: 25,
    downloadedBytes: check.windowsDeltaSize || 0,
    totalBytes: check.windowsDeltaSize || 0,
    message: 'Reconstructing updated files via MVPTCH01...',
    mode: 'in-place-delta',
  });

  const pkg = JSON.parse(zlib.gunzipSync(deltaBytes).toString('utf8')) as PcDeltaPackage;
  if (pkg.format !== MV_PC_DELTA_FORMAT) {
    throw new Error('Unsupported PC delta format');
  }

  const installRoot = path.dirname(process.execPath);
  const stagedMap: Array<{ src: string; dest: string }> = [];

  for (let i = 0; i < pkg.files.length; i++) {
    const entry = pkg.files[i];
    const currentFile =
      entry.relPath === 'MV.exe' ? process.execPath : path.join(installRoot, entry.relPath);
    const outFile = path.join(stagingDir, entry.relPath);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });

    if (entry.mode === 'unchanged') {
      continue;
    } else if (entry.mode === 'patch') {
      if (!entry.patchBase64) throw new Error(`Missing patch payload for ${entry.relPath}`);
      await applyBinaryPatch(
        currentFile,
        Buffer.from(entry.patchBase64, 'base64'),
        outFile,
        entry.toSha256
      );
    } else {
      if (!entry.patchBase64) throw new Error(`Missing file payload for ${entry.relPath}`);
      const raw = zlib.gunzipSync(Buffer.from(entry.patchBase64, 'base64'));
      fs.writeFileSync(outFile, raw);
      const actualSha = await sha256File(outFile);
      if (actualSha.toLowerCase() !== entry.toSha256.toLowerCase()) {
        throw new Error(`SHA-256 verification failed for ${entry.relPath}`);
      }
    }
    stagedMap.push({ src: outFile, dest: currentFile });
    onProgress({
      stage: 'patching',
      percent: 25 + Math.round(((i + 1) / pkg.files.length) * 65),
      downloadedBytes: check.windowsDeltaSize || 0,
      totalBytes: check.windowsDeltaSize || 0,
      message: `Verified ${entry.relPath}`,
      mode: 'in-place-delta',
    });
  }

  // Test writeability to installRoot so we only elevate if MV was installed into Program Files
  let needsElevation = false;
  try {
    const probe = path.join(installRoot, `.mv_write_probe_${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch {
    needsElevation = true;
  }

  const copyPairsPs = stagedMap
    .map(
      (m) =>
        `  @{ Src = '${m.src.replace(/'/g, "''")}'; Dst = '${m.dest.replace(/'/g, "''")}' }`
    )
    .join(",\n");

  const psScript = `
$ErrorActionPreference = 'Stop'
$targetPid = ${process.pid}
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}
$pairs = @(
${copyPairsPs}
)
$backups = @()
try {
  foreach ($p in $pairs) {
    $bak = "$($p.Dst).mvbak"
    if (Test-Path $bak) { Remove-Item $bak -Force }
    if (Test-Path $p.Dst) { Copy-Item $p.Dst $bak -Force }
    Copy-Item $p.Src $p.Dst -Force
    $backups += $bak
  }
  foreach ($b in $backups) {
    if (Test-Path $b) { Remove-Item $b -Force -ErrorAction SilentlyContinue }
  }
} catch {
  foreach ($p in $pairs) {
    $bak = "$($p.Dst).mvbak"
    if (Test-Path $bak) { Copy-Item $bak $p.Dst -Force -ErrorAction SilentlyContinue }
  }
  exit 1
}
Remove-Item -LiteralPath '${stagingDir.replace(/'/g, "''")}' -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath '${patchPath.replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue
Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}'
`;

  const scriptPath = path.join(cacheDir, 'apply-update.ps1');
  fs.writeFileSync(scriptPath, psScript, 'utf8');

  onProgress({
    stage: 'applying',
    percent: 100,
    downloadedBytes: check.windowsDeltaSize || 0,
    totalBytes: check.windowsDeltaSize || 0,
    message: `Restarting into MV v${check.latestVersion}...`,
    mode: 'in-place-delta',
  });

  onBeforeRestart();

  if (needsElevation) {
    execFile('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Start-Process powershell.exe -ArgumentList '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptPath}"' -Verb RunAs`,
    ]);
  } else {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    child.unref();
  }

  setTimeout(() => app.quit(), 450);
  return { ok: true, message: 'Smart delta verified! Restarting MV to finish update...' };
}

async function applyBlockmapDeltaOrFull(
  check: GitHubUpdateCheckResult,
  onProgress: (ev: MvUpdateProgressEvent) => void,
  onBeforeRestart: () => void
): Promise<{ ok: boolean; message: string }> {
  if (!check.windowsAssetUrl) throw new Error('Missing Windows installer URL');
  const cacheDir = getUpdaterCacheDir();
  const cachedExe = path.join(cacheDir, 'base-installer.exe');
  const cachedMapPath = path.join(cacheDir, 'base-installer.blockmap');
  const outExe = path.join(cacheDir, check.windowsAssetName || `MV-Setup-${check.latestVersion}.exe`);
  let usedBlockmap = false;
  let newMapRaw: Buffer | null = null;

  if (check.windowsBlockmapUrl && fs.existsSync(cachedExe) && fs.existsSync(cachedMapPath)) {
    try {
      const mapRes = await fetch(check.windowsBlockmapUrl, {
        headers: { 'User-Agent': `MV-Vault/${app.getVersion()}` },
        redirect: 'follow',
      });
      if (mapRes.ok) {
        newMapRaw = Buffer.from(await mapRes.arrayBuffer());
        const newMap = JSON.parse(zlib.gunzipSync(newMapRaw).toString('utf8')) as BlockmapData;
        const oldMap = JSON.parse(
          zlib.gunzipSync(fs.readFileSync(cachedMapPath)).toString('utf8')
        ) as BlockmapData;

        const oldFile = oldMap.files[0];
        const newFile = newMap.files[0];
        if (oldFile && newFile) {
          const oldChunkOffsets = new Map<string, { offset: number; size: number }>();
          let oldOff = oldFile.offset || 0;
          for (let i = 0; i < oldFile.checksums.length; i++) {
            const sz = oldFile.sizes[i];
            if (!oldChunkOffsets.has(oldFile.checksums[i])) {
              oldChunkOffsets.set(oldFile.checksums[i], { offset: oldOff, size: sz });
            }
            oldOff += sz;
          }

          // Prefix bytes before blockmap data starts + any unmatched chunks
          const totalTarget = (newFile.offset || 0) + newFile.sizes.reduce((a, b) => a + b, 0);
          const needRanges: Array<{ start: number; end: number; newStart: number }> = [];
          if ((newFile.offset || 0) > 0) {
            needRanges.push({ start: 0, end: newFile.offset - 1, newStart: 0 });
          }

          let curNewOff = newFile.offset || 0;
          let reuseCount = 0;
          for (let i = 0; i < newFile.checksums.length; i++) {
            const sz = newFile.sizes[i];
            if (oldChunkOffsets.has(newFile.checksums[i])) {
              reuseCount++;
            } else {
              const last = needRanges[needRanges.length - 1];
              if (last && last.end + 1 === curNewOff && last.end - last.start < 4 * 1024 * 1024) {
                last.end += sz;
              } else {
                needRanges.push({ start: curNewOff, end: curNewOff + sz - 1, newStart: curNewOff });
              }
            }
            curNewOff += sz;
          }

          if (reuseCount > newFile.checksums.length * 0.2) {
            const missingBytes = needRanges.reduce((acc, r) => acc + (r.end - r.start + 1), 0);
            const oldFd = fs.openSync(cachedExe, 'r');
            const outFd = fs.openSync(outExe, 'w');
            try {
              // Fetch prefix/missing ranges first
              let fetchedBytes = 0;
              const rangeBufMap = new Map<number, Buffer>();
              for (const r of needRanges) {
                const buf = await fetchRangeBytes(check.windowsAssetUrl, r.start, r.end);
                rangeBufMap.set(r.start, buf);
                fetchedBytes += buf.length;
                const pct = missingBytes > 0 ? Math.min(95, Math.round((fetchedBytes / missingBytes) * 95)) : 50;
                onProgress({
                  stage: 'downloading',
                  percent: pct,
                  downloadedBytes: fetchedBytes,
                  totalBytes: missingBytes,
                  message: `Downloading changed blocks (${(fetchedBytes / 1048576).toFixed(1)} MB / ${(missingBytes / 1048576).toFixed(1)} MB)`,
                  mode: 'blockmap-delta',
                });
              }

              // Reassemble exact file
              if ((newFile.offset || 0) > 0) {
                fs.writeSync(outFd, rangeBufMap.get(0)!);
              }
              curNewOff = newFile.offset || 0;
              for (let i = 0; i < newFile.checksums.length; i++) {
                const sz = newFile.sizes[i];
                const oldRef = oldChunkOffsets.get(newFile.checksums[i]);
                if (oldRef) {
                  const buf = Buffer.allocUnsafe(sz);
                  fs.readSync(oldFd, buf, 0, sz, oldRef.offset);
                  fs.writeSync(outFd, buf);
                } else {
                  const rangeEntry = needRanges.find((r) => curNewOff >= r.start && curNewOff <= r.end)!;
                  const buf = rangeBufMap.get(rangeEntry.start)!;
                  const rel = curNewOff - rangeEntry.start;
                  fs.writeSync(outFd, buf.subarray(rel, rel + sz));
                }
                curNewOff += sz;
              }
              usedBlockmap = true;
              void totalTarget;
            } finally {
              fs.closeSync(oldFd);
              fs.closeSync(outFd);
            }
          }
        }
      }
    } catch {
      usedBlockmap = false;
    }
  }

  if (!usedBlockmap) {
    await downloadToBufferOrFile({
      url: check.windowsAssetUrl,
      outPath: outExe,
      totalHint: check.windowsFullSize || 0,
      mode: 'full',
      stageLabel: 'Downloading Installer',
      onProgress,
    });
  }

  onProgress({
    stage: 'verifying',
    percent: 98,
    downloadedBytes: 1,
    totalBytes: 1,
    message: 'Verifying installer SHA-256...',
    mode: usedBlockmap ? 'blockmap-delta' : 'full',
  });

  if (check.windowsSha256) {
    const gotSha = await sha256File(outExe);
    if (gotSha.toLowerCase() !== check.windowsSha256.toLowerCase()) {
      fs.rmSync(outExe, { force: true });
      throw new Error('Downloaded installer failed SHA-256 verification!');
    }
  }

  // Cache installer + blockmap so future updates always run as fast blockmap deltas
  try {
    fs.copyFileSync(outExe, cachedExe);
    if (!newMapRaw && check.windowsBlockmapUrl) {
      const mRes = await fetch(check.windowsBlockmapUrl, {
        headers: { 'User-Agent': `MV-Vault/${app.getVersion()}` },
        redirect: 'follow',
      });
      if (mRes.ok) newMapRaw = Buffer.from(await mRes.arrayBuffer());
    }
    if (newMapRaw) fs.writeFileSync(cachedMapPath, newMapRaw);
  } catch {
    // Non-fatal cache write
  }

  onProgress({
    stage: 'applying',
    percent: 100,
    downloadedBytes: 1,
    totalBytes: 1,
    message: 'Launching verified MV installer...',
    mode: usedBlockmap ? 'blockmap-delta' : 'full',
  });

  onBeforeRestart();
  const child = spawn(outExe, [], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => app.quit(), 600);
  return { ok: true, message: 'Verified installer launched!' };
}

export async function downloadAndInstallPcUpdate(
  check: GitHubUpdateCheckResult,
  onProgress: (ev: MvUpdateProgressEvent) => void,
  onBeforeRestart: () => void
): Promise<{ ok: boolean; message: string }> {
  if (check.windowsDeltaMode === 'in-place-delta' && check.windowsDeltaUrl) {
    try {
      return await applyInPlaceDeltaUpdate(check, onProgress, onBeforeRestart);
    } catch (err) {
      // Safe fallback to full installer if local install was modified
      onProgress({
        stage: 'downloading',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: check.windowsFullSize || 0,
        message: `Delta fallback (${err instanceof Error ? err.message : 'mismatch'}) — downloading installer...`,
        mode: 'full',
      });
    }
  }
  return applyBlockmapDeltaOrFull(check, onProgress, onBeforeRestart);
}

void os.platform;
