import type {
  DeletePlaylistResult,
  KeyboardInputEvent,
  PendingDuplicateAction,
  PlaybackStatus,
  PlaylistMutationResult,
  RemoveTracksResult,
  ShortcutDispatchResult,
  ShortcutManagerState,
  StartupRecoveryStatus,
} from '@yg-music/core';
import type {
  AppConfig,
  AudioOutputDevice,
  LiveMediaTracksState,
  LyricsDocument,
  MediaFilterMode,
  MediaTechnicalInfo,
  PlaybackSource,
  PlaylistRecord,
  PlayMode,
  ShortcutAction,
  ThemeConfig,
  TrackEditableMetadata,
  TrackRecord,
  WatchFolderRecord,
} from '@yg-music/shared';

export type LibrarySection = 'playlists' | 'albums' | 'artists';

export const IPC_CHANNELS = {
  // Renderer -> Main (invoke)
  GET_BOOTSTRAP_STATE: 'yg:get-bootstrap-state',
  SET_LIBRARY_SECTION: 'yg:set-library-section',
  LIST_PLAYLIST_TRACKS: 'yg:list-playlist-tracks',
  SELECT_ALBUM: 'yg:select-album',
  BACK_TO_ALBUM_LIST: 'yg:back-to-album-list',
  SELECT_ARTIST: 'yg:select-artist',
  BACK_TO_ARTIST_LIST: 'yg:back-to-artist-list',

  CREATE_PLAYLIST: 'yg:create-playlist',
  REQUEST_CREATE_PLAYLIST: 'yg:request-create-playlist',
  REQUEST_RENAME_PLAYLIST: 'yg:request-rename-playlist',
  CONFIRM_DUPLICATE_PLAYLIST: 'yg:confirm-duplicate-playlist',
  CANCEL_DUPLICATE_PLAYLIST: 'yg:cancel-duplicate-playlist',
  DELETE_PLAYLIST: 'yg:delete-playlist',
  ADD_TRACKS_TO_PLAYLIST: 'yg:add-tracks-to-playlist',
  REMOVE_TRACKS_FROM_PLAYLIST: 'yg:remove-tracks-from-playlist',

  GET_TRACK_DETAIL: 'yg:get-track-detail',
  SAVE_TRACK_METADATA: 'yg:save-track-metadata',
  REVEAL_TRACK_IN_FOLDER: 'yg:reveal-track-in-folder',

  IMPORT_FILES_DIALOG: 'yg:import-files-dialog',
  IMPORT_FOLDER_DIALOG: 'yg:import-folder-dialog',
  IMPORT_PATHS: 'yg:import-paths',

  PLAY_TRACK_FROM_LIST: 'yg:play-track-from-list',
  PLAY_ALL: 'yg:play-all',
  PLAY_TRACK_FROM_SOURCE: 'yg:play-track-from-source',
  PLAY_ALL_FROM_SOURCE: 'yg:play-all-from-source',
  SELECT_TRACK_IN_QUEUE: 'yg:select-track-in-queue',
  TOGGLE_PLAY_PAUSE: 'yg:toggle-play-pause',
  PLAY_NEXT: 'yg:play-next',
  PLAY_PREVIOUS: 'yg:play-previous',
  STOP_PLAYBACK: 'yg:stop-playback',
  SEEK_PREVIEW_START: 'yg:seek-preview-start',
  SEEK_PREVIEW_MOVE: 'yg:seek-preview-move',
  SEEK_PREVIEW_COMMIT: 'yg:seek-preview-commit',
  SEEK_TO: 'yg:seek-to',
  SEEK_BY_DELTA: 'yg:seek-by-delta',
  SET_VOLUME: 'yg:set-volume',
  ADJUST_VOLUME_BY: 'yg:adjust-volume-by',
  TOGGLE_MUTE: 'yg:toggle-mute',
  CYCLE_PLAY_MODE: 'yg:cycle-play-mode',
  SET_PLAY_MODE: 'yg:set-play-mode',
  SET_MEDIA_FILTER: 'yg:set-media-filter',
  LIST_AUDIO_DEVICES: 'yg:list-audio-devices',
  SET_AUDIO_DEVICE: 'yg:set-audio-device',
  SELECT_AUDIO_TRACK: 'yg:select-audio-track',
  SELECT_SUBTITLE_TRACK: 'yg:select-subtitle-track',
  SET_VIDEO_VIEWPORT: 'yg:set-video-viewport',

  UPDATE_SETTINGS: 'yg:update-settings',
  SELECT_THEME: 'yg:select-theme',
  IMPORT_THEME_DIALOG: 'yg:import-theme-dialog',
  IMPORT_THEME_JSON: 'yg:import-theme-json',
  EXPORT_THEME_DIALOG: 'yg:export-theme-dialog',
  DELETE_CUSTOM_THEME: 'yg:delete-custom-theme',

  SET_SHORTCUTS_ENABLED: 'yg:set-shortcuts-enabled',
  START_SHORTCUT_RECORDING: 'yg:start-shortcut-recording',
  CANCEL_SHORTCUT_RECORDING: 'yg:cancel-shortcut-recording',
  RECORD_SHORTCUT_KEY: 'yg:record-shortcut-key',
  CLEAR_SHORTCUT_BINDING: 'yg:clear-shortcut-binding',
  RESET_SHORTCUTS: 'yg:reset-shortcuts',

  WINDOW_MINIMIZE: 'yg:window-minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'yg:window-toggle-maximize',
  WINDOW_TOGGLE_FULLSCREEN: 'yg:window-toggle-fullscreen',
  WINDOW_CLOSE: 'yg:window-close',
  APP_QUIT: 'yg:app-quit',

  LIST_SYSTEM_FONTS: 'yg:list-system-fonts',
  ADD_WATCH_FOLDER_DIALOG: 'yg:add-watch-folder-dialog',
  ADD_WATCH_FOLDER: 'yg:add-watch-folder',
  TOGGLE_WATCH_FOLDER: 'yg:toggle-watch-folder',
  REMOVE_WATCH_FOLDER: 'yg:remove-watch-folder',
  RESCAN_WATCH_FOLDERS: 'yg:rescan-watch-folders',

  // Renderer -> Main (send)
  WEB_MEDIA_EVENT: 'yg:web-media-event',
  MEDIA_SESSION_ACTION: 'yg:media-session-action',

  // Main -> Renderer (send)
  STATE_UPDATED: 'yg:state-updated',
  VIDEO_FRAME: 'yg:video-frame',
  WEB_MEDIA_COMMAND: 'yg:web-media-command',
  MEDIA_SESSION_UPDATE: 'yg:media-session-update',
} as const;

export interface PlaybackEngineInfo {
  readonly backend: 'libmpv' | 'web-media-fallback';
  readonly apiVersion: string | null;
  readonly libraryPath: string | null;
  readonly fallbackReason: string | null;
}

export interface AlbumSummaryDto {
  readonly name: string;
  readonly isUnknown: boolean;
  readonly firstArtist: string;
  readonly trackCount: number;
  readonly firstArtworkHash: string | null;
}

export interface ArtistSummaryDto {
  readonly name: string;
  readonly isUnknown: boolean;
  readonly trackCount: number;
}

export interface NavigationSnapshotDto {
  readonly section: LibrarySection;
  readonly activePlaylistId: string;
  readonly activeAlbumName: string | null;
  readonly activeAlbumCoverHash: string | null;
  readonly activeArtistName: string | null;
  readonly playlistScrollResetToken: number;
  readonly albumScrollResetToken: number;
  readonly artistScrollResetToken: number;
}

export interface PendingDuplicatePlaylistDto {
  readonly pendingAction: PendingDuplicateAction;
  readonly message: string;
}

export interface PlaybackSnapshotDto {
  readonly baseQueueCount: number;
  readonly filteredQueue: readonly TrackRecord[];
  readonly playbackSource: PlaybackSource | null;
  readonly currentTrack: TrackRecord | null;
  readonly currentLyrics: LyricsDocument | null;
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly playMode: PlayMode;
  readonly mediaFilter: MediaFilterMode;
  readonly filterToast: { readonly message: string; readonly token: number } | null;
  readonly seekPreviewMs: number | null;
  readonly startupRecoveryStatus: StartupRecoveryStatus;
}

export interface AppSettingsPatch {
  readonly general?: Partial<AppConfig['general']>;
  readonly playback?: Partial<AppConfig['playback']>;
  readonly list?: Partial<AppConfig['list']>;
}

export interface DesktopAppSnapshot {
  readonly engine: PlaybackEngineInfo;
  readonly config: AppConfig;
  readonly theme: ThemeConfig;
  readonly themes: readonly ThemeConfig[];
  readonly customThemeIds: readonly string[];
  readonly playlists: readonly PlaylistRecord[];
  readonly playlistTrackCounts: Readonly<Record<string, number>>;
  readonly albums: readonly AlbumSummaryDto[];
  readonly artists: readonly ArtistSummaryDto[];
  readonly navigation: NavigationSnapshotDto;
  readonly activePlaylistId: string;
  readonly activeTracks: readonly TrackRecord[];
  readonly pendingDuplicatePlaylist: PendingDuplicatePlaylistDto | null;
  readonly playback: PlaybackSnapshotDto;
  readonly liveTracks: LiveMediaTracksState;
  readonly shortcutState: ShortcutManagerState;
  readonly audioDevices: readonly AudioOutputDevice[];
  readonly selectedAudioDeviceId: string;
  readonly watchFolders: readonly WatchFolderRecord[];
  readonly systemFonts: readonly string[];
  readonly isFullscreen: boolean;
  readonly sampleMediaDir: string | null;
}

export interface WatchFolderMutationResultDto {
  readonly ok: boolean;
  readonly canceled: boolean;
  readonly addedTrackCount: number;
  readonly error: string | null;
  readonly snapshot: DesktopAppSnapshot;
}

export interface MediaSessionUpdateDto {
  readonly enabled: boolean;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly artworkUrl: string | null;
  readonly durationMs: number;
  readonly positionMs: number;
  readonly status: 'playing' | 'paused' | 'stopped';
}

export type MediaSessionAction =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'toggle-play-pause' }
  | { readonly type: 'stop' }
  | { readonly type: 'previous' }
  | { readonly type: 'next' }
  | { readonly type: 'seek-to'; readonly positionMs: number }
  | { readonly type: 'seek-by-delta'; readonly deltaMs: number };

export interface ThemeMutationResultDto {
  readonly ok: boolean;
  readonly canceled: boolean;
  readonly theme: ThemeConfig | null;
  readonly error: string | null;
  readonly snapshot: DesktopAppSnapshot;
}

export interface ExportThemeResultDto {
  readonly ok: boolean;
  readonly canceled: boolean;
  readonly filePath: string | null;
  readonly error: string | null;
}

export interface ShortcutDispatchResponseDto {
  readonly result: ShortcutDispatchResult;
  readonly snapshot: DesktopAppSnapshot;
}

export interface ImportMediaResultDto {
  readonly addedCount: number;
  readonly skippedCount: number;
  readonly snapshot: DesktopAppSnapshot;
}

export interface PlaylistMutationResponseDto {
  readonly result: PlaylistMutationResult;
  readonly snapshot: DesktopAppSnapshot;
}

export interface PlaylistDuplicateConfirmDto {
  readonly playlist: PlaylistRecord | null;
  readonly snapshot: DesktopAppSnapshot;
}

export interface DeletePlaylistResponseDto {
  readonly result: DeletePlaylistResult;
  readonly snapshot: DesktopAppSnapshot;
}

export interface AddTracksToPlaylistResultDto {
  readonly addedCount: number;
  readonly skippedCount: number;
  readonly snapshot: DesktopAppSnapshot;
}

export interface RemoveTracksResponseDto {
  readonly result: RemoveTracksResult;
  readonly snapshot: DesktopAppSnapshot;
}

export interface TrackDetailDto {
  readonly track: TrackRecord;
  readonly fileExists: boolean;
  readonly editable: boolean;
  readonly editableReason: string | null;
  readonly albumArtist: string;
  readonly trackNumber: number | null;
  readonly year: number | null;
  readonly genre: string;
  readonly lyricsText: string;
  readonly lyricsSource: LyricsDocument['source'];
  readonly technicalInfo: MediaTechnicalInfo | null;
}

export interface SaveTrackMetadataResultDto {
  readonly ok: boolean;
  readonly error: string | null;
  readonly track: TrackRecord | null;
  readonly snapshot: DesktopAppSnapshot;
}

export interface RevealTrackResultDto {
  readonly ok: boolean;
  readonly error: string | null;
}

export interface VideoFramePacket {
  readonly width: number;
  readonly height: number;
  readonly seq: number;
  readonly data: Uint8Array;
}

export type WebMediaCommand =
  | {
      readonly type: 'load';
      readonly trackId: string;
      readonly mediaUrl: string;
      readonly mediaType: 'audio' | 'video';
      readonly startPositionMs: number;
      readonly autoPlay: boolean;
    }
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'stop' }
  | { readonly type: 'seek'; readonly positionMs: number }
  | { readonly type: 'set-volume'; readonly volume: number }
  | { readonly type: 'set-muted'; readonly muted: boolean }
  | { readonly type: 'set-audio-device'; readonly deviceId: string }
  | { readonly type: 'refresh-audio-devices' };

export type WebMediaRendererEvent =
  | { readonly type: 'status'; readonly status: PlaybackStatus }
  | { readonly type: 'time-update'; readonly positionMs: number; readonly durationMs: number }
  | { readonly type: 'ended'; readonly trackId: string }
  | { readonly type: 'error'; readonly trackId: string; readonly reason: string }
  | { readonly type: 'audio-devices-changed'; readonly devices: readonly AudioOutputDevice[] };

export interface YgMusicBridgeApi {
  getBootstrapState(): Promise<DesktopAppSnapshot>;
  setLibrarySection(section: LibrarySection): Promise<DesktopAppSnapshot>;
  selectPlaylist(playlistId: string): Promise<DesktopAppSnapshot>;
  selectAlbum(albumName: string): Promise<DesktopAppSnapshot>;
  backToAlbumList(): Promise<DesktopAppSnapshot>;
  selectArtist(artistName: string): Promise<DesktopAppSnapshot>;
  backToArtistList(): Promise<DesktopAppSnapshot>;

  createPlaylist(name: string): Promise<DesktopAppSnapshot>;
  requestCreatePlaylist(
    name: string,
    options?: { readonly switchToCreated?: boolean },
  ): Promise<PlaylistMutationResponseDto>;
  requestRenamePlaylist(playlistId: string, name: string): Promise<PlaylistMutationResponseDto>;
  confirmDuplicatePlaylistAction(): Promise<PlaylistDuplicateConfirmDto>;
  cancelDuplicatePlaylistAction(): Promise<DesktopAppSnapshot>;
  deletePlaylist(playlistId: string): Promise<DeletePlaylistResponseDto>;
  addTracksToPlaylist(
    targetPlaylistId: string,
    trackIds: readonly string[],
  ): Promise<AddTracksToPlaylistResultDto>;
  removeTracksFromPlaylist(
    playlistId: string,
    trackIds: readonly string[],
  ): Promise<RemoveTracksResponseDto>;

  getTrackDetail(trackId: string): Promise<TrackDetailDto | null>;
  saveTrackMetadata(
    trackId: string,
    metadata: TrackEditableMetadata,
  ): Promise<SaveTrackMetadataResultDto>;
  revealTrackInFolder(trackId: string): Promise<RevealTrackResultDto>;

  importFilesDialog(targetPlaylistId: string): Promise<ImportMediaResultDto>;
  importFolderDialog(targetPlaylistId: string): Promise<ImportMediaResultDto>;
  importPaths(paths: readonly string[], targetPlaylistId: string): Promise<ImportMediaResultDto>;

  playTrackFromList(playlistId: string, trackId: string): Promise<DesktopAppSnapshot>;
  playAll(playlistId: string): Promise<DesktopAppSnapshot>;
  playTrackFromSource(
    source: PlaybackSource,
    trackId: string,
    orderedTrackIds?: readonly string[],
  ): Promise<DesktopAppSnapshot>;
  playAllFromSource(
    source: PlaybackSource,
    orderedTrackIds?: readonly string[],
  ): Promise<DesktopAppSnapshot>;
  selectTrackInQueue(trackId: string): Promise<DesktopAppSnapshot>;
  togglePlayPause(): Promise<DesktopAppSnapshot>;
  playNext(): Promise<DesktopAppSnapshot>;
  playPrevious(): Promise<DesktopAppSnapshot>;
  stopPlayback(): Promise<DesktopAppSnapshot>;
  beginSeekPreview(positionMs: number): Promise<void>;
  updateSeekPreview(positionMs: number): Promise<void>;
  commitSeekPreview(): Promise<void>;
  seekTo(positionMs: number): Promise<void>;
  seekByDelta(deltaMs: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  adjustVolumeBy(delta: number): Promise<void>;
  toggleMute(): Promise<void>;
  cyclePlayMode(): Promise<DesktopAppSnapshot>;
  setPlayMode(mode: PlayMode): Promise<DesktopAppSnapshot>;
  setMediaFilter(filter: MediaFilterMode): Promise<DesktopAppSnapshot>;
  listAudioDevices(): Promise<readonly AudioOutputDevice[]>;
  setAudioDevice(deviceId: string): Promise<DesktopAppSnapshot>;
  selectAudioTrack(streamId: number): Promise<DesktopAppSnapshot>;
  selectSubtitleTrack(streamId: number | null): Promise<DesktopAppSnapshot>;
  setVideoViewport(width: number, height: number): Promise<void>;

  updateSettings(patch: AppSettingsPatch): Promise<DesktopAppSnapshot>;
  selectTheme(themeId: string): Promise<DesktopAppSnapshot>;
  importThemeDialog(): Promise<ThemeMutationResultDto>;
  importThemeJson(rawJson: string): Promise<ThemeMutationResultDto>;
  exportThemeDialog(themeId: string): Promise<ExportThemeResultDto>;
  deleteCustomTheme(themeId: string): Promise<ThemeMutationResultDto>;

  setShortcutsEnabled(enabled: boolean): Promise<DesktopAppSnapshot>;
  startShortcutRecording(action: ShortcutAction): Promise<DesktopAppSnapshot>;
  cancelShortcutRecording(): Promise<DesktopAppSnapshot>;
  recordShortcutKey(event: KeyboardInputEvent): Promise<ShortcutDispatchResponseDto>;
  clearShortcutBinding(action: ShortcutAction): Promise<DesktopAppSnapshot>;
  resetShortcutsToDefaults(): Promise<DesktopAppSnapshot>;

  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  toggleFullscreen(): Promise<DesktopAppSnapshot>;
  closeWindow(): Promise<void>;
  quitApp(): Promise<void>;

  listSystemFonts(): Promise<readonly string[]>;
  addWatchFolderDialog(): Promise<WatchFolderMutationResultDto>;
  addWatchFolder(folderPath: string): Promise<WatchFolderMutationResultDto>;
  toggleWatchFolder(folderId: string, enabled: boolean): Promise<DesktopAppSnapshot>;
  removeWatchFolder(folderId: string): Promise<DesktopAppSnapshot>;
  rescanWatchFolders(folderId?: string): Promise<WatchFolderMutationResultDto>;

  onStateUpdated(listener: (snapshot: DesktopAppSnapshot) => void): () => void;
  onVideoFrame(listener: (frame: VideoFramePacket) => void): () => void;
  onWebMediaCommand(listener: (command: WebMediaCommand) => void): () => void;
  sendWebMediaEvent(event: WebMediaRendererEvent): void;
  onMediaSessionUpdate(listener: (update: MediaSessionUpdateDto) => void): () => void;
  sendMediaSessionAction(action: MediaSessionAction): void;
}
