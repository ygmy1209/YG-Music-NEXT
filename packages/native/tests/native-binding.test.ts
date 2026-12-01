import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  getNativeEngineHealth,
  type NativeMediaWatchEvent,
  requireNativeBinding,
} from '../src/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TMP_ROOT = resolve(__dirname, '../../../tmp/test-fixtures/native-napi');

function createMinimalWavBuffer(): Buffer {
  const sampleRate = 8000;
  const channels = 1;
  const bits = 16;
  const samples = 8000; // 1s
  const byteRate = (sampleRate * channels * bits) / 8;
  const blockAlign = (channels * bits) / 8;
  const dataSize = samples * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bits, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

describe('@yg-music/native compiled napi-rs addon', () => {
  it('loads compiled .node binary and exposes all Milestone 3 capabilities', () => {
    const health = getNativeEngineHealth();
    expect(health.nativeBinaryLoaded).toBe(true);
    expect(health.crateName).toBe('yg-music-native');
    expect(health.capabilities.loftyMetadataWrite).toBe(true);
    expect(health.capabilities.parallelScanner).toBe(true);
    expect(health.capabilities.watchFolders).toBe(true);
    expect(health.capabilities.cueParser).toBe(true);
    expect(health.capabilities.blake3ArtworkCache).toBe(true);
  });

  it('round-trips lofty tags, BLAKE3 artwork deduplication, CUE expansion, and parallel folder scan across N-API', async () => {
    const native = requireNativeBinding();
    const sandbox = join(TMP_ROOT, `scan-${Date.now()}`);
    const coversDir = join(sandbox, 'covers');
    await mkdir(sandbox, { recursive: true });

    const wavPath = join(sandbox, 'single.wav');
    const lrcPath = join(sandbox, 'single.lrc');
    const discWav = join(sandbox, 'disc.wav');
    const discCue = join(sandbox, 'disc.cue');
    await writeFile(wavPath, createMinimalWavBuffer());
    await writeFile(lrcPath, '[00:00.00]<00:00.00>摇<00:00.30>光\n', 'utf8');
    await writeFile(discWav, createMinimalWavBuffer());
    await writeFile(
      discCue,
      [
        'PERFORMER "Live Band"',
        'TITLE "Concert Image"',
        'FILE "disc.wav" WAVE',
        '  TRACK 01 AUDIO',
        '    TITLE "Intro"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Main Theme"',
        '    INDEX 01 00:00:38',
      ].join('\n'),
      'utf8',
    );

    // 无损直写元数据并读回验证
    native.writeAudioMetadata(wavPath, {
      title: '原生直写测试曲',
      artist: 'Rust Lofty',
      album: 'Milestone 3',
      trackNumber: 1,
      year: 2026,
    });

    const meta = native.readMediaMetadata(wavPath, coversDir);
    expect(meta.title).toBe('原生直写测试曲');
    expect(meta.artist).toBe('Rust Lofty');
    expect(meta.album).toBe('Milestone 3');
    expect(meta.durationMs).toBeGreaterThanOrEqual(900);

    // 读取增强型逐字外置歌词
    const lyrics = native.readLyricsForMedia(wavPath);
    expect(lyrics.source).toBe('sidecar');
    expect(lyrics.format).toBe('enhanced-lrc');

    // BLAKE3 封面哈希去重缓存
    const payload = Buffer.from('FAKE_PNG_BINARY_BYTES_FOR_BLAKE3_DEDUP');
    const firstCover = native.cacheArtworkBytes(coversDir, payload, 'image/png');
    const secondCover = native.cacheArtworkBytes(coversDir, payload, 'image/png');
    expect(firstCover.deduplicated).toBe(false);
    expect(secondCover.deduplicated).toBe(true);
    expect(firstCover.hash).toBe(secondCover.hash);

    // 并行目录扫描：应识别 2 条 CUE 虚拟分轨 + 1 条单曲 WAV（不重复录入母盘 disc.wav）
    const batch = native.scanMediaPaths([sandbox], coversDir);
    expect(batch.tracks).toHaveLength(3);
    expect(batch.tracks.filter((t) => t.cueTrackNo > 0)).toHaveLength(2);

    await rm(sandbox, { recursive: true, force: true });
  });

  it('pushes live directory watch events from Rust notify thread to JS callback via ThreadsafeFunction', async () => {
    const native = requireNativeBinding();
    const watchDir = join(TMP_ROOT, `watch-${Date.now()}`);
    await mkdir(watchDir, { recursive: true });

    const received: NativeMediaWatchEvent[] = [];
    let resolveHit: (() => void) | undefined;
    const hitPromise = new Promise<void>((resolve) => {
      resolveHit = resolve;
    });

    const watcher = new native.NativeFolderWatcher((err, event) => {
      if (err !== null) {
        return;
      }
      received.push(event);
      if (event.paths.some((p) => p.endsWith('watched-incoming.wav'))) {
        resolveHit?.();
      }
    });

    try {
      watcher.watchFolder(watchDir);
      expect(watcher.listWatched()).toHaveLength(1);

      await writeFile(join(watchDir, 'ignored.txt'), 'not media', 'utf8');
      await writeFile(join(watchDir, 'watched-incoming.wav'), createMinimalWavBuffer());

      await Promise.race([
        hitPromise,
        new Promise<void>((_res, reject) => {
          setTimeout(
            () => reject(new Error('Timed out waiting for NativeFolderWatcher event')),
            4000,
          );
        }),
      ]);

      expect(received.some((e) => e.paths.some((p) => p.endsWith('watched-incoming.wav')))).toBe(
        true,
      );
      expect(received.every((e) => e.paths.every((p) => !p.endsWith('ignored.txt')))).toBe(true);
    } finally {
      watcher.stop();
      await rm(watchDir, { recursive: true, force: true });
    }
  });
});
