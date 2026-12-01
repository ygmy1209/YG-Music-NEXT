import type { StageTransitionPreset } from '../types.ts';

export const SLIDE_UP_TRANSITION: StageTransitionPreset = {
  id: 'slide-up',
  name: '微幅上浮切换',
  description: '轻盈纵向 16px 位移伴随淡入，呈现细腻层次感',
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -12 },
  transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
};
