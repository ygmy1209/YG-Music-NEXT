import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PlaybackEvent } from '@yg-music/core';
import { loadNativeBinding } from '@yg-music/native';
import type { TrackRecord } from '@yg-music/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { LibmpvPlaybackAdapter } from '../src/main/adapters/libmpv-playback-adapter.ts';
import { NativeMetadataAndProbeAdapter } from '../src/main/adapters/native-metadata-adapter.ts';
import { WebMediaFallbackAdapter } from '../src/main/adapters/web-media-fallback-adapter.ts';
import type { WebMediaCommand } from '../src/shared/ipc-contract.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const SAMPLE_MEDIA_DIR = resolve(REPO_ROOT, 'tmp/音乐资源');
const SANDBOX_DIR = resolve(REPO_ROOT, `tmp/test-fixtures/desktop-mpv-${Date.now()}`);

function makeTrack(filePath: string, mediaType: 'audio' | 'video', title: string): TrackRecord {
  return {
    id: `${filePath.replaceAll('\\', '/')}::cue:0`,
    filePath,
    cueTrackNo: 0,
    startMs: 0,
    endMs: null,
    mediaType,
    title,
    titleSortKey: title.toLowerCase(),
    artist: 'Test Artist',
    artistSortKey: 'test artist',
    album: 'Test Album',
    albumSortKey: 'test album',
    durationMs: 0,
    artworkHash: null,
    fileSize: 0,
    mtimeMs: 0,
    isMissing: false,
    hasUserEditedMetadata: false,
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 8000,
  intervalMs = 50,
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) {
      return true;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return predicate();
}

describe('Milestone 4 Playback Adapters (libmpv direct-play & WebMedia fallback)', () => {
  afterAll(() => {
    rmSync(SANDBOX_DIR, { recursive: true, force: true });
  });

  it('routes commands and renderer events cleanly in WebMediaFallbackAdapter', async () => {
    const commands: WebMediaCommand[] = [];
    const events: PlaybackEvent[] = [];
    const adapter = new WebMediaFallbackAdapter((cmd) => {
      commands.push(cmd);
    });
    const unsubscribe = adapter.subscribe((evt) => {
      events.push(evt);
    });

    const track = makeTrack('/music/demo.mp3', 'audio', 'Demo');
    await adapter.loadTrack(track, { startPositionMs: 1500, autoPlay: true });
    await adapter.setVolume(65);
    await adapter.setMuted(true);
    await adapter.seek(12000);
    await adapter.setAudioDevice('speaker-1');

    expect(commands[0]).toEqual({
      type: 'load',
      trackId: track.id,
      mediaUrl: `yg-media://track/${encodeURIComponent(track.id)}`,
      mediaType: 'audio',
      startPositionMs: 1500,
      autoPlay: true,
    });
    expect(commands.some((c) => c.type === 'set-volume' && c.volume === 65)).toBe(true);
    expect(commands.some((c) => c.type === 'set-audio-device' && c.deviceId === 'speaker-1')).toBe(
      true,
    );

    adapter.handleRendererEvent({
      type: 'audio-devices-changed',
      devices: [
        { id: 'speaker-1', name: 'Headphones', isDefault: false, supportsExclusive: false },
      ],
    });
    const listed = await adapter.listAudioDevices();
    expect(listed[0]?.id).toBe('speaker-1');

    adapter.handleRendererEvent({ type: 'status', status: 'playing' });
    adapter.handleRendererEvent({ type: 'time-update', positionMs: 2500, durationMs: 180000 });
    expect(events.some((e) => e.type === 'status' && e.status === 'playing')).toBe(true);
    expect(events.some((e) => e.type === 'time-update' && e.positionMs === 2500)).toBe(true);

    unsubscribe();
  });

  it('decodes Dolby Atmos M4A, Atmos MP4 video frames, FLAC and handles corrupted MP3 via libmpv', async () => {
    const binding = loadNativeBinding();
    if (binding === null) {
      return;
    }
    const probe = binding.probeLibmpvStatus(null);
    if (!probe.available || !existsSync(SAMPLE_MEDIA_DIR)) {
      return;
    }

    mkdirSync(SANDBOX_DIR, { recursive: true });
    const adapter = new LibmpvPlaybackAdapter({
      nativeBinding: binding,
      audioNullForTest: true,
    });
    const events: PlaybackEvent[] = [];
    const unsubscribe = adapter.subscribe((evt) => events.push(evt));

    try {
      expect(adapter.getApiVersion()).toMatch(/^2\./);

      // 1. 枚举真实系统音频输出设备
      const devices = await adapter.listAudioDevices();
      expect(devices.length).toBeGreaterThan(0);
      expect(devices.some((d) => d.id === 'auto')).toBe(true);

      // 2. 验证杜比全景声 .m4a 无转码直解 + 进度跳转
      const atmosM4a = join(
        SAMPLE_MEDIA_DIR,
        '「杜比全景声+HIRES」朝焼けのスターマイン 动画 ⌈可塑性记忆⌋ ED AMV.m4a',
      );
      if (existsSync(atmosM4a)) {
        events.length = 0;
        const m4aTrack = makeTrack(atmosM4a, 'audio', 'Atmos M4A');
        await adapter.loadTrack(m4aTrack, { startPositionMs: 0, autoPlay: true });
        const playing = await waitForCondition(() =>
          events.some((e) => e.type === 'status' && e.status === 'playing'),
        );
        expect(playing).toBe(true);
        await adapter.seek(10_000);
        const reachedSeek = await waitForCondition(() =>
          events.some((e) => e.type === 'time-update' && e.positionMs >= 9_000),
        );
        expect(reachedSeek).toBe(true);
      }

      // 3. 验证无损 .flac 直解 + 扫描技术参数/内嵌歌词
      const flacPath = join(SAMPLE_MEDIA_DIR, '红色高跟鞋 - 蔡健雅.flac');
      if (existsSync(flacPath)) {
        const metaAdapter = new NativeMetadataAndProbeAdapter({
          artworkCacheDir: join(SANDBOX_DIR, 'covers'),
          nativeBinding: binding,
        });
        const scanned = await metaAdapter.scanPaths([flacPath]);
        expect(scanned[0]?.technicalInfo?.audioStreams[0]?.sampleRateHz).toBeGreaterThan(0);

        events.length = 0;
        await adapter.loadTrack(makeTrack(flacPath, 'audio', '红色高跟鞋'), {
          startPositionMs: 0,
          autoPlay: true,
        });
        const flacPlaying = await waitForCondition(() =>
          events.some((e) => e.type === 'status' && e.status === 'playing'),
        );
        expect(flacPlaying).toBe(true);
      }

      // 4. 验证杜比全景声 .mp4 视频直解 + libmpv 离屏 RGBA 帧输出供 Canvas 渲染
      const atmosMp4 = join(
        SAMPLE_MEDIA_DIR,
        'video',
        '（补档）杜比全景声 + HIRES｜结束乐队 - なにが悪い 「没什么不好」孤独摇滚ED.mp4',
      );
      if (existsSync(atmosMp4)) {
        events.length = 0;
        adapter.setVideoViewport(640, 360);
        await adapter.loadTrack(makeTrack(atmosMp4, 'video', 'Atmos Video'), {
          startPositionMs: 2_000,
          autoPlay: true,
        });

        let renderedFrame = adapter.takeVideoFrame(0);
        const gotVideoFrame = await waitForCondition(() => {
          renderedFrame = adapter.takeVideoFrame(0);
          return renderedFrame !== null && renderedFrame.data.byteLength > 0;
        });
        expect(gotVideoFrame).toBe(true);
        expect(renderedFrame?.width).toBe(640);
        expect(renderedFrame?.height).toBe(360);
        expect(renderedFrame?.data.byteLength).toBe(640 * 360 * 4);
      }

      // 5. 验证损坏音频诉求.mp3 错误安全上报且不崩溃
      const brokenMp3 = join(SAMPLE_MEDIA_DIR, '诉求.mp3');
      if (existsSync(brokenMp3)) {
        events.length = 0;
        await adapter.loadTrack(makeTrack(brokenMp3, 'audio', 'Broken MP3'), {
          startPositionMs: 0,
          autoPlay: true,
        });
        const gotError = await waitForCondition(() => events.some((e) => e.type === 'error'));
        expect(gotError).toBe(true);
      }

      await adapter.stop();
    } finally {
      unsubscribe();
      adapter.destroy();
    }
  }, 30_000);
});
