import { BLUR_DISSOLVE_TRANSITION } from './effects/blur-dissolve.ts';
import { CROSSFADE_TRANSITION } from './effects/crossfade.ts';
import { INSTANT_TRANSITION } from './effects/instant.ts';
import { SLIDE_UP_TRANSITION } from './effects/slide-up.ts';
import { ZOOM_FADE_TRANSITION } from './effects/zoom-fade.ts';
import type { StageTransitionPreset } from './types.ts';

export type { StageTransitionPreset } from './types.ts';

export const DEFAULT_TRANSITION_ID = 'crossfade';

/**
 * 播放舞台切歌/切视频过场动画单一清单（Registry）：
 * 设置中心下拉列表与播放舞台共用此清单；后续新增动画只需「新增文件 + 在此登记」。
 */
export const TRANSITION_REGISTRY: readonly StageTransitionPreset[] = [
  CROSSFADE_TRANSITION,
  SLIDE_UP_TRANSITION,
  ZOOM_FADE_TRANSITION,
  BLUR_DISSOLVE_TRANSITION,
  INSTANT_TRANSITION,
];

/**
 * 解析当前生效的过场动画：
 * 全局「显示动画效果」开关拥有一票否决权——关闭时无论选择何种效果，强制返回无过渡直切。
 */
export function resolveTransitionEffect(
  effectId: string,
  enableAnimations: boolean,
): StageTransitionPreset {
  if (!enableAnimations) {
    return INSTANT_TRANSITION;
  }
  return (
    TRANSITION_REGISTRY.find((item) => item.id === effectId) ??
    TRANSITION_REGISTRY.find((item) => item.id === DEFAULT_TRANSITION_ID) ??
    INSTANT_TRANSITION
  );
}
