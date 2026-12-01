import {
  type ClockPort,
  type TimerHandle,
  TrackListViewMachine,
  type TrackListViewState,
} from '@yg-music/core';
import { useStore } from 'zustand';

const browserClock: ClockPort = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs) as unknown as TimerHandle,
  clearTimeout: (handle) => {
    window.clearTimeout(handle as unknown as number);
  },
};

/**
 * 复用 @yg-music/core 无界面状态机实例，驱动当前活跃曲目列表的：
 * - 三段式歌单内搜索（非侵入预览 + 200ms 失焦缓冲 + 3s 居中定位高亮 + Enter 快照筛选）
 * - 三态列排序（升序 -> 降序 -> 恢复默认，筛选态点击自动退筛）
 * - 组合多选锚点（Ctrl / Shift / Ctrl+A 放行输入框 / 失焦修饰键防粘连）
 * - 上下文自适应右键菜单作用域判定
 */
export const trackListMachine = new TrackListViewMachine(browserClock);

export function useTrackListState<T>(selector: (state: TrackListViewState) => T): T {
  return useStore(trackListMachine.store, selector);
}
