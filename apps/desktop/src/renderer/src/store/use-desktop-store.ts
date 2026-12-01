import type { MediaFilterMode, PlayMode } from '@yg-music/shared';
import { create } from 'zustand';
import type { DesktopAppSnapshot } from '../../../shared/ipc-contract.ts';
import { applyThemeTokensToRoot } from '../utils/format.ts';

export type WorkspaceViewMode = 'library' | 'stage';

interface DesktopUiState {
  readonly snapshot: DesktopAppSnapshot | null;
  readonly viewMode: WorkspaceViewMode;
  readonly importing: boolean;
  readonly statusBanner: string | null;
  readonly setSnapshot: (snapshot: DesktopAppSnapshot) => void;
  readonly setViewMode: (mode: WorkspaceViewMode) => void;
  readonly setStatusBanner: (message: string | null) => void;
  readonly bootstrap: () => Promise<void>;
  readonly selectPlaylist: (playlistId: string) => Promise<void>;
  readonly createPlaylist: (name: string) => Promise<void>;
  readonly importFiles: () => Promise<void>;
  readonly importFolder: () => Promise<void>;
  readonly importPaths: (paths: readonly string[]) => Promise<void>;
  readonly playTrack: (playlistId: string, trackId: string) => Promise<void>;
  readonly playAll: (playlistId: string) => Promise<void>;
  readonly togglePlayPause: () => Promise<void>;
  readonly playNext: () => Promise<void>;
  readonly playPrevious: () => Promise<void>;
  readonly cyclePlayMode: () => Promise<void>;
  readonly setPlayMode: (mode: PlayMode) => Promise<void>;
  readonly setMediaFilter: (filter: MediaFilterMode) => Promise<void>;
  readonly setAudioDevice: (deviceId: string) => Promise<void>;
  readonly refreshAudioDevices: () => Promise<void>;
}

export const useDesktopStore = create<DesktopUiState>((set, get) => ({
  snapshot: null,
  viewMode: 'library',
  importing: false,
  statusBanner: null,

  setSnapshot: (snapshot) => {
    applyThemeTokensToRoot(snapshot.theme);
    set({ snapshot });
  },

  setViewMode: (viewMode) => {
    set({ viewMode });
  },

  setStatusBanner: (statusBanner) => {
    set({ statusBanner });
  },

  bootstrap: async () => {
    const initial = await window.ygMusic.getBootstrapState();
    applyThemeTokensToRoot(initial.theme);
    set({ snapshot: initial });
  },

  selectPlaylist: async (playlistId) => {
    const next = await window.ygMusic.selectPlaylist(playlistId);
    set({ snapshot: next, viewMode: 'library' });
  },

  createPlaylist: async (name) => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    const next = await window.ygMusic.createPlaylist(trimmed);
    set({ snapshot: next, viewMode: 'library' });
  },

  importFiles: async () => {
    const targetId = get().snapshot?.activePlaylistId ?? 'builtin_all';
    set({ importing: true, statusBanner: '正在扫描并导入媒体文件...' });
    try {
      const result = await window.ygMusic.importFilesDialog(targetId);
      set({
        snapshot: result.snapshot,
        importing: false,
        statusBanner:
          result.addedCount > 0
            ? `已导入 ${result.addedCount} 首曲目${result.skippedCount > 0 ? `（跳过重复 ${result.skippedCount} 首）` : ''}`
            : null,
      });
    } catch (error) {
      set({
        importing: false,
        statusBanner: `导入失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },

  importFolder: async () => {
    const targetId = get().snapshot?.activePlaylistId ?? 'builtin_all';
    set({ importing: true, statusBanner: '正在并行扫描目录...' });
    try {
      const result = await window.ygMusic.importFolderDialog(targetId);
      set({
        snapshot: result.snapshot,
        importing: false,
        statusBanner:
          result.addedCount > 0
            ? `已从目录导入 ${result.addedCount} 首曲目${result.skippedCount > 0 ? `（跳过重复 ${result.skippedCount} 首）` : ''}`
            : null,
      });
    } catch (error) {
      set({
        importing: false,
        statusBanner: `目录导入失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },

  importPaths: async (paths) => {
    const targetId = get().snapshot?.activePlaylistId ?? 'builtin_all';
    set({ importing: true, statusBanner: '正在扫描指定媒体目录...' });
    try {
      const result = await window.ygMusic.importPaths(paths, targetId);
      set({
        snapshot: result.snapshot,
        importing: false,
        statusBanner: `已导入 ${result.addedCount} 首曲目${result.skippedCount > 0 ? `（跳过重复 ${result.skippedCount} 首）` : ''}`,
      });
    } catch (error) {
      set({
        importing: false,
        statusBanner: `导入失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },

  playTrack: async (playlistId, trackId) => {
    const targetTrack = get().snapshot?.activeTracks.find((t) => t.id === trackId);
    const next = await window.ygMusic.playTrackFromList(playlistId, trackId);
    set({
      snapshot: next,
      // 双击视频时自动切到播放舞台直看画面；音频保持在当前视图不打断浏览
      ...(targetTrack?.mediaType === 'video' ? { viewMode: 'stage' as const } : {}),
    });
  },

  playAll: async (playlistId) => {
    const next = await window.ygMusic.playAll(playlistId);
    set({ snapshot: next });
  },

  togglePlayPause: async () => {
    const next = await window.ygMusic.togglePlayPause();
    set({ snapshot: next });
  },

  playNext: async () => {
    const next = await window.ygMusic.playNext();
    set({ snapshot: next });
  },

  playPrevious: async () => {
    const next = await window.ygMusic.playPrevious();
    set({ snapshot: next });
  },

  cyclePlayMode: async () => {
    const next = await window.ygMusic.cyclePlayMode();
    set({ snapshot: next });
  },

  setPlayMode: async (mode) => {
    const next = await window.ygMusic.setPlayMode(mode);
    set({ snapshot: next });
  },

  setMediaFilter: async (filter) => {
    const next = await window.ygMusic.setMediaFilter(filter);
    set({ snapshot: next });
  },

  setAudioDevice: async (deviceId) => {
    const next = await window.ygMusic.setAudioDevice(deviceId);
    set({ snapshot: next });
  },

  refreshAudioDevices: async () => {
    const devices = await window.ygMusic.listAudioDevices();
    const current = get().snapshot;
    if (current !== null) {
      set({ snapshot: { ...current, audioDevices: devices } });
    }
  },
}));
