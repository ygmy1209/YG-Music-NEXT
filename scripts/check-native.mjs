import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const nativeDir = resolve(repoRoot, 'packages/native');
const strict = process.argv.includes('--strict');

function run(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
  });
}

if (!existsSync(resolve(nativeDir, 'Cargo.toml'))) {
  console.error('[ERROR] packages/native/Cargo.toml not found.');
  process.exit(1);
}

const probe = spawnSync('cargo', ['--version'], {
  encoding: 'utf8',
});

if (probe.status !== 0) {
  const message =
    '[SKIP] Rust (cargo) is not available on PATH — skipping packages/native checks.\n' +
    '       Install Rust toolchain via https://rustup.rs/ (Windows: winget install Rustlang.Rustup) to enable native checks.';
  if (strict) {
    console.error(message.replace('[SKIP]', '[FAIL]'));
    process.exit(1);
  }
  console.warn(message);
  process.exit(0);
}

console.log(`[INFO] Detected ${probe.stdout.trim()} — verifying packages/native...`);

const commands = [
  ['fmt', '--all', '--', '--check'],
  ['clippy', '--lib', '--', '-D', 'warnings'],
  ['clippy', '--tests', '--features', 'test-noop', '--', '-D', 'warnings'],
  ['test', '--features', 'test-noop'],
];

for (const args of commands) {
  const result = run('cargo', args, nativeDir);
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log('[OK] packages/native Rust checks passed.');
