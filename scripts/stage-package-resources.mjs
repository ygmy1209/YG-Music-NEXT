import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(SCRIPT_DIR, '..');
const platformArch = `${process.platform}-${process.arch}`;
const stageRoot = resolve(repoRoot, 'tmp/package-stage/current');
const nativeStageDir = join(stageRoot, 'native');
const libmpvStageDir = join(stageRoot, 'libmpv', platformArch);

const skipLibmpv = process.argv.includes('--no-libmpv');

function findNativeAddon() {
  const bindingDir = resolve(repoRoot, 'packages/native/binding');
  if (!existsSync(bindingDir)) {
    return null;
  }
  const entries = readdirSync(bindingDir);
  const exact = entries.find(
    (name) =>
      name.endsWith('.node') && name.includes(process.platform) && name.includes(process.arch),
  );
  if (exact !== undefined) {
    return join(bindingDir, exact);
  }
  const fallback = entries.find((name) => name.endsWith('.node'));
  return fallback !== undefined ? join(bindingDir, fallback) : null;
}

function getLibmpvCandidates() {
  const envPath = process.env.YG_LIBMPV_PATH?.trim();
  const candidates = envPath ? [envPath] : [];
  const names =
    process.platform === 'win32'
      ? ['libmpv-2.dll', 'mpv-2.dll']
      : process.platform === 'darwin'
        ? ['libmpv.2.dylib', 'libmpv.dylib']
        : ['libmpv.so.2', 'libmpv.so'];

  for (const name of names) {
    candidates.push(join(repoRoot, 'tmp/libmpv', platformArch, name));
    candidates.push(join(repoRoot, 'tmp/libmpv', name));
    candidates.push(join(repoRoot, 'apps/desktop/resources/libmpv', platformArch, name));
    candidates.push(join(repoRoot, 'apps/desktop/resources/libmpv', name));
  }
  return candidates;
}

function findLocalLibmpv() {
  for (const candidate of getLibmpvCandidates()) {
    if (existsSync(candidate) && statSync(candidate).isFile() && statSync(candidate).size > 0) {
      return candidate;
    }
  }
  return null;
}

function main() {
  rmSync(stageRoot, { recursive: true, force: true });
  mkdirSync(nativeStageDir, { recursive: true });
  mkdirSync(libmpvStageDir, { recursive: true });

  const manifest = {
    platform: process.platform,
    arch: process.arch,
    stagedAt: new Date().toISOString(),
    nativeAddon: null,
    libmpv: null,
  };

  const addonPath = findNativeAddon();
  if (addonPath !== null) {
    const filename = addonPath.split(/[/\\]/).pop();
    const dest = join(nativeStageDir, filename);
    copyFileSync(addonPath, dest);
    manifest.nativeAddon = filename;
    console.log(`[OK] Staged Rust napi-rs addon: ${filename}`);
  } else {
    console.warn(
      '[WARN] No compiled @yg-music/native .node addon found in packages/native/binding/. App will run in WebMediaFallback mode unless built first.',
    );
  }

  if (!skipLibmpv) {
    const mpvPath = findLocalLibmpv();
    if (mpvPath !== null) {
      const filename = mpvPath.split(/[/\\]/).pop();
      const dest = join(libmpvStageDir, filename);
      copyFileSync(mpvPath, dest);
      manifest.libmpv = `${platformArch}/${filename}`;
      const sizeMb = (statSync(dest).size / (1024 * 1024)).toFixed(1);
      console.log(`[OK] Staged libmpv dynamic library: ${manifest.libmpv} (${sizeMb} MB)`);
    } else {
      console.log(
        `[INFO] No local libmpv binary staged for ${platformArch}; runtime will auto-detect system libmpv or fall back to WebMedia.`,
      );
    }
  }

  writeFileSync(join(stageRoot, 'staging-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

main();
