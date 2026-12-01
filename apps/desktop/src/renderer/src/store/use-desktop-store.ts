import type { ContextMenuScope } from '@yg-music/core';
import {
  type MediaFilterMode,
  type PlaybackSource,
  type PlaylistRecord,
  type PlayMode,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
} from '@yg-music/shared';
import { create } from 'zustand';
import type {
  DesktopAppSnapshot,
  LibrarySection,
  PlaylistMutationResponseDto,
} from '../../../shared/ipc-contract.ts';
import { applyThemeTokensToRoot } from '../utils/format.ts';
import { trackListMachine } from './track-list-machine.ts';

export type WorkspaceViewMode = 'library' | 'stage';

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
  searchFocusRequestToken: 0,

  contextMenu: null,
  addToPlaylistModal: null,
  trackInfoModalTrackId: null,
  removeConfirmModal: null,
  deletePlaylistModal: null,
  queueDrawerOpen: false,

  setSnapshot: (snapshot) => {
    applyThemeTokensToRoot(snapshot.theme);
    syncTrackListMachineFromSnapshot(snapshot);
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

  bootstrap: async () => {
    const initial = await window.ygMusic.getBootstrapState();
    applyThemeTokensToRoot(initial.theme);
    syncTrackListMachineFromSnapshot(initial);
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
    syncTrackListMachineFromSnapshot(next);
    set({
      snapshot: next,
      contextMenu: null,
      ...(targetTrack?.mediaType === 'video' ? { viewMode: 'stage' as const } : {}),
    });
  },

  playAllFromSource: async (source, orderedTrackIds) => {
    const next = await window.ygMusic.playAllFromSource(source, orderedTrackIds);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next, contextMenu: null });
  },

  selectTrackInQueue: async (trackId) => {
    const next = await window.ygMusic.selectTrackInQueue(trackId);
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  togglePlayPause: async () => {
    const next = await window.ygMusic.togglePlayPause();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  playNext: async () => {
    const next = await window.ygMusic.playNext();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
  },

  playPrevious: async () => {
    const next = await window.ygMusic.playPrevious();
    syncTrackListMachineFromSnapshot(next);
    set({ snapshot: next });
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
}));
