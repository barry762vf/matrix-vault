import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import esbuild from 'esbuild';

/**
 * Generates and cryptographically self-verifies real delta updates:
 * - Windows PC In-Place Delta (`MV-PC-Delta-<prev>-to-<next>.mvdelta`)
 * - Android APK Binary Patch (`MV-Mobile-Delta-<prev>-to-<next>.mvpatch`)
 * - `mv-update-manifest.json` + updated `SHA256SUMS.txt`
 */

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      args[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const prevVer = args.prev || '1.2.0';
  const nextVer = args.next || JSON.parse(fs.readFileSync('package.json', 'utf8')).version;

  // Load TypeScript binaryDelta module via quick in-memory esbuild bundle
  const tmpJs = path.join(os.tmpdir(), `mv_delta_${process.pid}.cjs`);
  await esbuild.build({
    entryPoints: ['src/shared/binaryDelta.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: tmpJs,
  });
  const deltaMod = await import(`file://${tmpJs.replace(/\\/g, '/')}`);
  const { createBinaryPatch, applyBinaryPatch, sha256Buffer, sha256File } = deltaMod;

  const baselineDir = path.resolve('release', 'baselines', prevVer);
  const winNewDir = path.resolve('release', 'win-unpacked');
  const winSetupName = `MV-Setup-${nextVer}.exe`;
  const winSetupPath = path.resolve('release', winSetupName);
  const winBlockmapName = `${winSetupName}.blockmap`;
  const winBlockmapPath = path.resolve('release', winBlockmapName);
  const androidNewName = `MV-Mobile-${nextVer}.apk`;
  const androidNewPath = path.resolve('release', androidNewName);
  const androidPrevPath = path.join(baselineDir, `MV-Mobile-${prevVer}.apk`);

  if (!fs.existsSync(baselineDir)) {
    throw new Error(`Missing baseline folder: ${baselineDir}`);
  }

  // 1. Build Windows PC In-Place Delta (.mvdelta)
  const trackedWinFiles = [
    { relPath: 'MV.exe', oldPath: path.join(baselineDir, 'MV.exe'), newPath: path.join(winNewDir, 'MV.exe') },
    {
      relPath: 'resources/app.asar',
      oldPath: path.join(baselineDir, 'app.asar'),
      newPath: path.join(winNewDir, 'resources', 'app.asar'),
    },
    {
      relPath: 'resources/mv-bt-bridge.exe',
      oldPath: path.join(baselineDir, 'mv-bt-bridge.exe'),
      newPath: path.join(winNewDir, 'resources', 'mv-bt-bridge.exe'),
    },
  ];

  const deltaFiles = [];
  const baseHashes = {};
  for (const tf of trackedWinFiles) {
    const oldBuf = fs.readFileSync(tf.oldPath);
    const newBuf = fs.readFileSync(tf.newPath);
    const fromSha = sha256Buffer(oldBuf);
    const toSha = sha256Buffer(newBuf);
    baseHashes[tf.relPath] = fromSha;

    if (fromSha === toSha) {
      deltaFiles.push({
        relPath: tf.relPath,
        mode: 'unchanged',
        fromSha256: fromSha,
        toSha256: toSha,
        toSize: newBuf.length,
      });
    } else {
      const patchBuf = createBinaryPatch(oldBuf, newBuf);
      // Use binary patch if smaller than raw gzipped replacement; otherwise gzipped full file
      const rawGz = zlib.gzipSync(newBuf, { level: 9 });
      if (patchBuf.length <= rawGz.length) {
        deltaFiles.push({
          relPath: tf.relPath,
          mode: 'patch',
          fromSha256: fromSha,
          toSha256: toSha,
          toSize: newBuf.length,
          patchBase64: patchBuf.toString('base64'),
        });
      } else {
        deltaFiles.push({
          relPath: tf.relPath,
          mode: 'full',
          fromSha256: fromSha,
          toSha256: toSha,
          toSize: newBuf.length,
          patchBase64: rawGz.toString('base64'),
        });
      }
    }
  }

  const pcDeltaName = `MV-PC-Delta-${prevVer}-to-${nextVer}.mvdelta`;
  const pcDeltaPath = path.resolve('release', pcDeltaName);
  const pcDeltaPkg = {
    format: 'MV-PC-DELTA-1',
    fromVersion: prevVer,
    toVersion: nextVer,
    createdAt: new Date().toISOString(),
    files: deltaFiles,
  };
  const pcDeltaBytes = zlib.gzipSync(Buffer.from(JSON.stringify(pcDeltaPkg), 'utf8'), { level: 9 });
  fs.writeFileSync(pcDeltaPath, pcDeltaBytes);
  const pcDeltaSha = sha256Buffer(pcDeltaBytes);

  // Self-verify PC delta reconstruction
  const verifyWinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-verify-pc-'));
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(pcDeltaPath)).toString('utf8'));
    for (const entry of parsed.files) {
      const srcBase = trackedWinFiles.find((t) => t.relPath === entry.relPath).oldPath;
      const outPath = path.join(verifyWinDir, entry.relPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      if (entry.mode === 'unchanged') {
        fs.copyFileSync(srcBase, outPath);
      } else if (entry.mode === 'patch') {
        await applyBinaryPatch(srcBase, Buffer.from(entry.patchBase64, 'base64'), outPath, entry.toSha256);
      } else {
        const plain = zlib.gunzipSync(Buffer.from(entry.patchBase64, 'base64'));
        fs.writeFileSync(outPath, plain);
      }
      const verifiedSha = await sha256File(outPath);
      if (verifiedSha !== entry.toSha256) {
        throw new Error(`PC self-verify failed for ${entry.relPath}`);
      }
    }
  } finally {
    fs.rmSync(verifyWinDir, { recursive: true, force: true });
  }

  // 2. Build Android APK Binary Patch (.mvpatch)
  const oldApkBuf = fs.readFileSync(androidPrevPath);
  const newApkBuf = fs.readFileSync(androidNewPath);
  const fromApkSha = sha256Buffer(oldApkBuf);
  const toApkSha = sha256Buffer(newApkBuf);

  const apkPatchName = `MV-Mobile-Delta-${prevVer}-to-${nextVer}.mvpatch`;
  const apkPatchPath = path.resolve('release', apkPatchName);
  const apkPatchBytes = createBinaryPatch(oldApkBuf, newApkBuf);
  fs.writeFileSync(apkPatchPath, apkPatchBytes);
  const apkPatchSha = sha256Buffer(apkPatchBytes);

  // Self-verify Android APK patch bit-for-bit!
  const verifyApkOut = path.join(os.tmpdir(), `mv_verify_${process.pid}.apk`);
  try {
    await applyBinaryPatch(androidPrevPath, fs.readFileSync(apkPatchPath), verifyApkOut, toApkSha);
  } finally {
    fs.rmSync(verifyApkOut, { force: true });
  }

  // 3. Generate unified release/mv-update-manifest.json
  const winSetupSha = await sha256File(winSetupPath);
  const winSetupSize = fs.statSync(winSetupPath).size;
  const winBlockmapSha = fs.existsSync(winBlockmapPath) ? await sha256File(winBlockmapPath) : null;
  const winBlockmapSize = fs.existsSync(winBlockmapPath) ? fs.statSync(winBlockmapPath).size : null;

  const manifest = {
    schemaVersion: 1,
    version: nextVer,
    createdAt: new Date().toISOString(),
    windows: {
      fullAsset: winSetupName,
      fullSize: winSetupSize,
      fullSha256: winSetupSha,
      blockmapAsset: winBlockmapSha ? winBlockmapName : null,
      blockmapSize: winBlockmapSize,
      blockmapSha256: winBlockmapSha,
      deltas: [
        {
          fromVersion: prevVer,
          assetName: pcDeltaName,
          size: pcDeltaBytes.length,
          sha256: pcDeltaSha,
          baseHashes,
        },
      ],
    },
    android: {
      fullAsset: androidNewName,
      fullSize: newApkBuf.length,
      fullSha256: toApkSha,
      deltas: [
        {
          fromVersion: prevVer,
          fromSha256: fromApkSha,
          toSha256: toApkSha,
          assetName: apkPatchName,
          size: apkPatchBytes.length,
          sha256: apkPatchSha,
        },
      ],
    },
  };

  const manifestPath = path.resolve('release', 'mv-update-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  const manifestSha = await sha256File(manifestPath);

  // 4. Write comprehensive SHA256SUMS.txt
  const sumLines = [
    `${winSetupSha}  ${winSetupName}`,
    ...(winBlockmapSha ? [`${winBlockmapSha}  ${winBlockmapName}`] : []),
    `${pcDeltaSha}  ${pcDeltaName}`,
    `${toApkSha}  ${androidNewName}`,
    `${apkPatchSha}  ${apkPatchName}`,
    `${manifestSha}  mv-update-manifest.json`,
  ];
  fs.writeFileSync(path.resolve('release', 'SHA256SUMS.txt'), `${sumLines.join('\n')}\n`, 'ascii');

  fs.rmSync(tmpJs, { force: true });

  const pcSaved = (((winSetupSize - pcDeltaBytes.length) / winSetupSize) * 100).toFixed(1);
  const apkSaved = (((newApkBuf.length - apkPatchBytes.length) / newApkBuf.length) * 100).toFixed(1);
  console.log('=== DELTA GENERATION & BIT-FOR-BIT VERIFICATION SUCCEEDED ===');
  console.log(`PC:      Full ${(winSetupSize / 1048576).toFixed(2)} MB -> Delta ${(pcDeltaBytes.length / 1048576).toFixed(2)} MB (${pcSaved}% saved)`);
  console.log(`Android: Full ${(newApkBuf.length / 1048576).toFixed(2)} MB -> Delta ${(apkPatchBytes.length / 1048576).toFixed(2)} MB (${apkSaved}% saved)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
