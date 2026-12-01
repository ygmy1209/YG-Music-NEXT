import type { StageTransitionPreset } from '../types.ts';

export const CROSSFADE_TRANSITION: StageTransitionPreset = {
  id: 'crossfade',
  name: '轻柔淡入淡出',
  description: '克制平顺的透明度溶解，适合专辑封面与歌词静谧切换',
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
};
