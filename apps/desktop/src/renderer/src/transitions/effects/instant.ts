import type { StageTransitionPreset } from '../types.ts';

export const INSTANT_TRANSITION: StageTransitionPreset = {
  id: 'instant',
  name: '无过渡直切',
  description: '零延迟直接切换，最省资源（关闭全局动画时强制采用此项）',
  initial: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)' },
  animate: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)' },
  exit: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)' },
  transition: { duration: 0 },
};
