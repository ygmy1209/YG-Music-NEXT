import type {
  AudioOutputDevice,
  EqBandConfig,
  LiveMediaTrackItem,
  LyricsDocument,
  MediaTechnicalInfo,
  PlaylistItemRecord,
  PlaylistRecord,
  ReplayGainMode,
  TrackEditableMetadata,
  TrackRecord,
  WatchFolderRecord,
  WindowSizePreset,
} from '@yg-music/shared';

export type TimerHandle = number;

export interface ClockPort {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export interface ConfigStoragePort {
  readPrimaryRaw(): Promise<string | null>;
  readBackupRaw(): Promise<string | null>;
  writePrimaryAtomic(content: string): Promise<void>;
  writeBackupAtomic(content: string): Promise<void>;
}

export interface LibraryPort {
  ensureSystemPlaylist(nowMs: number): Promise<PlaylistRecord>;
  listPlaylists(): Promise<readonly PlaylistRecord[]>;
  getPlaylistById(playlistId: string): Promise<PlaylistRecord | null>;
  createPlaylist(playlist: PlaylistRecord): Promise<void>;
  renamePlaylist(playlistId: string, name: string): Promise<void>;
  deletePlaylist(playlistId: string): Promise<void>;

  getTrackById(trackId: string): Promise<TrackRecord | null>;
  listTracksByIds(trackIds: readonly string[]): Promise<readonly TrackRecord[]>;
  upsertTracks(tracks: readonly TrackRecord[]): Promise<void>;
  deleteTracksCompletely(trackIds: readonly string[]): Promise<void>;

  listPlaylistItems(playlistId: string): Promise<readonly PlaylistItemRecord[]>;
  listPlaylistTracks(playlistId: string): Promise<readonly TrackRecord[]>;
  getPlaylistRankBounds(
    playlistId: string,
  ): Promise<{ minRank: number | null; maxRank: number | null }>;
  addPlaylistItems(items: readonly PlaylistItemRecord[]): Promise<void>;
  removePlaylistItems(playlistId: string, trackIds: readonly string[]): Promise<void>;

  listWatchFolders(): Promise<readonly WatchFolderRecord[]>;
  upsertWatchFolder(folder: WatchFolderRecord): Promise<void>;
  removeWatchFolder(folderId: string): Promise<void>;
}

export interface ScannedMediaItem {
  readonly filePath: string;
  readonly cueTrackNo: number;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly mediaType: TrackRecord['mediaType'];
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
  readonly artworkHash: string | null;
  readonly technicalInfo?: MediaTechnicalInfo;
  readonly fileSize: number;
  readonly mtimeMs: number;
}

export interface MetadataAndProbePort {
  scanPaths(paths: readonly string[]): Promise<readonly ScannedMediaItem[]>;
  probeTechnicalInfo(filePath: string): Promise<MediaTechnicalInfo>;
  readLyrics(filePath: string): Promise<LyricsDocument>;
  writeMetadata(filePath: string, metadata: TrackEditableMetadata): Promise<void>;
  checkFileExists(filePath: string): Promise<boolean>;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'stopped' | 'error';

export type PlaybackEvent =
  | { readonly type: 'status'; readonly status: PlaybackStatus }
  | { readonly type: 'time-update'; readonly positionMs: number; readonly durationMs: number }
  | { readonly type: 'ended'; readonly trackId: string }
  | { readonly type: 'error'; readonly trackId: string; readonly reason: string }
  | { readonly type: 'audio-devices-changed'; readonly devices: readonly AudioOutputDevice[] }
  | {
      readonly type: 'tracks-changed';
      readonly audioTracks: readonly LiveMediaTrackItem[];
      readonly subtitleTracks: readonly LiveMediaTrackItem[];
      readonly activeAudioTrackId: number | null;
      readonly activeSubtitleTrackId: number | null;
    };

export interface LoadTrackOptions {
  readonly startPositionMs?: number;
  readonly autoPlay: boolean;
}

/**
 * 基于 libmpv 全格式原生直解（零播前转码）的统一播放引擎端口。
 */
export interface MediaPlaybackPort {
  loadTrack(track: TrackRecord, options: LoadTrackOptions): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  listAudioDevices(): Promise<readonly AudioOutputDevice[]>;
  setAudioDevice(deviceId: string): Promise<void>;
  setAudioExclusive(enabled: boolean): Promise<void>;
  setAudioBitstreamPassthrough(enabled: boolean): Promise<void>;
  setGapless(enabled: boolean): Promise<void>;
  setReplayGain(mode: ReplayGainMode): Promise<void>;
  setHdrToneMapping(enabled: boolean): Promise<void>;
  setEq(enabled: boolean, bands: readonly EqBandConfig[]): Promise<void>;
  selectAudioTrack(streamId: number): Promise<void>;
  selectSubtitleTrack(streamId: number | null): Promise<void>;
  subscribe(listener: (event: PlaybackEvent) => void): () => void;
}

export interface SystemMediaMetadata {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly artworkPath: string | null;
  readonly durationMs: number;
  readonly positionMs: number;
  readonly status: 'playing' | 'paused' | 'stopped';
}

export interface DesktopHostPort {
  minimizeWindow(): Promise<void>;
  toggleMaximizeFromAnyState(): Promise<void>;
  setFullscreen(enabled: boolean): Promise<void>;
  applyWindowPreset(preset: WindowSizePreset): Promise<void>;
  hideToTray(): Promise<void>;
  quitApp(): Promise<void>;
  setTaskbarProgress(progress: number | null): Promise<void>;
  listSystemFonts(): Promise<readonly string[]>;
  syncSystemMediaControls(metadata: SystemMediaMetadata): Promise<void>;
}
