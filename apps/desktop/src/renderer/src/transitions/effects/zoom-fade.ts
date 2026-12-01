import type { StageTransitionPreset } from '../types.ts';

export const ZOOM_FADE_TRANSITION: StageTransitionPreset = {
  id: 'zoom-fade',
  name: '景深微缩放',
  description: '0.97→1.00 细腻镜头景深推拉，兼具仪式感与克制',
  initial: { opacity: 0, scale: 0.965 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 1.02 },
  transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
};
