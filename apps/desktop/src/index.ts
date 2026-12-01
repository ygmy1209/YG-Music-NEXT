import { SYSTEM_ALL_PLAYLIST_DEFAULT_NAME } from '@yg-music/shared';

/**
 * @yg-music/desktop 桌面宿主壳层工作区占位入口。
 * Milestone 4 将按分层边界接入 Electron (electron-vite)：
 * - src/main     : SQLite WAL 曲库适配层、原子配置存储、libmpv 宿主、SMTC/MPRIS2
 * - src/preload  : 最小权限 ContextBridge 类型安全白名单
 * - src/renderer : React 19 + Tailwind CSS v4 + GPU 共享纹理 Canvas + 转场注册表
 */
export const DESKTOP_BOOTSTRAP_MARKER = {
  appName: '摇光音乐 (YG-Music-NEXT)',
  defaultPlaylistName: SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
} as const;
