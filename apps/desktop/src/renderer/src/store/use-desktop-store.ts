import type { ContextMenuScope, KeyboardInputEvent } from '@yg-music/core';
import {
  type MediaFilterMode,
  type PlaybackSource,
  type PlaylistRecord,
  type PlayMode,
  type ShortcutAction,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
} from '@yg-music/shared';
import { create } from 'zustand';
import type {
  AppSettingsPatch,
  DesktopAppSnapshot,
  LibrarySection,
  PlaylistMutationResponseDto,
  ShortcutDispatchResponseDto,
} from '../../../shared/ipc-contract.ts';
import { applyThemeTokensToRoot } from '../utils/format.ts';
import {
  type AmbientPalette,
  applyStageAmbientPalette,
  extractAmbientPaletteFromArtwork,
} from '../utils/oklch-ambient.ts';
import { trackListMachine } from './track-list-machine.ts';

export type WorkspaceViewMode = 'library' | 'stage';
export type SettingsTabId = 'general' | 'appearance' | 'playback' | 'shortcuts';

export interface ContextMenuUiState {
  readonly x: number;
  readonly y: number;
  readonly scope: ContextMenuScope;
  readonly targetTrack: TrackRecord;
  readonly source: PlaybackSource;
}

export interface AddToPlaylistModalState {
  readonly trackIds: readonly string[];
  readonly sourcePlaylistId: string | null;
}

export interface RemoveTracksConfirmModalState {
  readonly trackIds: readonly string[];
  readonly playlistId: string;
  readonly playlistName: string;
  readonly isSystemAll: boolean;
}

export interface DeletePlaylistConfirmModalState {
  readonly playlist: PlaylistRecord;
  readonly trackCount: number;
}

let lastSyncedCollectionKey: string | null = null;
let lastSyncedTracks: readonly TrackRecord[] = [];
let lastAmbientKey: string | null = null;
let ambientExtractEpoch = 0;

function applySnapshotThemeAndTracks(
  snapshot: DesktopAppSnapshot,
  onAmbientReady: (palette: AmbientPalette | null) => void,
): void {
  applyThemeTokensToRoot(snapshot.theme, snapshot.config.general);
  syncTrackListMachineFromSnapshot(snapshot);

  const hash = snapshot.playback.currentTrack?.artworkHash ?? null;
  const ambientKey = `${hash ?? 'none'}:${snapshot.theme.id}:${snapshot.theme.appearance}`;
  if (ambientKey === lastAmbientKey) {
    return;
  }
  lastAmbientKey = ambientKey;
  ambientExtractEpoch += 1;
  const currentEpoch = ambientExtractEpoch;

  if (hash === null) {
    applyStageAmbientPalette(null, snapshot.theme);
    onAmbientReady(null);
    return;
  }

  void extractAmbientPaletteFromArtwork(
    hash,
    `yg-artwork://cover/${hash}`,
    snapshot.theme.appearance,
  ).then((palette) => {
    if (currentEpoch !== ambientExtractEpoch) {
      return;
    }
    applyStageAmbientPalette(palette, snapshot.theme);
    onAmbientReady(palette);
  });
}

function computeCollectionKey(snapshot: DesktopAppSnapshot): string {
  const nav = snapshot.navigation;
  if (nav.section === 'albums') {
    return nav.activeAlbumName !== null
      ? `album:${nav.activeAlbumName}:${nav.albumScrollResetToken}`
      : 'grid:albums';
  }
  if (nav.section === 'artists') {
    return nav.activeArtistName !== null
      ? `artist:${nav.activeArtistName}:${nav.artistScrollResetToken}`
      : 'grid:artists';
  }
  return `playlist:${nav.activePlaylistId}:${nav.playlistScrollResetToken}`;
}

function tracksChanged(prev: readonly TrackRecord[], next: readonly TrackRecord[]): boolean {
  if (prev.length !== next.length) {
    return true;
  }
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (
      a === undefined ||
      b === undefined ||
      a.id !== b.id ||
      a.title !== b.title ||
      a.artist !== b.artist ||
      a.album !== b.album ||
      a.durationMs !== b.durationMs ||
      a.artworkHash !== b.artworkHash ||
      a.mtimeMs !== b.mtimeMs ||
      a.isMissing !== b.isMissing ||
      a.hasUserEditedMetadata !== b.hasUserEditedMetadata
    ) {
      return true;
    }
  }
  return false;
}

function syncTrackListMachineFromSnapshot(snapshot: DesktopAppSnapshot): void {
  const nextKey = computeCollectionKey(snapshot);
  if (nextKey !== lastSyncedCollectionKey) {
    lastSyncedCollectionKey = nextKey;
    lastSyncedTracks = snapshot.activeTracks;
    trackListMachine.switchPlaylist(snapshot.activeTracks);
    return;
  }
  if (tracksChanged(lastSyncedTracks, snapshot.activeTracks)) {
    lastSyncedTracks = snapshot.activeTracks;
    trackListMachine.syncTracks(snapshot.activeTracks);
  }
}

export function getActivePlaybackSource(snapshot: DesktopAppSnapshot | null): PlaybackSource {
  if (snapshot === null) {
    return { kind: 'playlist', playlistId: SYSTEM_ALL_PLAYLIST_ID };
  }
  const nav = snapshot.navigation;
  if (nav.section === 'albums' && nav.activeAlbumName !== null) {
    return { kind: 'album', albumName: nav.activeAlbumName };
  }
  if (nav.section === 'artists' && nav.activeArtistName !== null) {
    return { kind: 'artist', artistName: nav.activeArtistName };
  }
  return { kind: 'playlist', playlistId: nav.activePlaylistId };
}

interface DesktopUiState {
  readonly snapshot: DesktopAppSnapshot | null;
  readonly ambientPalette: AmbientPalette | null;
  readonly viewMode: WorkspaceViewMode;
  readonly importing: boolean;
  readonly statusBanner: string | null;
  readonly searchFocusRequestToken: number;

  // 浮层与弹窗状态
  readonly contextMenu: ContextMenuUiState | null;
  readonly addToPlaylistModal: AddToPlaylistModalState | null;
  readonly trackInfoModalTrackId: string | null;
  readonly removeConfirmModal: RemoveTracksConfirmModalState | null;
  readonly deletePlaylistModal: DeletePlaylistConfirmModalState | null;
  readonly queueDrawerOpen: boolean;
  readonly settingsModalOpen: boolean;
  readonly settingsTab: SettingsTabId;

  readonly setSnapshot: (snapshot: DesktopAppSnapshot) => void;
  readonly setViewMode: (mode: WorkspaceViewMode) => void;
  readonly setStatusBanner: (message: string | null) => void;
  readonly requestSearchFocus: () => void;

  readonly openContextMenu: (menu: ContextMenuUiState) => void;
  readonly closeContextMenu: () => void;
  readonly openAddToPlaylistModal: (modal: AddToPlaylistModalState) => void;
  readonly closeAddToPlaylistModal: () => void;
  readonly openTrackInfoModal: (trackId: string) => void;
  readonly closeTrackInfoModal: () => void;
  readonly openRemoveConfirmModal: (modal: RemoveTracksConfirmModalState) => void;
  readonly closeRemoveConfirmModal: () => void;
  readonly openDeletePlaylistModal: (modal: DeletePlaylistConfirmModalState) => void;
  readonly closeDeletePlaylistModal: () => void;
  readonly setQueueDrawerOpen: (open: boolean) => void;
  readonly openSettingsModal: (tab?: SettingsTabId) => void;
  readonly closeSettingsModal: () => void;
  readonly setSettingsTab: (tab: SettingsTabId) => void;

  // 核心桥接动作
  readonly bootstrap: () => Promise<void>;
  readonly setLibrarySection: (section: LibrarySection) => Promise<void>;
  readonly selectPlaylist: (playlistId: string) => Promise<void>;
  readonly selectAlbum: (albumName: string) => Promise<void>;
  readonly backToAlbumList: () => Promise<void>;
  readonly selectArtist: (artistName: string) => Promise<void>;
  readonly backToArtistList: () => Promise<void>;

  readonly requestCreatePlaylist: (
    name: string,
    options?: { readonly switchToCreated?: boolean },
  ) => Promise<PlaylistMutationResponseDto>;
  readonly requestRenamePlaylist: (
    playlistId: string,
    name: string,
  ) => Promise<PlaylistMutationResponseDto>;
  readonly confirmDuplicatePlaylist: () => Promise<PlaylistRecord | null>;
  readonly cancelDuplicatePlaylist: () => Promise<void>;
  readonly deletePlaylist: (playlistId: string) => Promise<void>;
  readonly addTracksToPlaylist: (
    targetPlaylistId: string,
    trackIds: readonly string[],
  ) => Promise<{ readonly addedCount: number; readonly skippedCount: number }>;
  readonly removeTracksFromPlaylist: (
    playlistId: string,
    trackIds: readonly string[],
  ) => Promise<void>;
  readonly revealTrackInFolder: (trackId: string) => Promise<void>;

  readonly importFiles: () => Promise<void>;
  readonly importFolder: () => Promise<void>;
  readonly importPaths: (paths: readonly string[]) => Promise<void>;
  readonly playTrackFromSource: (
    source: PlaybackSource,
    trackId: string,
    orderedTrackIds?: readonly string[],
  ) => Promise<void>;
  readonly playAllFromSource: (
    source: PlaybackSource,
    orderedTrackIds?: readonly string[],
  ) => Promise<void>;
  readonly selectTrackInQueue: (trackId: string) => Promise<void>;
  readonly togglePlayPause: () => Promise<void>;
  readonly playNext: () => Promise<void>;
  readonly playPrevious: () => Promise<void>;
  readonly seekByDelta: (deltaMs: number) => Promise<void>;
  readonly adjustVolumeBy: (delta: number) => Promise<void>;
  readonly cyclePlayMode: () => Promise<void>;
  readonly setPlayMode: (mode: PlayMode) => Promise<void>;
  readonly setMediaFilter: (filter: MediaFilterMode) => Promise<void>;
  readonly setAudioDevice: (deviceId: string) => Promise<void>;
  readonly refreshAudioDevices: () => Promise<void>;
  readonly selectAudioTrack: (streamId: number) => Promise<void>;
  readonly selectSubtitleTrack: (streamId: number | null) => Promise<void>;
  readonly toggleFullscreen: () => Promise<void>;

  // 设置、纯 JSON 主题与 11 项快捷键控制
  readonly updateSettings: (patch: AppSettingsPatch) => Promise<void>;
  readonly selectTheme: (themeId: string) => Promise<void>;
  readonly importThemeDialog: () => Promise<void>;
  readonly exportThemeDialog: (themeId: string) => Promise<void>;
  readonly deleteCustomTheme: (themeId: string) => Promise<void>;
  readonly setShortcutsEnabled: (enabled: boolean) => Promise<void>;
  readonly startShortcutRecording: (action: ShortcutAction) => Promise<void>;
  readonly cancelShortcutRecording: () => Promise<void>;
  readonly recordShortcutKey: (event: KeyboardInputEvent) => Promise<ShortcutDispatchResponseDto>;
  readonly clearShortcutBinding: (action: ShortcutAction) => Promise<void>;
  readonly resetShortcutsToDefaults: () => Promise<void>;
  readonly refreshSystemFonts: () => Promise<void>;
  readonly addWatchFolderDialog: () => Promise<void>;
  readonly toggleWatchFolder: (folderId: string, enabled: boolean) => Promise<void>;
  readonly removeWatchFolder: (folderId: string) => Promise<void>;
  readonly rescanWatchFolders: (folderId?: string) => Promise<void>;
  readonly quitApp: () => Promise<void>;
}

export const useDesktopStore = create<DesktopUiState>((set, get) => ({
  snapshot: null,
  ambientPalette: null,
  viewMode: 'library',
  importing: false,
  statusBanner: null,
  searchFocusRequestToken: 0,

  contextMenu: null,
  addToPlaylistModal: null,
  trackInfoModalTrackId: null,
  removeConfirmModal: null,
  deletePlaylistModal: null,
  queueDrawerOpen: false,
  settingsModalOpen: false,
  settingsTab: 'general',

  setSnapshot: (snapshot) => {
    applySnapshotThemeAndTracks(snapshot, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot });
  },

  setViewMode: (viewMode) => {
    set({ viewMode, contextMenu: null });
  },

  setStatusBanner: (statusBanner) => {
    set({ statusBanner });
  },

  requestSearchFocus: () => {
    set((prev) => ({ searchFocusRequestToken: prev.searchFocusRequestToken + 1 }));
  },

  openContextMenu: (contextMenu) => set({ contextMenu }),
  closeContextMenu: () => set({ contextMenu: null }),
  openAddToPlaylistModal: (addToPlaylistModal) => set({ addToPlaylistModal, contextMenu: null }),
  closeAddToPlaylistModal: () => set({ addToPlaylistModal: null }),
  openTrackInfoModal: (trackInfoModalTrackId) => set({ trackInfoModalTrackId, contextMenu: null }),
  closeTrackInfoModal: () => set({ trackInfoModalTrackId: null }),
  openRemoveConfirmModal: (removeConfirmModal) => set({ removeConfirmModal, contextMenu: null }),
  closeRemoveConfirmModal: () => set({ removeConfirmModal: null }),
  openDeletePlaylistModal: (deletePlaylistModal) => set({ deletePlaylistModal, contextMenu: null }),
  closeDeletePlaylistModal: () => set({ deletePlaylistModal: null }),
  setQueueDrawerOpen: (queueDrawerOpen) => set({ queueDrawerOpen }),
  openSettingsModal: (tab) =>
    set((prev) => ({
      settingsModalOpen: true,
      settingsTab: tab ?? prev.settingsTab,
      contextMenu: null,
    })),
  closeSettingsModal: () => {
    const rec = get().snapshot?.shortcutState.recordingAction;
    if (rec !== null && rec !== undefined) {
      void window.ygMusic.cancelShortcutRecording();
    }
    set({ settingsModalOpen: false });
  },
  setSettingsTab: (settingsTab) => set({ settingsTab }),

  bootstrap: async () => {
    const initial = await window.ygMusic.getBootstrapState();
    applySnapshotThemeAndTracks(initial, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: initial });
  },

  setLibrarySection: async (section) => {
    const next = await window.ygMusic.setLibrarySection(section);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  selectPlaylist: async (playlistId) => {
    const next = await window.ygMusic.selectPlaylist(playlistId);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  selectAlbum: async (albumName) => {
    const next = await window.ygMusic.selectAlbum(albumName);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  backToAlbumList: async () => {
    const next = await window.ygMusic.backToAlbumList();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  selectArtist: async (artistName) => {
    const next = await window.ygMusic.selectArtist(artistName);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  backToArtistList: async () => {
    const next = await window.ygMusic.backToArtistList();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, viewMode: 'library', contextMenu: null });
  },

  requestCreatePlaylist: async (name, options) => {
    const response = await window.ygMusic.requestCreatePlaylist(name, options);
    syncTrackListMachineFromSnapshot(response.snapshot);
    set({ snapshot: response.snapshot });
    if (response.result.status === 'completed') {
      set({ statusBanner: `已创建歌单「${response.result.playlist.name}」` });
    }
    return response;
  },

  requestRenamePlaylist: async (playlistId, name) => {
    const response = await window.ygMusic.requestRenamePlaylist(playlistId, name);
    syncTrackListMachineFromSnapshot(response.snapshot);
    set({ snapshot: response.snapshot });
    if (response.result.status === 'completed') {
      set({ statusBanner: `歌单已重命名为「${response.result.playlist.name}」` });
    }
    return response;
  },

  confirmDuplicatePlaylist: async () => {
    const response = await window.ygMusic.confirmDuplicatePlaylistAction();
    syncTrackListMachineFromSnapshot(response.snapshot);
    set({
      snapshot: response.snapshot,
      ...(response.playlist !== null
        ? { statusBanner: `已确认保存歌单「${response.playlist.name}」` }
        : {}),
    });
    return response.playlist;
  },

  cancelDuplicatePlaylist: async () => {
    const next = await window.ygMusic.cancelDuplicatePlaylistAction();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  deletePlaylist: async (playlistId) => {
    const response = await window.ygMusic.deletePlaylist(playlistId);
    syncTrackListMachineFromSnapshot(response.snapshot);
    set({
      snapshot: response.snapshot,
      deletePlaylistModal: null,
      statusBanner: response.result.deleted
        ? '已删除自定义歌单（曲目仍保留在全部歌曲中）'
        : '系统默认歌单受保护，无法删除',
    });
  },

  addTracksToPlaylist: async (targetPlaylistId, trackIds) => {
    const response = await window.ygMusic.addTracksToPlaylist(targetPlaylistId, trackIds);
    syncTrackListMachineFromSnapshot(response.snapshot);
    const targetName =
      response.snapshot.playlists.find((p) => p.id === targetPlaylistId)?.name ?? '目标歌单';
    set({
      snapshot: response.snapshot,
      statusBanner:
        response.addedCount > 0
          ? `已添加 ${response.addedCount} 首曲目到「${targetName}」${response.skippedCount > 0 ? `（跳过已存在 ${response.skippedCount} 首）` : ''}`
          : `所选曲目均已在「${targetName}」中`,
    });
    return { addedCount: response.addedCount, skippedCount: response.skippedCount };
  },

  removeTracksFromPlaylist: async (playlistId, trackIds) => {
    const response = await window.ygMusic.removeTracksFromPlaylist(playlistId, trackIds);
    syncTrackListMachineFromSnapshot(response.snapshot);
    trackListMachine.clearSelection();
    set({
      snapshot: response.snapshot,
      removeConfirmModal: null,
      statusBanner:
        response.result.scope === 'all-playlists'
          ? `已从所有歌单移除 ${response.result.removedCount} 首曲目（未删除本地源文件）`
          : `已从当前歌单移除 ${response.result.removedCount} 首曲目`,
    });
  },

  revealTrackInFolder: async (trackId) => {
    const result = await window.ygMusic.revealTrackInFolder(trackId);
    if (!result.ok && result.error !== null) {
      set({ statusBanner: result.error });
    }
  },

  importFiles: async () => {
    const snapshot = get().snapshot;
    const targetId =
      snapshot?.navigation.section === 'playlists'
        ? snapshot.navigation.activePlaylistId
        : SYSTEM_ALL_PLAYLIST_ID;
    set({ importing: true, statusBanner: '正在扫描并导入媒体文件...' });
    try {
      const result = await window.ygMusic.importFilesDialog(targetId);
      syncTrackListMachineFromSnapshot(result.snapshot);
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
    const snapshot = get().snapshot;
    const targetId =
      snapshot?.navigation.section === 'playlists'
        ? snapshot.navigation.activePlaylistId
        : SYSTEM_ALL_PLAYLIST_ID;
    set({ importing: true, statusBanner: '正在并行扫描目录...' });
    try {
      const result = await window.ygMusic.importFolderDialog(targetId);
      syncTrackListMachineFromSnapshot(result.snapshot);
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
    const snapshot = get().snapshot;
    const targetId =
      snapshot?.navigation.section === 'playlists'
        ? snapshot.navigation.activePlaylistId
        : SYSTEM_ALL_PLAYLIST_ID;
    set({ importing: true, statusBanner: '正在扫描指定媒体目录...' });
    try {
      const result = await window.ygMusic.importPaths(paths, targetId);
      syncTrackListMachineFromSnapshot(result.snapshot);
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

  playTrackFromSource: async (source, trackId, orderedTrackIds) => {
    const targetTrack = get().snapshot?.activeTracks.find((t) => t.id === trackId);
    const next = await window.ygMusic.playTrackFromSource(source, trackId, orderedTrackIds);
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({
      snapshot: next,
      contextMenu: null,
      ...(targetTrack?.mediaType === 'video' ? { viewMode: 'stage' as const } : {}),
    });
  },

  playAllFromSource: async (source, orderedTrackIds) => {
    const next = await window.ygMusic.playAllFromSource(source, orderedTrackIds);
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next, contextMenu: null });
  },

  selectTrackInQueue: async (trackId) => {
    const next = await window.ygMusic.selectTrackInQueue(trackId);
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next });
  },

  togglePlayPause: async () => {
    const next = await window.ygMusic.togglePlayPause();
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next });
  },

  playNext: async () => {
    const next = await window.ygMusic.playNext();
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next });
  },

  playPrevious: async () => {
    const next = await window.ygMusic.playPrevious();
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next });
  },

  seekByDelta: async (deltaMs) => {
    await window.ygMusic.seekByDelta(deltaMs);
  },

  adjustVolumeBy: async (delta) => {
    await window.ygMusic.adjustVolumeBy(delta);
  },

  cyclePlayMode: async () => {
    const next = await window.ygMusic.cyclePlayMode();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  setPlayMode: async (mode) => {
    const next = await window.ygMusic.setPlayMode(mode);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  setMediaFilter: async (filter) => {
    const next = await window.ygMusic.setMediaFilter(filter);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  setAudioDevice: async (deviceId) => {
    const next = await window.ygMusic.setAudioDevice(deviceId);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  refreshAudioDevices: async () => {
    const devices = await window.ygMusic.listAudioDevices();
    const current = get().snapshot;
    if (current !== null) {
      set({ snapshot: { ...current, audioDevices: devices } });
    }
  },

  selectAudioTrack: async (streamId) => {
    const next = await window.ygMusic.selectAudioTrack(streamId);
    set({ snapshot: next, statusBanner: `已切换至音轨 #${streamId}` });
  },

  selectSubtitleTrack: async (streamId) => {
    const next = await window.ygMusic.selectSubtitleTrack(streamId);
    set({
      snapshot: next,
      statusBanner: streamId === null ? '已关闭字幕显示' : `已切换至字幕轨 #${streamId}`,
    });
  },

  toggleFullscreen: async () => {
    const next = await window.ygMusic.toggleFullscreen();
    set({ snapshot: next });
  },

  updateSettings: async (patch) => {
    const next = await window.ygMusic.updateSettings(patch);
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next });
  },

  selectTheme: async (themeId) => {
    const next = await window.ygMusic.selectTheme(themeId);
    applySnapshotThemeAndTracks(next, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: next, statusBanner: `已切换主题「${next.theme.name}」` });
  },

  importThemeDialog: async () => {
    const result = await window.ygMusic.importThemeDialog();
    applySnapshotThemeAndTracks(result.snapshot, (ambientPalette) => set({ ambientPalette }));
    set({ snapshot: result.snapshot });
    if (result.canceled) {
      return;
    }
    if (result.ok && result.theme !== null) {
      set({ statusBanner: `已导入并应用主题「${result.theme.name}」` });
    } else if (result.error !== null) {
      set({ statusBanner: result.error });
    }
  },

  exportThemeDialog: async (themeId) => {
    const result = await window.ygMusic.exportThemeDialog(themeId);
    if (result.canceled) {
      return;
    }
    if (result.ok) {
      set({ statusBanner: '主题 JSON 配置文件已成功导出' });
    } else if (result.error !== null) {
      set({ statusBanner: result.error });
    }
  },

  deleteCustomTheme: async (themeId) => {
    const result = await window.ygMusic.deleteCustomTheme(themeId);
    applySnapshotThemeAndTracks(result.snapshot, (ambientPalette) => set({ ambientPalette }));
    set({
      snapshot: result.snapshot,
      statusBanner: result.ok ? '已删除自定义主题' : (result.error ?? '删除主题失败'),
    });
  },

  setShortcutsEnabled: async (enabled) => {
    const next = await window.ygMusic.setShortcutsEnabled(enabled);
    set({ snapshot: next });
  },

  startShortcutRecording: async (action) => {
    const next = await window.ygMusic.startShortcutRecording(action);
    set({ snapshot: next });
  },

  cancelShortcutRecording: async () => {
    const next = await window.ygMusic.cancelShortcutRecording();
    set({ snapshot: next });
  },

  recordShortcutKey: async (event) => {
    const response = await window.ygMusic.recordShortcutKey(event);
    set({ snapshot: response.snapshot });
    return response;
  },

  clearShortcutBinding: async (action) => {
    const next = await window.ygMusic.clearShortcutBinding(action);
    set({ snapshot: next, statusBanner: '已清除该项快捷键绑定' });
  },

  resetShortcutsToDefaults: async () => {
    const next = await window.ygMusic.resetShortcutsToDefaults();
    set({ snapshot: next, statusBanner: '已恢复全部 11 项默认快捷键' });
  },

  refreshSystemFonts: async () => {
    const fonts = await window.ygMusic.listSystemFonts();
    const current = get().snapshot;
    if (current !== null) {
      set({ snapshot: { ...current, systemFonts: fonts } });
    }
  },

  addWatchFolderDialog: async () => {
    set({ importing: true, statusBanner: '正在接入监控目录并执行初始扫描...' });
    try {
      const res = await window.ygMusic.addWatchFolderDialog();
      syncTrackListMachineFromSnapshot(res.snapshot);
      set({
        snapshot: res.snapshot,
        importing: false,
        statusBanner: res.canceled
          ? null
          : res.ok
            ? res.addedTrackCount > 0
              ? `已添加监控目录，新增 ${res.addedTrackCount} 首曲目`
              : '已添加后台监控目录，后续文件增删将自动增量同步'
            : (res.error ?? '添加监控目录失败'),
      });
    } catch (error) {
      set({
        importing: false,
        statusBanner: `添加监控目录失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },

  toggleWatchFolder: async (folderId, enabled) => {
    const next = await window.ygMusic.toggleWatchFolder(folderId, enabled);
    syncTrackListMachineFromSnapshot(next);
    set({
      snapshot: next,
      statusBanner: enabled ? '已恢复该目录后台增量监控' : '已暂停该目录后台监控',
    });
  },

  removeWatchFolder: async (folderId) => {
    const next = await window.ygMusic.removeWatchFolder(folderId);
    syncTrackListMachineFromSnapshot(next);
    set({
      snapshot: next,
      statusBanner: '已移除监控目录（已入库曲目保持不变）',
    });
  },

  rescanWatchFolders: async (folderId) => {
    set({ importing: true, statusBanner: '正在后台增量同步监控目录...' });
    try {
      const res = await window.ygMusic.rescanWatchFolders(folderId);
      syncTrackListMachineFromSnapshot(res.snapshot);
      set({
        snapshot: res.snapshot,
        importing: false,
        statusBanner:
          res.addedTrackCount > 0
            ? `监控目录同步完成，新增 ${res.addedTrackCount} 首曲目`
            : '监控目录同步完成，曲库已是最新状态',
      });
    } catch (error) {
      set({
        importing: false,
        statusBanner: `同步失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },

  quitApp: async () => {
    await window.ygMusic.quitApp();
  },
}));
