import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type ClockPort,
  ConfigManager,
  type DesktopHostPort,
  type MediaPlaybackPort,
  PlaybackController,
  PlaylistService,
  type TimerHandle,
} from '@yg-music/core';
import { loadNativeBinding } from '@yg-music/native';
import {
  type AudioOutputDevice,
  DEFAULT_CYAN_THEME,
  type MediaFilterMode,
  type PlaybackSource,
  type PlayMode,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
} from '@yg-music/shared';
import type {
  DesktopAppSnapshot,
  ImportMediaResultDto,
  PlaybackEngineInfo,
  VideoFramePacket,
  WebMediaCommand,
  WebMediaRendererEvent,
} from '../../shared/ipc-contract.ts';
import { FileConfigStorageAdapter } from '../adapters/file-config-storage-adapter.ts';
import { LibmpvPlaybackAdapter } from '../adapters/libmpv-playback-adapter.ts';
import { NativeMetadataAndProbeAdapter } from '../adapters/native-metadata-adapter.ts';
import { SqliteLibraryAdapter } from '../adapters/sqlite-library-adapter.ts';
import { WebMediaFallbackAdapter } from '../adapters/web-media-fallback-adapter.ts';

class NodeClock implements ClockPort {
  private nextId = 1;
  private readonly timers = new Map<TimerHandle, ReturnType<typeof setTimeout>>();

  public now(): number {
    return Date.now();
  }

  public setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const id = this.nextId;
    this.nextId += 1;
    const handle = setTimeout(() => {
      this.timers.delete(id);
      callback();
    }, delayMs);
    this.timers.set(id, handle);
    return id;
  }

  public clearTimeout(handle: TimerHandle): void {
    const timer = this.timers.get(handle);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(handle);
    }
  }
}

export interface DesktopAppRuntimeOptions {
  readonly userDataDir: string;
  readonly desktopHost: DesktopHostPort;
  readonly onSnapshotChanged: (snapshot: DesktopAppSnapshot) => void;
  readonly onVideoFrame: (frame: VideoFramePacket) => void;
  readonly onWebMediaCommand: (command: WebMediaCommand) => void;
  readonly forceFallbackEngine?: boolean;
  readonly audioNullForTest?: boolean;
}

function detectSampleMediaDir(): string | null {
  const candidates = [
    resolve(process.cwd(), 'tmp/音乐资源'),
    resolve(process.cwd(), '../../tmp/音乐资源'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return dir;
    }
  }
  return null;
}

/**
 * 桌面端无头核心与本地宿主适配器的统一装配根（Composition Root）：
 * - 优先自动加载 Rust napi-rs + libmpv 动态库直解引擎；
 * - 若本机未准备 libmpv 动态库，则无感降级至 WebMediaFallbackAdapter；
 * - 将 ConfigManager / PlaylistService / PlaybackController 状态变化统一广播给视图层。
 */
export class DesktopAppRuntime {
  public readonly library: SqliteLibraryAdapter;
  public readonly configStorage: FileConfigStorageAdapter;
  public readonly metadata: NativeMetadataAndProbeAdapter;
  public readonly configManager: ConfigManager;
  public readonly playlistService: PlaylistService;
  public readonly playbackController: PlaybackController;
  public readonly artworkCacheDir: string;
  public readonly engineInfo: PlaybackEngineInfo;

  private readonly clock = new NodeClock();
  private readonly libmpvAdapter: LibmpvPlaybackAdapter | null;
  private readonly webMediaFallback: WebMediaFallbackAdapter | null;
  private readonly playbackPort: MediaPlaybackPort;
  private readonly onSnapshotChanged: (snapshot: DesktopAppSnapshot) => void;
  private readonly onVideoFrame: (frame: VideoFramePacket) => void;
  private readonly sampleMediaDir: string | null;

  private activePlaylistId: string = SYSTEM_ALL_PLAYLIST_ID;
  private audioDevices: readonly AudioOutputDevice[] = [];
  private selectedAudioDeviceId = 'auto';
  private lastVideoSeq = 0;
  private videoPumpTimer: ReturnType<typeof setInterval> | null = null;
  private broadcastPending = false;
  private unsubscribePlaybackStore: (() => void) | null = null;
  private unsubscribePlaybackPort: (() => void) | null = null;
  private disposed = false;

  public constructor(options: DesktopAppRuntimeOptions) {
    this.onSnapshotChanged = options.onSnapshotChanged;
    this.onVideoFrame = options.onVideoFrame;
    this.sampleMediaDir = detectSampleMediaDir();

    const dataRoot = options.userDataDir;
    this.artworkCacheDir = join(dataRoot, 'artwork-cache');
    const dbPath = join(dataRoot, 'library.sqlite');

    this.library = new SqliteLibraryAdapter(dbPath);
    this.configStorage = new FileConfigStorageAdapter({ configDir: dataRoot });
    this.metadata = new NativeMetadataAndProbeAdapter({
      artworkCacheDir: this.artworkCacheDir,
      onArtworkDiscovered: async (record) => {
        await this.library.upsertArtworkCache(record);
      },
    });

    this.configManager = new ConfigManager({
      storage: this.configStorage,
      clock: this.clock,
    });

    this.playlistService = new PlaylistService({
      library: this.library,
      clock: this.clock,
      generateId: () => randomUUID(),
    });

    const nativeEngine = this.createPlaybackEngine(
      options.onWebMediaCommand,
      options.forceFallbackEngine === true,
      options.audioNullForTest === true,
    );
    this.libmpvAdapter = nativeEngine.libmpv;
    this.webMediaFallback = nativeEngine.fallback;
    this.playbackPort = nativeEngine.port;
    this.engineInfo = nativeEngine.info;

    this.playbackController = new PlaybackController({
      playback: this.playbackPort,
      configManager: this.configManager,
      clock: this.clock,
      desktopHost: options.desktopHost,
      loadLyrics: async (track) => this.metadata.readLyrics(track.filePath),
    });
  }

  public async initialize(): Promise<void> {
    await this.configManager.load();
    await this.library.ensureSystemPlaylist(this.clock.now());

    const config = this.configManager.getConfig();
    this.selectedAudioDeviceId =
      this.engineInfo.backend === 'libmpv' && config.playback.audioOutputDeviceId === 'default'
        ? 'auto'
        : config.playback.audioOutputDeviceId;

    this.audioDevices = await this.playbackPort.listAudioDevices().catch(() => []);
    await this.playbackPort.setAudioDevice(this.selectedAudioDeviceId).catch(() => {});
    await this.playbackPort.setGapless(config.playback.gaplessPlayback).catch(() => {});
    await this.playbackPort.setReplayGain(config.playback.replayGainMode).catch(() => {});
    await this.playbackPort.setAudioExclusive(config.playback.audioExclusiveMode).catch(() => {});

    this.unsubscribePlaybackPort = this.playbackPort.subscribe((event) => {
      if (event.type === 'audio-devices-changed') {
        this.audioDevices = event.devices;
        this.scheduleBroadcast();
      }
    });

    this.unsubscribePlaybackStore = this.playbackController.store.subscribe(() => {
      this.syncVideoPumpState();
      this.scheduleBroadcast();
    });

    await this.playbackController.restoreFromCheckpoint(async (source) =>
      this.resolveSourceTracks(source),
    );
    this.syncVideoPumpState();
  }

  public async getSnapshot(): Promise<DesktopAppSnapshot> {
    const playlists = await this.library.listPlaylists();
    const activeExists = playlists.some((pl) => pl.id === this.activePlaylistId);
    if (!activeExists) {
      this.activePlaylistId = SYSTEM_ALL_PLAYLIST_ID;
    }
    const activeTracks = await this.library.listPlaylistTracks(this.activePlaylistId);
    const playback = this.playbackController.getState();

    return {
      engine: this.engineInfo,
      theme: DEFAULT_CYAN_THEME,
      playlists,
      activePlaylistId: this.activePlaylistId,
      activeTracks,
      playback: {
        baseQueueCount: playback.baseQueue.length,
        filteredQueue: playback.filteredQueue,
        playbackSource: playback.playbackSource,
        currentTrack: playback.currentTrack,
        currentLyrics: playback.currentLyrics,
        status: playback.status,
        positionMs: playback.positionMs,
        durationMs: playback.durationMs,
        volume: playback.volume,
        muted: playback.muted,
        playMode: playback.playMode,
        mediaFilter: playback.mediaFilter,
        filterToast: playback.filterToast,
        seekPreviewMs: playback.seekPreviewMs,
        startupRecoveryStatus: playback.startupRecoveryStatus,
      },
      audioDevices: this.audioDevices,
      selectedAudioDeviceId: this.selectedAudioDeviceId,
      sampleMediaDir: this.sampleMediaDir,
    };
  }

  public async selectPlaylist(playlistId: string): Promise<DesktopAppSnapshot> {
    const exists = await this.library.getPlaylistById(playlistId);
    this.activePlaylistId = exists !== null ? playlistId : SYSTEM_ALL_PLAYLIST_ID;
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async createPlaylist(name: string): Promise<DesktopAppSnapshot> {
    const result = await this.playlistService.requestCreatePlaylist(name);
    if (result.status === 'needs-confirmation') {
      const confirmed = await this.playlistService.confirmDuplicateAction();
      if (confirmed !== null) {
        this.activePlaylistId = confirmed.id;
      }
    } else if (result.status === 'completed') {
      this.activePlaylistId = result.playlist.id;
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async importPaths(
    paths: readonly string[],
    targetPlaylistId: string,
  ): Promise<ImportMediaResultDto> {
    if (paths.length === 0) {
      return {
        addedCount: 0,
        skippedCount: 0,
        snapshot: await this.getSnapshot(),
      };
    }

    const scanned = await this.metadata.scanPaths(paths);
    const insertPosition = this.configManager.getConfig().list.insertPosition;
    const imported = await this.playlistService.importTracks(scanned, {
      targetPlaylistId,
      insertPosition,
    });

    const addedCount =
      targetPlaylistId === SYSTEM_ALL_PLAYLIST_ID
        ? imported.addedToAllCount
        : imported.addedToTargetCount;
    const skippedCount = Math.max(0, scanned.length - addedCount);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);

    return {
      addedCount,
      skippedCount,
      snapshot,
    };
  }

  public async playTrackFromList(playlistId: string, trackId: string): Promise<DesktopAppSnapshot> {
    this.activePlaylistId = playlistId;
    const tracks = await this.library.listPlaylistTracks(playlistId);
    await this.playbackController.playTrackFromList(tracks, trackId, {
      kind: 'playlist',
      playlistId,
    });
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async playAll(playlistId: string): Promise<DesktopAppSnapshot> {
    this.activePlaylistId = playlistId;
    const tracks = await this.library.listPlaylistTracks(playlistId);
    await this.playbackController.playAll(tracks, { kind: 'playlist', playlistId });
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async togglePlayPause(): Promise<DesktopAppSnapshot> {
    const state = this.playbackController.getState();
    if (state.currentTrack === null) {
      const tracks = await this.library.listPlaylistTracks(this.activePlaylistId);
      if (tracks.length > 0) {
        await this.playbackController.playAll(tracks, {
          kind: 'playlist',
          playlistId: this.activePlaylistId,
        });
      }
    } else {
      await this.playbackController.togglePlayPause();
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async playNext(): Promise<DesktopAppSnapshot> {
    await this.playbackController.next();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async playPrevious(): Promise<DesktopAppSnapshot> {
    await this.playbackController.previous();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async stopPlayback(): Promise<DesktopAppSnapshot> {
    await this.playbackController.stop();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public beginSeekPreview(positionMs: number): void {
    this.playbackController.startSeekPreview(positionMs);
  }

  public updateSeekPreview(positionMs: number): void {
    this.playbackController.updateSeekPreview(positionMs);
  }

  public async commitSeekPreview(): Promise<void> {
    await this.playbackController.commitSeekPreview();
    this.pushSingleVideoFrameIfReady();
  }

  public async seekTo(positionMs: number): Promise<void> {
    this.playbackController.startSeekPreview(positionMs);
    await this.playbackController.commitSeekPreview();
    this.pushSingleVideoFrameIfReady();
  }

  public async setVolume(volume: number): Promise<void> {
    await this.playbackController.setVolume(volume, { immediate: true });
  }

  public async toggleMute(): Promise<void> {
    await this.playbackController.toggleMute();
  }

  public async cyclePlayMode(): Promise<DesktopAppSnapshot> {
    await this.playbackController.cyclePlayMode();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async setPlayMode(mode: PlayMode): Promise<DesktopAppSnapshot> {
    await this.playbackController.setPlayMode(mode);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async setMediaFilter(filter: MediaFilterMode): Promise<DesktopAppSnapshot> {
    await this.playbackController.setMediaFilter(filter);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async listAudioDevices(): Promise<readonly AudioOutputDevice[]> {
    this.audioDevices = await this.playbackPort.listAudioDevices().catch(() => this.audioDevices);
    return this.audioDevices;
  }

  public async setAudioDevice(deviceId: string): Promise<DesktopAppSnapshot> {
    this.selectedAudioDeviceId = deviceId;
    await this.playbackPort.setAudioDevice(deviceId);
    await this.configManager.updateConfig((current) => ({
      ...current,
      playback: {
        ...current.playback,
        audioOutputDeviceId: deviceId,
      },
    }));
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public setVideoViewport(width: number, height: number): void {
    this.libmpvAdapter?.setVideoViewport(width, height);
    this.pushSingleVideoFrameIfReady();
  }

  public handleWebMediaEvent(event: WebMediaRendererEvent): void {
    this.webMediaFallback?.handleRendererEvent(event);
  }

  public async handleWindowBlur(): Promise<void> {
    await this.playbackController.handleWindowBlur();
  }

  public async resolveTrackFilePath(trackId: string): Promise<string | null> {
    const track = await this.library.getTrackById(trackId);
    if (track === null || !existsSync(track.filePath)) {
      return null;
    }
    return track.filePath;
  }

  public async resolveArtworkPath(hash: string): Promise<{
    readonly filePath: string;
    readonly mimeType: string;
  } | null> {
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      return null;
    }
    const record = await this.library.getArtworkCache(hash);
    if (record !== null && existsSync(record.fullPath)) {
      return { filePath: record.fullPath, mimeType: record.mimeType };
    }
    const fallbackExts: readonly { readonly ext: string; readonly mime: string }[] = [
      { ext: 'jpg', mime: 'image/jpeg' },
      { ext: 'png', mime: 'image/png' },
      { ext: 'webp', mime: 'image/webp' },
    ];
    for (const candidate of fallbackExts) {
      const p = join(this.artworkCacheDir, `${hash}.${candidate.ext}`);
      if (existsSync(p)) {
        return { filePath: p, mimeType: candidate.mime };
      }
    }
    return null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopVideoPump();
    this.unsubscribePlaybackStore?.();
    this.unsubscribePlaybackPort?.();
    this.playbackController.dispose();
    this.libmpvAdapter?.destroy();
    this.library.close();
  }

  private createPlaybackEngine(
    onWebMediaCommand: (command: WebMediaCommand) => void,
    forceFallback: boolean,
    audioNullForTest: boolean,
  ): {
    readonly libmpv: LibmpvPlaybackAdapter | null;
    readonly fallback: WebMediaFallbackAdapter | null;
    readonly port: MediaPlaybackPort;
    readonly info: PlaybackEngineInfo;
  } {
    if (!forceFallback) {
      const nativeBinding = loadNativeBinding();
      if (nativeBinding !== null) {
        const probe = nativeBinding.probeLibmpvStatus(null);
        if (probe.available) {
          try {
            const libmpv = new LibmpvPlaybackAdapter({
              nativeBinding,
              audioNullForTest,
            });
            return {
              libmpv,
              fallback: null,
              port: libmpv,
              info: {
                backend: 'libmpv',
                apiVersion: libmpv.getApiVersion(),
                libraryPath: libmpv.getLibraryPath(),
                fallbackReason: null,
              },
            };
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            const fallback = new WebMediaFallbackAdapter(onWebMediaCommand);
            return {
              libmpv: null,
              fallback,
              port: fallback,
              info: {
                backend: 'web-media-fallback',
                apiVersion: null,
                libraryPath: null,
                fallbackReason: `libmpv 初始化失败，已自动降级：${reason}`,
              },
            };
          }
        }
        const fallback = new WebMediaFallbackAdapter(onWebMediaCommand);
        return {
          libmpv: null,
          fallback,
          port: fallback,
          info: {
            backend: 'web-media-fallback',
            apiVersion: null,
            libraryPath: null,
            fallbackReason:
              probe.error ?? '未检测到 libmpv 动态库，请运行 pnpm run setup:libmpv 下载。',
          },
        };
      }
    }

    const fallback = new WebMediaFallbackAdapter(onWebMediaCommand);
    return {
      libmpv: null,
      fallback,
      port: fallback,
      info: {
        backend: 'web-media-fallback',
        apiVersion: null,
        libraryPath: null,
        fallbackReason: forceFallback
          ? '已通过环境变量强制启用 WebMedia 兜底模式'
          : '原生引擎未构建，已自动降级至 WebMedia 兜底播放',
      },
    };
  }

  private async resolveSourceTracks(source: PlaybackSource): Promise<readonly TrackRecord[]> {
    if (source.kind === 'playlist') {
      return this.library.listPlaylistTracks(source.playlistId);
    }
    const allTracks = await this.library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID);
    if (source.kind === 'album') {
      return allTracks.filter((track) => track.album === source.albumName);
    }
    return allTracks.filter((track) => track.artist === source.artistName);
  }

  private scheduleBroadcast(): void {
    if (this.disposed || this.broadcastPending) {
      return;
    }
    this.broadcastPending = true;
    queueMicrotask(() => {
      this.broadcastPending = false;
      if (this.disposed) {
        return;
      }
      void this.getSnapshot()
        .then((snapshot) => {
          if (!this.disposed) {
            this.onSnapshotChanged(snapshot);
          }
        })
        .catch(() => {});
    });
  }

  private syncVideoPumpState(): void {
    if (this.libmpvAdapter === null || this.disposed) {
      return;
    }
    const state = this.playbackController.getState();
    const isVideoTrack = state.currentTrack?.mediaType === 'video';
    const shouldPump =
      isVideoTrack &&
      (state.status === 'playing' || state.status === 'loading' || state.status === 'paused');

    if (shouldPump && this.videoPumpTimer === null) {
      this.videoPumpTimer = setInterval(() => {
        this.pushSingleVideoFrameIfReady();
      }, 33);
    } else if (!shouldPump && this.videoPumpTimer !== null) {
      this.stopVideoPump();
    }
  }

  private pushSingleVideoFrameIfReady(): void {
    if (this.libmpvAdapter === null || this.disposed) {
      return;
    }
    const frame = this.libmpvAdapter.takeVideoFrame(this.lastVideoSeq);
    if (frame === null) {
      return;
    }
    this.lastVideoSeq = frame.seq;
    this.onVideoFrame({
      width: frame.width,
      height: frame.height,
      seq: frame.seq,
      data: new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength),
    });
  }

  private stopVideoPump(): void {
    if (this.videoPumpTimer !== null) {
      clearInterval(this.videoPumpTimer);
      this.videoPumpTimer = null;
    }
  }
}
