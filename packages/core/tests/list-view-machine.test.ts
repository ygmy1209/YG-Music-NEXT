import type { TrackRecord } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import {
  SEARCH_BLUR_DELAY_MS,
  SEARCH_LOCATE_HIGHLIGHT_MS,
  TrackListViewMachine,
} from '../src/domain/list-view-machine.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';

function makeTrack(
  id: string,
  title: string,
  artist: string,
  album: string,
  durationMs: number,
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
    artworkHash: null,
    fileSize: 1000,
    mtimeMs: 1000,
    isMissing: false,
    hasUserEditedMetadata: false,
  };
}

const SAMPLE_TRACKS: readonly TrackRecord[] = [
  makeTrack('t1', '红尘客栈', '周杰伦', '十二新作', 274_000),
  makeTrack('t2', 'irony', 'ClariS', 'BIRTHDAY', 258_000),
  makeTrack('t3', '海与月的女儿', '陈致逸', '原神精选', 310_000),
  makeTrack('t4', '红色高跟鞋', '蔡健雅', '若你碰到他', 206_000),
];

describe('TrackListViewMachine (3-Stage Search, 3-State Sort, Multi-Select Anti-Sticky)', () => {
  it('handles 3-stage search: non-intrusive preview, 200ms blur delay, 3s highlight reset, and Enter snapshot', () => {
    const clock = new FakeClock(1_000);
    const machine = new TrackListViewMachine(clock, SAMPLE_TRACKS);

    // 阶段 1：输入关键词实时候选预览，主列表保持完全不变
    machine.setSearchQuery('红');
    expect(machine.getState().search.dropdownOpen).toBe(true);
    expect(machine.getState().search.candidates.map((t) => t.id)).toEqual(['t1', 't4']);
    expect(machine.getState().displayedTracks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4']);

    // 失焦 200ms 防点空缓冲：199ms 时下拉仍保持打开，200ms 后关闭
    machine.blurSearch();
    clock.advanceBy(SEARCH_BLUR_DELAY_MS - 1);
    expect(machine.getState().search.dropdownOpen).toBe(true);
    clock.advanceBy(1);
    expect(machine.getState().search.dropdownOpen).toBe(false);

    // 阶段 3：回车锁定快照筛选
    machine.focusSearch();
    machine.submitSearchEnter();
    expect(machine.getState().displayedTracks.map((t) => t.id)).toEqual(['t1', 't4']);
    expect(machine.getState().search.filterResultCount).toBe(2);
    expect(machine.getState().search.focused).toBe(false);

    // 阶段 2：再次点击候选定位 -> 退出筛选恢复完整歌单，保留搜索词，高亮 3 秒
    machine.focusSearch();
    machine.selectSearchCandidate('t4');
    expect(machine.getState().displayedTracks).toHaveLength(4);
    expect(machine.getState().search.query).toBe('红');
    expect(machine.getState().search.filteredSnapshotIds).toBeNull();
    expect(machine.getState().search.highlightedTrackId).toBe('t4');
    expect(machine.getState().search.scrollToCenterRequest?.trackId).toBe('t4');

    // 2 秒后重新定位另一首 -> 旧计时器重置，新目标完整高亮 3 秒
    clock.advanceBy(2_000);
    machine.selectSearchCandidate('t1');
    clock.advanceBy(2_000);
    expect(machine.getState().search.highlightedTrackId).toBe('t1');
    clock.advanceBy(SEARCH_LOCATE_HIGHLIGHT_MS - 2_000);
    expect(machine.getState().search.highlightedTrackId).toBeNull();
  });

  it('keeps focus on Enter with no results, restores on empty Enter, and keeps focus on clear button', () => {
    const clock = new FakeClock(1_000);
    const machine = new TrackListViewMachine(clock, SAMPLE_TRACKS);

    machine.setSearchQuery('不存在的关键词');
    machine.submitSearchEnter();
    expect(machine.getState().displayedTracks).toHaveLength(4);
    expect(machine.getState().search.focused).toBe(true);
    expect(machine.getState().search.dropdownOpen).toBe(true);
    expect(machine.getState().search.candidates).toHaveLength(0);

    // 点击清除按钮：清空词、退筛、保持聚焦可立即输入
    machine.clearSearchButton();
    expect(machine.getState().search.query).toBe('');
    expect(machine.getState().search.focused).toBe(true);
    expect(machine.getState().search.dropdownOpen).toBe(false);

    // 空词回车：退出筛选并失焦
    machine.setSearchQuery('ClariS');
    machine.submitSearchEnter();
    expect(machine.getState().displayedTracks).toHaveLength(1);
    machine.setSearchQuery('   ');
    machine.submitSearchEnter();
    expect(machine.getState().displayedTracks).toHaveLength(4);
    expect(machine.getState().search.focused).toBe(false);
  });

  it('cycles 3-state column sorting (asc -> desc -> default) and clears active filter on sort', () => {
    const clock = new FakeClock(1_000);
    const machine = new TrackListViewMachine(clock, SAMPLE_TRACKS);

    // 先进入筛选状态，验证点击排序自动退出筛选并对完整歌单排序
    machine.setSearchQuery('红');
    machine.submitSearchEnter();
    expect(machine.getState().displayedTracks).toHaveLength(2);

    // 时长升序
    machine.toggleSort('durationMs');
    expect(machine.getState().search.query).toBe('');
    expect(machine.getState().search.filteredSnapshotIds).toBeNull();
    expect(machine.getState().sort).toEqual({ field: 'durationMs', direction: 'asc' });
    expect(machine.getState().displayedTracks.map((t) => t.id)).toEqual(['t4', 't2', 't1', 't3']);

    // 时长降序
    machine.toggleSort('durationMs');
    expect(machine.getState().sort).toEqual({ field: 'durationMs', direction: 'desc' });
    expect(machine.getState().displayedTracks.map((t) => t.id)).toEqual(['t3', 't1', 't2', 't4']);

    // 恢复默认顺序
    machine.toggleSort('durationMs');
    expect(machine.getState().sort).toEqual({ field: null, direction: 'default' });
    expect(machine.getState().displayedTracks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4']);

    // 点击另一列直接切升序
    machine.toggleSort('title');
    expect(machine.getState().sort).toEqual({ field: 'title', direction: 'asc' });
  });

  it('handles Ctrl/Shift incremental multi-select, Ctrl+A input bypass, window blur anti-sticky, and adaptive context menu', () => {
    const clock = new FakeClock(1_000);
    const machine = new TrackListViewMachine(clock, SAMPLE_TRACKS);

    // Ctrl 点击切换选中并设定锚点
    machine.clickRow('t2', { ctrlKey: true });
    expect(machine.getState().selection.selectedTrackIds).toEqual(['t2']);
    expect(machine.getState().selection.anchorTrackId).toBe('t2');

    // Shift 点击将锚点 t2 到 t4 增量加入选区
    machine.clickRow('t4', { shiftKey: true });
    expect(machine.getState().selection.selectedTrackIds).toEqual(['t2', 't3', 't4']);

    // 上下文自适应右键菜单：不破坏选区
    expect(machine.resolveContextMenuScope('t3')).toEqual({
      mode: 'batch',
      trackIds: ['t2', 't3', 't4'],
    });
    expect(machine.resolveContextMenuScope('t1')).toEqual({
      mode: 'single',
      trackIds: ['t1'],
    });
    expect(machine.getState().selection.selectedTrackIds).toEqual(['t2', 't3', 't4']);

    // 窗口失焦（Alt+Tab）自动重置修饰键防止切回误判多选
    machine.setModifierKeyState('ctrl', true);
    machine.setModifierKeyState('shift', true);
    machine.handleWindowBlur();
    expect(machine.getState().selection.ctrlPressed).toBe(false);
    expect(machine.getState().selection.shiftPressed).toBe(false);

    // 失焦重置后的普通左键单击应清空选区
    machine.clickRow('t1');
    expect(machine.getState().selection.selectedTrackIds).toEqual([]);

    // Ctrl+A：输入框聚焦时放行不拦截；非输入态全选/再次按取消全选
    expect(machine.toggleSelectAll({ isInputFocused: true })).toBe(false);
    expect(machine.getState().selection.selectedTrackIds).toEqual([]);

    expect(machine.toggleSelectAll({ isInputFocused: false })).toBe(true);
    expect(machine.getState().selection.selectedTrackIds).toEqual(['t1', 't2', 't3', 't4']);

    expect(machine.toggleSelectAll({ isInputFocused: false })).toBe(true);
    expect(machine.getState().selection.selectedTrackIds).toEqual([]);
  });
});
