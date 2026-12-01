import { SYSTEM_ALL_PLAYLIST_ID, type TrackRecord } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import { buildDeterministicTrackId, PlaylistService } from '../src/domain/playlist-rules.ts';
import type { ScannedMediaItem } from '../src/ports/index.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';
import { FakeLibraryRepository } from '../src/testing/fakes/fake-library-repository.ts';

function makeScanItem(
  overrides: Partial<ScannedMediaItem> & { filePath: string; title: string },
): ScannedMediaItem {
  return {
    filePath: overrides.filePath,
    cueTrackNo: overrides.cueTrackNo ?? 0,
    startMs: overrides.startMs ?? 0,
    endMs: overrides.endMs ?? null,
    mediaType: overrides.mediaType ?? 'audio',
    title: overrides.title,
    artist: overrides.artist ?? 'Default Artist',
    album: overrides.album ?? 'Default Album',
    durationMs: overrides.durationMs ?? 180_000,
    artworkHash: overrides.artworkHash ?? null,
    fileSize: overrides.fileSize ?? 1024,
    mtimeMs: overrides.mtimeMs ?? 1_700_000_000_000,
  };
}

function createServiceHarness() {
  const library = new FakeLibraryRepository();
  const clock = new FakeClock(1_000);
  let seq = 0;
  const service = new PlaylistService({
    library,
    clock,
    generateId: () => {
      seq += 1;
      return `pl_${seq}`;
    },
  });
  return { library, clock, service };
}

describe('PlaylistService domain rules', () => {
  it('enforces dual-belonging, deduplication, and top/bottom insert position', async () => {
    const { library, service } = createServiceHarness();
    await library.ensureSystemPlaylist(0);

    const created = await service.requestCreatePlaylist('我的最爱');
    expect(created.status).toBe('completed');
    if (created.status !== 'completed') return;
    const favId = created.playlist.id;

    // 首次在自定义歌单导入两首（顶部插入）
    const first = await service.importTracks(
      [
        makeScanItem({ filePath: 'D:\\Music\\a.flac', title: 'Song A' }),
        makeScanItem({ filePath: 'D:\\Music\\b.mp4', title: 'Video B', mediaType: 'video' }),
      ],
      { targetPlaylistId: favId, insertPosition: 'top' },
    );

    expect(first.addedToAllCount).toBe(2);
    expect(first.addedToTargetCount).toBe(2);

    // 重复导入 Song A + 新曲 Song C（顶部插入 -> C 应排最前，A 不重复）
    const second = await service.importTracks(
      [
        makeScanItem({ filePath: 'D:/Music/a.flac', title: 'Song A' }),
        makeScanItem({ filePath: 'D:/Music/c.mp3', title: 'Song C' }),
      ],
      { targetPlaylistId: favId, insertPosition: 'top' },
    );

    expect(second.addedToAllCount).toBe(1);
    expect(second.addedToTargetCount).toBe(1);

    const favTracks = await library.listPlaylistTracks(favId);
    expect(favTracks.map((t) => t.title)).toEqual(['Song C', 'Song A', 'Video B']);

    // 底部插入 Song D -> 应排最末
    await service.importTracks([makeScanItem({ filePath: 'D:/Music/d.m4a', title: 'Atmos D' })], {
      targetPlaylistId: favId,
      insertPosition: 'bottom',
    });

    const allTracks = await library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID);
    expect(allTracks.map((t) => t.title)).toEqual(['Song C', 'Song A', 'Video B', 'Atmos D']);
  });

  it('reuses user-edited metadata when re-importing across playlists and supports CUE virtual tracks', async () => {
    const { library, service } = createServiceHarness();
    await library.ensureSystemPlaylist(0);

    const pl1 = await service.requestCreatePlaylist('歌单1');
    const pl2 = await service.requestCreatePlaylist('歌单2');
    if (pl1.status !== 'completed' || pl2.status !== 'completed') return;

    await service.importTracks(
      [
        makeScanItem({ filePath: '/music/album.flac', cueTrackNo: 1, title: 'Raw Track 1' }),
        makeScanItem({ filePath: '/music/album.flac', cueTrackNo: 2, title: 'Raw Track 2' }),
      ],
      { targetPlaylistId: pl1.playlist.id, insertPosition: 'top' },
    );

    const track1Id = buildDeterministicTrackId('/music/album.flac', 1);
    const existingTrack1 = await library.getTrackById(track1Id);
    expect(existingTrack1).not.toBeNull();
    if (existingTrack1 === null) return;

    // 模拟用户在曲库中手工编辑了元数据
    const editedTrack1: TrackRecord = {
      ...existingTrack1,
      title: '用户修订标题',
      artist: '用户修订歌手',
      hasUserEditedMetadata: true,
    };
    await library.upsertTracks([editedTrack1]);

    // 在另一歌单再次导入同一文件，必须保留用户修订元数据而不被原始扫描覆盖
    const reimport = await service.importTracks(
      [makeScanItem({ filePath: '/music/album.flac', cueTrackNo: 1, title: 'Raw Track 1' })],
      { targetPlaylistId: pl2.playlist.id, insertPosition: 'top' },
    );

    expect(reimport.reusedEditedMetadataCount).toBe(1);
    expect(reimport.addedToAllCount).toBe(0);
    expect(reimport.addedToTargetCount).toBe(1);

    const trackAfter = await library.getTrackById(track1Id);
    expect(trackAfter?.title).toBe('用户修订标题');
    expect(trackAfter?.artist).toBe('用户修订歌手');

    // 验证同一物理文件的两个 CUE 分轨互不覆盖
    const allTracks = await library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID);
    expect(allTracks).toHaveLength(2);
  });

  it('intercepts duplicate playlist names with blur lock, confirm/cancel flow, and system playlist protection', async () => {
    const { library, service } = createServiceHarness();
    await library.ensureSystemPlaylist(0);

    const created = await service.requestCreatePlaylist('ACG 收藏');
    expect(created.status).toBe('completed');

    // 创建同名歌单 -> 拦截并加失焦锁
    const dupCreate = await service.requestCreatePlaylist('ACG 收藏');
    expect(dupCreate.status).toBe('needs-confirmation');
    expect(service.isBlurLocked()).toBe(true);

    // 点击“不要！”取消并解锁
    service.cancelDuplicateAction();
    expect(service.isBlurLocked()).toBe(false);
    expect(await library.listPlaylists()).toHaveLength(2);

    // 再次尝试同名并点击“是的”确认放行
    const dupAgain = await service.requestCreatePlaylist('ACG 收藏');
    expect(dupAgain.status).toBe('needs-confirmation');
    const confirmed = await service.confirmDuplicateAction();
    expect(confirmed).not.toBeNull();
    expect(confirmed?.name).toBe('ACG 收藏');
    expect(service.isBlurLocked()).toBe(false);
    expect(await library.listPlaylists()).toHaveLength(3);

    // 禁止删除默认歌单“全部歌曲”
    const delSystem = await service.deletePlaylist(SYSTEM_ALL_PLAYLIST_ID, SYSTEM_ALL_PLAYLIST_ID);
    expect(delSystem.deleted).toBe(false);
    expect(delSystem.reason).toBe('system-playlist-protected');

    // 删除当前正在查看的自定义歌单 -> 自动回退全部歌曲，且不删曲库中的歌曲
    if (created.status !== 'completed') return;
    await service.importTracks([makeScanItem({ filePath: '/a.flac', title: 'Keep Me' })], {
      targetPlaylistId: created.playlist.id,
      insertPosition: 'top',
    });

    const delCustom = await service.deletePlaylist(created.playlist.id, created.playlist.id);
    expect(delCustom.deleted).toBe(true);
    expect(delCustom.fallbackPlaylistId).toBe(SYSTEM_ALL_PLAYLIST_ID);
    expect(await library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID)).toHaveLength(1);
  });

  it('applies scoped track removal and filters available target playlists', async () => {
    const { library, service } = createServiceHarness();
    await library.ensureSystemPlaylist(0);

    const plA = await service.requestCreatePlaylist('歌单 A');
    const plB = await service.requestCreatePlaylist('歌单 B');
    if (plA.status !== 'completed' || plB.status !== 'completed') return;

    const available = await service.getAvailableTargetPlaylists(plA.playlist.id);
    expect(available.map((p) => p.id)).toEqual([plB.playlist.id]);

    const imported = await service.importTracks(
      [makeScanItem({ filePath: '/song.mp3', title: 'Shared Song' })],
      { targetPlaylistId: plA.playlist.id, insertPosition: 'top' },
    );
    const trackId = imported.importedTrackIds[0];
    expect(trackId).toBeDefined();
    if (trackId === undefined) return;

    await service.addTracksToPlaylist(plB.playlist.id, [trackId], 'top');

    // 从自定义歌单 A 移除：仅解除与 A 的关联，B 与全部歌曲仍保留
    const removeFromA = await service.removeTracksFromPlaylist(plA.playlist.id, [trackId]);
    expect(removeFromA.scope).toBe('current-playlist');
    expect(await library.listPlaylistTracks(plA.playlist.id)).toHaveLength(0);
    expect(await library.listPlaylistTracks(plB.playlist.id)).toHaveLength(1);
    expect(await library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID)).toHaveLength(1);

    // 从“全部歌曲”删除：从所有歌单彻底移除
    const removeFromAll = await service.removeTracksFromPlaylist(SYSTEM_ALL_PLAYLIST_ID, [trackId]);
    expect(removeFromAll.scope).toBe('all-playlists');
    expect(await library.listPlaylistTracks(SYSTEM_ALL_PLAYLIST_ID)).toHaveLength(0);
    expect(await library.listPlaylistTracks(plB.playlist.id)).toHaveLength(0);
  });
});
