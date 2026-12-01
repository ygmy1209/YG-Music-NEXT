import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(SCRIPT_DIR, '..');
const desktopDir = resolve(repoRoot, 'apps/desktop');
const desktopRequire = createRequire(join(desktopDir, 'package.json'));

function main() {
  const electronBinary = desktopRequire('electron');
  const mainEntry = join(desktopDir, 'out/main/index.mjs');
  if (!existsSync(mainEntry)) {
    throw new Error('Desktop bundle not built yet. Run "pnpm run build:desktop" first.');
  }

  const scenarios = [
    { name: 'libmpv', forceFallback: false, importAndPlay: true },
    { name: 'web-media-fallback', forceFallback: true, importAndPlay: false },
  ];

  for (const scenario of scenarios) {
    const userDataDir = resolve(
      repoRoot,
      'tmp/test-fixtures',
      `electron-smoke-${scenario.name}-${Date.now()}`,
    );
    rmSync(userDataDir, { recursive: true, force: true });

    const result = spawnSync(electronBinary, [desktopDir], {
      cwd: repoRoot,
      env: {
        ...process.env,
        YG_SMOKE_TEST: '1',
        YG_USER_DATA_DIR: userDataDir,
        ...(scenario.importAndPlay ? { YG_SMOKE_IMPORT_PLAY: '1' } : {}),
        ...(scenario.forceFallback ? { YG_FORCE_WEBMEDIA_FALLBACK: '1' } : {}),
      },
      timeout: 30_000,
      encoding: 'utf8',
    });

    rmSync(userDataDir, { recursive: true, force: true });

    const markerLine = (result.stdout || '')
      .split(/\r?\n/)
      .find((line) => line.startsWith('YG_ELECTRON_SMOKE_RESULT:'));

    if (result.status !== 0 || !markerLine) {
      console.error(`[FAIL] Electron smoke scenario "${scenario.name}" failed.`);
      if (result.stdout) console.error('STDOUT:', result.stdout.trim());
      if (result.stderr) console.error('STDERR:', result.stderr.trim());
      if (result.error) console.error('ERROR:', result.error.message);
      process.exit(1);
    }

    const payload = JSON.parse(markerLine.replace('YG_ELECTRON_SMOKE_RESULT:', ''));
    console.log(`[OK] Electron smoke (${scenario.name}): ${JSON.stringify(payload)}`);
  }
}

main();
