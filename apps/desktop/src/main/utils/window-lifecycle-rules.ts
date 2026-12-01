import type { SystemMediaMetadata } from '@yg-music/core';
import { WINDOW_SIZE_PRESETS, type WindowSizePreset } from '@yg-music/shared';

export interface WindowCloseDecisionInput {
  readonly isQuitting: boolean;
  readonly minimizeToTrayOnClose: boolean;
  readonly hasTray: boolean;
}

/**
 * 窗口关闭拦截决策规则：
 * 仅在非真正退出（isQuitting === false）、用户开启“关闭最小化到托盘”且托盘已就绪时拦截隐藏。
 */
export function shouldHideToTrayOnClose(input: WindowCloseDecisionInput): boolean {
  return !input.isQuitting && input.minimizeToTrayOnClose && input.hasTray;
}

/**
 * 将 7 档窗口尺寸预设解析为初始 BrowserWindow 尺寸（自动兜底默认 lg 档位）。
 */
export function resolveInitialWindowBounds(preset: WindowSizePreset): {
  readonly width: number;
  readonly height: number;
} {
  const spec = WINDOW_SIZE_PRESETS[preset] ?? WINDOW_SIZE_PRESETS.lg;
  return {
    width: spec.width,
    height: spec.height,
  };
}

/**
 * 构建系统托盘菜单顶部当前曲目展示标签。
 */
export function buildTrayTrackLabel(metadata: SystemMediaMetadata | null): string {
  if (metadata === null || metadata.title.trim().length === 0 || metadata.status === 'stopped') {
    return '摇光音乐 · 当前未在播放';
  }
  const title = metadata.title.trim();
  const artist = metadata.artist.trim();
  const combined = artist.length > 0 ? `${title} — ${artist}` : title;
  const maxLen = 42;
  const truncated = combined.length > maxLen ? `${combined.slice(0, maxLen - 1)}…` : combined;
  const prefix = metadata.status === 'playing' ? '▶ ' : '❚❚ ';
  return `${prefix}${truncated}`;
}

/**
 * 构建托盘悬停提示文本。
 */
export function buildTrayTooltip(metadata: SystemMediaMetadata | null): string {
  if (metadata === null || metadata.title.trim().length === 0 || metadata.status === 'stopped') {
    return '摇光音乐 · YG-Music-NEXT';
  }
  const artist = metadata.artist.trim();
  const trackText =
    artist.length > 0 ? `${metadata.title.trim()} - ${artist}` : metadata.title.trim();
  return `摇光音乐 · ${trackText}`;
}

/**
 * 跨平台统一标准化目录路径（用于 WatchFolder 去重与文件归属判断）。
 */
export function normalizeWatchFolderPath(rawPath: string): string {
  const replaced = rawPath.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  if (/^[a-zA-Z]:$/.test(replaced)) {
    return `${replaced}/`;
  }
  return replaced.length === 0 ? '/' : replaced;
}

/**
 * 判断某个媒体文件是否位于指定监控目录之内（Windows 大小写不敏感）。
 */
export function isPathInsideFolder(
  filePath: string,
  folderPath: string,
  caseInsensitive = process.platform === 'win32',
): boolean {
  const normFile = normalizeWatchFolderPath(filePath);
  const normFolder = normalizeWatchFolderPath(folderPath);
  const a = caseInsensitive ? normFile.toLowerCase() : normFile;
  const b = caseInsensitive ? normFolder.toLowerCase() : normFolder;
  if (a === b) {
    return true;
  }
  const prefix = b.endsWith('/') ? b : `${b}/`;
  return a.startsWith(prefix);
}
