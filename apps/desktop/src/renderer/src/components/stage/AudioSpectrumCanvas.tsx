import type { EqBandConfig } from '@yg-music/shared';
import { useEffect, useRef } from 'react';

export interface AudioSpectrumCanvasProps {
  readonly isPlaying: boolean;
  readonly enableAnimations: boolean;
  readonly positionMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly eqEnabled: boolean;
  readonly eqBands: readonly EqBandConfig[];
  readonly trackSeed: string;
  readonly analyserRef?: React.RefObject<AnalyserNode | null>;
}

const BAR_COUNT = 44;

function hashStringSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

function getEqMultiplierForBar(
  barIndex: number,
  barCount: number,
  eqEnabled: boolean,
  eqBands: readonly EqBandConfig[],
): number {
  if (!eqEnabled || eqBands.length === 0) {
    return 1;
  }
  const normalized = barIndex / Math.max(1, barCount - 1);
  const bandIdx = Math.min(eqBands.length - 1, Math.floor(normalized * eqBands.length));
  const band = eqBands[bandIdx];
  if (band === undefined) {
    return 1;
  }
  return Math.max(0.45, Math.min(1.65, 1 + band.gainDb / 18));
}

/**
 * 克制的 60fps Canvas 音频频谱可视化：
 * - 纯 requestAnimationFrame 原生 Canvas 绘制，每帧零 React 重渲染、零 IPC 开销；
 * - 若连接了 WebAudio AnalyserNode（WebMedia 兜底）优先直读真实 FFT 频域；
 * - libmpv 原生直解模式绝不向 Bit-Perfect / 源码直通管线注入破坏性滤镜，采用相位同步谐波包络 + EQ 曲线映射；
 * - 严格服从全局「显示动画效果」开关：关闭时渲染极简静态水平参考线并完全停止 rAF 循环。
 */
export function AudioSpectrumCanvas({
  isPlaying,
  enableAnimations,
  positionMs,
  volume,
  muted,
  eqEnabled,
  eqBands,
  trackSeed,
  analyserRef,
}: AudioSpectrumCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelsRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const propsRef = useRef({
    isPlaying,
    enableAnimations,
    positionMs,
    volume,
    muted,
    eqEnabled,
    eqBands,
    seed: hashStringSeed(trackSeed),
    anchorMs: positionMs,
    anchorPerf: performance.now(),
  });

  propsRef.current = {
    isPlaying,
    enableAnimations,
    positionMs,
    volume,
    muted,
    eqEnabled,
    eqBands,
    seed: hashStringSeed(trackSeed),
    anchorMs: positionMs,
    anchorPerf: performance.now(),
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      return;
    }

    let width = 320;
    let height = 56;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(120, Math.round(rect.width));
      height = Math.max(36, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const drawStaticBaseline = () => {
      ctx.clearRect(0, 0, width, height);
      const accent =
        getComputedStyle(document.documentElement).getPropertyValue('--yg-stage-accent').trim() ||
        '#56c2d6';
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = accent;
      const barW = Math.max(2, Math.floor((width - (BAR_COUNT - 1) * 3) / BAR_COUNT));
      const totalW = BAR_COUNT * barW + (BAR_COUNT - 1) * 3;
      const startX = (width - totalW) / 2;
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const x = startX + i * (barW + 3);
        ctx.beginPath();
        ctx.roundRect(x, height - 5, barW, 3, 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    if (!enableAnimations) {
      drawStaticBaseline();
      return () => observer.disconnect();
    }

    let rafId = 0;
    let fftBins: Uint8Array<ArrayBuffer> | null = null;
    let cachedAccent = '#56c2d6';
    let lastColorRead = 0;

    const tick = (now: number) => {
      const state = propsRef.current;
      if (now - lastColorRead > 350) {
        lastColorRead = now;
        cachedAccent =
          getComputedStyle(document.documentElement).getPropertyValue('--yg-stage-accent').trim() ||
          '#56c2d6';
      }

      const levels = levelsRef.current;
      const analyser = analyserRef?.current ?? null;
      let usedRealFft = false;

      if (analyser !== null && state.isPlaying && !state.muted) {
        if (fftBins === null || fftBins.length !== analyser.frequencyBinCount) {
          fftBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        }
        analyser.getByteFrequencyData(fftBins);
        let energySum = 0;
        for (let i = 0; i < fftBins.length; i += 1) {
          energySum += fftBins[i] ?? 0;
        }
        if (energySum > 0) {
          usedRealFft = true;
          const usableBins = Math.max(1, Math.floor(fftBins.length * 0.78));
          for (let i = 0; i < BAR_COUNT; i += 1) {
            const idx = Math.min(usableBins - 1, Math.floor((i / BAR_COUNT) * usableBins));
            const raw = (fftBins[idx] ?? 0) / 255;
            const shaped =
              raw * getEqMultiplierForBar(i, BAR_COUNT, state.eqEnabled, state.eqBands);
            const target = Math.min(1, shaped * 0.92);
            const prev = levels[i] ?? 0;
            levels[i] =
              target > prev ? prev + (target - prev) * 0.36 : prev + (target - prev) * 0.14;
          }
        }
      }

      if (!usedRealFft) {
        const gainScale = state.muted ? 0 : Math.max(0.18, Math.min(1, state.volume / 100));
        const liveSec =
          (state.anchorMs + (state.isPlaying ? Math.min(1000, now - state.anchorPerf) : 0)) / 1000;
        const beatPhase = liveSec * (2.15 + state.seed * 0.45);

        for (let i = 0; i < BAR_COUNT; i += 1) {
          let target = 0.04;
          if (state.isPlaying && gainScale > 0) {
            const norm = i / (BAR_COUNT - 1);
            // 中心偏低频略丰满，高频柔和衰减（克制耐看不刺眼）
            const contour = Math.sin(norm * Math.PI) * 0.65 + (1 - norm) * 0.35;
            const waveA = 0.5 + 0.5 * Math.sin(beatPhase * 2.2 + i * 0.42 + state.seed * 6.28);
            const waveB = 0.5 + 0.5 * Math.cos(beatPhase * 3.7 - i * 0.68 + state.seed * 3.14);
            const pulse = 0.5 + 0.5 * Math.sin(beatPhase * 1.1 + norm * 4.5);
            const combined = (waveA * 0.46 + waveB * 0.34 + pulse * 0.2) * contour;
            const eqMul = getEqMultiplierForBar(i, BAR_COUNT, state.eqEnabled, state.eqBands);
            target = Math.min(0.95, Math.max(0.06, combined * gainScale * eqMul));
          }
          const prev = levels[i] ?? 0.04;
          levels[i] = target > prev ? prev + (target - prev) * 0.3 : prev + (target - prev) * 0.12;
        }
      }

      ctx.clearRect(0, 0, width, height);
      const gap = 3;
      const barW = Math.max(2, Math.min(4, (width - (BAR_COUNT - 1) * gap) / BAR_COUNT));
      const totalW = BAR_COUNT * barW + (BAR_COUNT - 1) * gap;
      const startX = (width - totalW) / 2;

      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, cachedAccent);
      grad.addColorStop(1, 'transparent');

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const lvl = levels[i] ?? 0.04;
        const barH = Math.max(3, lvl * (height - 6));
        const x = startX + i * (barW + gap);
        const y = height - barH;
        const edgeFade = 0.45 + 0.55 * Math.sin((i / (BAR_COUNT - 1)) * Math.PI);

        ctx.globalAlpha = 0.52 * edgeFade;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, barW / 2);
        ctx.fill();

        // 顶部柔和亮帽
        ctx.globalAlpha = 0.78 * edgeFade;
        ctx.fillStyle = cachedAccent;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, Math.min(2.5, barH), barW / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [enableAnimations, analyserRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="实时音频频谱"
      className="h-14 w-full max-w-[320px] select-none"
    />
  );
}
