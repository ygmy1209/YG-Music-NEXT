import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import {
  aggregateAlbums,
  aggregateArtists,
  type ClockPort,
  ConfigManager,
  type DesktopHostPort,
  type KeyboardInputEvent,
  LibraryNavigationMachine,
  type MediaPlaybackPort,
  PlaybackController,
  PlaylistService,
  ShortcutManager,
  type TimerHandle,
} from '@yg-music/core';
import {
  loadNativeBinding,
  type NativeFolderWatcherHandle,
  type NativeMediaWatchEvent,
} from '@yg-music/native';
import {
  type AudioOutputDevice,
  DEFAULT_CYAN_THEME,
  type LiveMediaTracksState,
  type MediaFilterMode,
  type PlaybackSource,
  type PlayMode,
  type ShortcutAction,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackEditableMetadata,
  type TrackRecord,
  UNKNOWN_ALBUM_NAME,
  UNKNOWN_ARTIST_NAME,
  type WatchFolderRecord,
} from '@yg-music/shared';
import type {
  AddTracksToPlaylistResultDto,
  AlbumSummaryDto,
  AppSettingsPatch,
  ArtistSummaryDto,
  DeletePlaylistResponseDto,
  DesktopAppSnapshot,
  ImportMediaResultDto,
  LibrarySection,
  MediaSessionAction,
  PlaybackEngineInfo,
  PlaylistDuplicateConfirmDto,
  PlaylistMutationResponseDto,
  RemoveTracksResponseDto,
  RevealTrackResultDto,
  SaveTrackMetadataResultDto,
  ShortcutDispatchResponseDto,
  ThemeMutationResultDto,
  TrackDetailDto,
  VideoFramePacket,
  WatchFolderMutationResultDto,
  WebMediaCommand,
  WebMediaRendererEvent,
} from '../../shared/ipc-contract.ts';
import { FileConfigStorageAdapter } from '../adapters/file-config-storage-adapter.ts';
import { EMPTY_LIVE_TRACKS, LibmpvPlaybackAdapter } from '../adapters/libmpv-playback-adapter.ts';
import { NativeMetadataAndProbeAdapter } from '../adapters/native-metadata-adapter.ts';
import { SqliteLibraryAdapter } from '../adapters/sqlite-library-adapter.ts';
import { ThemeStorageAdapter } from '../adapters/theme-storage-adapter.ts';
import { WebMediaFallbackAdapter } from '../adapters/web-media-fallback-adapter.ts';
import { isPathInsideFolder, normalizeWatchFolderPath } from '../utils/window-lifecycle-rules.ts';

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
  readonly revealInFolder?: (filePath: string) => void;
  readonly forceFallbackEngine?: boolean;
  readonly audioNullForTest?: boolean;
  readonly disableFolderWatcher?: boolean;
  readonly watchDebounceMs?: number;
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

function orderTracksByIds(
  sourceTracks: readonly TrackRecord[],
  orderedTrackIds?: readonly string[],
): readonly TrackRecord[] {
  if (orderedTrackIds === undefined || orderedTrackIds.length === 0) {
    return sourceTracks;
  }
  const byId = new Map<string, TrackRecord>();
  for (const track of sourceTracks) {
    byId.set(track.id, track);
  }
  const ordered: TrackRecord[] = [];
  const seen = new Set<string>();
  for (const id of orderedTrackIds) {
    if (seen.has(id)) {
      continue;
    }
    const found = byId.get(id);
    if (found !== undefined) {
      seen.add(id);
      ordered.push(found);
    }
  }
  return ordered.length > 0 ? ordered : sourceTracks;
}

/**
 * 桌面端无头核心与本地宿主适配器的统一装配根（Composition Root）：
 * - 优先自动加载 Rust napi-rs + libmpv 动态库直解引擎；
 * - 若本机未准备 libmpv 动态库，则无感降级至 WebMediaFallbackAdapter；
 * - 将 ConfigManager / PlaylistService / LibraryNavigationMachine / PlaybackController
 *   的状态变化统一广播给视图层。
 */
export class DesktopAppRuntime {
  public readonly library: SqliteLibraryAdapter;
  public readonly configStorage: FileConfigStorageAdapter;
  public readonly themeStorage: ThemeStorageAdapter;
  public readonly metadata: NativeMetadataAndProbeAdapter;
  public readonly configManager: ConfigManager;
  public readonly shortcutManager: ShortcutManager;
  public readonly playlistService: PlaylistService;
  public readonly navigationMachine: LibraryNavigationMachine;
  public readonly playbackController: PlaybackController;
  public readonly artworkCacheDir: string;
  public readonly engineInfo: PlaybackEngineInfo;

  private readonly clock = new NodeClock();
  private readonly desktopHost: DesktopHostPort;
  private readonly libmpvAdapter: LibmpvPlaybackAdapter | null;
  private readonly webMediaFallback: WebMediaFallbackAdapter | null;
  private readonly playbackPort: MediaPlaybackPort;
  private readonly onSnapshotChanged: (snapshot: DesktopAppSnapshot) => void;
  private readonly onVideoFrame: (frame: VideoFramePacket) => void;
  private readonly revealInFolderFn: ((filePath: string) => void) | undefined;
  private readonly sampleMediaDir: string | null;
  private readonly disableFolderWatcher: boolean;
  private readonly watchDebounceMs: number;

  private activeSection: LibrarySection = 'playlists';
  private activePlaylistId: string = SYSTEM_ALL_PLAYLIST_ID;
  private pendingCreateSwitchToCreated = true;
  private pendingDuplicateMessage: string | null = null;
  private audioDevices: readonly AudioOutputDevice[] = [];
  private selectedAudioDeviceId = 'auto';
  private systemFonts: readonly string[] = [];
  private liveTracks: LiveMediaTracksState = EMPTY_LIVE_TRACKS;
  private isFullscreen = false;
  private lastVideoSeq = 0;
  private videoPumpTimer: ReturnType<typeof setInterval> | null = null;
  private folderWatcher: NativeFolderWatcherHandle | null = null;
  private readonly pendingWatchUpsertPaths = new Set<string>();
  private readonly pendingWatchRemovedPaths = new Set<string>();
  private watchFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private watchFlushInProgress = false;
  private broadcastPending = false;
  private unsubscribePlaybackStore: (() => void) | null = null;
  private unsubscribePlaybackPort: (() => void) | null = null;
  private unsubscribeShortcutStore: (() => void) | null = null;
  private disposed = false;

  public constructor(options: DesktopAppRuntimeOptions) {
    this.desktopHost = options.desktopHost;
    this.onSnapshotChanged = options.onSnapshotChanged;
    this.onVideoFrame = options.onVideoFrame;
    this.revealInFolderFn = options.revealInFolder;
    this.sampleMediaDir = detectSampleMediaDir();
    this.disableFolderWatcher = options.disableFolderWatcher === true;
    this.watchDebounceMs = Math.max(40, options.watchDebounceMs ?? 400);

    const dataRoot = options.userDataDir;
    this.artworkCacheDir = join(dataRoot, 'artwork-cache');
    const dbPath = join(dataRoot, 'library.sqlite');

    this.library = new SqliteLibraryAdapter(dbPath);
    this.configStorage = new FileConfigStorageAdapter({ configDir: dataRoot });
    this.themeStorage = new ThemeStorageAdapter(join(dataRoot, 'themes'));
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

    this.shortcutManager = new ShortcutManager(this.configManager);

    this.playlistService = new PlaylistService({
      library: this.library,
      clock: this.clock,
      generateId: () => randomUUID(),
    });

    this.navigationMachine = new LibraryNavigationMachine();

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
    await this.themeStorage.loadCustomThemes();
    await this.library.ensureSystemPlaylist(this.clock.now());
    await this.navigationMachine.selectPlaylist(SYSTEM_ALL_PLAYLIST_ID, (id) =>
      this.library.listPlaylistTracks(id),
    );

    const config = this.configManager.getConfig();
    this.selectedAudioDeviceId =
      this.engineInfo.backend === 'libmpv' && config.playback.audioOutputDeviceId === 'default'
        ? 'auto'
        : config.playback.audioOutputDeviceId;

    this.audioDevices = await this.playbackPort.listAudioDevices().catch(() => []);
    this.systemFonts = await this.desktopHost.listSystemFonts().catch(() => []);
    await this.playbackPort.setAudioDevice(this.selectedAudioDeviceId).catch(() => {});
    await this.playbackPort.setGapless(config.playback.gaplessPlayback).catch(() => {});
    await this.playbackPort.setReplayGain(config.playback.replayGainMode).catch(() => {});
    await this.playbackPort.setAudioExclusive(config.playback.audioExclusiveMode).catch(() => {});
    await this.playbackPort
      .setAudioBitstreamPassthrough(config.playback.audioBitstreamPassthrough)
      .catch(() => {});
    await this.playbackPort.setHdrToneMapping(config.playback.hdrToneMapping).catch(() => {});
    await this.playbackPort
      .setEq(config.playback.eqEnabled, config.playback.eqBands)
      .catch(() => {});

    this.unsubscribePlaybackPort = this.playbackPort.subscribe((event) => {
      if (event.type === 'audio-devices-changed') {
        this.audioDevices = event.devices;
        this.scheduleBroadcast();
      } else if (event.type === 'tracks-changed') {
        this.liveTracks = {
          audioTracks: event.audioTracks,
          subtitleTracks: event.subtitleTracks,
          activeAudioTrackId: event.activeAudioTrackId,
          activeSubtitleTrackId: event.activeSubtitleTrackId,
        };
        this.scheduleBroadcast();
      } else if (event.type === 'status' && event.status === 'stopped') {
        this.liveTracks = EMPTY_LIVE_TRACKS;
      }
    });

    this.unsubscribePlaybackStore = this.playbackController.store.subscribe(() => {
      this.syncVideoPumpState();
      this.scheduleBroadcast();
    });

    this.unsubscribeShortcutStore = this.shortcutManager.store.subscribe(() => {
      this.scheduleBroadcast();
    });

    await this.initializeFolderWatcher();

    await this.playbackController.restoreFromCheckpoint(async (source) =>
      this.resolveSourceTracks(source),
    );
    this.syncVideoPumpState();
  }

  public async getSnapshot(): Promise<DesktopAppSnapshot> {
    const [playlists, playlistTrackCounts, allTracks, watchFolders] = await Promise.all([
      this.library.listPlaylists(),
      this.library.countTracksPerPlaylist(),
      this.library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID),
      this.library.listWatchFolders(),
    ]);

    const activeExists = playlists.some((pl) => pl.id === this.activePlaylistId);
    if (!activeExists) {
      this.activePlaylistId = SYSTEM_ALL_PLAYLIST_ID;
      await this.navigationMachine.selectPlaylist(SYSTEM_ALL_PLAYLIST_ID, () =>
        Promise.resolve(allTracks),
      );
    }

    const albums: readonly AlbumSummaryDto[] = aggregateAlbums(allTracks).map((group) => ({
      name: group.name,
      isUnknown: group.isUnknown,
      firstArtist: group.firstArtist,
      trackCount: group.trackCount,
      firstArtworkHash: group.firstArtworkHash,
    }));

    const artists: readonly ArtistSummaryDto[] = aggregateArtists(allTracks).map((group) => ({
      name: group.name,
      isUnknown: group.isUnknown,
      trackCount: group.trackCount,
    }));

    const navState = this.navigationMachine.getState();

    let activeTracks: readonly TrackRecord[];
    if (this.activeSection === 'albums') {
      if (navState.activeAlbumName !== null) {
        const albumStillExists = albums.some((a) => a.name === navState.activeAlbumName);
        if (!albumStillExists) {
          this.navigationMachine.backToAlbumList();
          activeTracks = [];
        } else {
          activeTracks = this.navigationMachine.getState().activeAlbumTracks;
        }
      } else {
        activeTracks = [];
      }
    } else if (this.activeSection === 'artists') {
      if (navState.activeArtistName !== null) {
        const artistStillExists = artists.some((a) => a.name === navState.activeArtistName);
        if (!artistStillExists) {
          this.navigationMachine.backToArtistList();
          activeTracks = [];
        } else {
          activeTracks = this.navigationMachine.getState().activeArtistTracks;
        }
      } else {
        activeTracks = [];
      }
    } else {
      activeTracks =
        navState.activePlaylistId === this.activePlaylistId
          ? navState.activePlaylistTracks
          : await this.library.listPlaylistTracks(this.activePlaylistId);
    }

    const latestNav = this.navigationMachine.getState();
    const pendingAction = this.playlistService.getPendingDuplicateAction();
    const playback = this.playbackController.getState();
    const config = this.configManager.getConfig();
    const activeTheme = this.themeStorage.resolveTheme(config.general.themeId);

    return {
      engine: this.engineInfo,
      config,
      theme: activeTheme,
      themes: this.themeStorage.listAllThemes(),
      customThemeIds: this.themeStorage.listCustomThemeIds(),
      playlists,
      playlistTrackCounts,
      albums,
      artists,
      navigation: {
        section: this.activeSection,
        activePlaylistId: this.activePlaylistId,
        activeAlbumName: latestNav.activeAlbumName,
        activeAlbumCoverHash: latestNav.activeAlbumCoverHash,
        activeArtistName: latestNav.activeArtistName,
        playlistScrollResetToken: latestNav.playlistScrollResetToken,
        albumScrollResetToken: latestNav.albumScrollResetToken,
        artistScrollResetToken: latestNav.artistScrollResetToken,
      },
      activePlaylistId: this.activePlaylistId,
      activeTracks,
      pendingDuplicatePlaylist:
        pendingAction !== null
          ? {
              pendingAction,
              message: this.pendingDuplicateMessage ?? '已存在同名歌单，是否继续创建？',
            }
          : null,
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
      liveTracks: this.liveTracks,
      shortcutState: this.shortcutManager.getState(),
      audioDevices: this.audioDevices,
      selectedAudioDeviceId: this.selectedAudioDeviceId,
      watchFolders,
      systemFonts: this.systemFonts,
      isFullscreen: this.isFullscreen,
      sampleMediaDir: this.sampleMediaDir,
    };
  }

  // ==================== 导航与二级聚合视图（Epoch 防异步串台） ====================

  public async setLibrarySection(section: LibrarySection): Promise<DesktopAppSnapshot> {
    this.activeSection = section;
    if (section === 'playlists') {
      await this.navigationMachine.selectPlaylist(this.activePlaylistId, (id) =>
        this.library.listPlaylistTracks(id),
      );
    } else if (section === 'albums') {
      this.navigationMachine.backToAlbumList();
    } else {
      this.navigationMachine.backToArtistList();
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async selectPlaylist(playlistId: string): Promise<DesktopAppSnapshot> {
    const exists = await this.library.getPlaylistById(playlistId);
    const resolvedId = exists !== null ? playlistId : SYSTEM_ALL_PLAYLIST_ID;
    this.activeSection = 'playlists';
    this.activePlaylistId = resolvedId;
    const committed = await this.navigationMachine.selectPlaylist(resolvedId, (id) =>
      this.library.listPlaylistTracks(id),
    );
    const snapshot = await this.getSnapshot();
    if (committed) {
      this.onSnapshotChanged(snapshot);
    }
    return snapshot;
  }

  public async selectAlbum(albumName: string): Promise<DesktopAppSnapshot> {
    this.activeSection = 'albums';
    const committed = await this.navigationMachine.selectAlbum(
      albumName,
      async (name) => this.resolveSourceTracks({ kind: 'album', albumName: name }),
      async (representativeTrack) => representativeTrack.artworkHash,
    );
    const snapshot = await this.getSnapshot();
    if (committed) {
      this.onSnapshotChanged(snapshot);
    }
    return snapshot;
  }

  public async backToAlbumList(): Promise<DesktopAppSnapshot> {
    this.activeSection = 'albums';
    this.navigationMachine.backToAlbumList();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async selectArtist(artistName: string): Promise<DesktopAppSnapshot> {
    this.activeSection = 'artists';
    const committed = await this.navigationMachine.selectArtist(artistName, async (name) =>
      this.resolveSourceTracks({ kind: 'artist', artistName: name }),
    );
    const snapshot = await this.getSnapshot();
    if (committed) {
      this.onSnapshotChanged(snapshot);
    }
    return snapshot;
  }

  public async backToArtistList(): Promise<DesktopAppSnapshot> {
    this.activeSection = 'artists';
    this.navigationMachine.backToArtistList();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  // ==================== 歌单管理（同名确认、重命名、删除、收藏与作用域移除） ====================

  public async createPlaylist(name: string): Promise<DesktopAppSnapshot> {
    const response = await this.requestCreatePlaylist(name, { switchToCreated: true });
    if (response.result.status === 'needs-confirmation') {
      const confirmed = await this.confirmDuplicatePlaylistAction();
      return confirmed.snapshot;
    }
    return response.snapshot;
  }

  public async requestCreatePlaylist(
    name: string,
    options?: { readonly switchToCreated?: boolean },
  ): Promise<PlaylistMutationResponseDto> {
    const switchToCreated = options?.switchToCreated ?? true;
    const result = await this.playlistService.requestCreatePlaylist(name);

    if (result.status === 'needs-confirmation') {
      this.pendingCreateSwitchToCreated = switchToCreated;
      this.pendingDuplicateMessage = result.message;
    } else {
      this.pendingDuplicateMessage = null;
      if (result.status === 'completed' && switchToCreated) {
        this.activeSection = 'playlists';
        this.activePlaylistId = result.playlist.id;
        await this.navigationMachine.selectPlaylist(result.playlist.id, (id) =>
          this.library.listPlaylistTracks(id),
        );
      }
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { result, snapshot };
  }

  public async requestRenamePlaylist(
    playlistId: string,
    name: string,
  ): Promise<PlaylistMutationResponseDto> {
    const result = await this.playlistService.requestRenamePlaylist(playlistId, name);
    if (result.status === 'needs-confirmation') {
      this.pendingDuplicateMessage = result.message;
    } else {
      this.pendingDuplicateMessage = null;
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { result, snapshot };
  }

  public async confirmDuplicatePlaylistAction(): Promise<PlaylistDuplicateConfirmDto> {
    const pendingBefore = this.playlistService.getPendingDuplicateAction();
    const playlist = await this.playlistService.confirmDuplicateAction();
    this.pendingDuplicateMessage = null;

    if (
      playlist !== null &&
      pendingBefore?.kind === 'create' &&
      this.pendingCreateSwitchToCreated
    ) {
      this.activeSection = 'playlists';
      this.activePlaylistId = playlist.id;
      await this.navigationMachine.selectPlaylist(playlist.id, (id) =>
        this.library.listPlaylistTracks(id),
      );
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { playlist, snapshot };
  }

  public async cancelDuplicatePlaylistAction(): Promise<DesktopAppSnapshot> {
    this.playlistService.cancelDuplicateAction();
    this.pendingDuplicateMessage = null;
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async deletePlaylist(playlistId: string): Promise<DeletePlaylistResponseDto> {
    const result = await this.playlistService.deletePlaylist(playlistId, this.activePlaylistId);
    if (result.deleted) {
      this.activePlaylistId = result.fallbackPlaylistId;
      if (this.activeSection === 'playlists') {
        await this.navigationMachine.selectPlaylist(this.activePlaylistId, (id) =>
          this.library.listPlaylistTracks(id),
        );
      }
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { result, snapshot };
  }

  public async addTracksToPlaylist(
    targetPlaylistId: string,
    trackIds: readonly string[],
  ): Promise<AddTracksToPlaylistResultDto> {
    const uniqueIds = [...new Set(trackIds)];
    const insertPosition = this.configManager.getConfig().list.insertPosition;
    const addedCount = await this.playlistService.addTracksToPlaylist(
      targetPlaylistId,
      uniqueIds,
      insertPosition,
    );
    const skippedCount = Math.max(0, uniqueIds.length - addedCount);

    if (this.activeSection === 'playlists' && this.activePlaylistId === targetPlaylistId) {
      await this.refreshCurrentNavigationTracks();
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { addedCount, skippedCount, snapshot };
  }

  public async removeTracksFromPlaylist(
    playlistId: string,
    trackIds: readonly string[],
  ): Promise<RemoveTracksResponseDto> {
    const result = await this.playlistService.removeTracksFromPlaylist(playlistId, trackIds);

    await this.playbackController.syncRemovedTracks(
      trackIds,
      result.scope === 'all-playlists' ? 'all-playlists' : { playlistId },
    );

    if (result.scope === 'all-playlists') {
      this.navigationMachine.clearAlbumCoverCache();
    }
    await this.refreshCurrentNavigationTracks();

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { result, snapshot };
  }

  // ==================== 音乐信息检视与无损元数据直写 ====================

  public async getTrackDetail(trackId: string): Promise<TrackDetailDto | null> {
    const track = await this.library.getTrackById(trackId);
    if (track === null) {
      return null;
    }

    const fileExists = await this.metadata.checkFileExists(track.filePath);
    let editable = true;
    let editableReason: string | null = null;
    if (!fileExists) {
      editable = false;
      editableReason = '源文件不存在或已被移动，无法直写标签';
    } else if (track.cueTrackNo > 0) {
      editable = false;
      editableReason = 'CUE 虚拟分轨仅支持查看信息，不支持直接改写整轨音频标签';
    } else if (track.mediaType === 'video') {
      editable = false;
      editableReason = '视频文件支持查看音视频流技术参数，暂不支持音频标签直写';
    }

    let albumArtist = '';
    let trackNumber: number | null = null;
    let year: number | null = null;
    let genre = '';
    let lyricsText = '';
    let lyricsSource: TrackDetailDto['lyricsSource'] = 'none';
    let technicalInfo = track.technicalInfo ?? null;

    if (fileExists) {
      try {
        const rawTags = await this.metadata.readRawTrackTags(track.filePath);
        albumArtist = rawTags.albumArtist;
        trackNumber = rawTags.trackNumber;
        year = rawTags.year;
        genre = rawTags.genre;
        lyricsText = rawTags.lyricsText;
        lyricsSource = rawTags.lyricsSource;
      } catch {
        // 损坏文件或不兼容容器时降级使用数据库已有信息，不阻塞弹窗打开
      }

      if (technicalInfo === null) {
        technicalInfo = await this.metadata.probeTechnicalInfo(track.filePath).catch(() => null);
      }
    }

    return {
      track,
      fileExists,
      editable,
      editableReason,
      albumArtist,
      trackNumber,
      year,
      genre,
      lyricsText,
      lyricsSource,
      technicalInfo,
    };
  }

  public async saveTrackMetadata(
    trackId: string,
    metadata: TrackEditableMetadata,
  ): Promise<SaveTrackMetadataResultDto> {
    const existing = await this.library.getTrackById(trackId);
    if (existing === null) {
      return {
        ok: false,
        error: '曲库中未找到该曲目记录',
        track: null,
        snapshot: await this.getSnapshot(),
      };
    }

    if (existing.mediaType !== 'audio' || existing.cueTrackNo > 0) {
      return {
        ok: false,
        error: '当前曲目类型不支持无损标签直写',
        track: existing,
        snapshot: await this.getSnapshot(),
      };
    }

    const exists = await this.metadata.checkFileExists(existing.filePath);
    if (!exists) {
      return {
        ok: false,
        error: '源文件不存在或已被移动，无法写入标签',
        track: existing,
        snapshot: await this.getSnapshot(),
      };
    }

    try {
      await this.metadata.writeMetadata(existing.filePath, metadata);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        error: `无损元数据写入失败：${reason}`,
        track: existing,
        snapshot: await this.getSnapshot(),
      };
    }

    let fileSize = existing.fileSize;
    let mtimeMs = existing.mtimeMs;
    try {
      const refreshed = await this.metadata.readRawTrackTags(existing.filePath);
      fileSize = refreshed.fileSize;
      mtimeMs = refreshed.mtimeMs;
    } catch {
      // 保留原有文件大小和时间戳
    }

    const nextTitle = metadata.title?.trim() || existing.title;
    const nextArtist =
      metadata.artist !== undefined
        ? metadata.artist.trim() || UNKNOWN_ARTIST_NAME
        : existing.artist;
    const nextAlbum =
      metadata.album !== undefined ? metadata.album.trim() || UNKNOWN_ALBUM_NAME : existing.album;

    const updatedDraft: TrackRecord = {
      ...existing,
      title: nextTitle,
      artist: nextArtist,
      album: nextAlbum,
      fileSize,
      mtimeMs,
      isMissing: false,
      hasUserEditedMetadata: true,
    };

    await this.library.upsertTracks([updatedDraft]);
    const persisted = (await this.library.getTrackById(trackId)) ?? updatedDraft;

    const updatedLyrics =
      metadata.lyrics !== undefined
        ? await this.metadata.readLyrics(persisted.filePath).catch(() => null)
        : undefined;
    await this.playbackController.syncUpdatedTrack(persisted, updatedLyrics);

    this.navigationMachine.clearAlbumCoverCache();
    await this.refreshCurrentNavigationTracks();

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return {
      ok: true,
      error: null,
      track: persisted,
      snapshot,
    };
  }

  public async revealTrackInFolder(trackId: string): Promise<RevealTrackResultDto> {
    const track = await this.library.getTrackById(trackId);
    if (track === null) {
      return { ok: false, error: '未找到该曲目记录' };
    }
    if (!existsSync(track.filePath)) {
      return { ok: false, error: '源文件不存在或已被移动' };
    }
    if (this.revealInFolderFn === undefined) {
      return { ok: false, error: '当前运行环境不支持打开系统文件夹' };
    }
    this.revealInFolderFn(track.filePath);
    return { ok: true, error: null };
  }

  // ==================== 媒体导入 ====================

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

    this.navigationMachine.clearAlbumCoverCache();
    await this.refreshCurrentNavigationTracks();

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);

    return {
      addedCount,
      skippedCount,
      snapshot,
    };
  }

  // ==================== 播放与队列控制 ====================

  public async playTrackFromList(playlistId: string, trackId: string): Promise<DesktopAppSnapshot> {
    return this.playTrackFromSource({ kind: 'playlist', playlistId }, trackId);
  }

  public async playAll(playlistId: string): Promise<DesktopAppSnapshot> {
    return this.playAllFromSource({ kind: 'playlist', playlistId });
  }

  public async playTrackFromSource(
    source: PlaybackSource,
    trackId: string,
    orderedTrackIds?: readonly string[],
  ): Promise<DesktopAppSnapshot> {
    if (source.kind === 'playlist') {
      this.activePlaylistId = source.playlistId;
    }
    const sourceTracks = await this.resolveSourceTracks(source);
    const orderedTracks = orderTracksByIds(sourceTracks, orderedTrackIds);
    await this.playbackController.playTrackFromList(orderedTracks, trackId, source);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async playAllFromSource(
    source: PlaybackSource,
    orderedTrackIds?: readonly string[],
  ): Promise<DesktopAppSnapshot> {
    if (source.kind === 'playlist') {
      this.activePlaylistId = source.playlistId;
    }
    const sourceTracks = await this.resolveSourceTracks(source);
    const orderedTracks = orderTracksByIds(sourceTracks, orderedTrackIds);
    await this.playbackController.playAll(orderedTracks, source);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async selectTrackInQueue(trackId: string): Promise<DesktopAppSnapshot> {
    await this.playbackController.selectTrackInQueue(trackId);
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
    await this.syncCurrentMediaSessionToHost();
  }

  public async seekTo(positionMs: number): Promise<void> {
    this.playbackController.startSeekPreview(positionMs);
    await this.playbackController.commitSeekPreview();
    this.pushSingleVideoFrameIfReady();
    await this.syncCurrentMediaSessionToHost();
  }

  public async seekByDelta(deltaMs: number): Promise<void> {
    await this.playbackController.seekByDelta(deltaMs);
    this.pushSingleVideoFrameIfReady();
    await this.syncCurrentMediaSessionToHost();
  }

  public async handleMediaSessionAction(action: MediaSessionAction): Promise<void> {
    switch (action.type) {
      case 'play': {
        const state = this.playbackController.getState();
        if (state.currentTrack === null) {
          await this.togglePlayPause();
        } else if (state.status !== 'playing') {
          await this.playbackController.play();
          this.scheduleBroadcast();
        }
        break;
      }
      case 'pause': {
        const state = this.playbackController.getState();
        if (state.currentTrack !== null && state.status === 'playing') {
          await this.playbackController.pause();
          this.scheduleBroadcast();
        }
        break;
      }
      case 'toggle-play-pause':
        await this.togglePlayPause();
        break;
      case 'stop':
        await this.stopPlayback();
        break;
      case 'previous':
        await this.playPrevious();
        break;
      case 'next':
        await this.playNext();
        break;
      case 'seek-to':
        await this.seekTo(action.positionMs);
        break;
      case 'seek-by-delta':
        await this.seekByDelta(action.deltaMs);
        break;
      default:
        break;
    }
  }

  public async setVolume(volume: number): Promise<void> {
    await this.playbackController.setVolume(volume, { immediate: true });
  }

  public async adjustVolumeBy(delta: number): Promise<void> {
    await this.playbackController.adjustVolumeBy(delta);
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

  public async selectAudioTrack(streamId: number): Promise<DesktopAppSnapshot> {
    await this.playbackPort.selectAudioTrack(streamId);
    if (this.libmpvAdapter !== null) {
      this.liveTracks = this.libmpvAdapter.getLiveTracks();
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async selectSubtitleTrack(streamId: number | null): Promise<DesktopAppSnapshot> {
    await this.playbackPort.selectSubtitleTrack(streamId);
    if (this.libmpvAdapter !== null) {
      this.liveTracks = this.libmpvAdapter.getLiveTracks();
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  // ==================== 设置中心、纯 JSON 主题与 11 项快捷键控制 ====================

  public async updateSettings(patch: AppSettingsPatch): Promise<DesktopAppSnapshot> {
    const prev = this.configManager.getConfig();
    const next = await this.configManager.updateConfig((current) => ({
      ...current,
      general:
        patch.general !== undefined ? { ...current.general, ...patch.general } : current.general,
      playback:
        patch.playback !== undefined
          ? { ...current.playback, ...patch.playback }
          : current.playback,
      list: patch.list !== undefined ? { ...current.list, ...patch.list } : current.list,
    }));

    if (
      patch.general?.windowSizePreset !== undefined &&
      patch.general.windowSizePreset !== prev.general.windowSizePreset
    ) {
      await this.desktopHost.applyWindowPreset(next.general.windowSizePreset).catch(() => {});
    }

    if (patch.playback !== undefined) {
      if (patch.playback.audioOutputDeviceId !== undefined) {
        this.selectedAudioDeviceId = next.playback.audioOutputDeviceId;
        await this.playbackPort.setAudioDevice(next.playback.audioOutputDeviceId).catch(() => {});
      }
      if (patch.playback.audioExclusiveMode !== undefined) {
        await this.playbackPort.setAudioExclusive(next.playback.audioExclusiveMode).catch(() => {});
      }
      if (patch.playback.audioBitstreamPassthrough !== undefined) {
        await this.playbackPort
          .setAudioBitstreamPassthrough(next.playback.audioBitstreamPassthrough)
          .catch(() => {});
      }
      if (patch.playback.gaplessPlayback !== undefined) {
        await this.playbackPort.setGapless(next.playback.gaplessPlayback).catch(() => {});
      }
      if (patch.playback.replayGainMode !== undefined) {
        await this.playbackPort.setReplayGain(next.playback.replayGainMode).catch(() => {});
      }
      if (patch.playback.hdrToneMapping !== undefined) {
        await this.playbackPort.setHdrToneMapping(next.playback.hdrToneMapping).catch(() => {});
      }
      if (patch.playback.eqEnabled !== undefined || patch.playback.eqBands !== undefined) {
        await this.playbackPort
          .setEq(next.playback.eqEnabled, next.playback.eqBands)
          .catch(() => {});
      }
      if (patch.playback.showTaskbarProgress === false) {
        await this.desktopHost.setTaskbarProgress(null).catch(() => {});
      }
      if (patch.playback.enableSystemMediaControls === false) {
        await this.desktopHost
          .syncSystemMediaControls({
            title: '',
            artist: '',
            album: '',
            artworkPath: null,
            durationMs: 0,
            positionMs: 0,
            status: 'stopped',
          })
          .catch(() => {});
      } else if (patch.playback.enableSystemMediaControls === true) {
        await this.syncCurrentMediaSessionToHost();
      }
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  // ==================== 系统字体枚举与后台曲库监控目录（Watch Folders） ====================

  public async listSystemFonts(): Promise<readonly string[]> {
    if (this.systemFonts.length === 0) {
      this.systemFonts = await this.desktopHost.listSystemFonts().catch(() => []);
    }
    return this.systemFonts;
  }

  public async addWatchFolder(rawFolderPath: string): Promise<WatchFolderMutationResultDto> {
    const trimmed = rawFolderPath.trim();
    if (trimmed.length === 0 || !existsSync(trimmed)) {
      return {
        ok: false,
        canceled: false,
        addedTrackCount: 0,
        error: '所选目录不存在或无法访问',
        snapshot: await this.getSnapshot(),
      };
    }

    try {
      if (!statSync(trimmed).isDirectory()) {
        return {
          ok: false,
          canceled: false,
          addedTrackCount: 0,
          error: '请选择文件夹路径而非单个文件',
          snapshot: await this.getSnapshot(),
        };
      }
    } catch {
      return {
        ok: false,
        canceled: false,
        addedTrackCount: 0,
        error: '无法读取目录权限或状态',
        snapshot: await this.getSnapshot(),
      };
    }

    const normalized = normalizeWatchFolderPath(resolve(trimmed));
    const existingList = await this.library.listWatchFolders();
    const matched = existingList.find((item) =>
      process.platform === 'win32'
        ? normalizeWatchFolderPath(item.folderPath).toLowerCase() === normalized.toLowerCase()
        : normalizeWatchFolderPath(item.folderPath) === normalized,
    );

    const record: WatchFolderRecord =
      matched !== undefined
        ? {
            ...matched,
            folderPath: normalized,
            enabled: true,
          }
        : {
            id: randomUUID(),
            folderPath: normalized,
            enabled: true,
            lastScanAt: null,
          };

    await this.library.upsertWatchFolder(record);
    this.attachWatchPath(record.folderPath);

    const scanOutcome = await this.scanSingleWatchFolder(record);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return {
      ok: true,
      canceled: false,
      addedTrackCount: scanOutcome.addedTrackCount,
      error: null,
      snapshot,
    };
  }

  public async toggleWatchFolder(folderId: string, enabled: boolean): Promise<DesktopAppSnapshot> {
    const folders = await this.library.listWatchFolders();
    const target = folders.find((f) => f.id === folderId);
    if (target === undefined) {
      return this.getSnapshot();
    }

    const updated: WatchFolderRecord = {
      ...target,
      enabled,
    };
    await this.library.upsertWatchFolder(updated);

    if (enabled) {
      this.attachWatchPath(updated.folderPath);
      if (existsSync(updated.folderPath)) {
        await this.scanSingleWatchFolder(updated);
      }
    } else {
      this.detachWatchPath(updated.folderPath);
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async removeWatchFolder(folderId: string): Promise<DesktopAppSnapshot> {
    const folders = await this.library.listWatchFolders();
    const target = folders.find((f) => f.id === folderId);
    if (target !== undefined) {
      this.detachWatchPath(target.folderPath);
      await this.library.removeWatchFolder(folderId);
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async rescanWatchFolders(folderId?: string): Promise<WatchFolderMutationResultDto> {
    const folders = await this.library.listWatchFolders();
    const targets =
      folderId !== undefined
        ? folders.filter((f) => f.id === folderId)
        : folders.filter((f) => f.enabled);

    let totalAdded = 0;
    for (const folder of targets) {
      if (!existsSync(folder.folderPath)) {
        continue;
      }
      const res = await this.scanSingleWatchFolder(folder);
      totalAdded += res.addedTrackCount;
    }

    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return {
      ok: true,
      canceled: false,
      addedTrackCount: totalAdded,
      error: null,
      snapshot,
    };
  }

  public async selectTheme(themeId: string): Promise<DesktopAppSnapshot> {
    const resolved = this.themeStorage.resolveTheme(themeId);
    await this.configManager.updateConfig((current) => ({
      ...current,
      general: {
        ...current.general,
        themeId: resolved.id,
      },
    }));
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async importThemeJson(rawJson: string): Promise<ThemeMutationResultDto> {
    const outcome = await this.themeStorage.importThemeFromJson(rawJson);
    if (outcome.ok && outcome.theme !== null) {
      await this.configManager.updateConfig((current) => ({
        ...current,
        general: {
          ...current.general,
          themeId: outcome.theme?.id ?? current.general.themeId,
        },
      }));
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return {
      ok: outcome.ok,
      canceled: false,
      theme: outcome.theme,
      error: outcome.error,
      snapshot,
    };
  }

  public async deleteCustomTheme(themeId: string): Promise<ThemeMutationResultDto> {
    const outcome = await this.themeStorage.deleteCustomTheme(themeId);
    if (outcome.ok && this.configManager.getConfig().general.themeId === themeId) {
      await this.configManager.updateConfig((current) => ({
        ...current,
        general: {
          ...current.general,
          themeId: DEFAULT_CYAN_THEME.id,
        },
      }));
    }
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return {
      ok: outcome.ok,
      canceled: false,
      theme: null,
      error: outcome.error,
      snapshot,
    };
  }

  public serializeThemeForExport(themeId: string): string {
    return this.themeStorage.serializeTheme(themeId);
  }

  public async setShortcutsEnabled(enabled: boolean): Promise<DesktopAppSnapshot> {
    await this.shortcutManager.setEnabled(enabled);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async startShortcutRecording(action: ShortcutAction): Promise<DesktopAppSnapshot> {
    this.shortcutManager.startRecording(action);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async cancelShortcutRecording(): Promise<DesktopAppSnapshot> {
    this.shortcutManager.cancelRecording();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async recordShortcutKey(event: KeyboardInputEvent): Promise<ShortcutDispatchResponseDto> {
    const result = await this.shortcutManager.handleKeyDown(event);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return { result, snapshot };
  }

  public async clearShortcutBinding(action: ShortcutAction): Promise<DesktopAppSnapshot> {
    await this.shortcutManager.clearBinding(action);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async resetShortcutsToDefaults(): Promise<DesktopAppSnapshot> {
    await this.shortcutManager.resetToDefaults();
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public async toggleFullscreen(): Promise<DesktopAppSnapshot> {
    const next = !this.isFullscreen;
    this.isFullscreen = next;
    await this.desktopHost.setFullscreen(next);
    const snapshot = await this.getSnapshot();
    this.onSnapshotChanged(snapshot);
    return snapshot;
  }

  public setFullscreenState(fullscreen: boolean): void {
    if (this.isFullscreen !== fullscreen) {
      this.isFullscreen = fullscreen;
      this.scheduleBroadcast();
    }
  }

  public async quitApp(): Promise<void> {
    await this.configManager.flush().catch(() => {});
    await this.desktopHost.quitApp();
  }

  public setVideoViewport(width: number, height: number): void {
    this.libmpvAdapter?.setVideoViewport(width, height);
    this.pushSingleVideoFrameIfReady();
  }

  public handleWebMediaEvent(event: WebMediaRendererEvent): void {
    this.webMediaFallback?.handleRendererEvent(event);
  }

  public async handleWindowBlur(): Promise<void> {
    this.shortcutManager.handleRecordingBlur();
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
    if (this.watchFlushTimer !== null) {
      clearTimeout(this.watchFlushTimer);
      this.watchFlushTimer = null;
    }
    this.pendingWatchUpsertPaths.clear();
    this.pendingWatchRemovedPaths.clear();
    try {
      this.folderWatcher?.stop();
    } catch {
      // 忽略关闭阶段 watcher 释放异常
    }
    this.folderWatcher = null;
    this.unsubscribePlaybackStore?.();
    this.unsubscribePlaybackPort?.();
    this.unsubscribeShortcutStore?.();
    this.playbackController.dispose();
    this.libmpvAdapter?.destroy();
    this.library.close();
  }

  private async initializeFolderWatcher(): Promise<void> {
    if (this.disableFolderWatcher) {
      return;
    }
    const nativeBinding = loadNativeBinding();
    if (nativeBinding === null) {
      return;
    }
    try {
      this.folderWatcher = new nativeBinding.NativeFolderWatcher((err, event) => {
        if (err !== null || this.disposed) {
          return;
        }
        this.enqueueWatchEvent(event);
      });
    } catch {
      this.folderWatcher = null;
      return;
    }

    const folders = await this.library.listWatchFolders();
    for (const folder of folders) {
      if (folder.enabled && existsSync(folder.folderPath)) {
        this.attachWatchPath(folder.folderPath);
      }
    }
  }

  private attachWatchPath(folderPath: string): void {
    if (this.folderWatcher === null || !existsSync(folderPath)) {
      return;
    }
    try {
      this.folderWatcher.watchFolder(folderPath);
    } catch {
      // 无权限或网络盘断开时静默跳过，不阻断主流程
    }
  }

  private detachWatchPath(folderPath: string): void {
    if (this.folderWatcher === null) {
      return;
    }
    try {
      this.folderWatcher.unwatchFolder(folderPath);
    } catch {
      // 忽略取消监听未注册目录的报错
    }
  }

  private enqueueWatchEvent(event: NativeMediaWatchEvent): void {
    if (this.disposed || event.paths.length === 0) {
      return;
    }
    for (const rawPath of event.paths) {
      const normalized = normalizeWatchFolderPath(rawPath);
      if (event.kind === 'removed') {
        this.pendingWatchRemovedPaths.add(normalized);
        this.pendingWatchUpsertPaths.delete(normalized);
      } else {
        this.pendingWatchUpsertPaths.add(normalized);
        if (event.kind === 'renamed') {
          this.pendingWatchRemovedPaths.add(normalized);
        }
      }
    }

    if (this.watchFlushTimer !== null) {
      clearTimeout(this.watchFlushTimer);
    }
    this.watchFlushTimer = setTimeout(() => {
      this.watchFlushTimer = null;
      void this.flushPendingWatchEvents();
    }, this.watchDebounceMs);
  }

  private async flushPendingWatchEvents(): Promise<void> {
    if (this.disposed || this.watchFlushInProgress) {
      return;
    }
    this.watchFlushInProgress = true;
    try {
      const upsertBatch = [...this.pendingWatchUpsertPaths];
      const removedBatch = [...this.pendingWatchRemovedPaths];
      this.pendingWatchUpsertPaths.clear();
      this.pendingWatchRemovedPaths.clear();

      const existingMediaPaths: string[] = [];
      const existingLyricsPaths: string[] = [];
      const missingPaths = new Set<string>();

      for (const candidate of upsertBatch) {
        if (!existsSync(candidate)) {
          missingPaths.add(candidate);
          continue;
        }
        const ext = extname(candidate).toLowerCase();
        if (ext === '.lrc' || ext === '.ttml') {
          existingLyricsPaths.push(candidate);
        } else {
          existingMediaPaths.push(candidate);
        }
      }
      for (const candidate of removedBatch) {
        if (!existsSync(candidate)) {
          missingPaths.add(candidate);
        }
      }

      let changed = false;

      if (existingMediaPaths.length > 0) {
        const scanned = await this.metadata.scanPaths(existingMediaPaths);
        if (scanned.length > 0) {
          const insertPosition = this.configManager.getConfig().list.insertPosition;
          await this.playlistService.importTracks(scanned, {
            targetPlaylistId: SYSTEM_ALL_PLAYLIST_ID,
            insertPosition,
          });
          changed = true;
        }
      }

      if (missingPaths.size > 0) {
        const marked = await this.markPathsAsMissing([...missingPaths]);
        if (marked > 0) {
          changed = true;
        }
      }

      if (existingLyricsPaths.length > 0) {
        const currentTrack = this.playbackController.getState().currentTrack;
        if (currentTrack !== null && existsSync(currentTrack.filePath)) {
          const refreshedLyrics = await this.metadata
            .readLyrics(currentTrack.filePath)
            .catch(() => null);
          if (refreshedLyrics !== null) {
            await this.playbackController.syncUpdatedTrack(currentTrack, refreshedLyrics);
            changed = true;
          }
        }
      }

      if (changed) {
        const touchedPaths = [...existingMediaPaths, ...missingPaths];
        const folders = await this.library.listWatchFolders();
        const now = this.clock.now();
        for (const folder of folders) {
          if (
            folder.enabled &&
            touchedPaths.some((p) => isPathInsideFolder(p, folder.folderPath))
          ) {
            await this.library.upsertWatchFolder({ ...folder, lastScanAt: now });
          }
        }
        this.navigationMachine.clearAlbumCoverCache();
        await this.refreshCurrentNavigationTracks();
        this.scheduleBroadcast();
      }
    } catch {
      // 后台增量扫描遇到文件写入锁或瞬态权限错误时不崩溃主进程
    } finally {
      this.watchFlushInProgress = false;
      if (
        !this.disposed &&
        (this.pendingWatchUpsertPaths.size > 0 || this.pendingWatchRemovedPaths.size > 0) &&
        this.watchFlushTimer === null
      ) {
        this.watchFlushTimer = setTimeout(() => {
          this.watchFlushTimer = null;
          void this.flushPendingWatchEvents();
        }, this.watchDebounceMs);
      }
    }
  }

  private async scanSingleWatchFolder(
    folder: WatchFolderRecord,
  ): Promise<{ readonly addedTrackCount: number }> {
    const scanned = await this.metadata.scanPaths([folder.folderPath]);
    const insertPosition = this.configManager.getConfig().list.insertPosition;
    const imported = await this.playlistService.importTracks(scanned, {
      targetPlaylistId: SYSTEM_ALL_PLAYLIST_ID,
      insertPosition,
    });

    // 同步检测该监控目录下原有曲目是否已被外部移动/删除，标记 isMissing 状态
    const allTracks = await this.library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID);
    const updatedMissing: TrackRecord[] = [];
    for (const track of allTracks) {
      if (!isPathInsideFolder(track.filePath, folder.folderPath)) {
        continue;
      }
      const stillExists = existsSync(track.filePath);
      if (track.isMissing === stillExists) {
        updatedMissing.push({
          ...track,
          isMissing: !stillExists,
        });
      }
    }
    if (updatedMissing.length > 0) {
      await this.library.upsertTracks(updatedMissing);
    }

    await this.library.upsertWatchFolder({
      ...folder,
      lastScanAt: this.clock.now(),
    });
    this.navigationMachine.clearAlbumCoverCache();
    await this.refreshCurrentNavigationTracks();

    return { addedTrackCount: imported.addedToAllCount };
  }

  private async markPathsAsMissing(missingPaths: readonly string[]): Promise<number> {
    const allTracks = await this.library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID);
    const caseInsensitive = process.platform === 'win32';
    const missingNorms = new Set(
      missingPaths.map((p) =>
        caseInsensitive ? normalizeWatchFolderPath(p).toLowerCase() : normalizeWatchFolderPath(p),
      ),
    );

    const toUpdate: TrackRecord[] = [];
    for (const track of allTracks) {
      const trackNorm = caseInsensitive
        ? normalizeWatchFolderPath(track.filePath).toLowerCase()
        : normalizeWatchFolderPath(track.filePath);
      if (!track.isMissing && missingNorms.has(trackNorm)) {
        toUpdate.push({
          ...track,
          isMissing: true,
        });
      }
    }
    if (toUpdate.length > 0) {
      await this.library.upsertTracks(toUpdate);
    }
    return toUpdate.length;
  }

  private async syncCurrentMediaSessionToHost(): Promise<void> {
    if (!this.configManager.getConfig().playback.enableSystemMediaControls) {
      return;
    }
    const state = this.playbackController.getState();
    const track = state.currentTrack;
    if (track === null) {
      return;
    }
    const status =
      state.status === 'playing' ? 'playing' : state.status === 'paused' ? 'paused' : 'stopped';
    await this.desktopHost
      .syncSystemMediaControls({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artworkPath: track.artworkHash,
        durationMs: state.durationMs,
        positionMs: state.positionMs,
        status,
      })
      .catch(() => {});
  }

  private async refreshCurrentNavigationTracks(): Promise<void> {
    const nav = this.navigationMachine.getState();
    if (this.activeSection === 'playlists') {
      const tracks = await this.library.listPlaylistTracks(this.activePlaylistId);
      if (nav.activePlaylistId === this.activePlaylistId) {
        this.navigationMachine.syncActivePlaylistTracks(this.activePlaylistId, tracks);
      } else {
        await this.navigationMachine.selectPlaylist(this.activePlaylistId, async () => tracks);
      }
      return;
    }
    if (this.activeSection === 'albums' && nav.activeAlbumName !== null) {
      const tracks = await this.resolveSourceTracks({
        kind: 'album',
        albumName: nav.activeAlbumName,
      });
      this.navigationMachine.syncActiveAlbumTracks(nav.activeAlbumName, tracks);
      return;
    }
    if (this.activeSection === 'artists' && nav.activeArtistName !== null) {
      const tracks = await this.resolveSourceTracks({
        kind: 'artist',
        artistName: nav.activeArtistName,
      });
      this.navigationMachine.syncActiveArtistTracks(nav.activeArtistName, tracks);
    }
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
      return allTracks.filter(
        (track) => (track.album.trim() || UNKNOWN_ALBUM_NAME) === source.albumName,
      );
    }
    return allTracks.filter(
      (track) => (track.artist.trim() || UNKNOWN_ARTIST_NAME) === source.artistName,
    );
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
