import type { PlaybackStatus, StartupRecoveryStatus } from '@yg-music/core';
import type {
  AudioOutputDevice,
  LyricsDocument,
  MediaFilterMode,
  PlaybackSource,
  PlaylistRecord,
  PlayMode,
  ThemeConfig,
  TrackRecord,
} from '@yg-music/shared';

export const IPC_CHANNELS = {
  // Renderer -> Main (invoke)
  GET_BOOTSTRAP_STATE: 'yg:get-bootstrap-state',
  LIST_PLAYLIST_TRACKS: 'yg:list-playlist-tracks',
  CREATE_PLAYLIST: 'yg:create-playlist',
  IMPORT_FILES_DIALOG: 'yg:import-files-dialog',
  IMPORT_FOLDER_DIALOG: 'yg:import-folder-dialog',
  IMPORT_PATHS: 'yg:import-paths',
  PLAY_TRACK_FROM_LIST: 'yg:play-track-from-list',
  PLAY_ALL: 'yg:play-all',
  TOGGLE_PLAY_PAUSE: 'yg:toggle-play-pause',
  PLAY_NEXT: 'yg:play-next',
  PLAY_PREVIOUS: 'yg:play-previous',
  STOP_PLAYBACK: 'yg:stop-playback',
  SEEK_PREVIEW_START: 'yg:seek-preview-start',
  SEEK_PREVIEW_MOVE: 'yg:seek-preview-move',
  SEEK_PREVIEW_COMMIT: 'yg:seek-preview-commit',
  SEEK_TO: 'yg:seek-to',
  SET_VOLUME: 'yg:set-volume',
  TOGGLE_MUTE: 'yg:toggle-mute',
  CYCLE_PLAY_MODE: 'yg:cycle-play-mode',
  SET_PLAY_MODE: 'yg:set-play-mode',
  SET_MEDIA_FILTER: 'yg:set-media-filter',
  LIST_AUDIO_DEVICES: 'yg:list-audio-devices',
  SET_AUDIO_DEVICE: 'yg:set-audio-device',
  SET_VIDEO_VIEWPORT: 'yg:set-video-viewport',
  WINDOW_MINIMIZE: 'yg:window-minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'yg:window-toggle-maximize',
  WINDOW_CLOSE: 'yg:window-close',

  // Renderer -> Main (send, WebMedia fallback)
  WEB_MEDIA_EVENT: 'yg:web-media-event',

  // Main -> Renderer (send)
  STATE_UPDATED: 'yg:state-updated',
  VIDEO_FRAME: 'yg:video-frame',
  WEB_MEDIA_COMMAND: 'yg:web-media-command',
} as const;

export interface PlaybackEngineInfo {
  readonly backend: 'libmpv' | 'web-media-fallback';
  readonly apiVersion: string | null;
  readonly libraryPath: string | null;
  readonly fallbackReason: string | null;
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

export interface DesktopAppSnapshot {
  readonly engine: PlaybackEngineInfo;
  readonly theme: ThemeConfig;
  readonly playlists: readonly PlaylistRecord[];
  readonly activePlaylistId: string;
  readonly activeTracks: readonly TrackRecord[];
  readonly playback: PlaybackSnapshotDto;
  readonly audioDevices: readonly AudioOutputDevice[];
  readonly selectedAudioDeviceId: string;
  readonly sampleMediaDir: string | null;
}

export interface ImportMediaResultDto {
  readonly addedCount: number;
  readonly skippedCount: number;
  readonly snapshot: DesktopAppSnapshot;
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
  selectPlaylist(playlistId: string): Promise<DesktopAppSnapshot>;
  createPlaylist(name: string): Promise<DesktopAppSnapshot>;
  importFilesDialog(targetPlaylistId: string): Promise<ImportMediaResultDto>;
  importFolderDialog(targetPlaylistId: string): Promise<ImportMediaResultDto>;
  importPaths(paths: readonly string[], targetPlaylistId: string): Promise<ImportMediaResultDto>;
  playTrackFromList(playlistId: string, trackId: string): Promise<DesktopAppSnapshot>;
  playAll(playlistId: string): Promise<DesktopAppSnapshot>;
  togglePlayPause(): Promise<DesktopAppSnapshot>;
  playNext(): Promise<DesktopAppSnapshot>;
  playPrevious(): Promise<DesktopAppSnapshot>;
  stopPlayback(): Promise<DesktopAppSnapshot>;
  beginSeekPreview(positionMs: number): Promise<void>;
  updateSeekPreview(positionMs: number): Promise<void>;
  commitSeekPreview(): Promise<void>;
  seekTo(positionMs: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  toggleMute(): Promise<void>;
  cyclePlayMode(): Promise<DesktopAppSnapshot>;
  setPlayMode(mode: PlayMode): Promise<DesktopAppSnapshot>;
  setMediaFilter(filter: MediaFilterMode): Promise<DesktopAppSnapshot>;
  listAudioDevices(): Promise<readonly AudioOutputDevice[]>;
  setAudioDevice(deviceId: string): Promise<DesktopAppSnapshot>;
  setVideoViewport(width: number, height: number): Promise<void>;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  onStateUpdated(listener: (snapshot: DesktopAppSnapshot) => void): () => void;
  onVideoFrame(listener: (frame: VideoFramePacket) => void): () => void;
  onWebMediaCommand(listener: (command: WebMediaCommand) => void): () => void;
  sendWebMediaEvent(event: WebMediaRendererEvent): void;
}
