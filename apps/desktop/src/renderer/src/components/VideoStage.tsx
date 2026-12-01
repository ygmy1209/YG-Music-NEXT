import { ArrowLeft, Disc3, Film, Sparkles } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { buildTrackBadges, getArtworkUrl } from '../utils/format.ts';

interface VideoStageProps {
  readonly webMediaVideoRef: React.RefObject<HTMLVideoElement | null>;
  readonly webMediaVideoHandlers: {
    readonly onPlay: () => void;
    readonly onPause: () => void;
    readonly onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => void;
    readonly onEnded: () => void;
    readonly onError: () => void;
  };
}

export function VideoStage({ webMediaVideoRef, webMediaVideoHandlers }: VideoStageProps) {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const setViewMode = useDesktopStore((s) => s.setViewMode);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const playback = snapshot?.playback;
  const track = playback?.currentTrack ?? null;
  const isVideo = track?.mediaType === 'video';
  const isLibmpv = snapshot?.engine.backend === 'libmpv';
  const coverUrl = getArtworkUrl(track?.artworkHash ?? null);

  // 订阅 libmpv 离屏 RGBA 视频帧并绘制到 Canvas
  useEffect(() => {
    if (!isLibmpv) {
      return;
    }
    const unsubscribe = window.ygMusic.onVideoFrame((frame) => {
      const canvas = canvasRef.current;
      if (canvas === null || frame.width <= 0 || frame.height <= 0) {
        return;
      }
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx === null) {
        return;
      }
      const pixels = new Uint8ClampedArray(frame.data.byteLength);
      pixels.set(frame.data);
      const imageData = new ImageData(pixels, frame.width, frame.height);
      ctx.putImageData(imageData, 0, 0);
    });
    return unsubscribe;
  }, [isLibmpv]);

  // 监听舞台尺寸并告知 libmpv 渲染目标尺寸（自动按 16px 对齐上限 1280x720）
  useEffect(() => {
    const el = containerRef.current;
    if (el === null || !isLibmpv) {
      return;
    }
    let timer: number | null = null;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 64 && rect.height > 64) {
        void window.ygMusic.setVideoViewport(Math.round(rect.width), Math.round(rect.height));
      }
    };
    syncSize();
    const observer = new ResizeObserver(() => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(syncSize, 120);
    });
    observer.observe(el);
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      observer.disconnect();
    };
  }, [isLibmpv]);

  const lyrics = playback?.currentLyrics?.lines ?? [];
  const positionMs = playback?.positionMs ?? 0;
  let activeLyricIndex = -1;
  for (let i = 0; i < lyrics.length; i += 1) {
    const line = lyrics[i];
    if (line !== undefined && line.startMs <= positionMs) {
      activeLyricIndex = i;
    } else {
      break;
    }
  }
  const visibleLyrics =
    lyrics.length > 0
      ? lyrics.slice(Math.max(0, activeLyricIndex - 2), Math.max(5, activeLyricIndex + 4))
      : [];

  const audioStream = track?.technicalInfo?.audioStreams[0];
  const videoStream = track?.technicalInfo?.videoStreams[0];

  return (
    <section
      ref={containerRef}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: '#090f14' }}
    >
      <div className="pointer-events-none absolute left-5 top-4 z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setViewMode('library')}
          className="yg-glass-surface pointer-events-auto flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110"
          style={{ color: 'var(--yg-fg-primary)' }}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>返回曲库</span>
        </button>
      </div>

      {track === null ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <Disc3 className="h-12 w-12" style={{ color: 'var(--yg-fg-muted)' }} />
          <p className="text-sm" style={{ color: 'var(--yg-fg-secondary)' }}>
            尚未播放任何音视频曲目，请返回曲库双击开播
          </p>
        </div>
      ) : isVideo ? (
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
          {isLibmpv ? (
            <canvas ref={canvasRef} className="max-h-full max-w-full object-contain" />
          ) : (
            <video
              ref={webMediaVideoRef}
              playsInline
              className="max-h-full max-w-full object-contain"
              {...webMediaVideoHandlers}
            >
              <track kind="captions" />
            </video>
          )}
          <div className="pointer-events-none absolute bottom-4 left-5 right-5 flex items-end justify-between">
            <div className="yg-glass-surface rounded-xl border px-3.5 py-2">
              <div className="flex items-center gap-2">
                <Film className="h-3.5 w-3.5" style={{ color: 'var(--yg-accent)' }} />
                <span className="text-xs font-semibold">{track.title}</span>
              </div>
              <div
                className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]"
                style={{ color: 'var(--yg-fg-secondary)' }}
              >
                {videoStream !== undefined && (
                  <span>
                    {videoStream.codec.toUpperCase()} {videoStream.width}×{videoStream.height}
                    {videoStream.fps !== undefined ? ` @ ${videoStream.fps}fps` : ''}
                  </span>
                )}
                {audioStream !== undefined && (
                  <span>
                    · {audioStream.codec.toUpperCase()}
                    {audioStream.profile ? ` (${audioStream.profile})` : ''}
                    {audioStream.channels ? ` ${audioStream.channels}ch` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-10 py-8">
          {coverUrl !== null && (
            <img
              src={coverUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-3xl"
            />
          )}
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: 'var(--yg-ambient-scrim)' }}
          />

          <div className="relative z-10 grid w-full max-w-4xl grid-cols-1 items-center gap-10 md:grid-cols-[260px_1fr]">
            <div
              className="mx-auto flex h-64 w-64 items-center justify-center overflow-hidden rounded-2xl border shadow-2xl"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: 'var(--yg-surface-elevated)',
              }}
            >
              {coverUrl !== null ? (
                <img src={coverUrl} alt={track.album} className="h-full w-full object-cover" />
              ) : (
                <Disc3
                  className={`h-20 w-20 ${playback?.status === 'playing' ? 'animate-spin' : ''}`}
                  style={{ color: 'var(--yg-accent)', animationDuration: '12s' }}
                />
              )}
            </div>

            <div className="min-w-0 space-y-4">
              <div>
                <h2 className="truncate text-2xl font-bold tracking-tight">{track.title}</h2>
                <p className="mt-1 text-sm" style={{ color: 'var(--yg-fg-secondary)' }}>
                  {track.artist} · {track.album}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {buildTrackBadges(track).map((badge) => (
                    <span
                      key={badge}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--yg-accent-soft)',
                        color: 'var(--yg-accent)',
                      }}
                    >
                      <Sparkles className="h-3 w-3" />
                      {badge}
                    </span>
                  ))}
                  {audioStream?.sampleRateHz !== undefined && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: 'rgba(255,255,255,0.08)',
                        color: 'var(--yg-fg-secondary)',
                      }}
                    >
                      {(audioStream.sampleRateHz / 1000).toFixed(1)} kHz
                      {audioStream.bitDepth !== undefined ? ` / ${audioStream.bitDepth}-bit` : ''}
                      {audioStream.channels !== undefined ? ` / ${audioStream.channels}ch` : ''}
                    </span>
                  )}
                </div>
              </div>

              <div
                className="min-h-40 space-y-2.5 rounded-xl border p-4"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  backgroundColor: 'rgba(12, 18, 22, 0.45)',
                }}
              >
                {visibleLyrics.length > 0 ? (
                  visibleLyrics.map((line) => {
                    const isCurrent =
                      activeLyricIndex >= 0 && lyrics[activeLyricIndex]?.startMs === line.startMs;
                    return (
                      <p
                        key={`${line.startMs}-${line.text}`}
                        className={`transition-all ${isCurrent ? 'text-base font-semibold' : 'text-xs'}`}
                        style={{
                          color: isCurrent ? 'var(--yg-accent)' : 'var(--yg-fg-muted)',
                        }}
                      >
                        {line.text}
                      </p>
                    );
                  })
                ) : (
                  <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
                    当前曲目暂无同步歌词（纯音乐或未内嵌/关联 .lrc）
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
