import type {
  AudioOutputDevice,
  EqBandConfig,
  ReplayGainMode,
  TrackRecord,
} from '@yg-music/shared';
import type {
  LoadTrackOptions,
  MediaPlaybackPort,
  PlaybackEvent,
  PlaybackStatus,
} from '../../ports/index.ts';

export class FakePlaybackEngine implements MediaPlaybackPort {
  public currentTrack: TrackRecord | null = null;
  public status: PlaybackStatus = 'idle';
  public positionMs = 0;
  public volume = 80;
  public muted = false;
  public audioDeviceId = 'default';
  public audioExclusive = false;
  public audioBitstreamPassthrough = false;
  public gapless = true;
  public replayGain: ReplayGainMode = 'off';
  public hdrToneMapping = true;
  public eqEnabled = false;
  public eqBands: readonly EqBandConfig[] = [];
  public selectedAudioTrackId: number | null = null;
  public selectedSubtitleTrackId: number | null = null;

  private readonly listeners = new Set<(event: PlaybackEvent) => void>();
  private readonly devices: readonly AudioOutputDevice[] = [
    { id: 'default', name: '默认音频设备', isDefault: true, supportsExclusive: true },
    {
      id: 'wasapi-dac',
      name: 'USB Hi-Res DAC (WASAPI)',
      isDefault: false,
      supportsExclusive: true,
    },
  ];

  public async loadTrack(track: TrackRecord, options: LoadTrackOptions): Promise<void> {
    this.currentTrack = track;
    this.positionMs = options.startPositionMs ?? 0;
    this.status = options.autoPlay ? 'playing' : 'paused';
    this.emit({ type: 'status', status: this.status });
  }

  public async play(): Promise<void> {
    if (this.currentTrack === null) {
      return;
    }
    this.status = 'playing';
    this.emit({ type: 'status', status: 'playing' });
  }

  public async pause(): Promise<void> {
    if (this.currentTrack === null) {
      return;
    }
    this.status = 'paused';
    this.emit({ type: 'status', status: 'paused' });
  }

  public async stop(): Promise<void> {
    this.status = 'stopped';
    this.positionMs = 0;
    this.emit({ type: 'status', status: 'stopped' });
  }

  public async seek(positionMs: number): Promise<void> {
    this.positionMs = Math.max(0, positionMs);
    this.emit({
      type: 'time-update',
      positionMs: this.positionMs,
      durationMs: this.currentTrack?.durationMs ?? 0,
    });
  }

  public async setVolume(volume: number): Promise<void> {
    this.volume = Math.max(0, Math.min(100, volume));
  }

  public async setMuted(muted: boolean): Promise<void> {
    this.muted = muted;
  }

  public async listAudioDevices(): Promise<readonly AudioOutputDevice[]> {
    return this.devices;
  }

  public async setAudioDevice(deviceId: string): Promise<void> {
    this.audioDeviceId = deviceId;
  }

  public async setAudioExclusive(enabled: boolean): Promise<void> {
    this.audioExclusive = enabled;
  }

  public async setAudioBitstreamPassthrough(enabled: boolean): Promise<void> {
    this.audioBitstreamPassthrough = enabled;
  }

  public async setGapless(enabled: boolean): Promise<void> {
    this.gapless = enabled;
  }

  public async setReplayGain(mode: ReplayGainMode): Promise<void> {
    this.replayGain = mode;
  }

  public async setHdrToneMapping(enabled: boolean): Promise<void> {
    this.hdrToneMapping = enabled;
  }

  public async setEq(enabled: boolean, bands: readonly EqBandConfig[]): Promise<void> {
    this.eqEnabled = enabled;
    this.eqBands = [...bands];
  }

  public async selectAudioTrack(streamId: number): Promise<void> {
    this.selectedAudioTrackId = streamId;
  }

  public async selectSubtitleTrack(streamId: number | null): Promise<void> {
    this.selectedSubtitleTrackId = streamId;
  }

  public subscribe(listener: (event: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: PlaybackEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
