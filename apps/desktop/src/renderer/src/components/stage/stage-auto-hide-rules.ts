export const STAGE_TOP_ZONE_PX = 96;
export const STAGE_BOTTOM_ZONE_PX = 136;
export const STAGE_AUTO_HIDE_DELAY_MS = 2600;

export type PointerZone = 'top' | 'middle' | 'bottom' | 'outside';

export interface StageHudEvaluationInput {
  readonly pointerZone: PointerZone;
  readonly transientRevealed: boolean;
  readonly isDraggingSeek: boolean;
  readonly isDraggingVolume: boolean;
  readonly hasOpenOverlay: boolean;
  readonly isPlaying: boolean;
  readonly isVideo: boolean;
}

export interface StageHudVisibility {
  readonly topVisible: boolean;
  readonly bottomVisible: boolean;
  readonly shouldHideCursor: boolean;
}

export function classifyStagePointerZone(
  clientY: number,
  rectTop: number,
  rectHeight: number,
): PointerZone {
  if (rectHeight <= 0) {
    return 'outside';
  }
  const relY = clientY - rectTop;
  if (relY < 0 || relY > rectHeight) {
    return 'outside';
  }
  if (relY <= STAGE_TOP_ZONE_PX) {
    return 'top';
  }
  if (relY >= rectHeight - STAGE_BOTTOM_ZONE_PX) {
    return 'bottom';
  }
  return 'middle';
}

/**
 * 纯函数判定全屏播放舞台顶部/底部控制栏可见性：
 * - 拖拽进度条/音量条期间强制锁定底部控制栏，绝不被自动隐藏打断；
 * - 存在打开的浮层/弹窗或非播放态（暂停/停止/空载）时保持控制栏可见；
 * - 指针停留在顶部或底部分区感应区时对应控制栏常驻显示；
 * - 中部区域静止超时后顶/底双栏同步优雅收起。
 */
export function evaluateStageHudVisibility(input: StageHudEvaluationInput): StageHudVisibility {
  if (!input.isPlaying || input.hasOpenOverlay) {
    return { topVisible: true, bottomVisible: true, shouldHideCursor: false };
  }

  const dragLocked = input.isDraggingSeek || input.isDraggingVolume;
  const topVisible = input.pointerZone === 'top' || input.transientRevealed;
  const bottomVisible = input.pointerZone === 'bottom' || input.transientRevealed || dragLocked;
  const shouldHideCursor = input.isVideo && !topVisible && !bottomVisible && !dragLocked;

  return { topVisible, bottomVisible, shouldHideCursor };
}
