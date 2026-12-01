import type {
  LyricsDocument,
  MediaFilterMode,
  PlaybackSource,
  PlayMode,
  TrackRecord,
} from '@yg-music/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ClockPort,
  DesktopHostPort,
  MediaPlaybackPort,
  PlaybackEvent,
  PlaybackStatus,
  TimerHandle,
} from '../ports/index.ts';
import type { ConfigManager } from '../services/config-manager.ts';
import { AsyncEpochGuard } from './async-epoch-guard.ts';

export const FILTER_TOAST_DURATION_MS = 2_000;
export const CONFIG_BOOT_TIMEOUT_MS = 2_000;

const PLAY_MODE_CYCLE: readonly PlayMode[] = ['list-loop', 'single-loop', 'shuffle', 'sequential'];

type PlaybackChannel = 'track-load' | 'lyrics' | 'startup-recovery';

export type StartupRecoveryStatus =
  | 'idle'
  | 'recovering'
  | 'restored'
  | 'yielded-to-user'
  | 'empty';

export interface FilterToastState {
  readonly message: string;
  readonly token: number;
}

export interface PlaybackControllerState {
  readonly baseQueue: readonly TrackRecord[];
  readonly filteredQueue: readonly TrackRecord[];
  readonly playbackSource: PlaybackSource | null;
  readonly currentTrack: TrackRecord | null;
  readonly currentLyrics: LyricsDocument | null;
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly lastNonZeroVolume: number;
  readonly playMode: PlayMode;
  readonly mediaFilter: MediaFilterMode;
  readonly filterToast: FilterToastState | null;
  readonly seekPreviewMs: number | null;
  readonly volumeDragging: boolean;
  readonly startupRecoveryStatus: StartupRecoveryStatus;
}

export interface PlaybackControllerDependencies {
  readonly playback: MediaPlaybackPort;
  readonly configManager: ConfigManager;
  readonly clock: ClockPort;
  readonly desktopHost?: DesktopHostPort;
  readonly random?: () => number;
  readonly loadLyrics?: (track: TrackRecord) => Promise<LyricsDocument>;
}

export type MediaFilterSwitchResult =
  | {
      readonly changed: true;
      readonly rejected: false;
      readonly autoSwitchedTrackId: string | null;
    }
  | { readonly changed: false; readonly rejected: false }
  | { readonly changed: false; readonly rejected: true; readonly message: string };

export function filterQueueByMediaType(
  tracks: readonly TrackRecord[],
  filter: MediaFilterMode,
): readonly TrackRecord[] {
  if (filter === 'all') {
    return tracks;
  }
  return tracks.filter((track) => track.mediaType === filter);
}

export function getNextPlayMode(current: PlayMode): PlayMode {
  const index = PLAY_MODE_CYCLE.indexOf(current);
  const nextIndex = index < 0 ? 0 : (index + 1) % PLAY_MODE_CYCLE.length;
  return PLAY_MODE_CYCLE[nextIndex] ?? 'list-loop';
}

function clampVolume(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * 音视频播放与队列无界面核心控制器：
 * - 四种播放模式（列表循环 / 单曲循环 / 随机播放含历史栈 / 顺序播放）
 * - 实时媒体筛选（音乐 / 音·视 / 视频），无对应类型拒绝切换并弹 2 秒提示，切换自动衔接
 * - 启动断点容错恢复 + 用户抢先点歌自动让步
 * - 快速连续切歌与歌词加载的 Epoch 异步防串台
 * - 预览式进度拖拽与音量滑块失焦防粘连、播放错误保护与任务栏整数百分比节流同步
 */
export class PlaybackController {
  public readonly store: StoreApi<PlaybackControllerState>;

  private readonly playback: MediaPlaybackPort;
  private readonly configManager: ConfigManager;
  private readonly clock: ClockPort;
  private readonly desktopHost: DesktopHostPort | undefined;
  private readonly random: () => number;
  private readonly loadLyricsFn: ((track: TrackRecord) => Promise<LyricsDocument>) | undefined;

  private readonly epochGuard = new AsyncEpochGuard<PlaybackChannel>();
  private readonly unsubscribePlayback: () => void;

  private toastTimer: TimerHandle | null = null;
  private toastToken = 0;
  private manualPlayCount = 0;
  private consecutiveErrorCount = 0;
  private lastTaskbarPercent: number | null = null;
  private readonly shuffleHistory: string[] = [];

  public constructor(deps: PlaybackControllerDependencies) {
    this.playback = deps.playback;
    this.configManager = deps.configManager;
    this.clock = deps.clock;
    this.desktopHost = deps.desktopHost;
    this.random = deps.random ?? Math.random;
    this.loadLyricsFn = deps.loadLyrics;

    const initialCheckpoint = this.configManager.getConfig().checkpoint;
    const initialVolume = clampVolume(initialCheckpoint.volume);

    this.store = createStore<PlaybackControllerState>(() => ({
      baseQueue: [],
      filteredQueue: [],
      playbackSource: initialCheckpoint.playbackSource,
      currentTrack: null,
      currentLyrics: null,
      status: 'idle',
      positionMs: 0,
      durationMs: 0,
      volume: initialVolume,
      muted: initialCheckpoint.muted,
      lastNonZeroVolume: initialVolume > 0 ? initialVolume : 80,
      playMode: initialCheckpoint.playMode,
      mediaFilter: initialCheckpoint.mediaFilter,
      filterToast: null,
      seekPreviewMs: null,
      volumeDragging: false,
      startupRecoveryStatus: 'idle',
    }));

    this.unsubscribePlayback = this.playback.subscribe((event) => {
      void this.handlePlaybackEvent(event);
    });
  }

  public getState(): PlaybackControllerState {
    return this.store.getState();
  }

  // ==================== 播放触发与队列入口 ====================

  /**
   * 播放全部：载入歌单全部曲目、绑定来源、重置筛选为音/视、切换列表循环并播首曲。
   */
  public async playAll(tracks: readonly TrackRecord[], source: PlaybackSource): Promise<void> {
    this.markManualUserAction();
    this.shuffleHistory.length = 0;
    this.consecutiveErrorCount = 0;

    this.store.setState({
      baseQueue: tracks,
      filteredQueue: tracks,
      playbackSource: source,
      mediaFilter: 'all',
      playMode: 'list-loop',
    });

    const firstTrack = tracks[0];
    if (firstTrack === undefined) {
      await this.stop();
      return;
    }

    await this.loadTrackInternal(firstTrack, {
      startPositionMs: 0,
      autoPlay: true,
      immediateCheckpoint: true,
    });
  }

  /**
   * 双击单曲播放：载入当前列表显示曲目集、绑定来源、重置筛选为音/视并立即播放目标曲目。
   */
  public async playTrackFromList(
    tracks: readonly TrackRecord[],
    trackId: string,
    source: PlaybackSource,
  ): Promise<boolean> {
    const target = tracks.find((track) => track.id === trackId);
    if (target === undefined) {
      return false;
    }

    this.markManualUserAction();
    this.shuffleHistory.length = 0;
    this.consecutiveErrorCount = 0;

    this.store.setState({
      baseQueue: tracks,
      filteredQueue: tracks,
      playbackSource: source,
      mediaFilter: 'all',
    });

    await this.loadTrackInternal(target, {
      startPositionMs: 0,
      autoPlay: true,
      immediateCheckpoint: true,
    });
    return true;
  }

  /**
   * 队列内直接切换曲目（尊重当前筛选队列）。
   */
  public async selectTrackInQueue(trackId: string): Promise<boolean> {
    const state = this.store.getState();
    const target = state.filteredQueue.find((track) => track.id === trackId);
    if (target === undefined) {
      return false;
    }

    this.markManualUserAction();
    this.consecutiveErrorCount = 0;
    if (
      state.playMode === 'shuffle' &&
      state.currentTrack !== null &&
      state.currentTrack.id !== trackId
    ) {
      this.shuffleHistory.push(state.currentTrack.id);
    }

    await this.loadTrackInternal(target, {
      startPositionMs: 0,
      autoPlay: true,
      immediateCheckpoint: true,
    });
    return true;
  }

  // ==================== 启动断点容错恢复与用户抢先让步 ====================

  /**
   * 启动智能容错恢复：
   * 1. 恢复音量、静音、播放模式与筛选模式；
   * 2. 按索引 -> ID 查找 -> 顺延下一首 -> 回退上一首定位曲目；
   * 3. 恢复期间一旦用户主动点歌，立即终止让步，绝不覆盖用户选择；
   * 4. 仅在开启“记住播放进度”且精确命中原曲目时还原进度；仅在开启“启动自动播放”时自动开播。
   */
  public async restoreFromCheckpoint(
    resolveSourceTracks: (source: PlaybackSource) => Promise<readonly TrackRecord[]>,
  ): Promise<StartupRecoveryStatus> {
    if (this.manualPlayCount > 0) {
      this.store.setState({ startupRecoveryStatus: 'yielded-to-user' });
      return 'yielded-to-user';
    }

    const recoveryToken = this.epochGuard.begin('startup-recovery');
    const baselineManualCount = this.manualPlayCount;
    const config = this.configManager.getConfig();
    const checkpoint = config.checkpoint;

    const restoredVolume = clampVolume(checkpoint.volume);
    this.store.setState({
      startupRecoveryStatus: 'recovering',
      volume: restoredVolume,
      muted: checkpoint.muted,
      lastNonZeroVolume: restoredVolume > 0 ? restoredVolume : 80,
      playMode: checkpoint.playMode,
      mediaFilter: checkpoint.mediaFilter,
      playbackSource: checkpoint.playbackSource,
    });

    await this.playback.setVolume(restoredVolume);
    await this.playback.setMuted(checkpoint.muted);

    if (this.isStartupRecoveryPreempted(recoveryToken, baselineManualCount)) {
      return 'yielded-to-user';
    }

    const sourceTracks = await resolveSourceTracks(checkpoint.playbackSource);
    if (this.isStartupRecoveryPreempted(recoveryToken, baselineManualCount)) {
      return 'yielded-to-user';
    }

    if (sourceTracks.length === 0) {
      this.store.setState({
        baseQueue: [],
        filteredQueue: [],
        currentTrack: null,
        status: 'idle',
        startupRecoveryStatus: 'empty',
      });
      return 'empty';
    }

    let effectiveFilter: MediaFilterMode = checkpoint.mediaFilter;
    let filtered = filterQueueByMediaType(sourceTracks, effectiveFilter);
    if (filtered.length === 0) {
      effectiveFilter = 'all';
      filtered = sourceTracks;
    }

    const located = this.locateCheckpointTrack(
      sourceTracks,
      filtered,
      checkpoint.currentTrackId,
      checkpoint.sourceIndex,
    );

    if (located === null) {
      this.store.setState({
        baseQueue: sourceTracks,
        filteredQueue: filtered,
        mediaFilter: effectiveFilter,
        currentTrack: null,
        status: 'idle',
        startupRecoveryStatus: 'empty',
      });
      return 'empty';
    }

    const startPositionMs =
      config.playback.rememberPlaybackProgress && located.exactMatch
        ? Math.max(0, Math.min(checkpoint.positionMs, located.track.durationMs))
        : 0;

    this.store.setState({
      baseQueue: sourceTracks,
      filteredQueue: filtered,
      mediaFilter: effectiveFilter,
      playbackSource: checkpoint.playbackSource,
    });

    const loaded = await this.loadTrackInternal(located.track, {
      startPositionMs,
      autoPlay: config.playback.autoPlayOnStartup,
      immediateCheckpoint: false,
      recoveryGuard: { token: recoveryToken, baselineManualCount },
    });

    if (!loaded || this.isStartupRecoveryPreempted(recoveryToken, baselineManualCount)) {
      return 'yielded-to-user';
    }

    this.store.setState({ startupRecoveryStatus: 'restored' });
    return 'restored';
  }

  // ==================== 播放模式与音/视实时筛选联动 ====================

  public async cyclePlayMode(): Promise<PlayMode> {
    const nextMode = getNextPlayMode(this.store.getState().playMode);
    await this.setPlayMode(nextMode);
    return nextMode;
  }

  public async setPlayMode(mode: PlayMode): Promise<void> {
    if (mode !== 'shuffle') {
      this.shuffleHistory.length = 0;
    }
    this.store.setState({ playMode: mode });
    await this.configManager.updateCheckpoint({ playMode: mode }, { immediate: true });
  }

  /**
   * 实时切换音/视筛选：
   * - 无对应媒体类型时拒绝切换，原状态不变并弹出 2 秒提示；
   * - 切换成功且当前曲目不符合新筛选类型时，自动跳播筛选结果首曲。
   */
  public async setMediaFilter(mode: MediaFilterMode): Promise<MediaFilterSwitchResult> {
    const state = this.store.getState();
    if (mode === state.mediaFilter) {
      return { changed: false, rejected: false };
    }

    const nextFiltered = filterQueueByMediaType(state.baseQueue, mode);
    if (mode !== 'all' && nextFiltered.length === 0) {
      const message = mode === 'audio' ? '歌单中没有音乐哦~' : '歌单中没有视频哦~';
      this.showFilterToast(message);
      return { changed: false, rejected: true, message };
    }

    this.shuffleHistory.length = 0;
    this.store.setState({
      mediaFilter: mode,
      filteredQueue: nextFiltered,
    });

    await this.configManager.updateCheckpoint({ mediaFilter: mode }, { immediate: true });

    const currentTrack = this.store.getState().currentTrack;
    const currentStillMatches =
      currentTrack !== null && nextFiltered.some((track) => track.id === currentTrack.id);

    if (currentTrack !== null && !currentStillMatches) {
      const firstMatch = nextFiltered[0];
      if (firstMatch !== undefined) {
        this.markManualUserAction();
        await this.loadTrackInternal(firstMatch, {
          startPositionMs: 0,
          autoPlay: true,
          immediateCheckpoint: true,
        });
        return { changed: true, rejected: false, autoSwitchedTrackId: firstMatch.id };
      }
    }

    return { changed: true, rejected: false, autoSwitchedTrackId: null };
  }

  // ==================== 基础播控 / 上下曲 / 音量与预览式拖拽 ====================

  public async togglePlayPause(): Promise<void> {
    const state = this.store.getState();
    if (state.currentTrack === null) {
      if (state.status !== 'stopped' && state.status !== 'idle') {
        this.store.setState({ status: 'stopped' });
      }
      return;
    }

    if (state.status === 'playing') {
      await this.pause();
    } else {
      await this.play();
    }
  }

  public async play(): Promise<void> {
    const state = this.store.getState();
    if (state.currentTrack === null) {
      return;
    }
    await this.playback.play();
    this.store.setState({ status: 'playing' });
    await this.syncMediaControls();
  }

  public async pause(): Promise<void> {
    const state = this.store.getState();
    if (state.currentTrack === null) {
      return;
    }
    await this.playback.pause();
    this.store.setState({ status: 'paused' });
    await this.configManager.updateCheckpoint(
      { positionMs: this.store.getState().positionMs },
      { immediate: true },
    );
    await this.syncMediaControls();
  }

  public async stop(): Promise<void> {
    this.epochGuard.invalidate('track-load');
    this.epochGuard.invalidate('lyrics');
    await this.playback.stop();
    this.store.setState({
      status: 'stopped',
      positionMs: 0,
      seekPreviewMs: null,
    });
    await this.resetTaskbarProgress();
    await this.syncMediaControls();
  }

  public async next(options?: { readonly fromTrackEnded?: boolean }): Promise<TrackRecord | null> {
    const state = this.store.getState();
    const queue = state.filteredQueue;
    if (queue.length === 0) {
      await this.stop();
      return null;
    }

    const fromEnded = options?.fromTrackEnded === true;
    const currentIndex =
      state.currentTrack === null
        ? -1
        : queue.findIndex((track) => track.id === state.currentTrack?.id);

    if (fromEnded && state.playMode === 'single-loop' && state.currentTrack !== null) {
      await this.loadTrackInternal(state.currentTrack, {
        startPositionMs: 0,
        autoPlay: true,
        immediateCheckpoint: true,
      });
      return state.currentTrack;
    }

    let nextTrack: TrackRecord | undefined;

    if (state.playMode === 'shuffle') {
      if (state.currentTrack !== null) {
        this.shuffleHistory.push(state.currentTrack.id);
      }
      nextTrack = this.pickRandomTrack(queue, currentIndex);
    } else if (state.playMode === 'sequential') {
      const nextIndex = currentIndex + 1;
      if (nextIndex >= queue.length) {
        await this.stop();
        return null;
      }
      nextTrack = queue[nextIndex];
    } else {
      // list-loop 及 single-loop 手动切下一首
      const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % queue.length;
      nextTrack = queue[nextIndex];
    }

    if (nextTrack === undefined) {
      await this.stop();
      return null;
    }

    if (!fromEnded) {
      this.markManualUserAction();
      this.consecutiveErrorCount = 0;
    }

    await this.loadTrackInternal(nextTrack, {
      startPositionMs: 0,
      autoPlay: true,
      immediateCheckpoint: true,
    });
    return nextTrack;
  }

  public async previous(): Promise<TrackRecord | null> {
    const state = this.store.getState();
    const queue = state.filteredQueue;
    if (queue.length === 0) {
      return null;
    }

    const currentIndex =
      state.currentTrack === null
        ? 0
        : queue.findIndex((track) => track.id === state.currentTrack?.id);

    let prevTrack: TrackRecord | undefined;

    if (state.playMode === 'shuffle') {
      while (this.shuffleHistory.length > 0) {
        const historyId = this.shuffleHistory.pop();
        if (historyId === undefined) {
          break;
        }
        const matched = queue.find((track) => track.id === historyId);
        if (matched !== undefined) {
          prevTrack = matched;
          break;
        }
      }
      if (prevTrack === undefined) {
        const fallbackIndex = (currentIndex - 1 + queue.length) % queue.length;
        prevTrack = queue[fallbackIndex];
      }
    } else if (state.playMode === 'sequential') {
      if (currentIndex <= 0) {
        prevTrack = queue[0];
      } else {
        prevTrack = queue[currentIndex - 1];
      }
    } else {
      const prevIndex = (currentIndex - 1 + queue.length) % queue.length;
      prevTrack = queue[prevIndex];
    }

    if (prevTrack === undefined) {
      return null;
    }

    this.markManualUserAction();
    this.consecutiveErrorCount = 0;

    await this.loadTrackInternal(prevTrack, {
      startPositionMs: 0,
      autoPlay: true,
      immediateCheckpoint: true,
    });
    return prevTrack;
  }

  public async seekByDelta(deltaMs: number): Promise<void> {
    const state = this.store.getState();
    if (state.currentTrack === null) {
      return;
    }
    const maxDuration = state.durationMs > 0 ? state.durationMs : state.currentTrack.durationMs;
    const targetMs = Math.max(0, Math.min(maxDuration, state.positionMs + deltaMs));
    await this.commitSeek(targetMs);
  }

  public startSeekPreview(previewMs: number): void {
    const state = this.store.getState();
    if (state.currentTrack === null) {
      return;
    }
    const maxDuration = state.durationMs > 0 ? state.durationMs : state.currentTrack.durationMs;
    this.store.setState({ seekPreviewMs: Math.max(0, Math.min(maxDuration, previewMs)) });
  }

  public updateSeekPreview(previewMs: number): void {
    if (this.store.getState().seekPreviewMs === null) {
      return;
    }
    this.startSeekPreview(previewMs);
  }

  public async commitSeekPreview(): Promise<void> {
    const previewMs = this.store.getState().seekPreviewMs;
    if (previewMs === null) {
      return;
    }
    this.store.setState({ seekPreviewMs: null });
    await this.commitSeek(previewMs);
  }

  public async setVolume(
    rawVolume: number,
    options?: { readonly immediate?: boolean },
  ): Promise<void> {
    const nextVolume = clampVolume(rawVolume);
    const prev = this.store.getState();
    const nextMuted = nextVolume > 0 ? false : prev.muted;
    const nextLastNonZero = nextVolume > 0 ? nextVolume : prev.lastNonZeroVolume;

    this.store.setState({
      volume: nextVolume,
      muted: nextMuted,
      lastNonZeroVolume: nextLastNonZero,
    });

    await this.playback.setVolume(nextVolume);
    await this.playback.setMuted(nextMuted);
    await this.configManager.updateCheckpoint(
      { volume: nextVolume, muted: nextMuted },
      { immediate: options?.immediate ?? false },
    );
  }

  public async adjustVolumeBy(delta: number): Promise<void> {
    const current = this.store.getState().volume;
    await this.setVolume(current + delta, { immediate: false });
  }

  public async toggleMute(): Promise<void> {
    const prev = this.store.getState();
    if (prev.muted || prev.volume === 0) {
      const restored = prev.lastNonZeroVolume > 0 ? prev.lastNonZeroVolume : 80;
      this.store.setState({ muted: false, volume: restored });
      await this.playback.setMuted(false);
      await this.playback.setVolume(restored);
      await this.configManager.updateCheckpoint(
        { muted: false, volume: restored },
        { immediate: true },
      );
      return;
    }

    this.store.setState({
      muted: true,
      lastNonZeroVolume: prev.volume,
    });
    await this.playback.setMuted(true);
    await this.configManager.updateCheckpoint({ muted: true }, { immediate: true });
  }

  public startVolumeDrag(): void {
    this.store.setState({ volumeDragging: true });
  }

  public endVolumeDrag(): void {
    if (this.store.getState().volumeDragging) {
      this.store.setState({ volumeDragging: false });
    }
  }

  /**
   * 窗口失焦时安全结束进度条/音量条拖拽，防止滑块粘连。
   */
  public async handleWindowBlur(): Promise<void> {
    this.endVolumeDrag();
    if (this.store.getState().seekPreviewMs !== null) {
      await this.commitSeekPreview();
    }
  }

  /**
   * 当曲目经过元数据编辑后，原地同步当前播放队列与当前播放曲目元数据及歌词。
   */
  public async syncUpdatedTrack(
    updatedTrack: TrackRecord,
    updatedLyrics?: LyricsDocument | null,
  ): Promise<void> {
    const state = this.store.getState();
    const mapTrack = (track: TrackRecord): TrackRecord =>
      track.id === updatedTrack.id ? updatedTrack : track;

    const baseQueue = state.baseQueue.map(mapTrack);
    const filteredQueue = state.filteredQueue.map(mapTrack);
    const isCurrent = state.currentTrack?.id === updatedTrack.id;

    this.store.setState({
      baseQueue,
      filteredQueue,
      ...(isCurrent ? { currentTrack: updatedTrack } : {}),
      ...(isCurrent && updatedLyrics !== undefined ? { currentLyrics: updatedLyrics } : {}),
    });

    if (isCurrent) {
      await this.syncMediaControls();
    }
  }

  /**
   * 当曲目从曲库或当前来源歌单移除时，同步清理播放队列；若当前曲目被删则安全停止。
   */
  public async syncRemovedTracks(
    removedTrackIds: readonly string[],
    scope: 'all-playlists' | { readonly playlistId: string },
  ): Promise<void> {
    if (removedTrackIds.length === 0) {
      return;
    }
    const state = this.store.getState();
    const affectsSource =
      scope === 'all-playlists' ||
      (state.playbackSource?.kind === 'playlist' &&
        state.playbackSource.playlistId === scope.playlistId);

    if (!affectsSource) {
      return;
    }

    const removedSet = new Set(removedTrackIds);
    const baseQueue = state.baseQueue.filter((track) => !removedSet.has(track.id));
    const filteredQueue = state.filteredQueue.filter((track) => !removedSet.has(track.id));
    const currentWasRemoved = state.currentTrack !== null && removedSet.has(state.currentTrack.id);

    this.store.setState({
      baseQueue,
      filteredQueue,
    });

    if (currentWasRemoved) {
      await this.stop();
      this.store.setState({
        currentTrack: null,
        currentLyrics: null,
        durationMs: 0,
      });
    }
  }

  public dispose(): void {
    this.unsubscribePlayback();
    this.clearToastTimer();
    this.epochGuard.invalidate('track-load');
    this.epochGuard.invalidate('lyrics');
    this.epochGuard.invalidate('startup-recovery');
  }

  // ==================== 内部实现 ====================

  private markManualUserAction(): void {
    this.manualPlayCount += 1;
    if (this.store.getState().startupRecoveryStatus === 'recovering') {
      this.epochGuard.invalidate('startup-recovery');
      this.store.setState({ startupRecoveryStatus: 'yielded-to-user' });
    }
  }

  private isStartupRecoveryPreempted(
    token: { readonly channel: PlaybackChannel; readonly epoch: number },
    baselineManualCount: number,
  ): boolean {
    if (this.manualPlayCount !== baselineManualCount || !this.epochGuard.isCurrent(token)) {
      if (this.store.getState().startupRecoveryStatus === 'recovering') {
        this.store.setState({ startupRecoveryStatus: 'yielded-to-user' });
      }
      return true;
    }
    return false;
  }

  private locateCheckpointTrack(
    sourceTracks: readonly TrackRecord[],
    filteredTracks: readonly TrackRecord[],
    savedTrackId: string | null,
    savedIndex: number,
  ): { readonly track: TrackRecord; readonly exactMatch: boolean } | null {
    const filteredSet = new Set(filteredTracks.map((t) => t.id));
    const clampIndex = Math.max(0, savedIndex);

    if (savedTrackId !== null) {
      const atSavedIndex = sourceTracks[clampIndex];
      if (
        atSavedIndex !== undefined &&
        atSavedIndex.id === savedTrackId &&
        filteredSet.has(atSavedIndex.id)
      ) {
        return { track: atSavedIndex, exactMatch: true };
      }

      const foundById = sourceTracks.find((t) => t.id === savedTrackId);
      if (foundById !== undefined && filteredSet.has(foundById.id)) {
        return { track: foundById, exactMatch: true };
      }
    }

    // 原曲目已移除：依次尝试原位置的下一首或上一首
    const nextCandidate = sourceTracks[clampIndex];
    if (nextCandidate !== undefined && filteredSet.has(nextCandidate.id)) {
      return { track: nextCandidate, exactMatch: false };
    }

    const prevCandidate = clampIndex > 0 ? sourceTracks[clampIndex - 1] : undefined;
    if (prevCandidate !== undefined && filteredSet.has(prevCandidate.id)) {
      return { track: prevCandidate, exactMatch: false };
    }

    const tailCandidate = sourceTracks[sourceTracks.length - 1];
    if (tailCandidate !== undefined && filteredSet.has(tailCandidate.id)) {
      return { track: tailCandidate, exactMatch: false };
    }

    const firstFiltered = filteredTracks[0];
    return firstFiltered !== undefined ? { track: firstFiltered, exactMatch: false } : null;
  }

  private async loadTrackInternal(
    track: TrackRecord,
    options: {
      readonly startPositionMs: number;
      readonly autoPlay: boolean;
      readonly immediateCheckpoint: boolean;
      readonly recoveryGuard?: {
        readonly token: { readonly channel: PlaybackChannel; readonly epoch: number };
        readonly baselineManualCount: number;
      };
    },
  ): Promise<boolean> {
    const trackToken = this.epochGuard.begin('track-load');
    const lyricsToken = this.epochGuard.begin('lyrics');

    await this.resetTaskbarProgress();

    this.store.setState({
      currentTrack: track,
      currentLyrics: null,
      status: 'loading',
      positionMs: options.startPositionMs,
      durationMs: track.durationMs,
      seekPreviewMs: null,
    });

    try {
      await this.playback.loadTrack(track, {
        startPositionMs: options.startPositionMs,
        autoPlay: options.autoPlay,
      });
    } catch {
      if (!this.epochGuard.isCurrent(trackToken)) {
        return false;
      }
      await this.handleTrackFailure(track.id);
      return false;
    }

    if (!this.epochGuard.isCurrent(trackToken)) {
      return false;
    }
    if (
      options.recoveryGuard !== undefined &&
      this.isStartupRecoveryPreempted(
        options.recoveryGuard.token,
        options.recoveryGuard.baselineManualCount,
      )
    ) {
      return false;
    }

    const nextStatus: PlaybackStatus = options.autoPlay ? 'playing' : 'paused';
    this.store.setState({
      currentTrack: track,
      status: nextStatus,
      positionMs: options.startPositionMs,
      durationMs: track.durationMs,
    });

    if (options.autoPlay) {
      this.consecutiveErrorCount = 0;
    }

    const sourceIndex = Math.max(
      0,
      this.store.getState().baseQueue.findIndex((t) => t.id === track.id),
    );
    const playbackSource = this.store.getState().playbackSource;

    if (options.immediateCheckpoint && playbackSource !== null) {
      await this.configManager.updateCheckpoint(
        {
          currentTrackId: track.id,
          playbackSource,
          sourceIndex,
          positionMs: options.startPositionMs,
          durationMs: track.durationMs,
        },
        { immediate: true },
      );
    }

    await this.syncMediaControls();

    if (this.loadLyricsFn !== undefined) {
      const fetchLyrics = this.loadLyricsFn;
      void fetchLyrics(track)
        .then((lyrics) => {
          if (this.epochGuard.isCurrent(lyricsToken) && this.epochGuard.isCurrent(trackToken)) {
            this.store.setState({ currentLyrics: lyrics });
          }
        })
        .catch(() => {
          // 无歌词或读取失败不影响正常播放
        });
    }

    return true;
  }

  private async commitSeek(positionMs: number): Promise<void> {
    this.store.setState({ positionMs });
    await this.playback.seek(positionMs);
    await this.configManager.updateCheckpoint({ positionMs }, { immediate: false });
    await this.syncTaskbarProgress(positionMs, this.store.getState().durationMs);
  }

  private async handlePlaybackEvent(event: PlaybackEvent): Promise<void> {
    const state = this.store.getState();

    if (event.type === 'status') {
      if (state.currentTrack !== null && state.status !== 'loading') {
        this.store.setState({ status: event.status });
        if (event.status === 'playing') {
          this.consecutiveErrorCount = 0;
        }
      }
      return;
    }

    if (event.type === 'time-update') {
      if (state.currentTrack === null) {
        return;
      }
      this.store.setState({
        positionMs: event.positionMs,
        durationMs: event.durationMs > 0 ? event.durationMs : state.durationMs,
      });
      await this.configManager.updateCheckpoint(
        {
          positionMs: event.positionMs,
          durationMs: event.durationMs > 0 ? event.durationMs : state.durationMs,
        },
        { immediate: false },
      );
      await this.syncTaskbarProgress(
        event.positionMs,
        event.durationMs > 0 ? event.durationMs : state.durationMs,
      );
      return;
    }

    if (event.type === 'ended') {
      if (state.currentTrack === null || state.currentTrack.id !== event.trackId) {
        return;
      }
      await this.next({ fromTrackEnded: true });
      return;
    }

    if (event.type === 'error') {
      if (state.currentTrack === null || state.currentTrack.id !== event.trackId) {
        return;
      }
      await this.handleTrackFailure(event.trackId);
    }
  }

  private async handleTrackFailure(trackId: string): Promise<void> {
    const state = this.store.getState();
    if (state.currentTrack?.id !== trackId) {
      return;
    }

    this.store.setState({ status: 'stopped' });
    await this.resetTaskbarProgress();

    const config = this.configManager.getConfig();
    const queueLen = state.filteredQueue.length;
    if (config.playback.autoSkipOnError && queueLen > 1 && this.consecutiveErrorCount < queueLen) {
      this.consecutiveErrorCount += 1;
      await this.next({ fromTrackEnded: true });
    }
  }

  private pickRandomTrack(
    queue: readonly TrackRecord[],
    currentIndex: number,
  ): TrackRecord | undefined {
    if (queue.length === 0) {
      return undefined;
    }
    if (queue.length === 1) {
      return queue[0];
    }

    const candidates: TrackRecord[] = [];
    for (let i = 0; i < queue.length; i += 1) {
      const track = queue[i];
      if (i !== currentIndex && track !== undefined) {
        candidates.push(track);
      }
    }

    const raw = Math.max(0, Math.min(0.999_999, this.random()));
    const pickedIndex = Math.floor(raw * candidates.length);
    return candidates[pickedIndex] ?? candidates[0];
  }

  private showFilterToast(message: string): void {
    this.clearToastTimer();
    this.toastToken += 1;
    const activeToken = this.toastToken;

    this.store.setState({
      filterToast: { message, token: activeToken },
    });

    this.toastTimer = this.clock.setTimeout(() => {
      this.toastTimer = null;
      if (this.store.getState().filterToast?.token === activeToken) {
        this.store.setState({ filterToast: null });
      }
    }, FILTER_TOAST_DURATION_MS);
  }

  private clearToastTimer(): void {
    if (this.toastTimer !== null) {
      this.clock.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  private async syncTaskbarProgress(positionMs: number, durationMs: number): Promise<void> {
    if (this.desktopHost === undefined) {
      return;
    }
    if (!this.configManager.getConfig().playback.showTaskbarProgress || durationMs <= 0) {
      await this.resetTaskbarProgress();
      return;
    }
    const percent = Math.max(0, Math.min(100, Math.floor((positionMs / durationMs) * 100)));
    if (percent === this.lastTaskbarPercent) {
      return;
    }
    this.lastTaskbarPercent = percent;
    await this.desktopHost.setTaskbarProgress(percent / 100);
  }

  private async resetTaskbarProgress(): Promise<void> {
    if (this.desktopHost === undefined) {
      return;
    }
    if (this.lastTaskbarPercent !== null) {
      this.lastTaskbarPercent = null;
      await this.desktopHost.setTaskbarProgress(null);
    }
  }

  private async syncMediaControls(): Promise<void> {
    if (
      this.desktopHost === undefined ||
      !this.configManager.getConfig().playback.enableSystemMediaControls
    ) {
      return;
    }
    const state = this.store.getState();
    const track = state.currentTrack;
    if (track === null) {
      return;
    }
    const status =
      state.status === 'playing' ? 'playing' : state.status === 'paused' ? 'paused' : 'stopped';
    await this.desktopHost.syncSystemMediaControls({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artworkPath: track.artworkHash,
      durationMs: state.durationMs,
      positionMs: state.positionMs,
      status,
    });
  }
}
