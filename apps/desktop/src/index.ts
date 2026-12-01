import { SYSTEM_ALL_PLAYLIST_DEFAULT_NAME } from '@yg-music/shared';

export * from './main/adapters/file-config-storage-adapter.ts';
export * from './main/adapters/libmpv-playback-adapter.ts';
export * from './main/adapters/native-metadata-adapter.ts';
export * from './main/adapters/sqlite-library-adapter.ts';
export * from './main/adapters/theme-storage-adapter.ts';
export * from './main/db/pinyin-sort.ts';
export * from './main/db/schema.ts';
export * from './main/runtime/desktop-app-runtime.ts';
export * from './shared/ipc-contract.ts';

/**
 * @yg-music/desktop 桌面宿主层入口（Milestone 3 已完成 SQLite WAL / 原子配置 / 原生元数据适配层）。
 * Milestone 4 将在此接入 Electron (electron-vite) 窗口宿主与 React 19 极简可播界面。
 */
export const DESKTOP_BOOTSTRAP_MARKER = {
  appName: '摇光音乐 (YG-Music-NEXT)',
  defaultPlaylistName: SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
} as const;
