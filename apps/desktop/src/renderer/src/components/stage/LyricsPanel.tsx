import type { LyricLine, LyricsDocument } from '@yg-music/shared';
import { LocateFixed, Music2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationMs } from '../../utils/format.ts';

export interface LyricsPanelProps {
  readonly lyrics: LyricsDocument | null;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly isPlaying: boolean;
  readonly enableAnimations: boolean;
  readonly onSeekTo: (positionMs: number) => void;
}

export function findActiveLyricIndex(lines: readonly LyricLine[], positionMs: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line !== undefined && line.startMs <= positionMs) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

/**
 * 增强型逐字 LRC 歌词面板：
 * - 支持增强型逐字卡拉 OK 进度扫描（`<mm:ss.xx>字` 60fps 平滑插值高亮）与双语译文显示；
 * - 支持点击任意歌词行立即跳播至对应时间戳；
 * - 自动居中滚动，并在用户手动滚轮查看其他行时暂停自动滚动 4 秒，提供「回到当前歌词」快捷胶囊。
 */
export function LyricsPanel({
  lyrics,
  positionMs,
  durationMs,
  isPlaying,
  enableAnimations,
  onSeekTo,
}: LyricsPanelProps) {
  const lines = lyrics?.lines ?? [];
  const hasSyllables = useMemo(
    () => lines.some((line) => (line.syllables?.length ?? 0) > 0),
    [lines],
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const manualScrollTimerRef = useRef<number | null>(null);

  const [manualScrolling, setManualScrolling] = useState(false);
  const [smoothPositionMs, setSmoothPositionMs] = useState(positionMs);

  // 逐字卡拉 OK 高频时钟插值（仅在播放中且存在逐字歌词且开启动画时运行）
  useEffect(() => {
    setSmoothPositionMs(positionMs);
    if (!isPlaying || !hasSyllables || !enableAnimations) {
      return;
    }

    const anchorPerf = performance.now();
    const anchorPos = positionMs;
    let rafId = 0;

    const frame = (now: number) => {
      const elapsed = Math.min(450, Math.max(0, now - anchorPerf));
      const nextPos =
        durationMs > 0 ? Math.min(durationMs, anchorPos + elapsed) : anchorPos + elapsed;
      setSmoothPositionMs(nextPos);
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [positionMs, durationMs, isPlaying, hasSyllables, enableAnimations]);

  const effectivePositionMs = hasSyllables && enableAnimations ? smoothPositionMs : positionMs;
  const activeIndex = useMemo(
    () => findActiveLyricIndex(lines, effectivePositionMs),
    [lines, effectivePositionMs],
  );

  const scrollToActiveLine = (forceSmooth?: boolean) => {
    if (activeIndex < 0) {
      return;
    }
    const targetEl = lineRefs.current.get(activeIndex);
    const container = containerRef.current;
    if (targetEl === undefined || container === null) {
      return;
    }
    const targetTop = targetEl.offsetTop - container.clientHeight / 2 + targetEl.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: (forceSmooth ?? enableAnimations) ? 'smooth' : 'auto',
    });
  };

  // 活跃行变化时自动居中定位（用户手动滚动期间不抢夺视口）
  useEffect(() => {
    if (manualScrolling || activeIndex < 0) {
      return;
    }
    scrollToActiveLine();
  }, [activeIndex, manualScrolling, enableAnimations]);

  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
      }
    };
  }, []);

  const handleUserScrollIntent = () => {
    setManualScrolling(true);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      manualScrollTimerRef.current = null;
      setManualScrolling(false);
    }, 4200);
  };

  if (lines.length === 0) {
    return (
      <div
        className="flex h-72 flex-col items-center justify-center gap-2.5 rounded-2xl border p-6 text-center"
        style={{
          borderColor: 'var(--yg-glass-border)',
          backgroundColor: 'var(--yg-subtle-fill)',
        }}
      >
        <Music2 className="h-7 w-7 opacity-60" style={{ color: 'var(--yg-fg-muted)' }} />
        <p className="text-sm font-medium" style={{ color: 'var(--yg-fg-secondary)' }}>
          当前曲目暂无同步歌词
        </p>
        <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
          支持内嵌歌词与同名 .lrc / 增强型逐字 LRC 歌词，也可在曲目右键「音乐信息」中写入
        </p>
      </div>
    );
  }

  return (
    <div className="relative flex h-[340px] flex-col md:h-[420px]">
      <div
        ref={containerRef}
        onWheel={handleUserScrollIntent}
        onTouchMove={handleUserScrollIntent}
        className="yg-scroll yg-lyrics-mask flex-1 space-y-1.5 overflow-y-auto px-2 py-24"
      >
        {lines.map((line, index) => {
          const isCurrent = index === activeIndex;
          const isPast = activeIndex >= 0 && index < activeIndex;
          const syllables = line.syllables;

          return (
            <button
              key={`${line.startMs}-${index}`}
              ref={(el) => {
                if (el !== null) {
                  lineRefs.current.set(index, el);
                } else {
                  lineRefs.current.delete(index);
                }
              }}
              type="button"
              onClick={() => {
                setManualScrolling(false);
                onSeekTo(line.startMs);
              }}
              className="group flex w-full items-start justify-between gap-3 rounded-xl px-3.5 py-2 text-left transition-all hover:bg-white/[0.06]"
              style={{
                backgroundColor: isCurrent ? 'var(--yg-stage-accent-soft)' : 'transparent',
              }}
            >
              <div className="min-w-0 flex-1">
                {isCurrent && syllables !== undefined && syllables.length > 0 ? (
                  <p className="text-lg font-semibold leading-relaxed tracking-wide">
                    {syllables.map((syl, sylIdx) => {
                      const span = Math.max(1, syl.endMs - syl.startMs);
                      const rawPct = ((effectivePositionMs - syl.startMs) / span) * 100;
                      const pct = Math.max(0, Math.min(100, rawPct));
                      return (
                        <span
                          key={`${syl.startMs}-${sylIdx}`}
                          style={{
                            backgroundImage: `linear-gradient(90deg, var(--yg-stage-accent) ${pct.toFixed(1)}%, var(--yg-fg-secondary) ${pct.toFixed(1)}%)`,
                            WebkitBackgroundClip: 'text',
                            backgroundClip: 'text',
                            color: 'transparent',
                          }}
                        >
                          {syl.text}
                        </span>
                      );
                    })}
                  </p>
                ) : (
                  <p
                    className={`leading-relaxed transition-all ${
                      isCurrent ? 'text-lg font-semibold tracking-wide' : 'text-sm font-normal'
                    }`}
                    style={{
                      color: isCurrent
                        ? 'var(--yg-stage-accent)'
                        : isPast
                          ? 'var(--yg-fg-secondary)'
                          : 'var(--yg-fg-muted)',
                      opacity: isCurrent ? 1 : isPast ? 0.72 : 0.82,
                    }}
                  >
                    {line.text || '···'}
                  </p>
                )}

                {line.translation !== undefined && line.translation.length > 0 && (
                  <p
                    className={`mt-0.5 leading-snug ${isCurrent ? 'text-xs font-medium' : 'text-[11px]'}`}
                    style={{
                      color: isCurrent ? 'var(--yg-fg-primary)' : 'var(--yg-fg-muted)',
                      opacity: isCurrent ? 0.85 : 0.65,
                    }}
                  >
                    {line.translation}
                  </p>
                )}
              </div>

              <span
                className="mt-1 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] opacity-0 transition-opacity group-hover:opacity-100"
                style={{
                  backgroundColor: 'var(--yg-subtle-fill)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                {formatDurationMs(line.startMs)}
              </span>
            </button>
          );
        })}
      </div>

      {manualScrolling && activeIndex >= 0 && (
        <button
          type="button"
          onClick={() => {
            setManualScrolling(false);
            scrollToActiveLine();
          }}
          className="yg-glass-surface absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-transform hover:brightness-110 active:scale-95"
          style={{ color: 'var(--yg-stage-accent)', boxShadow: 'var(--yg-shadow-floating)' }}
        >
          <LocateFixed className="h-3.5 w-3.5" />
          <span>回到当前歌词</span>
        </button>
      )}
    </div>
  );
}
