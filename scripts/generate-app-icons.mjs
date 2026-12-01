import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  encodePngsToIco,
  encodeRgbaToPng,
  renderAppIconRgba,
} from '../apps/desktop/src/main/utils/png-encoder.ts';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const iconsDir = resolve(SCRIPT_DIR, '../apps/desktop/resources/icons');

function main() {
  mkdirSync(iconsDir, { recursive: true });

  const png512 = encodeRgbaToPng(512, 512, renderAppIconRgba(512));
  const png32 = encodeRgbaToPng(32, 32, renderAppIconRgba(32));
  const icoFrames = [16, 32, 48, 256].map((size) => ({
    size,
    png: encodeRgbaToPng(size, size, renderAppIconRgba(size)),
  }));
  const ico = encodePngsToIco(icoFrames);

  const iconPngPath = resolve(iconsDir, 'icon.png');
  const iconIcoPath = resolve(iconsDir, 'icon.ico');
  const trayPngPath = resolve(iconsDir, 'tray-icon.png');

  writeFileSync(iconPngPath, png512);
  writeFileSync(iconIcoPath, ico);
  writeFileSync(trayPngPath, png32);

  console.log(
    `[OK] Generated app icons:\n` +
      `  - ${iconPngPath} (${(png512.length / 1024).toFixed(1)} KB)\n` +
      `  - ${iconIcoPath} (${(ico.length / 1024).toFixed(1)} KB)\n` +
      `  - ${trayPngPath} (${(png32.length / 1024).toFixed(1)} KB)`,
  );
}

main();
