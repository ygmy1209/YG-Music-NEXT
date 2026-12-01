import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const desktopDir = resolve(repoRoot, 'apps/desktop');
const desktopRequire = createRequire(join(desktopDir, 'package.json'));

const forceRebuild = process.argv.includes('--force');

function getElectronRuntimeInfo() {
  const electronBinary = desktopRequire('electron');
  const probe = spawnSync(
    electronBinary,
    [
      '-e',
      'console.log(JSON.stringify({ electron: process.versions.electron, modules: process.versions.modules, node: process.versions.node, platform: process.platform, arch: process.arch }))',
    ],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
    },
  );
  if (probe.status !== 0 || !probe.stdout.trim()) {
    throw new Error(
      `Failed to probe Electron runtime ABI: ${probe.stderr || probe.stdout || `exit ${probe.status}`}`,
    );
  }
  const lines = probe.stdout.trim().split(/\r?\n/);
  return {
    electronBinary,
    ...JSON.parse(lines[lines.length - 1]),
  };
}

function resolveBetterSqlitePackage() {
  const pkgJsonPath = desktopRequire.resolve('better-sqlite3/package.json');
  const pkgDir = dirname(pkgJsonPath);
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  return {
    pkgDir,
    version: pkgJson.version,
  };
}

function verifyElectronSqliteBinding(electronBinary, bindingPath) {
  const script = bindingPath
    ? 'const Database = require("better-sqlite3"); const db = new Database(":memory:", { nativeBinding: process.argv[1] }); const row = db.prepare("SELECT 42 AS answer").get(); db.close(); if (row.answer !== 42) process.exit(2); console.log("SQLITE_ELECTRON_ABI_OK");'
    : 'const Database = require("better-sqlite3"); const db = new Database(":memory:"); const row = db.prepare("SELECT 42 AS answer").get(); db.close(); if (row.answer !== 42) process.exit(2); console.log("SQLITE_ELECTRON_ABI_OK");';
  const args = bindingPath ? ['-e', script, bindingPath] : ['-e', script];
  const check = spawnSync(electronBinary, args, {
    cwd: desktopDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
  });
  return check.status === 0 && check.stdout.includes('SQLITE_ELECTRON_ABI_OK');
}

function verifyElectronRustNativeAddon(electronBinary) {
  const bindingDir = resolve(repoRoot, 'packages/native/binding');
  if (!existsSync(bindingDir)) {
    console.warn(
      '[WARN] packages/native/binding not built yet — run "pnpm --filter @yg-music/native run build:debug" to enable Rust addon.',
    );
    return false;
  }
  const check = spawnSync(
    electronBinary,
    [
      '-e',
      'const fs=require("node:fs"); const path=require("node:path"); const dir=process.argv[1]; const f=fs.readdirSync(dir).find(x=>x.endsWith(".node")); if(!f) process.exit(3); const mod=require(path.join(dir,f)); const h=mod.getNativeHealth(); if(!h.nativeBinaryLoaded) process.exit(4); console.log("NATIVE_ELECTRON_ABI_OK:" + JSON.stringify(h.capabilities));',
      bindingDir,
    ],
    {
      cwd: desktopDir,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
    },
  );
  if (check.status === 0 && check.stdout.includes('NATIVE_ELECTRON_ABI_OK:')) {
    const line = check.stdout
      .trim()
      .split(/\r?\n/)
      .find((l) => l.startsWith('NATIVE_ELECTRON_ABI_OK:'));
    console.log(`[OK] Electron Rust napi-rs addon verified: ${line}`);
    return true;
  }
  throw new Error(
    `Electron failed to load @yg-music/native addon: ${check.stderr || check.stdout || check.status}`,
  );
}

async function buildInIsolatedStaging(pkgDir, pkgVersion, electronVersion, arch, destBindingPath) {
  const stageDir = resolve(repoRoot, 'tmp/electron-native/_rebuild-stage');
  rmSync(stageDir, { recursive: true, force: true });
  const stagedModuleDir = join(stageDir, 'node_modules/better-sqlite3');
  mkdirSync(dirname(stagedModuleDir), { recursive: true });

  cpSync(pkgDir, stagedModuleDir, { recursive: true });
  rmSync(join(stagedModuleDir, 'build'), { recursive: true, force: true });
  writeFileSync(
    join(stageDir, 'package.json'),
    JSON.stringify(
      {
        name: 'yg-electron-native-stage',
        private: true,
        dependencies: {
          'better-sqlite3': pkgVersion,
        },
      },
      null,
      2,
    ),
  );

  const { rebuild } = desktopRequire('@electron/rebuild');
  console.log(
    `[INFO] Compiling better-sqlite3 in isolated staging dir for Electron v${electronVersion} (${arch})...`,
  );
  await rebuild({
    buildPath: stageDir,
    electronVersion,
    arch,
    onlyModules: ['better-sqlite3'],
    force: true,
    headerURL: process.env.ELECTRON_HEADERS_URL || 'https://npmmirror.com/mirrors/electron/headers',
  });

  const builtBinding = join(stagedModuleDir, 'build/Release/better_sqlite3.node');
  if (!existsSync(builtBinding)) {
    throw new Error(`Expected rebuilt binding at ${builtBinding}, but file was not produced.`);
  }

  mkdirSync(dirname(destBindingPath), { recursive: true });
  copyFileSync(builtBinding, destBindingPath);
  rmSync(stageDir, { recursive: true, force: true });
}

async function main() {
  const runtime = getElectronRuntimeInfo();
  const sqlitePkg = resolveBetterSqlitePackage();

  // 快速路径：better-sqlite3 v13+ 使用 N-API，跨 Node 与 Electron ABI 原生零重编直通
  if (!forceRebuild && verifyElectronSqliteBinding(runtime.electronBinary, null)) {
    console.log(
      `[OK] better-sqlite3@${sqlitePkg.version} loaded natively in Electron v${runtime.electron} (Node ${runtime.node}, ABI ${runtime.modules}) — zero rebuild required.`,
    );
    verifyElectronRustNativeAddon(runtime.electronBinary);
    return;
  }

  const cacheDir = resolve(
    repoRoot,
    'tmp/electron-native',
    `electron-v${runtime.electron}-abi${runtime.modules}-${runtime.platform}-${runtime.arch}`,
  );
  const bindingPath = join(cacheDir, 'better_sqlite3.node');
  const manifestPath = join(cacheDir, 'manifest.json');

  if (!forceRebuild && existsSync(bindingPath) && existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (
        manifest.betterSqlite3Version === sqlitePkg.version &&
        manifest.electronAbi === runtime.modules &&
        verifyElectronSqliteBinding(runtime.electronBinary, bindingPath)
      ) {
        console.log(`[OK] Electron better-sqlite3 isolated ABI cache hit: ${bindingPath}`);
        verifyElectronRustNativeAddon(runtime.electronBinary);
        return;
      }
    } catch {
      // 缓存损坏时重新构建
    }
  }

  await buildInIsolatedStaging(
    sqlitePkg.pkgDir,
    sqlitePkg.version,
    runtime.electron,
    runtime.arch,
    bindingPath,
  );

  if (!verifyElectronSqliteBinding(runtime.electronBinary, bindingPath)) {
    throw new Error(
      `Electron ABI verification failed for ${bindingPath} (Electron v${runtime.electron}, ABI ${runtime.modules}).`,
    );
  }

  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        electronVersion: runtime.electron,
        electronAbi: runtime.modules,
        electronNodeVersion: runtime.node,
        platform: runtime.platform,
        arch: runtime.arch,
        betterSqlite3Version: sqlitePkg.version,
        bindingPath,
      },
      null,
      2,
    ),
  );

  console.log(`[OK] Electron better-sqlite3 isolated ABI binding verified: ${bindingPath}`);
  verifyElectronRustNativeAddon(runtime.electronBinary);
}

main().catch((error) => {
  console.error(
    '[ERROR] prepare-electron-native failed:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
