import type { StageTransitionPreset } from '../types.ts';

export const BLUR_DISSOLVE_TRANSITION: StageTransitionPreset = {
  id: 'blur-dissolve',
  name: '氛围虚化溶镜',
  description: '轻微失焦溶解过渡，仅作用于播放舞台单帧切换',
  initial: { opacity: 0, filter: 'blur(6px)', scale: 0.985 },
  animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
  exit: { opacity: 0, filter: 'blur(6px)', scale: 1.01 },
  transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
};
