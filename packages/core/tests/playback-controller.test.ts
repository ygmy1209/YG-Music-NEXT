import { type MediaType, SYSTEM_ALL_PLAYLIST_ID, type TrackRecord } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import { FILTER_TOAST_DURATION_MS, PlaybackController } from '../src/domain/playback-controller.ts';
import { ConfigManager } from '../src/services/config-manager.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';
import { FakeConfigStorage } from '../src/testing/fakes/fake-config-storage.ts';
import { FakeDesktopHost } from '../src/testing/fakes/fake-desktop-host.ts';
import { FakePlaybackEngine } from '../src/testing/fakes/fake-playback-engine.ts';

function makeTrack(id: string, mediaType: MediaType = 'audio', durationMs = 200_000): TrackRecord {
  return {
    id,
    filePath: `/media/${id}.${mediaType === 'audio' ? 'flac' : 'mp4'}`,
    cueTrackNo: 0,
    startMs: 0,
    endMs: null,
    mediaType,
    title: `Track ${id}`,
    titleSortKey: `track ${id}`,
    artist: 'Artist',
    artistSortKey: 'artist',
    album: 'Album',
    albumSortKey: 'album',
    durationMs,
    artworkHash: `hash_${id}`,
    fileSize: 2048,
    mtimeMs: 1000,
    isMissing: false,
    hasUserEditedMetadata: false,
  };
}

async function createPlaybackHarness(options?: { readonly randomValues?: readonly number[] }) {
  const clock = new FakeClock(10_000);
  const storage = new FakeConfigStorage();
  const configManager = new ConfigManager({ storage, clock });
  await configManager.load();

  const playback = new FakePlaybackEngine();
  const desktopHost = new FakeDesktopHost();

  let randIndex = 0;
  const values = options?.randomValues ?? [0.1, 0.7, 0.3];
  const controller = new PlaybackController({
    playback,
    configManager,
    clock,
    desktopHost,
    random: () => {
      const value = values[randIndex % values.length] ?? 0;
      randIndex += 1;
      return value;
    },
  });

  return { clock, storage, configManager, playback, desktopHost, controller };
}

describe('PlaybackController (4 Play Modes, Media Filter, Volume/Seek, Error & Taskbar)', () => {
  it('supports playAll and cycles all 4 play modes with deterministic shuffle history', async () => {
    const { controller } = await createPlaybackHarness({ randomValues: [0.9, 0.0] });
    const tracks = [makeTrack('a1'), makeTrack('a2'), makeTrack('a3')];
    const source = { kind: 'playlist' as const, playlistId: SYSTEM_ALL_PLAYLIST_ID };

    // 无曲目时点击播放/暂停保持停止态，不误切 playing
    await controller.togglePlayPause();
    expect(controller.getState().status).toBe('idle');

    // 播放全部 -> 列表循环，播放首曲
    await controller.playAll(tracks, source);
    expect(controller.getState().playMode).toBe('list-loop');
    expect(controller.getState().mediaFilter).toBe('all');
    expect(controller.getState().currentTrack?.id).toBe('a1');

    // list-loop: 首曲点上一首循环至末尾，末尾点下一首循环至首曲
    await controller.previous();
    expect(controller.getState().currentTrack?.id).toBe('a3');
    await controller.next();
    expect(controller.getState().currentTrack?.id).toBe('a1');

    // 切单曲循环: 自然播完重播当前曲，手动下一首仍切下曲
    expect(await controller.cyclePlayMode()).toBe('single-loop');
    await controller.next({ fromTrackEnded: true });
    expect(controller.getState().currentTrack?.id).toBe('a1');
    await controller.next();
    expect(controller.getState().currentTrack?.id).toBe('a2');

    // 切随机播放: 不连续重复当前曲，且上一首按随机历史栈回退
    expect(await controller.cyclePlayMode()).toBe('shuffle');
    await controller.next();
    const shuffledTrackId = controller.getState().currentTrack?.id;
    expect(shuffledTrackId).not.toBe('a2');
    await controller.previous();
    expect(controller.getState().currentTrack?.id).toBe('a2');

    // 切顺序播放: 播完最后一首自动停止
    expect(await controller.cyclePlayMode()).toBe('sequential');
    await controller.selectTrackInQueue('a3');
    await controller.next({ fromTrackEnded: true });
    expect(controller.getState().status).toBe('stopped');
  });

  it('links real-time media filter with auto-handoff and 2s rejection toast when type is absent', async () => {
    const { clock, controller } = await createPlaybackHarness();
    const mixed = [makeTrack('m1', 'audio'), makeTrack('v1', 'video'), makeTrack('m2', 'audio')];
    const source = { kind: 'playlist' as const, playlistId: SYSTEM_ALL_PLAYLIST_ID };

    await controller.playAll(mixed, source);
    expect(controller.getState().currentTrack?.id).toBe('m1');

    // 切换到“视频”：当前播的是音频 -> 自动跳播筛选后第一首视频 v1
    const toVideo = await controller.setMediaFilter('video');
    expect(toVideo).toEqual({ changed: true, rejected: false, autoSwitchedTrackId: 'v1' });
    expect(controller.getState().filteredQueue.map((t) => t.id)).toEqual(['v1']);
    expect(controller.getState().currentTrack?.id).toBe('v1');

    // 切换到“音乐”：自动跳播 m1，且上下曲仅在 [m1, m2] 间流转
    const toAudio = await controller.setMediaFilter('audio');
    expect(toAudio).toEqual({ changed: true, rejected: false, autoSwitchedTrackId: 'm1' });
    await controller.next();
    expect(controller.getState().currentTrack?.id).toBe('m2');
    await controller.next();
    expect(controller.getState().currentTrack?.id).toBe('m1');

    // 切回纯音频歌单后尝试切“视频” -> 拒绝切换并弹出 2 秒提示“歌单中没有视频哦~”
    const audioOnly = [makeTrack('only1', 'audio')];
    await controller.playAll(audioOnly, source);
    const rejectedVideo = await controller.setMediaFilter('video');
    expect(rejectedVideo).toEqual({
      changed: false,
      rejected: true,
      message: '歌单中没有视频哦~',
    });
    expect(controller.getState().mediaFilter).toBe('all');
    expect(controller.getState().filterToast?.message).toBe('歌单中没有视频哦~');

    clock.advanceBy(FILTER_TOAST_DURATION_MS - 1);
    expect(controller.getState().filterToast).not.toBeNull();
    clock.advanceBy(1);
    expect(controller.getState().filterToast).toBeNull();

    // 纯视频歌单尝试切“音乐” -> 拒绝并提示“歌单中没有音乐哦~”
    await controller.playAll([makeTrack('vid1', 'video')], source);
    const rejectedAudio = await controller.setMediaFilter('audio');
    expect(rejectedAudio).toEqual({
      changed: false,
      rejected: true,
      message: '歌单中没有音乐哦~',
    });
  });

  it('commits preview seek once on release/blur, remembers mute volume, and guards error auto-skip', async () => {
    const { configManager, playback, desktopHost, controller } = await createPlaybackHarness();
    const tracks = [makeTrack('s1', 'audio', 100_000), makeTrack('s2', 'audio', 100_000)];
    await controller.playAll(tracks, { kind: 'playlist', playlistId: SYSTEM_ALL_PLAYLIST_ID });

    // 拖拽预览进度不频繁跳播，松手或窗口失焦一次性提交
    controller.startSeekPreview(25_000);
    controller.updateSeekPreview(50_000);
    expect(playback.positionMs).toBe(0);

    controller.startVolumeDrag();
    expect(controller.getState().volumeDragging).toBe(true);
    await controller.handleWindowBlur();
    expect(controller.getState().volumeDragging).toBe(false);
    expect(controller.getState().seekPreviewMs).toBeNull();
    expect(playback.positionMs).toBe(50_000);

    // 静音记忆原音量，取消静音精准恢复；调大音量自动解除静音
    await controller.setVolume(37, { immediate: true });
    await controller.toggleMute();
    expect(controller.getState().muted).toBe(true);
    await controller.toggleMute();
    expect(controller.getState().muted).toBe(false);
    expect(controller.getState().volume).toBe(37);

    await controller.toggleMute();
    await controller.setVolume(20, { immediate: true });
    expect(controller.getState().muted).toBe(false);
    expect(controller.getState().volume).toBe(20);

    // 任务栏整数百分比节流同步：当前已在 50%，50.1%/50.9% 均去重，仅在 51% 与 52% 触发，报错/切歌重置 null
    desktopHost.taskbarProgressHistory.length = 0;
    playback.emit({ type: 'time-update', positionMs: 50_100, durationMs: 100_000 });
    playback.emit({ type: 'time-update', positionMs: 50_900, durationMs: 100_000 });
    playback.emit({ type: 'time-update', positionMs: 51_000, durationMs: 100_000 });
    playback.emit({ type: 'time-update', positionMs: 51_999, durationMs: 100_000 });
    playback.emit({ type: 'time-update', positionMs: 52_000, durationMs: 100_000 });
    await Promise.resolve();
    expect(desktopHost.taskbarProgressHistory).toEqual([0.51, 0.52]);

    // 默认关闭出错自动切歌 -> 报错立即回归 stopped 不假死，并清空任务栏进度
    playback.emit({ type: 'error', trackId: 's1', reason: 'decode-error' });
    await Promise.resolve();
    expect(controller.getState().status).toBe('stopped');
    expect(controller.getState().currentTrack?.id).toBe('s1');
    expect(desktopHost.taskbarProgressHistory.at(-1)).toBeNull();

    // 开启出错自动切歌 -> 自动跳播下一首 s2
    await configManager.updateConfig((cfg) => ({
      ...cfg,
      playback: { ...cfg.playback, autoSkipOnError: true },
    }));
    playback.emit({ type: 'error', trackId: 's1', reason: 'file-missing' });
    await new Promise((r) => setTimeout(r, 0));
    expect(controller.getState().currentTrack?.id).toBe('s2');
    expect(controller.getState().status).toBe('playing');
  });

  it('syncs edited track metadata and removed tracks cleanly inside active playback queue', async () => {
    const { controller, playback } = await createPlaybackHarness();
    const s1 = makeTrack('s1', 'audio');
    const s2 = makeTrack('s2', 'audio');
    const source = { kind: 'playlist' as const, playlistId: 'pl_1' };

    await controller.playTrackFromList([s1, s2], 's1', source);

    const edited: TrackRecord = {
      ...s1,
      title: '新无损标题',
      artist: '新艺术家',
      hasUserEditedMetadata: true,
    };
    await controller.syncUpdatedTrack(edited, {
      format: 'lrc',
      source: 'embedded',
      lines: [{ startMs: 0, text: '修订后歌词' }],
    });

    expect(controller.getState().currentTrack?.title).toBe('新无损标题');
    expect(controller.getState().baseQueue[0]?.title).toBe('新无损标题');
    expect(controller.getState().currentLyrics?.lines[0]?.text).toBe('修订后歌词');

    // 从无关歌单移除不影响当前队列
    await controller.syncRemovedTracks(['s1'], { playlistId: 'other_pl' });
    expect(controller.getState().currentTrack?.id).toBe('s1');

    // 从全部歌单彻底移除当前播放曲目 -> 队列剔除并安全停止
    await controller.syncRemovedTracks(['s1'], 'all-playlists');
    expect(controller.getState().baseQueue.map((t) => t.id)).toEqual(['s2']);
    expect(controller.getState().currentTrack).toBeNull();
    expect(controller.getState().status).toBe('stopped');
    expect(playback.status).toBe('stopped');
  });
});
