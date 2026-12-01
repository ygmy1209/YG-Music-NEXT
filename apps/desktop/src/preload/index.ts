import type { KeyboardInputEvent } from '@yg-music/core';
import type {
  MediaFilterMode,
  PlaybackSource,
  PlayMode,
  ShortcutAction,
  TrackEditableMetadata,
} from '@yg-music/shared';
import { contextBridge, ipcRenderer } from 'electron';
import {
  type AddTracksToPlaylistResultDto,
  type AppSettingsPatch,
  type DeletePlaylistResponseDto,
  type DesktopAppSnapshot,
  type ExportThemeResultDto,
  type ImportMediaResultDto,
  IPC_CHANNELS,
  type LibrarySection,
  type MediaSessionAction,
  type MediaSessionUpdateDto,
  type PlaylistDuplicateConfirmDto,
  type PlaylistMutationResponseDto,
  type RemoveTracksResponseDto,
  type RevealTrackResultDto,
  type SaveTrackMetadataResultDto,
  type ShortcutDispatchResponseDto,
  type ThemeMutationResultDto,
  type TrackDetailDto,
  type VideoFramePacket,
  type WatchFolderMutationResultDto,
  type WebMediaCommand,
  type WebMediaRendererEvent,
  type YgMusicBridgeApi,
} from '../shared/ipc-contract.ts';

/**
 * 最小权限 Preload 受控桥接层（运行在 sandbox: true, contextIsolation: true 下）：
 * - 严禁暴露裸 ipcRenderer、fs、path 或 Node/Electron 原生对象；
 * - 仅通过显式白名单方法映射已定义的 IPC 通道。
 */
const bridgeApi: YgMusicBridgeApi = {
  getBootstrapState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_BOOTSTRAP_STATE) as Promise<DesktopAppSnapshot>,

  setLibrarySection: (section: LibrarySection) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_LIBRARY_SECTION, section) as Promise<DesktopAppSnapshot>,

  selectPlaylist: (playlistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.LIST_PLAYLIST_TRACKS,
      playlistId,
    ) as Promise<DesktopAppSnapshot>,

  selectAlbum: (albumName: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_ALBUM, albumName) as Promise<DesktopAppSnapshot>,

  backToAlbumList: () =>
    ipcRenderer.invoke(IPC_CHANNELS.BACK_TO_ALBUM_LIST) as Promise<DesktopAppSnapshot>,

  selectArtist: (artistName: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_ARTIST, artistName) as Promise<DesktopAppSnapshot>,

  backToArtistList: () =>
    ipcRenderer.invoke(IPC_CHANNELS.BACK_TO_ARTIST_LIST) as Promise<DesktopAppSnapshot>,

  createPlaylist: (name: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_PLAYLIST, name) as Promise<DesktopAppSnapshot>,

  requestCreatePlaylist: (name: string, options?: { readonly switchToCreated?: boolean }) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.REQUEST_CREATE_PLAYLIST,
      name,
      options,
    ) as Promise<PlaylistMutationResponseDto>,

  requestRenamePlaylist: (playlistId: string, name: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.REQUEST_RENAME_PLAYLIST,
      playlistId,
      name,
    ) as Promise<PlaylistMutationResponseDto>,

  confirmDuplicatePlaylistAction: () =>
    ipcRenderer.invoke(
      IPC_CHANNELS.CONFIRM_DUPLICATE_PLAYLIST,
    ) as Promise<PlaylistDuplicateConfirmDto>,

  cancelDuplicatePlaylistAction: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CANCEL_DUPLICATE_PLAYLIST) as Promise<DesktopAppSnapshot>,

  deletePlaylist: (playlistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.DELETE_PLAYLIST,
      playlistId,
    ) as Promise<DeletePlaylistResponseDto>,

  addTracksToPlaylist: (targetPlaylistId: string, trackIds: readonly string[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADD_TRACKS_TO_PLAYLIST, targetPlaylistId, [
      ...trackIds,
    ]) as Promise<AddTracksToPlaylistResultDto>,

  removeTracksFromPlaylist: (playlistId: string, trackIds: readonly string[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOVE_TRACKS_FROM_PLAYLIST, playlistId, [
      ...trackIds,
    ]) as Promise<RemoveTracksResponseDto>,

  getTrackDetail: (trackId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_TRACK_DETAIL, trackId) as Promise<TrackDetailDto | null>,

  saveTrackMetadata: (trackId: string, metadata: TrackEditableMetadata) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.SAVE_TRACK_METADATA,
      trackId,
      metadata,
    ) as Promise<SaveTrackMetadataResultDto>,

  revealTrackInFolder: (trackId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.REVEAL_TRACK_IN_FOLDER,
      trackId,
    ) as Promise<RevealTrackResultDto>,

  importFilesDialog: (targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_FILES_DIALOG,
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  importFolderDialog: (targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_FOLDER_DIALOG,
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  importPaths: (paths: readonly string[], targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_PATHS,
      [...paths],
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  playTrackFromList: (playlistId: string, trackId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.PLAY_TRACK_FROM_LIST,
      playlistId,
      trackId,
    ) as Promise<DesktopAppSnapshot>,

  playAll: (playlistId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PLAY_ALL, playlistId) as Promise<DesktopAppSnapshot>,

  playTrackFromSource: (
    source: PlaybackSource,
    trackId: string,
    orderedTrackIds?: readonly string[],
  ) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.PLAY_TRACK_FROM_SOURCE,
      source,
      trackId,
      orderedTrackIds !== undefined ? [...orderedTrackIds] : undefined,
    ) as Promise<DesktopAppSnapshot>,

  playAllFromSource: (source: PlaybackSource, orderedTrackIds?: readonly string[]) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.PLAY_ALL_FROM_SOURCE,
      source,
      orderedTrackIds !== undefined ? [...orderedTrackIds] : undefined,
    ) as Promise<DesktopAppSnapshot>,

  selectTrackInQueue: (trackId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_TRACK_IN_QUEUE, trackId) as Promise<DesktopAppSnapshot>,

  togglePlayPause: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_PLAY_PAUSE) as Promise<DesktopAppSnapshot>,

  playNext: () => ipcRenderer.invoke(IPC_CHANNELS.PLAY_NEXT) as Promise<DesktopAppSnapshot>,

  playPrevious: () => ipcRenderer.invoke(IPC_CHANNELS.PLAY_PREVIOUS) as Promise<DesktopAppSnapshot>,

  stopPlayback: () => ipcRenderer.invoke(IPC_CHANNELS.STOP_PLAYBACK) as Promise<DesktopAppSnapshot>,

  beginSeekPreview: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_START, positionMs) as Promise<void>,

  updateSeekPreview: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_MOVE, positionMs) as Promise<void>,

  commitSeekPreview: () => ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_COMMIT) as Promise<void>,

  seekTo: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_TO, positionMs) as Promise<void>,

  seekByDelta: (deltaMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_BY_DELTA, deltaMs) as Promise<void>,

  setVolume: (volume: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_VOLUME, volume) as Promise<void>,

  adjustVolumeBy: (delta: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADJUST_VOLUME_BY, delta) as Promise<void>,

  toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_MUTE) as Promise<void>,

  cyclePlayMode: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CYCLE_PLAY_MODE) as Promise<DesktopAppSnapshot>,

  setPlayMode: (mode: PlayMode) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_PLAY_MODE, mode) as Promise<DesktopAppSnapshot>,

  setMediaFilter: (filter: MediaFilterMode) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_MEDIA_FILTER, filter) as Promise<DesktopAppSnapshot>,

  listAudioDevices: () => ipcRenderer.invoke(IPC_CHANNELS.LIST_AUDIO_DEVICES),

  setAudioDevice: (deviceId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_AUDIO_DEVICE, deviceId) as Promise<DesktopAppSnapshot>,

  selectAudioTrack: (streamId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_AUDIO_TRACK, streamId) as Promise<DesktopAppSnapshot>,

  selectSubtitleTrack: (streamId: number | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_SUBTITLE_TRACK, streamId) as Promise<DesktopAppSnapshot>,

  setVideoViewport: (width: number, height: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_VIDEO_VIEWPORT, width, height) as Promise<void>,

  updateSettings: (patch: AppSettingsPatch) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SETTINGS, patch) as Promise<DesktopAppSnapshot>,

  selectTheme: (themeId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SELECT_THEME, themeId) as Promise<DesktopAppSnapshot>,

  importThemeDialog: () =>
    ipcRenderer.invoke(IPC_CHANNELS.IMPORT_THEME_DIALOG) as Promise<ThemeMutationResultDto>,

  importThemeJson: (rawJson: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.IMPORT_THEME_JSON, rawJson) as Promise<ThemeMutationResultDto>,

  exportThemeDialog: (themeId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_THEME_DIALOG, themeId) as Promise<ExportThemeResultDto>,

  deleteCustomTheme: (themeId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.DELETE_CUSTOM_THEME,
      themeId,
    ) as Promise<ThemeMutationResultDto>,

  setShortcutsEnabled: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_SHORTCUTS_ENABLED, enabled) as Promise<DesktopAppSnapshot>,

  startShortcutRecording: (action: ShortcutAction) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.START_SHORTCUT_RECORDING,
      action,
    ) as Promise<DesktopAppSnapshot>,

  cancelShortcutRecording: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CANCEL_SHORTCUT_RECORDING) as Promise<DesktopAppSnapshot>,

  recordShortcutKey: (event: KeyboardInputEvent) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.RECORD_SHORTCUT_KEY,
      event,
    ) as Promise<ShortcutDispatchResponseDto>,

  clearShortcutBinding: (action: ShortcutAction) =>
    ipcRenderer.invoke(IPC_CHANNELS.CLEAR_SHORTCUT_BINDING, action) as Promise<DesktopAppSnapshot>,

  resetShortcutsToDefaults: () =>
    ipcRenderer.invoke(IPC_CHANNELS.RESET_SHORTCUTS) as Promise<DesktopAppSnapshot>,

  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE) as Promise<void>,

  toggleMaximizeWindow: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE) as Promise<void>,

  toggleFullscreen: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_FULLSCREEN) as Promise<DesktopAppSnapshot>,

  closeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE) as Promise<void>,

  quitApp: () => ipcRenderer.invoke(IPC_CHANNELS.APP_QUIT) as Promise<void>,

  listSystemFonts: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LIST_SYSTEM_FONTS) as Promise<readonly string[]>,

  addWatchFolderDialog: () =>
    ipcRenderer.invoke(
      IPC_CHANNELS.ADD_WATCH_FOLDER_DIALOG,
    ) as Promise<WatchFolderMutationResultDto>,

  addWatchFolder: (folderPath: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.ADD_WATCH_FOLDER,
      folderPath,
    ) as Promise<WatchFolderMutationResultDto>,

  toggleWatchFolder: (folderId: string, enabled: boolean) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.TOGGLE_WATCH_FOLDER,
      folderId,
      enabled,
    ) as Promise<DesktopAppSnapshot>,

  removeWatchFolder: (folderId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOVE_WATCH_FOLDER, folderId) as Promise<DesktopAppSnapshot>,

  rescanWatchFolders: (folderId?: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.RESCAN_WATCH_FOLDERS,
      folderId,
    ) as Promise<WatchFolderMutationResultDto>,

  onStateUpdated: (listener: (snapshot: DesktopAppSnapshot) => void) => {
    const handler = (_event: unknown, snapshot: DesktopAppSnapshot): void => {
      listener(snapshot);
    };
    ipcRenderer.on(IPC_CHANNELS.STATE_UPDATED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.STATE_UPDATED, handler);
    };
  },

  onVideoFrame: (listener: (frame: VideoFramePacket) => void) => {
    const handler = (_event: unknown, frame: VideoFramePacket): void => {
      listener(frame);
    };
    ipcRenderer.on(IPC_CHANNELS.VIDEO_FRAME, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.VIDEO_FRAME, handler);
    };
  },

  onWebMediaCommand: (listener: (command: WebMediaCommand) => void) => {
    const handler = (_event: unknown, command: WebMediaCommand): void => {
      listener(command);
    };
    ipcRenderer.on(IPC_CHANNELS.WEB_MEDIA_COMMAND, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WEB_MEDIA_COMMAND, handler);
    };
  },

  sendWebMediaEvent: (event: WebMediaRendererEvent) => {
    ipcRenderer.send(IPC_CHANNELS.WEB_MEDIA_EVENT, event);
  },

  onMediaSessionUpdate: (listener: (update: MediaSessionUpdateDto) => void) => {
    const handler = (_event: unknown, update: MediaSessionUpdateDto): void => {
      listener(update);
    };
    ipcRenderer.on(IPC_CHANNELS.MEDIA_SESSION_UPDATE, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.MEDIA_SESSION_UPDATE, handler);
    };
  },

  sendMediaSessionAction: (action: MediaSessionAction) => {
    ipcRenderer.send(IPC_CHANNELS.MEDIA_SESSION_ACTION, action);
  },
};

contextBridge.exposeInMainWorld('ygMusic', bridgeApi);
