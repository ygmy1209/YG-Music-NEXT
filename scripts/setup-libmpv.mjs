import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const platformArch = `${process.platform}-${process.arch}`;
const installDir = resolve(repoRoot, 'tmp/libmpv', platformArch);
const downloadsDir = resolve(repoRoot, 'tmp/libmpv/downloads');

const checkOnly = process.argv.includes('--check');
const forceDownload = process.argv.includes('--force');
const keepArchive = process.argv.includes('--keep-archive');

function getLibraryFilenames() {
  if (process.platform === 'win32') {
    return ['libmpv-2.dll', 'mpv-2.dll'];
  }
  if (process.platform === 'darwin') {
    return ['libmpv.2.dylib', 'libmpv.dylib'];
  }
  return ['libmpv.so.2', 'libmpv.so'];
}

function getCandidatePaths() {
  const names = getLibraryFilenames();
  const candidates = [];

  const envPath = process.env.YG_LIBMPV_PATH;
  if (envPath && envPath.trim().length > 0) {
    candidates.push(envPath.trim());
  }

  for (const name of names) {
    candidates.push(join(installDir, name));
    candidates.push(join(repoRoot, 'tmp/libmpv', name));
    candidates.push(join(repoRoot, 'apps/desktop/resources/libmpv', platformArch, name));
    candidates.push(join(repoRoot, 'apps/desktop/resources/libmpv', name));
  }

  if (process.platform === 'darwin') {
    for (const name of names) {
      candidates.push(join('/opt/homebrew/lib', name));
      candidates.push(join('/usr/local/lib', name));
    }
  } else if (process.platform === 'linux') {
    const linuxDirs = [
      '/usr/lib',
      '/usr/lib64',
      '/usr/lib/x86_64-linux-gnu',
      '/usr/lib/aarch64-linux-gnu',
      '/usr/local/lib',
    ];
    for (const dir of linuxDirs) {
      for (const name of names) {
        candidates.push(join(dir, name));
      }
    }
  }

  return candidates;
}

function findExistingLibrary() {
  for (const candidate of getCandidatePaths()) {
    if (existsSync(candidate)) {
      const stats = statSync(candidate);
      if (stats.isFile() && stats.size > 0) {
        return candidate;
      }
    }
  }
  return null;
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'YG-Music-NEXT-libmpv-setup',
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} while fetching ${url}`);
    }
    return response.json();
  } catch {
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const res = spawnSync(
      curlBin,
      [
        '-fsSL',
        '--retry',
        '3',
        '-H',
        'Accept: application/vnd.github+json',
        '-H',
        'User-Agent: YG-Music-NEXT-libmpv-setup',
        url,
      ],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    if (res.status !== 0 || !res.stdout.trim()) {
      throw new Error(`Failed to fetch ${url} via fetch and curl: ${res.stderr || res.status}`);
    }
    return JSON.parse(res.stdout);
  }
}

async function downloadFile(url, destPath) {
  mkdirSync(dirname(destPath), { recursive: true });
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'YG-Music-NEXT-libmpv-setup',
      },
      redirect: 'follow',
    });
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status} ${response.statusText} while downloading ${url}`);
    }

    const totalBytes = Number(response.headers.get('content-length') ?? 0);
    let downloadedBytes = 0;
    let lastLoggedPercent = -10;

    const progressStream = new TransformStream({
      transform(chunk, controller) {
        downloadedBytes += chunk.byteLength;
        if (totalBytes > 0) {
          const percent = Math.floor((downloadedBytes / totalBytes) * 100);
          if (percent >= lastLoggedPercent + 10 || percent === 100) {
            lastLoggedPercent = percent;
            const mb = (downloadedBytes / (1024 * 1024)).toFixed(1);
            const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
            console.log(`[INFO] Downloading libmpv archive: ${percent}% (${mb}/${totalMb} MB)`);
          }
        }
        controller.enqueue(chunk);
      },
    });

    const nodeReadable = Readable.fromWeb(response.body.pipeThrough(progressStream));
    await pipeline(nodeReadable, createWriteStream(destPath));
    return;
  } catch (fetchError) {
    console.warn(
      `[WARN] Node fetch failed (${fetchError instanceof Error ? fetchError.message : String(fetchError)}), retrying with system curl...`,
    );
  }

  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const curlResult = spawnSync(
    curlBin,
    [
      '-fL',
      '--retry',
      '3',
      '--retry-delay',
      '2',
      '-A',
      'YG-Music-NEXT-libmpv-setup',
      '-o',
      destPath,
      url,
    ],
    { stdio: 'inherit' },
  );
  if (curlResult.status !== 0 || !existsSync(destPath)) {
    throw new Error(`Failed to download ${url} using ${curlBin} (exit ${curlResult.status}).`);
  }
}

function extractArchive(archivePath, targetDir) {
  mkdirSync(targetDir, { recursive: true });

  // Windows 11 内置 bsdtar (libarchive) 原生支持 .7z 解压；如不可用则回退 7z
  const tarResult = spawnSync('tar', ['-xf', archivePath, '-C', targetDir], {
    stdio: 'inherit',
  });
  if (tarResult.status === 0) {
    return;
  }

  const sevenZip = spawnSync('7z', ['x', '-y', `-o${targetDir}`, archivePath], {
    stdio: 'inherit',
  });
  if (sevenZip.status === 0) {
    return;
  }

  throw new Error(
    `Failed to extract ${archivePath} using both tar and 7z. Install 7-Zip or extract manually into ${targetDir}.`,
  );
}

async function setupWindowsLibmpv() {
  console.log('[INFO] Fetching latest shinchiro/mpv-winbuild-cmake release metadata...');
  const release = await fetchJson(
    'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest',
  );
  const assets = Array.isArray(release.assets) ? release.assets : [];

  const archPrefix = process.arch === 'arm64' ? 'mpv-dev-aarch64-' : 'mpv-dev-x86_64-';
  // 优先选择通用 x86_64（非 v3）构建，避免老旧 CPU 缺失 AVX2 指令集崩溃
  const preferred =
    assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.startsWith(archPrefix) &&
        !a.name.includes('-v3-') &&
        a.name.endsWith('.7z'),
    ) ??
    assets.find(
      (a) => typeof a.name === 'string' && a.name.startsWith(archPrefix) && a.name.endsWith('.7z'),
    );

  if (!preferred || typeof preferred.browser_download_url !== 'string') {
    throw new Error(
      `Could not locate ${archPrefix}*.7z asset in latest shinchiro/mpv-winbuild-cmake release.`,
    );
  }

  const archivePath = join(downloadsDir, preferred.name);
  console.log(`[INFO] Selected release ${release.tag_name ?? 'latest'}: ${preferred.name}`);
  await downloadFile(preferred.browser_download_url, archivePath);

  console.log(`[INFO] Extracting archive into ${installDir} (gitignored tmp/)...`);
  extractArchive(archivePath, installDir);

  if (!keepArchive) {
    rmSync(archivePath, { force: true });
  }

  const dllPath = findExistingLibrary();
  if (!dllPath) {
    throw new Error(`Archive extracted to ${installDir}, but libmpv-2.dll was not found.`);
  }

  const sizeMb = (statSync(dllPath).size / (1024 * 1024)).toFixed(1);
  console.log(`[OK] libmpv ready at ${dllPath} (${sizeMb} MB)`);
}

async function main() {
  const existing = findExistingLibrary();
  if (existing && !forceDownload) {
    const sizeMb = (statSync(existing).size / (1024 * 1024)).toFixed(1);
    console.log(`[OK] Detected libmpv library: ${existing} (${sizeMb} MB)`);
    return;
  }

  if (checkOnly) {
    console.warn(
      '[WARN] libmpv dynamic library not found. App will fall back to WebMediaFallbackAdapter.\n' +
        '       Run "pnpm run setup:libmpv" to download libmpv into tmp/libmpv/ (gitignored).',
    );
    process.exit(1);
  }

  if (process.platform === 'win32') {
    await setupWindowsLibmpv();
    return;
  }

  if (process.platform === 'darwin') {
    console.log(
      '[INFO] macOS detected. Install libmpv via Homebrew:\n' +
        '         brew install mpv\n' +
        '       YG-Music-NEXT automatically detects /opt/homebrew/lib/libmpv.2.dylib and /usr/local/lib/libmpv.2.dylib.',
    );
    process.exit(1);
  }

  console.log(
    '[INFO] Linux detected. Install libmpv via your system package manager:\n' +
      '         Ubuntu/Debian: sudo apt install libmpv2\n' +
      '         Arch Linux:    sudo pacman -S mpv\n' +
      '         Fedora:        sudo dnf install mpv-libs\n' +
      '       YG-Music-NEXT automatically detects libmpv.so.2 from standard system library paths.',
  );
  process.exit(1);
}

main().catch((error) => {
  console.error('[ERROR] setup-libmpv failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
