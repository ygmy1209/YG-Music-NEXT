import type { TargetAndTransition, Transition } from 'motion/react';

/**
 * 播放舞台切歌/切视频轻量过场动画定义接口。
 * 新增转场动画时只需在 `transitions/effects/` 新增模块并在 `transitions/registry.ts` 登记即可。
 */
export interface StageTransitionPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly initial: TargetAndTransition;
  readonly animate: TargetAndTransition;
  readonly exit: TargetAndTransition;
  readonly transition: Transition;
}
