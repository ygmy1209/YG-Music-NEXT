import type { SortDirection, SortField, TrackRecord } from '@yg-music/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ClockPort, TimerHandle } from '../ports/index.ts';

export const SEARCH_BLUR_DELAY_MS = 200;
export const SEARCH_LOCATE_HIGHLIGHT_MS = 3_000;

export interface SortState {
  readonly field: SortField | null;
  readonly direction: SortDirection;
}

export interface SearchState {
  readonly query: string;
  readonly focused: boolean;
  readonly dropdownOpen: boolean;
  readonly candidates: readonly TrackRecord[];
  /** 回车锁定快照筛选时的曲目 ID 集合；null 表示未进入回车筛选模式 */
  readonly filteredSnapshotIds: readonly string[] | null;
  readonly filterResultCount: number | null;
  readonly highlightedTrackId: string | null;
  readonly scrollToCenterRequest: { readonly trackId: string; readonly token: number } | null;
}

export interface SelectionState {
  readonly selectedTrackIds: readonly string[];
  readonly anchorTrackId: string | null;
  readonly ctrlPressed: boolean;
  readonly shiftPressed: boolean;
}

export interface TrackListViewState {
  readonly sourceTracks: readonly TrackRecord[];
  readonly displayedTracks: readonly TrackRecord[];
  readonly sort: SortState;
  readonly search: SearchState;
  readonly selection: SelectionState;
  readonly scrollResetToken: number;
}

export interface ClickRowModifiers {
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
}

export type ContextMenuScope =
  | { readonly mode: 'single'; readonly trackIds: readonly [string] }
  | { readonly mode: 'batch'; readonly trackIds: readonly string[] };

function matchTrack(track: TrackRecord, normalizedQuery: string): boolean {
  if (normalizedQuery.length === 0) {
    return false;
  }
  return (
    track.title.toLocaleLowerCase('zh-CN').includes(normalizedQuery) ||
    track.artist.toLocaleLowerCase('zh-CN').includes(normalizedQuery)
  );
}

function sortTracks(tracks: readonly TrackRecord[], sort: SortState): readonly TrackRecord[] {
  if (sort.field === null || sort.direction === 'default') {
    return tracks;
  }

  const multiplier = sort.direction === 'asc' ? 1 : -1;
  const field = sort.field;

  return [...tracks].sort((a, b) => {
    if (field === 'durationMs') {
      return (a.durationMs - b.durationMs) * multiplier;
    }
    const keyA =
      field === 'title' ? a.titleSortKey : field === 'artist' ? a.artistSortKey : a.albumSortKey;
    const keyB =
      field === 'title' ? b.titleSortKey : field === 'artist' ? b.artistSortKey : b.albumSortKey;
    return keyA.localeCompare(keyB, 'zh-CN', { sensitivity: 'base' }) * multiplier;
  });
}

function computeDisplayedTracks(
  sourceTracks: readonly TrackRecord[],
  filteredSnapshotIds: readonly string[] | null,
  sort: SortState,
): readonly TrackRecord[] {
  if (filteredSnapshotIds !== null) {
    const byId = new Map<string, TrackRecord>();
    for (const track of sourceTracks) {
      byId.set(track.id, track);
    }
    const snapshotTracks: TrackRecord[] = [];
    for (const id of filteredSnapshotIds) {
      const track = byId.get(id);
      if (track !== undefined) {
        snapshotTracks.push(track);
      }
    }
    return sortTracks(snapshotTracks, sort);
  }

  return sortTracks(sourceTracks, sort);
}

function nextSortState(current: SortState, field: SortField): SortState {
  if (current.field !== field) {
    return { field, direction: 'asc' };
  }
  if (current.direction === 'asc') {
    return { field, direction: 'desc' };
  }
  if (current.direction === 'desc') {
    return { field: null, direction: 'default' };
  }
  return { field, direction: 'asc' };
}

function createInitialSearchState(): SearchState {
  return {
    query: '',
    focused: false,
    dropdownOpen: false,
    candidates: [],
    filteredSnapshotIds: null,
    filterResultCount: null,
    highlightedTrackId: null,
    scrollToCenterRequest: null,
  };
}

function createInitialSelectionState(): SelectionState {
  return {
    selectedTrackIds: [],
    anchorTrackId: null,
    ctrlPressed: false,
    shiftPressed: false,
  };
}

/**
 * 歌曲列表无界面核心状态机：
 * - 三段式歌单内搜索（非侵入预览 + 200ms 失焦防点空 + 点击居中定位3秒高亮 + 回车快照筛选）
 * - 三态列排序（升序 -> 降序 -> 恢复默认，筛选态点击排序自动退筛）
 * - 组合多选锚点（Ctrl 切换 / Shift 增量范围 / Ctrl+A 反转且输入框放行 / 窗口失焦防粘连）
 * - 上下文自适应右键菜单作用域判定（不破坏现有选区）
 */
export class TrackListViewMachine {
  public readonly store: StoreApi<TrackListViewState>;

  private readonly clock: ClockPort;
  private blurTimer: TimerHandle | null = null;
  private highlightTimer: TimerHandle | null = null;
  private locateToken = 0;

  public constructor(clock: ClockPort, initialTracks: readonly TrackRecord[] = []) {
    this.clock = clock;
    this.store = createStore<TrackListViewState>(() => ({
      sourceTracks: initialTracks,
      displayedTracks: initialTracks,
      sort: { field: null, direction: 'default' },
      search: createInitialSearchState(),
      selection: createInitialSelectionState(),
      scrollResetToken: 0,
    }));
  }

  public getState(): TrackListViewState {
    return this.store.getState();
  }

  /**
   * 切换歌单时：清空搜索、高亮、选中状态，并递增滚回顶部令牌。
   */
  public switchPlaylist(tracks: readonly TrackRecord[]): void {
    this.clearTimers();
    const prev = this.store.getState();
    const sort: SortState = { field: null, direction: 'default' };
    this.store.setState({
      sourceTracks: tracks,
      displayedTracks: tracks,
      sort,
      search: createInitialSearchState(),
      selection: createInitialSelectionState(),
      scrollResetToken: prev.scrollResetToken + 1,
    });
  }

  /**
   * 当前歌单曲目增删更新时刷新视图，并自动剔除已不存在的选中项。
   */
  public syncTracks(tracks: readonly TrackRecord[]): void {
    const prev = this.store.getState();
    const normalizedQuery = prev.search.query.trim().toLocaleLowerCase('zh-CN');
    const candidates =
      normalizedQuery.length > 0 ? tracks.filter((t) => matchTrack(t, normalizedQuery)) : [];
    const displayedTracks = computeDisplayedTracks(
      tracks,
      prev.search.filteredSnapshotIds,
      prev.sort,
    );
    const displayedIdSet = new Set(displayedTracks.map((t) => t.id));
    const selectedTrackIds = prev.selection.selectedTrackIds.filter((id) => displayedIdSet.has(id));
    const anchorTrackId =
      prev.selection.anchorTrackId !== null && displayedIdSet.has(prev.selection.anchorTrackId)
        ? prev.selection.anchorTrackId
        : null;

    this.store.setState({
      sourceTracks: tracks,
      displayedTracks,
      search: {
        ...prev.search,
        candidates,
        filterResultCount: prev.search.filteredSnapshotIds !== null ? displayedTracks.length : null,
      },
      selection: {
        ...prev.selection,
        selectedTrackIds,
        anchorTrackId,
      },
    });
  }

  // ==================== 三态列排序 ====================

  public toggleSort(field: SortField): void {
    this.clearBlurTimer();
    const prev = this.store.getState();
    const wasFiltered = prev.search.filteredSnapshotIds !== null;
    const nextSort = nextSortState(prev.sort, field);

    let nextSearch = prev.search;
    if (wasFiltered) {
      this.clearHighlightTimer();
      nextSearch = createInitialSearchState();
    }

    const displayedTracks = computeDisplayedTracks(
      prev.sourceTracks,
      nextSearch.filteredSnapshotIds,
      nextSort,
    );

    this.store.setState({
      sort: nextSort,
      search: nextSearch,
      displayedTracks,
    });
  }

  // ==================== 三段式歌单内搜索 ====================

  public focusSearch(): void {
    this.clearBlurTimer();
    const prev = this.store.getState();
    const hasKeyword = prev.search.query.trim().length > 0;
    this.store.setState({
      search: {
        ...prev.search,
        focused: true,
        dropdownOpen: hasKeyword,
      },
    });
  }

  /**
   * 阶段 1：键入关键词实时预览候选，主歌曲列表 displayedTracks 保持纹丝不动。
   */
  public setSearchQuery(query: string): void {
    this.clearBlurTimer();
    const prev = this.store.getState();
    const normalized = query.trim().toLocaleLowerCase('zh-CN');
    const candidates =
      normalized.length > 0
        ? prev.sourceTracks.filter((track) => matchTrack(track, normalized))
        : [];

    this.store.setState({
      search: {
        ...prev.search,
        query,
        focused: true,
        dropdownOpen: normalized.length > 0,
        candidates,
      },
    });
  }

  /**
   * 搜索框失焦延迟 200ms 再关闭候选列表，防止点击候选结果时失焦先触发导致点空。
   */
  public blurSearch(): void {
    this.clearBlurTimer();
    const prev = this.store.getState();
    this.store.setState({
      search: {
        ...prev.search,
        focused: false,
      },
    });

    this.blurTimer = this.clock.setTimeout(() => {
      this.blurTimer = null;
      const current = this.store.getState();
      if (!current.search.focused) {
        this.store.setState({
          search: {
            ...current.search,
            dropdownOpen: false,
          },
        });
      }
    }, SEARCH_BLUR_DELAY_MS);
  }

  /**
   * 阶段 2：点击候选列表中的某首歌曲 -> 收起候选并失焦；若处于筛选态则退出筛选恢复全表
   * 但保留搜索框关键词；平滑滚动居中并持续高亮 3 秒（重复定位重置计时器）。
   */
  public selectSearchCandidate(trackId: string): void {
    this.clearBlurTimer();
    this.clearHighlightTimer();

    const prev = this.store.getState();
    const targetExists = prev.sourceTracks.some((track) => track.id === trackId);
    if (!targetExists) {
      return;
    }

    this.locateToken += 1;
    const displayedTracks = computeDisplayedTracks(prev.sourceTracks, null, prev.sort);

    this.store.setState({
      displayedTracks,
      search: {
        ...prev.search,
        focused: false,
        dropdownOpen: false,
        filteredSnapshotIds: null,
        filterResultCount: null,
        highlightedTrackId: trackId,
        scrollToCenterRequest: { trackId, token: this.locateToken },
      },
    });

    this.highlightTimer = this.clock.setTimeout(() => {
      this.highlightTimer = null;
      const current = this.store.getState();
      if (current.search.highlightedTrackId === trackId) {
        this.store.setState({
          search: {
            ...current.search,
            highlightedTrackId: null,
          },
        });
      }
    }, SEARCH_LOCATE_HIGHLIGHT_MS);
  }

  /**
   * 阶段 3：在搜索框按下回车 ->
   * - 有匹配：锁定快照、主表切为仅匹配项、滚回顶部、失焦收起候选、显示计数；
   * - 有词但无匹配：不改变主表，保持焦点与无结果下拉提示；
   * - 空词：清空并退出筛选恢复完整歌单，失焦。
   */
  public submitSearchEnter(): void {
    this.clearBlurTimer();
    const prev = this.store.getState();
    const normalized = prev.search.query.trim().toLocaleLowerCase('zh-CN');

    if (normalized.length === 0) {
      const displayedTracks = computeDisplayedTracks(prev.sourceTracks, null, prev.sort);
      this.store.setState({
        displayedTracks,
        search: {
          ...prev.search,
          query: '',
          focused: false,
          dropdownOpen: false,
          candidates: [],
          filteredSnapshotIds: null,
          filterResultCount: null,
        },
      });
      return;
    }

    const matches = prev.sourceTracks.filter((track) => matchTrack(track, normalized));
    if (matches.length === 0) {
      this.store.setState({
        search: {
          ...prev.search,
          focused: true,
          dropdownOpen: true,
          candidates: [],
        },
      });
      return;
    }

    const snapshotIds = matches.map((track) => track.id);
    const displayedTracks = computeDisplayedTracks(prev.sourceTracks, snapshotIds, prev.sort);

    this.store.setState({
      displayedTracks,
      scrollResetToken: prev.scrollResetToken + 1,
      search: {
        ...prev.search,
        focused: false,
        dropdownOpen: false,
        candidates: matches,
        filteredSnapshotIds: snapshotIds,
        filterResultCount: displayedTracks.length,
      },
    });
  }

  /**
   * 点击搜索清除按钮：阻止失焦，清空关键词、退出筛选、清除高亮并保持搜索框聚焦。
   */
  public clearSearchButton(): void {
    this.clearBlurTimer();
    this.clearHighlightTimer();
    const prev = this.store.getState();
    const displayedTracks = computeDisplayedTracks(prev.sourceTracks, null, prev.sort);

    this.store.setState({
      displayedTracks,
      search: {
        query: '',
        focused: true,
        dropdownOpen: false,
        candidates: [],
        filteredSnapshotIds: null,
        filterResultCount: null,
        highlightedTrackId: null,
        scrollToCenterRequest: null,
      },
    });
  }

  // ==================== 组合多选与失焦防粘连 ====================

  public setModifierKeyState(key: 'ctrl' | 'shift', pressed: boolean): void {
    const prev = this.store.getState();
    this.store.setState({
      selection: {
        ...prev.selection,
        ctrlPressed: key === 'ctrl' ? pressed : prev.selection.ctrlPressed,
        shiftPressed: key === 'shift' ? pressed : prev.selection.shiftPressed,
      },
    });
  }

  public handleWindowBlur(): void {
    const prev = this.store.getState();
    if (!prev.selection.ctrlPressed && !prev.selection.shiftPressed) {
      return;
    }
    this.store.setState({
      selection: {
        ...prev.selection,
        ctrlPressed: false,
        shiftPressed: false,
      },
    });
  }

  public clickRow(trackId: string, modifiers: ClickRowModifiers = {}): void {
    const prev = this.store.getState();
    const displayed = prev.displayedTracks;
    const targetIndex = displayed.findIndex((track) => track.id === trackId);
    if (targetIndex < 0) {
      return;
    }

    const useCtrl = modifiers.ctrlKey ?? prev.selection.ctrlPressed;
    const useShift = modifiers.shiftKey ?? prev.selection.shiftPressed;

    if (useShift) {
      const selectedSet = new Set(prev.selection.selectedTrackIds);
      const anchorId = prev.selection.anchorTrackId;
      const anchorIndex =
        anchorId !== null ? displayed.findIndex((track) => track.id === anchorId) : -1;

      if (anchorIndex < 0) {
        selectedSet.add(trackId);
        this.store.setState({
          selection: {
            ...prev.selection,
            selectedTrackIds: displayed.filter((t) => selectedSet.has(t.id)).map((t) => t.id),
            anchorTrackId: trackId,
          },
        });
        return;
      }

      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      for (let i = start; i <= end; i += 1) {
        const track = displayed[i];
        if (track !== undefined) {
          selectedSet.add(track.id);
        }
      }

      this.store.setState({
        selection: {
          ...prev.selection,
          selectedTrackIds: displayed.filter((t) => selectedSet.has(t.id)).map((t) => t.id),
        },
      });
      return;
    }

    if (useCtrl) {
      const selectedSet = new Set(prev.selection.selectedTrackIds);
      if (selectedSet.has(trackId)) {
        selectedSet.delete(trackId);
      } else {
        selectedSet.add(trackId);
      }

      this.store.setState({
        selection: {
          ...prev.selection,
          selectedTrackIds: displayed.filter((t) => selectedSet.has(t.id)).map((t) => t.id),
          anchorTrackId: trackId,
        },
      });
      return;
    }

    // 普通左键单击：清除当前所有选中状态
    this.store.setState({
      selection: {
        ...prev.selection,
        selectedTrackIds: [],
        anchorTrackId: null,
      },
    });
  }

  /**
   * Ctrl + A 智能切换全选/取消全选；当焦点位于文本输入框时直接放行不拦截。
   */
  public toggleSelectAll(options: { readonly isInputFocused: boolean }): boolean {
    if (options.isInputFocused) {
      return false;
    }

    const prev = this.store.getState();
    const displayedIds = prev.displayedTracks.map((t) => t.id);
    if (displayedIds.length === 0) {
      return false;
    }

    const selectedSet = new Set(prev.selection.selectedTrackIds);
    const allSelected = displayedIds.every((id) => selectedSet.has(id));

    if (allSelected) {
      this.store.setState({
        selection: {
          ...prev.selection,
          selectedTrackIds: [],
          anchorTrackId: null,
        },
      });
      return true;
    }

    const firstId = displayedIds[0] ?? null;
    this.store.setState({
      selection: {
        ...prev.selection,
        selectedTrackIds: displayedIds,
        anchorTrackId: prev.selection.anchorTrackId ?? firstId,
      },
    });
    return true;
  }

  public clearSelection(): void {
    const prev = this.store.getState();
    this.store.setState({
      selection: {
        ...prev.selection,
        selectedTrackIds: [],
        anchorTrackId: null,
      },
    });
  }

  /**
   * 上下文自适应右键菜单：不破坏现有选区，按目标歌曲是否在选区内切换单首/批量模式。
   */
  public resolveContextMenuScope(targetTrackId: string): ContextMenuScope {
    const selected = this.store.getState().selection.selectedTrackIds;
    if (selected.includes(targetTrackId)) {
      return { mode: 'batch', trackIds: [...selected] };
    }
    return { mode: 'single', trackIds: [targetTrackId] };
  }

  public dispose(): void {
    this.clearTimers();
  }

  private clearBlurTimer(): void {
    if (this.blurTimer !== null) {
      this.clock.clearTimeout(this.blurTimer);
      this.blurTimer = null;
    }
  }

  private clearHighlightTimer(): void {
    if (this.highlightTimer !== null) {
      this.clock.clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearBlurTimer();
    this.clearHighlightTimer();
  }
}
