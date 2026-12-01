import {
  type LyricsDocument,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
  UNKNOWN_ALBUM_NAME,
  UNKNOWN_ARTIST_NAME,
} from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import {
  aggregateAlbums,
  aggregateArtists,
  LibraryNavigationMachine,
} from '../src/domain/navigation-machine.ts';
import { PlaybackController } from '../src/domain/playback-controller.ts';
import type { LoadTrackOptions } from '../src/ports/index.ts';
import { ConfigManager } from '../src/services/config-manager.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';
import { FakeConfigStorage } from '../src/testing/fakes/fake-config-storage.ts';
import { FakePlaybackEngine } from '../src/testing/fakes/fake-playback-engine.ts';

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveFn?.(value);
    },
  };
}

function makeTrack(
  id: string,
  title: string,
  artist = '歌手',
  album = '专辑',
  durationMs = 240_000,
): TrackRecord {
  return {
    id,
    filePath: `/media/${id}.flac`,
    cueTrackNo: 0,
    startMs: 0,
    endMs: null,
    mediaType: 'audio',
    title,
    titleSortKey: title.toLocaleLowerCase('zh-CN'),
    artist,
    artistSortKey: artist.toLocaleLowerCase('zh-CN'),
    album,
    albumSortKey: album.toLocaleLowerCase('zh-CN'),
    durationMs,
    artworkHash: `art_${id}`,
    fileSize: 4096,
    mtimeMs: 1000,
    isMissing: false,
    hasUserEditedMetadata: false,
  };
}

class ControllablePlaybackEngine extends FakePlaybackEngine {
  private readonly pendingLoads = new Map<string, Deferred<void>>();

  public holdLoadFor(trackId: string): Deferred<void> {
    const deferred = createDeferred<void>();
    this.pendingLoads.set(trackId, deferred);
    return deferred;
  }

  public override async loadTrack(track: TrackRecord, options: LoadTrackOptions): Promise<void> {
    const held = this.pendingLoads.get(track.id);
    if (held !== undefined) {
      this.pendingLoads.delete(track.id);
      await held.promise;
    }
    await super.loadTrack(track, options);
  }
}

describe('Startup Checkpoint Recovery & User Preemption Yield', () => {
  it('restores exact track and progress when present, relocates if reordered, and falls back when removed', async () => {
    const clock = new FakeClock(1_000);
    const storage = new FakeConfigStorage();
    const configManager = new ConfigManager({ storage, clock });
    await configManager.load();

    const t1 = makeTrack('t1', '第一首');
    const t2 = makeTrack('t2', '第二首');
    const t3 = makeTrack('t3', '第三首');

    await configManager.updateConfig((cfg) => ({
      ...cfg,
      playback: { ...cfg.playback, rememberPlaybackProgress: true, autoPlayOnStartup: false },
      checkpoint: {
        ...cfg.checkpoint,
        currentTrackId: 't2',
        sourceIndex: 1,
        positionMs: 88_000,
        volume: 55,
        playMode: 'shuffle',
      },
    }));

    // 场景 1：列表顺位变化（t2 移到第 0 位）仍精确找回 t2 并恢复进度，且按设置保持暂停就绪
    const playback1 = new FakePlaybackEngine();
    const ctrl1 = new PlaybackController({ playback: playback1, configManager, clock });
    const status1 = await ctrl1.restoreFromCheckpoint(async () => [t2, t1, t3]);

    expect(status1).toBe('restored');
    expect(ctrl1.getState().currentTrack?.id).toBe('t2');
    expect(ctrl1.getState().positionMs).toBe(88_000);
    expect(ctrl1.getState().status).toBe('paused');
    expect(ctrl1.getState().volume).toBe(55);
    expect(ctrl1.getState().playMode).toBe('shuffle');

    // 场景 2：原曲目 t2 被移除，顺延定位原索引 1 的下一首 t3，进度归零且开启自动播放时开播
    await configManager.updateConfig((cfg) => ({
      ...cfg,
      playback: { ...cfg.playback, autoPlayOnStartup: true },
    }));
    const playback2 = new FakePlaybackEngine();
    const ctrl2 = new PlaybackController({ playback: playback2, configManager, clock });
    const status2 = await ctrl2.restoreFromCheckpoint(async () => [t1, t3]);

    expect(status2).toBe('restored');
    expect(ctrl2.getState().currentTrack?.id).toBe('t3');
    expect(ctrl2.getState().positionMs).toBe(0);
    expect(ctrl2.getState().status).toBe('playing');

    // 场景 3：原曲目为末曲被移除，回退到上一首 t1
    await configManager.updateConfig((cfg) => ({
      ...cfg,
      checkpoint: { ...cfg.checkpoint, currentTrackId: 't3', sourceIndex: 2 },
    }));
    const playback3 = new FakePlaybackEngine();
    const ctrl3 = new PlaybackController({ playback: playback3, configManager, clock });
    const status3 = await ctrl3.restoreFromCheckpoint(async () => [t1]);

    expect(status3).toBe('restored');
    expect(ctrl3.getState().currentTrack?.id).toBe('t1');
  });

  it('yields immediately when user manually plays another track during async startup recovery', async () => {
    const clock = new FakeClock(1_000);
    const storage = new FakeConfigStorage();
    const configManager = new ConfigManager({ storage, clock });
    await configManager.load();

    await configManager.updateConfig((cfg) => ({
      ...cfg,
      checkpoint: {
        ...cfg.checkpoint,
        currentTrackId: 'old_track',
        sourceIndex: 0,
        positionMs: 60_000,
      },
    }));

    const playback = new ControllablePlaybackEngine();
    const controller = new PlaybackController({ playback, configManager, clock });

    const oldTrack = makeTrack('old_track', '上次断点曲目');
    const userTrack = makeTrack('user_pick', '用户抢先点歌');
    const slowSourceFetch = createDeferred<readonly TrackRecord[]>();

    // 启动异步恢复（尚在等待读取上次来源歌单）
    const recoveryPromise = controller.restoreFromCheckpoint(() => slowSourceFetch.promise);

    // 恢复未完成期间，用户主动双击播放新歌
    await controller.playTrackFromList([userTrack], 'user_pick', {
      kind: 'playlist',
      playlistId: 'custom_1',
    });

    // 迟到的启动恢复数据返回 -> 必须自动让步，不得覆盖用户的新歌曲与进度
    slowSourceFetch.resolve([oldTrack]);
    const recoveryResult = await recoveryPromise;

    expect(recoveryResult).toBe('yielded-to-user');
    expect(controller.getState().startupRecoveryStatus).toBe('yielded-to-user');
    expect(controller.getState().currentTrack?.id).toBe('user_pick');
    expect(controller.getState().positionMs).toBe(0);
    expect(controller.getState().status).toBe('playing');
  });
});

describe('Async Epoch Anti-Stale Protection (Rapid Track / Playlist / Album / Artist Switching)', () => {
  it('discards out-of-order track loads, stale lyrics, and stale ended events on rapid track switching', async () => {
    const clock = new FakeClock(1_000);
    const storage = new FakeConfigStorage();
    const configManager = new ConfigManager({ storage, clock });
    await configManager.load();

    const playback = new ControllablePlaybackEngine();
    const lyricsDeferreds = new Map<string, Deferred<LyricsDocument>>();

    const controller = new PlaybackController({
      playback,
      configManager,
      clock,
      loadLyrics: (track) => {
        const d = createDeferred<LyricsDocument>();
        lyricsDeferreds.set(track.id, d);
        return d.promise;
      },
    });

    const trackA = makeTrack('A', '慢速切歌 A');
    const trackB = makeTrack('B', '最终目标 B');
    const source = { kind: 'playlist' as const, playlistId: SYSTEM_ALL_PLAYLIST_ID };

    // A 加载被人为挂起，紧接着快速切到 B
    const holdA = playback.holdLoadFor('A');
    const loadAPromise = controller.playTrackFromList([trackA, trackB], 'A', source);
    await controller.playTrackFromList([trackA, trackB], 'B', source);

    // B 的歌词先返回，之后慢速的 A 加载才迟到完成
    lyricsDeferreds.get('B')?.resolve({
      format: 'lrc',
      source: 'sidecar',
      lines: [{ startMs: 0, text: 'Track B Lyrics' }],
    });
    holdA.resolve();
    await loadAPromise;
    await Promise.resolve();

    // 模拟迟到的 A 播放结束事件，也不应串台切走 B
    playback.emit({ type: 'ended', trackId: 'A' });
    await Promise.resolve();

    expect(controller.getState().currentTrack?.id).toBe('B');
    expect(controller.getState().currentLyrics?.lines[0]?.text).toBe('Track B Lyrics');
    expect(controller.getState().status).toBe('playing');
  });

  it('prevents stale overwrite on rapid playlist/album/artist switching and caches album covers except unknown album', async () => {
    const nav = new LibraryNavigationMachine();
    const trackA = makeTrack('1', '曲目一', '陈致逸', '原神精选');
    const trackB = makeTrack('2', '曲目二', '', '');
    const trackC = makeTrack('3', '曲目三', '蔡健雅', '爱之歌');

    // 验证专辑与歌手聚合：中文排序 + 未知项固定排在末尾
    const albums = aggregateAlbums([trackB, trackA, trackC]);
    expect(albums.map((a) => a.name)).toEqual(['爱之歌', '原神精选', UNKNOWN_ALBUM_NAME]);
    expect(albums[2]?.firstArtworkHash).toBeNull();

    const artists = aggregateArtists([trackB, trackA, trackC]);
    expect(artists.map((a) => a.name)).toEqual(['蔡健雅', '陈致逸', UNKNOWN_ARTIST_NAME]);

    // 快速连续切换歌单：pl_slow 迟于 pl_fast 返回时被彻底丢弃
    const slowPl = createDeferred<readonly TrackRecord[]>();
    const pSlow = nav.selectPlaylist('pl_slow', () => slowPl.promise);
    const pFast = nav.selectPlaylist('pl_fast', async () => [trackC]);

    expect(await pFast).toBe(true);
    slowPl.resolve([trackA]);
    expect(await pSlow).toBe(false);
    expect(nav.getState().activePlaylistId).toBe('pl_fast');
    expect(nav.getState().activePlaylistTracks.map((t) => t.id)).toEqual(['3']);

    // 专辑封面提取缓存命中，且“未知专辑”绝不触发封面读取
    let coverReadCount = 0;
    const readCover = async (track: TrackRecord) => {
      coverReadCount += 1;
      return track.artworkHash;
    };

    await nav.selectAlbum('原神精选', async () => [trackA], readCover);
    await nav.selectAlbum('原神精选', async () => [trackA], readCover);
    expect(coverReadCount).toBe(1);
    expect(nav.getState().activeAlbumCoverHash).toBe('art_1');

    await nav.selectAlbum(UNKNOWN_ALBUM_NAME, async () => [trackB], readCover);
    expect(coverReadCount).toBe(1);
    expect(nav.getState().activeAlbumCoverHash).toBeNull();

    // 快速切回专辑列表后，迟到的详情加载被丢弃
    const slowAlbum = createDeferred<readonly TrackRecord[]>();
    const pendingAlbum = nav.selectAlbum('爱之歌', () => slowAlbum.promise);
    nav.backToAlbumList();
    slowAlbum.resolve([trackC]);
    expect(await pendingAlbum).toBe(false);
    expect(nav.getState().activeAlbumName).toBeNull();

    // 快速切换歌手防串台
    const slowArtist = createDeferred<readonly TrackRecord[]>();
    const aSlow = nav.selectArtist('陈致逸', () => slowArtist.promise);
    const aFast = nav.selectArtist('蔡健雅', async () => [trackC]);
    expect(await aFast).toBe(true);
    slowArtist.resolve([trackA]);
    expect(await aSlow).toBe(false);
    expect(nav.getState().activeArtistName).toBe('蔡健雅');
  });
});
