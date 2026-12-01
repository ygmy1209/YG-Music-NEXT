import { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyStagePointerZone,
  evaluateStageHudVisibility,
  type PointerZone,
  STAGE_AUTO_HIDE_DELAY_MS,
} from './stage-auto-hide-rules.ts';

export * from './stage-auto-hide-rules.ts';

export interface UseStageAutoHideOptions {
  readonly isPlaying: boolean;
  readonly isVideo: boolean;
  readonly hasOpenOverlay: boolean;
  readonly isDraggingSeek: boolean;
  readonly isDraggingVolume: boolean;
  readonly onReleaseDragLocks?: () => void;
}

export function useStageAutoHide(options: UseStageAutoHideOptions) {
  const [pointerZone, setPointerZone] = useState<PointerZone>('middle');
  const [transientRevealed, setTransientRevealed] = useState(true);
  const hideTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setTransientRevealed(false);
    }, STAGE_AUTO_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  useEffect(() => {
    if (
      !options.isPlaying ||
      options.hasOpenOverlay ||
      options.isDraggingSeek ||
      options.isDraggingVolume
    ) {
      clearHideTimer();
      setTransientRevealed(true);
      return;
    }
    if (pointerZone === 'top' || pointerZone === 'bottom') {
      clearHideTimer();
      return;
    }
    scheduleAutoHide();
    return clearHideTimer;
  }, [
    options.isPlaying,
    options.hasOpenOverlay,
    options.isDraggingSeek,
    options.isDraggingVolume,
    pointerZone,
    clearHideTimer,
    scheduleAutoHide,
  ]);

  useEffect(() => {
    const onBlur = () => {
      options.onReleaseDragLocks?.();
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [options.onReleaseDragLocks]);

  useEffect(() => clearHideTimer, [clearHideTimer]);

  const handleStagePointerMove = useCallback(
    (clientY: number, containerRect: DOMRect) => {
      const zone = classifyStagePointerZone(clientY, containerRect.top, containerRect.height);
      setPointerZone(zone);
      if (zone === 'top' || zone === 'bottom') {
        clearHideTimer();
        setTransientRevealed(false);
      } else {
        setTransientRevealed(true);
        if (
          options.isPlaying &&
          !options.hasOpenOverlay &&
          !options.isDraggingSeek &&
          !options.isDraggingVolume
        ) {
          scheduleAutoHide();
        }
      }
    },
    [
      clearHideTimer,
      scheduleAutoHide,
      options.isPlaying,
      options.hasOpenOverlay,
      options.isDraggingSeek,
      options.isDraggingVolume,
    ],
  );

  const handleStagePointerLeave = useCallback(() => {
    setPointerZone('outside');
    if (
      options.isPlaying &&
      !options.hasOpenOverlay &&
      !options.isDraggingSeek &&
      !options.isDraggingVolume
    ) {
      scheduleAutoHide();
    }
  }, [
    options.isPlaying,
    options.hasOpenOverlay,
    options.isDraggingSeek,
    options.isDraggingVolume,
    scheduleAutoHide,
  ]);

  const visibility = evaluateStageHudVisibility({
    pointerZone,
    transientRevealed,
    isDraggingSeek: options.isDraggingSeek,
    isDraggingVolume: options.isDraggingVolume,
    hasOpenOverlay: options.hasOpenOverlay,
    isPlaying: options.isPlaying,
    isVideo: options.isVideo,
  });

  return {
    ...visibility,
    pointerZone,
    handleStagePointerMove,
    handleStagePointerLeave,
  };
}
