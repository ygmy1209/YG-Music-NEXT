import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type NativeImage, nativeImage } from 'electron';
import { encodeRgbaToPng, renderAppIconRgba, renderThumbarGlyphPng } from './png-encoder.ts';

const ICONS_MODULE_DIR = dirname(fileURLToPath(import.meta.url));

function findResourceIconFile(filename: string): string | null {
  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  const candidates = [
    ...(typeof resourcesPath === 'string' && resourcesPath.length > 0
      ? [join(resourcesPath, 'icons', filename)]
      : []),
    resolve(ICONS_MODULE_DIR, '../../../resources/icons', filename),
    resolve(ICONS_MODULE_DIR, '../../resources/icons', filename),
    resolve(process.cwd(), 'apps/desktop/resources/icons', filename),
    resolve(process.cwd(), 'resources/icons', filename),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * 获取主窗口应用图标（优先读取内置 PNG 资源，缺失时零依赖内存合成）。
 */
export function createAppWindowIcon(): NativeImage {
  const fromDisk = findResourceIconFile('icon.png');
  if (fromDisk !== null) {
    const img = nativeImage.createFromPath(fromDisk);
    if (!img.isEmpty()) {
      return img;
    }
  }
  const png = encodeRgbaToPng(256, 256, renderAppIconRgba(256));
  return nativeImage.createFromBuffer(png);
}

/**
 * 获取跨平台系统托盘图标：
 * - macOS 使用单色 Template 图标自动适配深浅色菜单栏；
 * - Windows / Linux 使用 32×32 高清品牌图标。
 */
export function createTrayIcon(): NativeImage {
  if (process.platform === 'darwin') {
    const png18 = encodeRgbaToPng(18, 18, renderAppIconRgba(18, { monochrome: true }));
    const img = nativeImage.createFromBuffer(png18, { scaleFactor: 1 });
    img.setTemplateImage(true);
    return img;
  }

  const fromDisk = findResourceIconFile('tray-icon.png');
  if (fromDisk !== null) {
    const img = nativeImage.createFromPath(fromDisk);
    if (!img.isEmpty()) {
      return img;
    }
  }
  const png32 = encodeRgbaToPng(32, 32, renderAppIconRgba(32));
  return nativeImage.createFromBuffer(png32);
}

export interface ThumbarIconSet {
  readonly previous: NativeImage;
  readonly play: NativeImage;
  readonly pause: NativeImage;
  readonly next: NativeImage;
}

/**
 * 生成 Windows 任务栏缩略图播控按钮（ThumbarButtons）高清纯白图标集。
 */
export function createThumbarIcons(): ThumbarIconSet {
  return {
    previous: nativeImage.createFromBuffer(renderThumbarGlyphPng('previous', 32)),
    play: nativeImage.createFromBuffer(renderThumbarGlyphPng('play', 32)),
    pause: nativeImage.createFromBuffer(renderThumbarGlyphPng('pause', 32)),
    next: nativeImage.createFromBuffer(renderThumbarGlyphPng('next', 32)),
  };
}
