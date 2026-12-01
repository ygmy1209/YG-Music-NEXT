import type { LoadTrackOptions, MediaPlaybackPort, PlaybackEvent } from '@yg-music/core';
import {
  type NativeAddonBinding,
  type NativeMpvEvent,
  type NativeMpvPlayerHandle,
  type NativeVideoFrame,
  requireNativeBinding,
} from '@yg-music/native';
import type {
  AudioOutputDevice,
  EqBandConfig,
  ReplayGainMode,
  TrackRecord,
} from '@yg-music/shared';

interface RawMpvAudioDevice {
  readonly name?: string;
  readonly description?: string;
}

export interface LibmpvPlaybackAdapterOptions {
  readonly customLibraryPath?: string;
  readonly audioNullForTest?: boolean;
  readonly nativeBinding?: NativeAddonBinding;
}

const DEFAULT_AUTO_DEVICE: AudioOutputDevice = {
  id: 'auto',
  name: '自动选择（系统默认）',
  isDefault: true,
  supportsExclusive: false,
};

function parseAudioDeviceList(rawJson: string | null | undefined): readonly AudioOutputDevice[] {
  if (rawJson == null || rawJson.trim().length === 0) {
    return [DEFAULT_AUTO_DEVICE];
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) {
      return [DEFAULT_AUTO_DEVICE];
    }
    const devices: AudioOutputDevice[] = [];
    const seen = new Set<string>();
    for (const item of parsed as RawMpvAudioDevice[]) {
      const id = typeof item?.name === 'string' ? item.name.trim() : '';
      if (id.length === 0 || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const description =
        typeof item?.description === 'string' && item.description.trim().length > 0
          ? item.description.trim()
          : id;
      devices.push({
        id,
        name: id === 'auto' ? '自动选择（系统默认）' : description,
        isDefault: id === 'auto',
        supportsExclusive:
          id.startsWith('wasapi/') || id.startsWith('coreaudio/') || id.startsWith('alsa/'),
      });
    }
    return devices.length > 0 ? devices : [DEFAULT_AUTO_DEVICE];
  } catch {
    return [DEFAULT_AUTO_DEVICE];
  }
}

function buildEqFilterGraph(enabled: boolean, bands: readonly EqBandConfig[]): string {
  if (!enabled || bands.length === 0) {
    return '';
  }
  const activeBands = bands.filter((band) => Math.abs(band.gainDb) >= 0.05);
  if (activeBands.length === 0) {
    return '';
  }
  const parts = activeBands.map(
    (band) =>
      `equalizer=f=${band.frequencyHz.toFixed(1)}:t=q:w=${band.q.toFixed(2)}:g=${band.gainDb.toFixed(2)}`,
  );
  return `lavfi=[${parts.join(',')}]`;
}

/**
 * 基于 Rust napi-rs 动态加载 libmpv 的原生直解播放适配器：
 * - 零播前转码直解全格式音视频（FLAC/APE/DSD/杜比全景声 M4A/MP4/MKV/HEVC 等）；
 * - 支持音频输出设备实时热切换、独占 Bit-Perfect、Gapless、ReplayGain、参数 EQ 与多轨切换；
 * - 通过 libmpv render API 离屏输出视频帧供 Canvas 与玻璃顶底栏自然合成。
 */
export class LibmpvPlaybackAdapter implements MediaPlaybackPort {
  private readonly player: NativeMpvPlayerHandle;
  private readonly listeners = new Set<(event: PlaybackEvent) => void>();

  private currentTrack: TrackRecord | null = null;
  private currentCueStartMs = 0;
  private currentDurationMs = 0;
  private isPaused = true;
  private isLoaded = false;
  private destroyed = false;

  public constructor(options: LibmpvPlaybackAdapterOptions = {}) {
    const binding = options.nativeBinding ?? requireNativeBinding();
    this.player = new binding.NativeMpvPlayer(
      options.customLibraryPath ?? null,
      options.audioNullForTest ?? false,
      (err, event) => {
        if (err !== null || this.destroyed) {
          return;
        }
        this.handleNativeEvent(event);
      },
    );
  }

  public getLibraryPath(): string {
    return this.player.libraryPath();
  }

  public getApiVersion(): string {
    return this.player.apiVersion();
  }

  public setVideoViewport(width: number, height: number): void {
    if (this.destroyed) {
      return;
    }
    this.player.setVideoViewport(Math.round(width), Math.round(height));
  }

  public takeVideoFrame(afterSeq: number): NativeVideoFrame | null {
    if (this.destroyed) {
      return null;
    }
    return this.player.takeVideoFrame(afterSeq);
  }

  public getTrackListJson(): string | null {
    if (this.destroyed) {
      return null;
    }
    return this.player.getPropertyString('track-list');
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.listeners.clear();
    this.player.destroy();
  }

  public async loadTrack(track: TrackRecord, options: LoadTrackOptions): Promise<void> {
    this.ensureAlive();
    this.currentTrack = track;
    this.currentCueStartMs = Math.max(0, track.startMs);
    this.currentDurationMs = Math.max(0, track.durationMs);
    this.isPaused = !options.autoPlay;
    this.isLoaded = false;

    const absoluteStartMs = this.currentCueStartMs + Math.max(0, options.startPositionMs ?? 0);
    const startSec = absoluteStartMs > 0 ? absoluteStartMs / 1000 : null;
    const endSec = track.endMs !== null && track.endMs > 0 ? track.endMs / 1000 : null;

    this.emit({ type: 'status', status: 'loading' });
    this.player.loadFile(
      track.filePath,
      startSec,
      endSec,
      options.autoPlay,
      track.mediaType === 'video',
    );
  }

  public async play(): Promise<void> {
    this.ensureAlive();
    this.isPaused = false;
    this.player.play();
    if (this.currentTrack !== null) {
      this.emit({ type: 'status', status: 'playing' });
    }
  }

  public async pause(): Promise<void> {
    this.ensureAlive();
    this.isPaused = true;
    this.player.pause();
    if (this.currentTrack !== null) {
      this.emit({ type: 'status', status: 'paused' });
    }
  }

  public async stop(): Promise<void> {
    this.ensureAlive();
    this.currentTrack = null;
    this.currentCueStartMs = 0;
    this.currentDurationMs = 0;
    this.isPaused = true;
    this.isLoaded = false;
    this.player.stop();
    this.emit({ type: 'status', status: 'stopped' });
  }

  public async seek(positionMs: number): Promise<void> {
    this.ensureAlive();
    const clampedMs = Math.max(0, positionMs);
    const targetSec = (this.currentCueStartMs + clampedMs) / 1000;
    this.player.seekSeconds(targetSec);
  }

  public async setVolume(volume: number): Promise<void> {
    this.ensureAlive();
    this.player.setVolume(Math.max(0, Math.min(100, volume)));
  }

  public async setMuted(muted: boolean): Promise<void> {
    this.ensureAlive();
    this.player.setMuted(muted);
  }

  public async listAudioDevices(): Promise<readonly AudioOutputDevice[]> {
    this.ensureAlive();
    const raw = this.player.getPropertyString('audio-device-list');
    return parseAudioDeviceList(raw);
  }

  public async setAudioDevice(deviceId: string): Promise<void> {
    this.ensureAlive();
    const mapped = deviceId === 'default' || deviceId.trim().length === 0 ? 'auto' : deviceId;
    this.player.setPropertyString('audio-device', mapped);
  }

  public async setAudioExclusive(enabled: boolean): Promise<void> {
    this.ensureAlive();
    try {
      this.player.setPropertyString('audio-exclusive', enabled ? 'yes' : 'no');
    } catch {
      // 部分非 WASAPI/CoreAudio 后端不支持独占选项，忽略避免中断播放
    }
  }

  public async setGapless(enabled: boolean): Promise<void> {
    this.ensureAlive();
    this.player.setPropertyString('gapless-audio', enabled ? 'yes' : 'no');
  }

  public async setReplayGain(mode: ReplayGainMode): Promise<void> {
    this.ensureAlive();
    const mapped = mode === 'off' ? 'no' : mode;
    this.player.setPropertyString('replaygain', mapped);
  }

  public async setEq(enabled: boolean, bands: readonly EqBandConfig[]): Promise<void> {
    this.ensureAlive();
    const graph = buildEqFilterGraph(enabled, bands);
    this.player.setPropertyString('af', graph);
  }

  public async selectAudioTrack(streamId: number): Promise<void> {
    this.ensureAlive();
    this.player.setPropertyString('aid', String(streamId));
  }

  public async selectSubtitleTrack(streamId: number | null): Promise<void> {
    this.ensureAlive();
    this.player.setPropertyString('sid', streamId === null ? 'no' : String(streamId));
  }

  public subscribe(listener: (event: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureAlive(): void {
    if (this.destroyed) {
      throw new Error('LibmpvPlaybackAdapter has already been destroyed');
    }
  }

  private emit(event: PlaybackEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private handleNativeEvent(event: NativeMpvEvent): void {
    switch (event.kind) {
      case 'file-loaded': {
        this.isLoaded = true;
        if (
          this.currentTrack !== null &&
          this.currentTrack.endMs !== null &&
          this.currentTrack.endMs > this.currentCueStartMs
        ) {
          this.currentDurationMs = this.currentTrack.endMs - this.currentCueStartMs;
        } else if (event.durationMs != null && Number.isFinite(event.durationMs)) {
          this.currentDurationMs = Math.max(0, Math.round(event.durationMs));
        }
        this.emit({ type: 'status', status: this.isPaused ? 'paused' : 'playing' });
        break;
      }
      case 'duration': {
        if (
          this.currentTrack !== null &&
          this.currentTrack.endMs === null &&
          event.durationMs != null &&
          Number.isFinite(event.durationMs)
        ) {
          this.currentDurationMs = Math.max(0, Math.round(event.durationMs));
        }
        break;
      }
      case 'pause': {
        if (event.paused != null) {
          this.isPaused = event.paused;
          if (this.isLoaded && this.currentTrack !== null) {
            this.emit({ type: 'status', status: this.isPaused ? 'paused' : 'playing' });
          }
        }
        break;
      }
      case 'time-pos': {
        if (this.currentTrack !== null && event.positionMs != null) {
          const relativePosMs = Math.max(0, Math.round(event.positionMs - this.currentCueStartMs));
          const durationMs =
            this.currentDurationMs > 0 ? this.currentDurationMs : this.currentTrack.durationMs;
          this.emit({
            type: 'time-update',
            positionMs: durationMs > 0 ? Math.min(relativePosMs, durationMs) : relativePosMs,
            durationMs,
          });
        }
        break;
      }
      case 'end-file': {
        const trackId = this.currentTrack?.id;
        if (trackId === undefined) {
          break;
        }
        if (event.reason === 'eof') {
          this.isLoaded = false;
          this.emit({ type: 'ended', trackId });
        } else if (event.reason === 'error') {
          this.isLoaded = false;
          this.emit({
            type: 'error',
            trackId,
            reason: event.error ?? 'libmpv failed to decode media file',
          });
        }
        break;
      }
      case 'audio-devices-changed': {
        this.emit({
          type: 'audio-devices-changed',
          devices: parseAudioDeviceList(event.jsonPayload),
        });
        break;
      }
      default:
        break;
    }
  }
}
