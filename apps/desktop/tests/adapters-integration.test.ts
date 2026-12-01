import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigManager, PlaylistService } from '@yg-music/core';
import { FakeClock } from '@yg-music/core/testing';
import { SYSTEM_ALL_PLAYLIST_ID } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import {
  buildPinyinSortKey,
  FileConfigStorageAdapter,
  NativeMetadataAndProbeAdapter,
  SqliteLibraryAdapter,
} from '../src/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const TMP_DESKTOP_ROOT = resolve(REPO_ROOT, 'tmp/test-fixtures/desktop-adapters');
const REAL_SAMPLE_MEDIA_DIR = resolve(REPO_ROOT, 'tmp/音乐资源');

function createMinimalWavBuffer(): Buffer {
  const sampleRate = 8000;
  const channels = 1;
  const bits = 16;
  const samples = 8000;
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

describe('Desktop Host Adapters (SQLite WAL + Drizzle, Atomic Config, Native Metadata & Probe)', () => {
  it('persists playlists, O(1) top/bottom rank, Pinyin sort keys, CUE tracks, cascades, and watch folders in SQLite WAL', async () => {
    const sandbox = join(TMP_DESKTOP_ROOT, `sqlite-${Date.now()}`);
    const dbPath = join(sandbox, 'library.sqlite');
    await mkdir(sandbox, { recursive: true });

    const adapter = new SqliteLibraryAdapter(dbPath);
    try {
      expect(adapter.getJournalMode().toLowerCase()).toBe('wal');

      const clock = new FakeClock(100_000);
      let seq = 0;
      const service = new PlaylistService({
        library: adapter,
        clock,
        generateId: () => {
          seq += 1;
          return `custom_${seq}`;
        },
      });

      await adapter.ensureSystemPlaylist(clock.now());
      const created = await service.requestCreatePlaylist('极客精选');
      expect(created.status).toBe('completed');
      if (created.status !== 'completed') return;
      const favId = created.playlist.id;

      // 登记封面缓存并导入含中文歌手与 CUE 虚拟分轨的曲目
      await adapter.upsertArtworkCache({
        hash: 'blake3_demo_hash',
        mimeType: 'image/jpeg',
        thumbPath: '/cache/thumb.jpg',
        fullPath: '/cache/full.jpg',
        dominantColor: 'oklch(0.65 0.12 210)',
      });

      await service.importTracks(
        [
          {
            filePath: '/music/jay.mp3',
            cueTrackNo: 0,
            startMs: 0,
            endMs: null,
            mediaType: 'audio',
            title: '红尘客栈',
            artist: '周杰伦',
            album: '十二新作',
            durationMs: 274_000,
            artworkHash: 'blake3_demo_hash',
            fileSize: 4096,
            mtimeMs: 1000,
          },
          {
            filePath: '/music/tanya.flac',
            cueTrackNo: 0,
            startMs: 0,
            endMs: null,
            mediaType: 'audio',
            title: '红色高跟鞋',
            artist: '蔡健雅',
            album: '若你碰到他',
            durationMs: 206_000,
            artworkHash: 'blake3_demo_hash',
            fileSize: 8192,
            mtimeMs: 1000,
          },
        ],
        { targetPlaylistId: favId, insertPosition: 'top' },
      );

      // 再向顶部插入一首（应排在最前）以及向底部插入 CUE 分轨（应排在最后）
      await service.importTracks(
        [
          {
            filePath: '/music/chen.mp3',
            cueTrackNo: 0,
            startMs: 0,
            endMs: null,
            mediaType: 'audio',
            title: '海与月的女儿',
            artist: '陈致逸',
            album: '原神精选',
            durationMs: 310_000,
            artworkHash: null,
            fileSize: 5000,
            mtimeMs: 1000,
          },
        ],
        { targetPlaylistId: favId, insertPosition: 'top' },
      );

      await service.importTracks(
        [
          {
            filePath: '/music/live.flac',
            cueTrackNo: 1,
            startMs: 0,
            endMs: 120_000,
            mediaType: 'audio',
            title: 'Live Track 1',
            artist: 'Band',
            album: 'Concert',
            durationMs: 120_000,
            artworkHash: null,
            fileSize: 9999,
            mtimeMs: 1000,
          },
          {
            filePath: '/music/live.flac',
            cueTrackNo: 2,
            startMs: 120_000,
            endMs: null,
            mediaType: 'audio',
            title: 'Live Track 2',
            artist: 'Band',
            album: 'Concert',
            durationMs: 150_000,
            artworkHash: null,
            fileSize: 9999,
            mtimeMs: 1000,
          },
        ],
        { targetPlaylistId: favId, insertPosition: 'bottom' },
      );

      const orderedFav = await adapter.listPlaylistTracks(favId);
      expect(orderedFav.map((t) => t.title)).toEqual([
        '海与月的女儿',
        '红尘客栈',
        '红色高跟鞋',
        'Live Track 1',
        'Live Track 2',
      ]);

      // 验证预计算的中文拼音排序键：蔡(cai) < 陈(chen) < 周(zhou)
      const caiKey = buildPinyinSortKey('蔡健雅');
      const chenKey = buildPinyinSortKey('陈致逸');
      const zhouKey = buildPinyinSortKey('周杰伦');
      expect(caiKey < chenKey && chenKey < zhouKey).toBe(true);

      const sortedArtists = orderedFav
        .filter((t) => ['周杰伦', '蔡健雅', '陈致逸'].includes(t.artist))
        .sort((a, b) => a.artistSortKey.localeCompare(b.artistSortKey))
        .map((t) => t.artist);
      expect(sortedArtists).toEqual(['蔡健雅', '陈致逸', '周杰伦']);

      // 从全部歌曲彻底删除一首 -> 外键 ON DELETE CASCADE 自动从所有歌单清除
      const jayTrackId = orderedFav.find((t) => t.artist === '周杰伦')?.id;
      expect(jayTrackId).toBeDefined();
      if (jayTrackId !== undefined) {
        await service.removeTracksFromPlaylist(SYSTEM_ALL_PLAYLIST_ID, [jayTrackId]);
        expect((await adapter.listPlaylistTracks(favId)).some((t) => t.id === jayTrackId)).toBe(
          false,
        );
        expect(
          (await adapter.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID)).some(
            (t) => t.id === jayTrackId,
          ),
        ).toBe(false);
      }

      // 监听目录持久化 CRUD
      await adapter.upsertWatchFolder({
        id: 'wf_1',
        folderPath: 'D:/Music/Lossless',
        enabled: true,
        lastScanAt: 123_456,
      });
      expect(await adapter.listWatchFolders()).toHaveLength(1);
    } finally {
      adapter.close();
    }

    // 重新打开同一 SQLite 文件验证持久化与 WAL 完整性
    const reopened = new SqliteLibraryAdapter(dbPath);
    try {
      expect(await reopened.listWatchFolders()).toHaveLength(1);
      expect(await reopened.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID)).toHaveLength(4);
    } finally {
      reopened.close();
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it('writes config atomically with fsync and recovers automatically from .bak when primary is corrupted on disk', async () => {
    const configDir = join(TMP_DESKTOP_ROOT, `config-${Date.now()}`);
    await mkdir(configDir, { recursive: true });

    const clock = new FakeClock(50_000);
    const storage = new FileConfigStorageAdapter({ configDir });
    const manager1 = new ConfigManager({ storage, clock });
    await manager1.load();

    await manager1.updateConfig((cfg) => ({
      ...cfg,
      general: { ...cfg.general, themeId: 'midnight-glass', fontSizePx: 18 },
      playback: { ...cfg.playback, audioExclusiveMode: true, replayGainMode: 'album' },
    }));

    // 确认原子写盘不残留任何 .tmp 文件
    const filesAfterWrite = await readdir(configDir);
    expect(filesAfterWrite.every((f) => !f.endsWith('.tmp'))).toBe(true);
    expect(existsSync(storage.primaryPath)).toBe(true);
    expect(existsSync(storage.backupPath)).toBe(true);

    // 模拟断电损坏主配置文件
    await writeFile(storage.primaryPath, '{"schemaVersion":1, CORRUPTED_TRUNCATED', 'utf8');

    const manager2 = new ConfigManager({ storage, clock });
    const recovered = await manager2.load();
    expect(recovered.recoveryStatus).toBe('recovered-from-backup');
    expect(recovered.config.general.themeId).toBe('midnight-glass');
    expect(recovered.config.general.fontSizePx).toBe(18);
    expect(recovered.config.playback.audioExclusiveMode).toBe(true);
    expect(recovered.config.playback.replayGainMode).toBe('album');

    await rm(configDir, { recursive: true, force: true });
  });

  it('integrates NativeMetadataAndProbeAdapter with Rust native addon and ffprobe across fixtures & local samples', async () => {
    const sandbox = join(TMP_DESKTOP_ROOT, `probe-${Date.now()}`);
    const cacheDir = join(sandbox, 'covers');
    await mkdir(sandbox, { recursive: true });

    const wavPath = join(sandbox, 'demo.wav');
    const wordLrcPath = join(sandbox, 'demo.lrc');
    await writeFile(wavPath, createMinimalWavBuffer());
    await writeFile(
      wordLrcPath,
      '[00:01.00]<00:01.00>摇<00:01.20>光<00:01.50>音<00:01.80>乐\n',
      'utf8',
    );

    const adapter = new NativeMetadataAndProbeAdapter({ artworkCacheDir: cacheDir });
    await adapter.writeMetadata(wavPath, { title: '适配器写入测试', artist: 'YG Core' });

    const scanned = await adapter.scanPaths([sandbox]);
    expect(scanned).toHaveLength(1);
    expect(scanned[0]?.title).toBe('适配器写入测试');
    expect(scanned[0]?.artist).toBe('YG Core');

    const lyrics = await adapter.readLyrics(wavPath);
    expect(lyrics.source).toBe('sidecar');
    expect(lyrics.format).toBe('enhanced-lrc');
    expect(lyrics.lines[0]?.text).toBe('摇光音乐');
    expect(lyrics.lines[0]?.syllables).toHaveLength(4);

    // 若本机存在 tmp/音乐资源 真实媒体样本，非破坏性探测其流参数（如杜比全景声 / FLAC 内嵌歌词）
    if (existsSync(REAL_SAMPLE_MEDIA_DIR)) {
      const flacSample = join(REAL_SAMPLE_MEDIA_DIR, '红色高跟鞋 - 蔡健雅.flac');
      if (existsSync(flacSample)) {
        const flacLyrics = await adapter.readLyrics(flacSample);
        expect(flacLyrics.source).toBe('embedded');
        expect(flacLyrics.lines.length).toBeGreaterThan(5);
      }

      const atmosSample = join(
        REAL_SAMPLE_MEDIA_DIR,
        '「杜比全景声+HIRES」朝焼けのスターマイン 动画 ⌈可塑性记忆⌋ ED AMV.m4a',
      );
      if (existsSync(atmosSample)) {
        const tech = await adapter.probeTechnicalInfo(atmosSample);
        expect(tech.audioStreams.length).toBeGreaterThanOrEqual(1);
        expect(tech.containerFormat.length).toBeGreaterThan(0);
      }
    }

    await rm(sandbox, { recursive: true, force: true });
  });
});
