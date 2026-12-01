import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeDesktopHost } from '@yg-music/core/testing';
import { SYSTEM_ALL_PLAYLIST_ID, UNKNOWN_ALBUM_NAME, UNKNOWN_ARTIST_NAME } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import { DesktopAppRuntime } from '../src/index.ts';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CURRENT_DIR, '../../..');
const TMP_RUNTIME_ROOT = resolve(REPO_ROOT, 'tmp/test-fixtures/runtime-5a');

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

describe('DesktopAppRuntime Milestone 5A end-to-end integration', () => {
  it('handles duplicate playlist strong-confirm, in-modal create, album/artist aggregation, scoped removal, and lossless lofty metadata write', async () => {
    const sandbox = join(TMP_RUNTIME_ROOT, `run-${Date.now()}`);
    const userDataDir = join(sandbox, 'user-data');
    const mediaDir = join(sandbox, 'media');
    await mkdir(userDataDir, { recursive: true });
    await mkdir(mediaDir, { recursive: true });

    const track1Path = join(mediaDir, '红尘客栈 - 周杰伦.wav');
    const track2Path = join(mediaDir, '红色高跟鞋 - 蔡健雅.wav');
    const track3Path = join(mediaDir, 'untagged.wav');
    await writeFile(track1Path, createMinimalWavBuffer());
    await writeFile(track2Path, createMinimalWavBuffer());
    await writeFile(track3Path, createMinimalWavBuffer());

    const revealedPaths: string[] = [];
    const runtime = new DesktopAppRuntime({
      userDataDir,
      desktopHost: new FakeDesktopHost(),
      forceFallbackEngine: true,
      audioNullForTest: true,
      revealInFolder: (filePath) => {
        revealedPaths.push(filePath);
      },
      onSnapshotChanged: () => {},
      onVideoFrame: () => {},
      onWebMediaCommand: () => {},
    });

    try {
      await runtime.initialize();

      // 1. 先给测试 WAV 写入初始元数据以便验证中文专辑/歌手拼音聚合
      await runtime.metadata.writeMetadata(track1Path, {
        title: '红尘客栈',
        artist: '周杰伦',
        album: '十二新作',
      });
      await runtime.metadata.writeMetadata(track2Path, {
        title: '红色高跟鞋',
        artist: '蔡健雅',
        album: '若你碰到他',
      });

      const imported = await runtime.importPaths([mediaDir], SYSTEM_ALL_PLAYLIST_ID);
      expect(imported.addedCount).toBe(3);

      // 2. 验证专辑与歌手中文拼音聚合（未知项固定置底）
      expect(imported.snapshot.albums.map((a) => a.name)).toEqual([
        '若你碰到他',
        '十二新作',
        UNKNOWN_ALBUM_NAME,
      ]);
      expect(imported.snapshot.artists.map((a) => a.name)).toEqual([
        '蔡健雅',
        '周杰伦',
        UNKNOWN_ARTIST_NAME,
      ]);

      // 3. 专辑与歌手二级下钻与返回（含 Epoch 状态机）
      const albumDetail = await runtime.selectAlbum('十二新作');
      expect(albumDetail.navigation.section).toBe('albums');
      expect(albumDetail.navigation.activeAlbumName).toBe('十二新作');
      expect(albumDetail.activeTracks).toHaveLength(1);
      expect(albumDetail.activeTracks[0]?.title).toBe('红尘客栈');

      const backAlbums = await runtime.backToAlbumList();
      expect(backAlbums.navigation.activeAlbumName).toBeNull();
      expect(backAlbums.activeTracks).toHaveLength(0);

      const artistDetail = await runtime.selectArtist('蔡健雅');
      expect(artistDetail.navigation.activeArtistName).toBe('蔡健雅');
      expect(artistDetail.activeTracks.map((t) => t.title)).toEqual(['红色高跟鞋']);

      // 4. 歌单新建、同名强确认拦截（取消 -> 再试 -> 确认）与弹窗内不切换新建
      const createdA = await runtime.requestCreatePlaylist('无损精选', { switchToCreated: true });
      expect(createdA.result.status).toBe('completed');
      if (createdA.result.status !== 'completed') return;
      const plAId = createdA.result.playlist.id;
      expect(createdA.snapshot.activePlaylistId).toBe(plAId);

      // 在「添加到歌单」弹窗内快捷新建同名歌单 -> 触发强确认且不切走后台视图
      const dupReq = await runtime.requestCreatePlaylist('无损精选', { switchToCreated: false });
      expect(dupReq.result.status).toBe('needs-confirmation');
      expect(dupReq.snapshot.pendingDuplicatePlaylist).not.toBeNull();

      const cancelledSnap = await runtime.cancelDuplicatePlaylistAction();
      expect(cancelledSnap.pendingDuplicatePlaylist).toBeNull();
      expect(cancelledSnap.playlists).toHaveLength(2);

      // 再次快捷新建不同名歌单且保持不切换
      const quickB = await runtime.requestCreatePlaylist('通勤歌单', { switchToCreated: false });
      expect(quickB.result.status).toBe('completed');
      if (quickB.result.status !== 'completed') return;
      const plBId = quickB.result.playlist.id;
      expect(quickB.snapshot.activePlaylistId).toBe(plAId);

      // 重命名并触发同名强确认放行
      const dupRename = await runtime.requestRenamePlaylist(plBId, '无损精选');
      expect(dupRename.result.status).toBe('needs-confirmation');
      const confirmedRename = await runtime.confirmDuplicatePlaylistAction();
      expect(confirmedRename.playlist?.name).toBe('无损精选');
      expect(confirmedRename.snapshot.pendingDuplicatePlaylist).toBeNull();

      // 5. 添加曲目到自定义歌单 & 差异化作用域移除
      const allSnap = await runtime.selectPlaylist(SYSTEM_ALL_PLAYLIST_ID);
      const jayTrack = allSnap.activeTracks.find((t) => t.artist === '周杰伦');
      const tanyaTrack = allSnap.activeTracks.find((t) => t.artist === '蔡健雅');
      expect(jayTrack).toBeDefined();
      expect(tanyaTrack).toBeDefined();
      if (jayTrack === undefined || tanyaTrack === undefined) return;

      const added = await runtime.addTracksToPlaylist(plAId, [jayTrack.id, tanyaTrack.id]);
      expect(added.addedCount).toBe(2);
      expect(added.snapshot.playlistTrackCounts[plAId]).toBe(2);

      // 从自定义歌单移出 1 首 -> 全部歌曲仍保留 3 首
      const removedFromCustom = await runtime.removeTracksFromPlaylist(plAId, [jayTrack.id]);
      expect(removedFromCustom.result.scope).toBe('current-playlist');
      expect(removedFromCustom.snapshot.playlistTrackCounts[plAId]).toBe(1);
      expect(removedFromCustom.snapshot.playlistTrackCounts[SYSTEM_ALL_PLAYLIST_ID]).toBe(3);

      // 6. 播放曲目后通过「音乐信息」读取详情并无损直写修改元数据 + 内嵌歌词
      await runtime.playTrackFromSource(
        { kind: 'playlist', playlistId: SYSTEM_ALL_PLAYLIST_ID },
        tanyaTrack.id,
      );

      const detail = await runtime.getTrackDetail(tanyaTrack.id);
      expect(detail).not.toBeNull();
      expect(detail?.editable).toBe(true);
      expect(detail?.fileExists).toBe(true);

      const saved = await runtime.saveTrackMetadata(tanyaTrack.id, {
        title: '红色高跟鞋 (Hi-Res 修订版)',
        artist: '蔡健雅',
        album: '经典精选',
        year: 2009,
        genre: 'Pop',
        lyrics: '[00:01.00]该怎么去形容你最贴切',
      });
      expect(saved.ok).toBe(true);
      expect(saved.track?.title).toBe('红色高跟鞋 (Hi-Res 修订版)');
      expect(saved.track?.hasUserEditedMetadata).toBe(true);
      // 当前播放曲目及歌词实时同步
      expect(saved.snapshot.playback.currentTrack?.title).toBe('红色高跟鞋 (Hi-Res 修订版)');
      expect(saved.snapshot.playback.currentLyrics?.lines[0]?.text).toBe('该怎么去形容你最贴切');

      // 复查磁盘文件确实已完成 lofty 无损直写
      const reRead = await runtime.getTrackDetail(tanyaTrack.id);
      expect(reRead?.year).toBe(2009);
      expect(reRead?.genre).toBe('Pop');
      expect(reRead?.lyricsSource).toBe('embedded');

      // 7. 打开所在文件夹回调验证
      const revealRes = await runtime.revealTrackInFolder(tanyaTrack.id);
      expect(revealRes.ok).toBe(true);
      expect(revealedPaths).toEqual([tanyaTrack.filePath]);

      // 8. 删除自定义歌单：自动回退全部歌曲且保留曲目；系统默认歌单受保护
      await runtime.selectPlaylist(plAId);
      const delSystem = await runtime.deletePlaylist(SYSTEM_ALL_PLAYLIST_ID);
      expect(delSystem.result.deleted).toBe(false);

      const delCustom = await runtime.deletePlaylist(plAId);
      expect(delCustom.result.deleted).toBe(true);
      expect(delCustom.result.fallbackPlaylistId).toBe(SYSTEM_ALL_PLAYLIST_ID);
      expect(delCustom.snapshot.activePlaylistId).toBe(SYSTEM_ALL_PLAYLIST_ID);
      expect(delCustom.snapshot.playlistTrackCounts[SYSTEM_ALL_PLAYLIST_ID]).toBe(3);

      // 9. 从全部歌曲彻底移除正在播放的曲目 -> 自动清空队列中该曲目并停止播放
      const removeAll = await runtime.removeTracksFromPlaylist(SYSTEM_ALL_PLAYLIST_ID, [
        tanyaTrack.id,
      ]);
      expect(removeAll.result.scope).toBe('all-playlists');
      expect(removeAll.snapshot.playlistTrackCounts[SYSTEM_ALL_PLAYLIST_ID]).toBe(2);
      expect(removeAll.snapshot.playback.currentTrack).toBeNull();
      expect(removeAll.snapshot.playback.status).toBe('stopped');
    } finally {
      runtime.dispose();
      await rm(sandbox, { recursive: true, force: true });
    }
  });
});
