import type { LoadTrackOptions, MediaPlaybackPort, PlaybackEvent } from '@yg-music/core';
import type {
  AudioOutputDevice,
  EqBandConfig,
  ReplayGainMode,
  TrackRecord,
} from '@yg-music/shared';
import type { WebMediaCommand, WebMediaRendererEvent } from '../../shared/ipc-contract.ts';

const FALLBACK_DEFAULT_DEVICE: AudioOutputDevice = {
  id: 'default',
  name: '系统默认输出（WebMedia 兜底）',
  isDefault: true,
  supportsExclusive: false,
};

/**
 * WebMedia 兜底播放适配器：
 * 当本机未安装 libmpv 动态库时自动启用，通过受控 IPC 驱动渲染层 HTML5 `<audio>/<video>`
 * 并经由 `yg-media://track/<id>` 协议安全流式读取已入库媒体，保证基础播放闭环可用。
 */
export class WebMediaFallbackAdapter implements MediaPlaybackPort {
  private readonly sendCommand: (command: WebMediaCommand) => void;
  private readonly listeners = new Set<(event: PlaybackEvent) => void>();

  private cachedDevices: readonly AudioOutputDevice[] = [FALLBACK_DEFAULT_DEVICE];
  private currentTrack: TrackRecord | null = null;

  public constructor(sendCommand: (command: WebMediaCommand) => void) {
    this.sendCommand = sendCommand;
  }

  public handleRendererEvent(event: WebMediaRendererEvent): void {
    if (event.type === 'audio-devices-changed') {
      this.cachedDevices = event.devices.length > 0 ? event.devices : [FALLBACK_DEFAULT_DEVICE];
    }
    this.emit(event);
  }

  public async loadTrack(track: TrackRecord, options: LoadTrackOptions): Promise<void> {
    this.currentTrack = track;
    this.emit({ type: 'status', status: 'loading' });
    this.sendCommand({
      type: 'load',
      trackId: track.id,
      mediaUrl: `yg-media://track/${encodeURIComponent(track.id)}`,
      mediaType: track.mediaType,
      startPositionMs: Math.max(0, options.startPositionMs ?? 0),
      autoPlay: options.autoPlay,
    });
  }

  public async play(): Promise<void> {
    if (this.currentTrack !== null) {
      this.sendCommand({ type: 'play' });
    }
  }

  public async pause(): Promise<void> {
    this.sendCommand({ type: 'pause' });
  }

  public async stop(): Promise<void> {
    this.currentTrack = null;
    this.sendCommand({ type: 'stop' });
    this.emit({ type: 'status', status: 'stopped' });
  }

  public async seek(positionMs: number): Promise<void> {
    this.sendCommand({ type: 'seek', positionMs: Math.max(0, positionMs) });
  }

  public async setVolume(volume: number): Promise<void> {
    this.sendCommand({ type: 'set-volume', volume: Math.max(0, Math.min(100, volume)) });
  }

  public async setMuted(muted: boolean): Promise<void> {
    this.sendCommand({ type: 'set-muted', muted });
  }

  public async listAudioDevices(): Promise<readonly AudioOutputDevice[]> {
    this.sendCommand({ type: 'refresh-audio-devices' });
    return this.cachedDevices;
  }

  public async setAudioDevice(deviceId: string): Promise<void> {
    this.sendCommand({ type: 'set-audio-device', deviceId });
  }

  public async setAudioExclusive(_enabled: boolean): Promise<void> {
    // WebMedia 兜底模式不支持硬件独占 Bit-Perfect
  }

  public async setAudioBitstreamPassthrough(_enabled: boolean): Promise<void> {
    // WebMedia 兜底模式不支持 HDMI/光纤音频源码直通
  }

  public async setGapless(_enabled: boolean): Promise<void> {
    // WebMedia 兜底模式不提供底层 Gapless 管线
  }

  public async setReplayGain(_mode: ReplayGainMode): Promise<void> {
    // WebMedia 兜底模式暂不应用 ReplayGain
  }

  public async setHdrToneMapping(_enabled: boolean): Promise<void> {
    // WebMedia 兜底模式不控制底层 HDR 色调映射
  }

  public async setEq(_enabled: boolean, _bands: readonly EqBandConfig[]): Promise<void> {
    // WebMedia 兜底模式暂不启用参数 EQ
  }

  public async selectAudioTrack(_streamId: number): Promise<void> {
    // 多音轨选择需要 libmpv 原生引擎
  }

  public async selectSubtitleTrack(_streamId: number | null): Promise<void> {
    // ASS/SRT 字幕渲染需要 libmpv 原生引擎
  }

  public subscribe(listener: (event: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: PlaybackEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
