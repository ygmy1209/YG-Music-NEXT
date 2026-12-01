import type { MediaFilterMode, PlayMode } from '@yg-music/shared';
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Check,
  Disc3,
  Film,
  ListMusic,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Speaker,
  Square,
  Subtitles,
  SunMedium,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { resolveTransitionEffect } from '../transitions/registry.ts';
import { buildTrackBadges, formatDurationMs, getArtworkUrl } from '../utils/format.ts';
import { AudioSpectrumCanvas } from './stage/AudioSpectrumCanvas.tsx';
import { LyricsPanel } from './stage/LyricsPanel.tsx';
import { useStageAutoHide } from './stage/stage-auto-hide.ts';

interface VideoStageProps {
  readonly webMediaVideoRef: React.RefObject<HTMLVideoElement | null>;
  readonly webMediaAnalyserRef: React.RefObject<AnalyserNode | null>;
  readonly webMediaVideoHandlers: {
    readonly onPlay: () => void;
    readonly onPause: () => void;
    readonly onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => void;
    readonly onEnded: () => void;
    readonly onError: () => void;
  };
}

const PLAY_MODE_META: Readonly<Record<PlayMode, { readonly label: string }>> = {
  'list-loop': { label: '列表循环' },
  'single-loop': { label: '单曲循环' },
  shuffle: { label: '随机播放' },
  sequential: { label: '顺序播放' },
};

const MEDIA_FILTERS: readonly { readonly id: MediaFilterMode; readonly label: string }[] = [
  { id: 'audio', label: '音乐' },
  { id: 'all', label: '音·视' },
  { id: 'video', label: '视频' },
];

export function VideoStage({
  webMediaVideoRef,
  webMediaAnalyserRef,
  webMediaVideoHandlers,
}: VideoStageProps) {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const setViewMode = useDesktopStore((s) => s.setViewMode);
  const togglePlayPause = useDesktopStore((s) => s.togglePlayPause);
  const playNext = useDesktopStore((s) => s.playNext);
  const playPrevious = useDesktopStore((s) => s.playPrevious);
  const cyclePlayMode = useDesktopStore((s) => s.cyclePlayMode);
  const setMediaFilter = useDesktopStore((s) => s.setMediaFilter);
  const setAudioDevice = useDesktopStore((s) => s.setAudioDevice);
  const refreshAudioDevices = useDesktopStore((s) => s.refreshAudioDevices);
  const selectAudioTrack = useDesktopStore((s) => s.selectAudioTrack);
  const selectSubtitleTrack = useDesktopStore((s) => s.selectSubtitleTrack);
  const updateSettings = useDesktopStore((s) => s.updateSettings);
  const toggleFullscreen = useDesktopStore((s) => s.toggleFullscreen);
  const openSettingsModal = useDesktopStore((s) => s.openSettingsModal);
  const queueDrawerOpen = useDesktopStore((s) => s.queueDrawerOpen);
  const setQueueDrawerOpen = useDesktopStore((s) => s.setQueueDrawerOpen);
  const settingsModalOpen = useDesktopStore((s) => s.settingsModalOpen);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [draggingSeekMs, setDraggingSeekMs] = useState<number | null>(null);
  const [draggingVolume, setDraggingVolume] = useState(false);
  const [streamMenuOpen, setStreamMenuOpen] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);

  const playback = snapshot?.playback;
  const config = snapshot?.config;
  const track = playback?.currentTrack ?? null;
  const isVideo = track?.mediaType === 'video';
  const isPlaying = playback?.status === 'playing';
  const isLibmpv = snapshot?.engine.backend === 'libmpv';
  const isFullscreen = snapshot?.isFullscreen ?? false;
  const enableAnimations = config?.general.enableAnimations ?? true;
  const transitionPreset = resolveTransitionEffect(
    config?.general.transitionEffectId ?? 'crossfade',
    enableAnimations,
  );
  const coverUrl = getArtworkUrl(track?.artworkHash ?? null);

  const durationMs =
    playback !== undefined && playback.durationMs > 0
      ? playback.durationMs
      : (track?.durationMs ?? 0);
  const displayPosMs = draggingSeekMs ?? playback?.seekPreviewMs ?? playback?.positionMs ?? 0;
  const volume = playback?.volume ?? 80;
  const muted = playback?.muted ?? false;
  const playMode: PlayMode = playback?.playMode ?? 'list-loop';
  const mediaFilter: MediaFilterMode = playback?.mediaFilter ?? 'all';
  const audioDevices = snapshot?.audioDevices ?? [];
  const selectedDeviceId = snapshot?.selectedAudioDeviceId ?? 'auto';
  const liveTracks = snapshot?.liveTracks ?? {
    audioTracks: [],
    subtitleTracks: [],
    activeAudioTrackId: null,
    activeSubtitleTrackId: null,
  };
  const hdrToneMapping = config?.playback.hdrToneMapping ?? true;

  const commitSeekDrag = useCallback(() => {
    setDraggingSeekMs((prev) => {
      if (prev !== null) {
        void window.ygMusic.commitSeekPreview();
      }
      return null;
    });
  }, []);

  const releaseAllDragLocks = useCallback(() => {
    commitSeekDrag();
    setDraggingVolume(false);
  }, [commitSeekDrag]);

  const hud = useStageAutoHide({
    isPlaying,
    isVideo,
    hasOpenOverlay: streamMenuOpen || deviceMenuOpen || queueDrawerOpen || settingsModalOpen,
    isDraggingSeek: draggingSeekMs !== null,
    isDraggingVolume: draggingVolume,
    onReleaseDragLocks: releaseAllDragLocks,
  });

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

  // 监听舞台尺寸并告知 libmpv 渲染目标尺寸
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

  const audioStream = track?.technicalInfo?.audioStreams[0];
  const videoStream = track?.technicalInfo?.videoStreams[0];
  const isLight = snapshot?.theme.appearance === 'light';

  const renderPlayModeIcon = () => {
    switch (playMode) {
      case 'single-loop':
        return <Repeat1 className="h-4 w-4" />;
      case 'shuffle':
        return <Shuffle className="h-4 w-4" />;
      case 'sequential':
        return <ArrowRight className="h-4 w-4" />;
      default:
        return <Repeat className="h-4 w-4" />;
    }
  };

  return (
    <section
      ref={containerRef}
      onPointerMove={(e) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect !== undefined) {
          hud.handleStagePointerMove(e.clientY, rect);
        }
      }}
      onPointerLeave={() => {
        hud.handleStagePointerLeave();
      }}
      className={`relative flex h-full w-full flex-1 flex-col overflow-hidden ${hud.shouldHideCursor ? 'cursor-none' : ''}`}
      style={{
        backgroundColor: isVideo ? '#05080c' : 'var(--yg-surface-base)',
      }}
    >
      {/* 顶部感应自动隐藏玻璃控制栏 */}
      <header
        className={`yg-drag-region yg-glass-surface absolute left-0 right-0 top-0 z-30 flex h-14 items-center justify-between border-b px-5 transition-all duration-300 ${
          hud.topVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-4 opacity-0'
        }`}
      >
        <div className="yg-no-drag flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setStreamMenuOpen(false);
              setDeviceMenuOpen(false);
              setViewMode('library');
            }}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110"
            style={{
              borderColor: 'var(--yg-glass-border)',
              backgroundColor: 'var(--yg-subtle-fill)',
              color: 'var(--yg-fg-primary)',
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回曲库</span>
          </button>

          {track !== null && (
            <div className="hidden min-w-0 items-center gap-2 sm:flex">
              <span className="max-w-52 truncate text-xs font-semibold">{track.title}</span>
              <span className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
                ·
              </span>
              <span
                className="max-w-36 truncate text-xs"
                style={{ color: 'var(--yg-fg-secondary)' }}
              >
                {track.artist}
              </span>
              {buildTrackBadges(track)
                .slice(0, 2)
                .map((badge) => (
                  <span
                    key={badge}
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: 'var(--yg-stage-accent-soft)',
                      color: 'var(--yg-stage-accent)',
                    }}
                  >
                    {badge}
                  </span>
                ))}
            </div>
          )}
        </div>

        <div className="yg-no-drag relative flex items-center gap-1.5">
          {/* 多音轨 (aid) / ASS 字幕 (sid) / HDR 色调映射实时切换器 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setDeviceMenuOpen(false);
                setStreamMenuOpen((v) => !v);
              }}
              className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors hover:brightness-110"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: streamMenuOpen
                  ? 'var(--yg-stage-accent-soft)'
                  : 'var(--yg-subtle-fill)',
                color: streamMenuOpen ? 'var(--yg-stage-accent)' : 'var(--yg-fg-primary)',
              }}
            >
              <Subtitles className="h-3.5 w-3.5" />
              <span>音轨 / 字幕 / HDR</span>
            </button>

            {streamMenuOpen && (
              <div
                className="yg-glass-surface absolute right-0 top-10 z-40 w-80 rounded-2xl border p-3.5"
                style={{ boxShadow: 'var(--yg-shadow-floating)' }}
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold">流轨道与画质控制</span>
                  <span className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                    {isLibmpv ? 'libmpv 实时切换' : '需 libmpv 引擎'}
                  </span>
                </div>

                {!isLibmpv ? (
                  <p
                    className="rounded-xl p-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--yg-subtle-fill)',
                      color: 'var(--yg-fg-secondary)',
                    }}
                  >
                    当前为 WebMedia 兜底模式，多音轨（aid）、ASS 字幕（sid）与 HDR 色调映射需要启用
                    libmpv 原生引擎。
                  </p>
                ) : (
                  <div className="space-y-3">
                    {/* 音轨选择 (aid) */}
                    <div>
                      <div
                        className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium"
                        style={{ color: 'var(--yg-fg-secondary)' }}
                      >
                        <AudioLines className="h-3.5 w-3.5" />
                        <span>音频轨道（aid · {liveTracks.audioTracks.length}）</span>
                      </div>
                      {liveTracks.audioTracks.length === 0 ? (
                        <p className="px-2 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                          当前暂无可切换音轨
                        </p>
                      ) : (
                        <div className="yg-scroll max-h-32 space-y-1 overflow-y-auto">
                          {liveTracks.audioTracks.map((audio) => {
                            const active =
                              audio.id === liveTracks.activeAudioTrackId || audio.selected;
                            return (
                              <button
                                key={audio.id}
                                type="button"
                                onClick={() => {
                                  void selectAudioTrack(audio.id);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:brightness-110"
                                style={{
                                  backgroundColor: active
                                    ? 'var(--yg-stage-accent-soft)'
                                    : 'var(--yg-subtle-fill)',
                                  color: active ? 'var(--yg-stage-accent)' : 'var(--yg-fg-primary)',
                                }}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-medium">{audio.title}</div>
                                  <div
                                    className="truncate text-[10px]"
                                    style={{ color: 'var(--yg-fg-muted)' }}
                                  >
                                    {[
                                      audio.codec?.toUpperCase(),
                                      audio.channels !== null ? `${audio.channels}ch` : null,
                                      audio.sampleRateHz !== null
                                        ? `${(audio.sampleRateHz / 1000).toFixed(1)}kHz`
                                        : null,
                                      audio.lang,
                                    ]
                                      .filter((part) => part !== null && part !== undefined)
                                      .join(' · ') || `ID ${audio.id}`}
                                  </div>
                                </div>
                                {active && <Check className="ml-2 h-3.5 w-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 字幕轨选择 (sid) */}
                    <div>
                      <div
                        className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium"
                        style={{ color: 'var(--yg-fg-secondary)' }}
                      >
                        <Subtitles className="h-3.5 w-3.5" />
                        <span>ASS / SRT 字幕轨（sid · {liveTracks.subtitleTracks.length}）</span>
                      </div>
                      <div className="yg-scroll max-h-32 space-y-1 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            void selectSubtitleTrack(null);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:brightness-110"
                          style={{
                            backgroundColor:
                              liveTracks.activeSubtitleTrackId === null
                                ? 'var(--yg-stage-accent-soft)'
                                : 'var(--yg-subtle-fill)',
                            color:
                              liveTracks.activeSubtitleTrackId === null
                                ? 'var(--yg-stage-accent)'
                                : 'var(--yg-fg-primary)',
                          }}
                        >
                          <span>关闭字幕</span>
                          {liveTracks.activeSubtitleTrackId === null && (
                            <Check className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {liveTracks.subtitleTracks.map((sub) => {
                          const active =
                            sub.id === liveTracks.activeSubtitleTrackId || sub.selected;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => {
                                void selectSubtitleTrack(sub.id);
                              }}
                              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:brightness-110"
                              style={{
                                backgroundColor: active
                                  ? 'var(--yg-stage-accent-soft)'
                                  : 'var(--yg-subtle-fill)',
                                color: active ? 'var(--yg-stage-accent)' : 'var(--yg-fg-primary)',
                              }}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-medium">{sub.title}</div>
                                <div
                                  className="truncate text-[10px]"
                                  style={{ color: 'var(--yg-fg-muted)' }}
                                >
                                  {[
                                    sub.codec?.toUpperCase(),
                                    sub.lang,
                                    sub.external ? '外挂' : '内封',
                                  ]
                                    .filter((p) => p !== null && p !== undefined)
                                    .join(' · ')}
                                </div>
                              </div>
                              {active && <Check className="ml-2 h-3.5 w-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* HDR 色调映射实时切换 */}
                    <div
                      className="flex items-center justify-between rounded-xl border px-3 py-2"
                      style={{
                        borderColor: 'var(--yg-glass-border)',
                        backgroundColor: 'var(--yg-subtle-fill)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <SunMedium
                          className="h-3.5 w-3.5"
                          style={{ color: 'var(--yg-stage-accent)' }}
                        />
                        <div>
                          <div className="text-xs font-medium">HDR 色调映射</div>
                          <div className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                            {hdrToneMapping ? 'auto（自适应 SDR 还原）' : 'clip（原始直出）'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={hdrToneMapping}
                        onClick={() => {
                          void updateSettings({
                            playback: { hdrToneMapping: !hdrToneMapping },
                          });
                        }}
                        className="relative h-5 w-9 rounded-full transition-colors"
                        style={{
                          backgroundColor: hdrToneMapping
                            ? 'var(--yg-stage-accent)'
                            : 'var(--yg-track-rail)',
                        }}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                            hdrToneMapping ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            title="打开设置中心"
            aria-label="设置中心"
            onClick={() => {
              setStreamMenuOpen(false);
              setDeviceMenuOpen(false);
              openSettingsModal('playback');
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:brightness-110"
            style={{
              borderColor: 'var(--yg-glass-border)',
              backgroundColor: 'var(--yg-subtle-fill)',
              color: 'var(--yg-fg-secondary)',
            }}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title={isFullscreen ? '退出全屏' : '沉浸全屏'}
            aria-label={isFullscreen ? '退出全屏' : '沉浸全屏'}
            onClick={() => {
              void toggleFullscreen();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:brightness-110"
            style={{
              borderColor: 'var(--yg-glass-border)',
              backgroundColor: 'var(--yg-subtle-fill)',
              color: 'var(--yg-fg-secondary)',
            }}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>

          {!isFullscreen && (
            <div
              className="ml-1 flex items-center gap-1 border-l pl-2"
              style={{ borderColor: 'var(--yg-glass-border)' }}
            >
              <button
                type="button"
                aria-label="最小化"
                onClick={() => {
                  void window.ygMusic.minimizeWindow();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10"
                style={{ color: 'var(--yg-fg-secondary)' }}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="最大化"
                onClick={() => {
                  void window.ygMusic.toggleMaximizeWindow();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10"
                style={{ color: 'var(--yg-fg-secondary)' }}
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label="关闭窗口"
                onClick={() => {
                  void window.ygMusic.closeWindow();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-red-500/80 hover:text-white"
                style={{ color: 'var(--yg-fg-secondary)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 主舞台内容区（接入 transitions/registry.ts 轻量清单过场动画） */}
      <div
        className="relative flex min-h-0 flex-1 overflow-hidden"
        onPointerDown={() => {
          if (streamMenuOpen) setStreamMenuOpen(false);
          if (deviceMenuOpen) setDeviceMenuOpen(false);
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={track !== null ? `${track.id}:${track.mediaType}` : 'stage-empty'}
            initial={transitionPreset.initial}
            animate={transitionPreset.animate}
            exit={transitionPreset.exit}
            transition={transitionPreset.transition}
            className="flex min-h-0 flex-1 flex-col"
          >
            {track === null ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
                <Disc3 className="h-14 w-14 opacity-60" style={{ color: 'var(--yg-fg-muted)' }} />
                <p className="text-sm font-medium" style={{ color: 'var(--yg-fg-secondary)' }}>
                  尚未播放任何音视频曲目，请返回曲库双击开播
                </p>
              </div>
            ) : isVideo ? (
              <button
                type="button"
                aria-label="点击切换视频播放或暂停，双击切换全屏"
                className="relative flex min-h-0 flex-1 items-center justify-center bg-black text-left outline-none"
                onClick={() => {
                  void togglePlayPause();
                }}
                onDoubleClick={() => {
                  void toggleFullscreen();
                }}
              >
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

                {hud.bottomVisible && (
                  <div className="pointer-events-none absolute bottom-32 left-6 z-10">
                    <div className="yg-glass-surface rounded-xl border px-3.5 py-2">
                      <div className="flex items-center gap-2">
                        <Film className="h-3.5 w-3.5" style={{ color: 'var(--yg-stage-accent)' }} />
                        <span className="text-xs font-semibold">{track.title}</span>
                      </div>
                      <div
                        className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]"
                        style={{ color: 'var(--yg-fg-secondary)' }}
                      >
                        {videoStream !== undefined && (
                          <span>
                            {videoStream.codec.toUpperCase()} {videoStream.width}×
                            {videoStream.height}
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
                )}
              </button>
            ) : (
              <div className="relative flex min-h-0 flex-1 items-center justify-center px-8 pb-24 pt-16 md:px-14">
                {/* 静态氛围模糊背景（非实时毛玻璃，零滚动性能损耗）+ OKLCH 对比度压暗 Scrim */}
                {coverUrl !== null && (
                  <img
                    src={coverUrl}
                    alt=""
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-3xl ${
                      isLight ? 'opacity-18' : 'opacity-26'
                    }`}
                  />
                )}
                <div
                  className="pointer-events-none absolute inset-0 transition-colors duration-700"
                  style={{
                    background:
                      'radial-gradient(circle at 28% 45%, var(--yg-stage-glow) 0%, transparent 62%)',
                  }}
                />
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{ background: 'var(--yg-ambient-scrim)' }}
                />

                <div className="relative z-10 grid w-full max-w-5xl grid-cols-1 items-center gap-8 md:grid-cols-[300px_1fr] md:gap-12">
                  {/* 左列：专辑封面 + 60fps 克制 Canvas 频谱 */}
                  <div className="flex flex-col items-center gap-5">
                    <div
                      className="flex h-64 w-64 items-center justify-center overflow-hidden rounded-2xl border md:h-72 md:w-72"
                      style={{
                        borderColor: 'var(--yg-glass-border)',
                        backgroundColor: 'var(--yg-surface-elevated)',
                        boxShadow: 'var(--yg-shadow-floating)',
                      }}
                    >
                      {coverUrl !== null ? (
                        <img
                          src={coverUrl}
                          alt={track.album}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Disc3
                          className={`h-24 w-24 ${isPlaying && enableAnimations ? 'animate-spin' : ''}`}
                          style={{ color: 'var(--yg-stage-accent)', animationDuration: '14s' }}
                        />
                      )}
                    </div>

                    <AudioSpectrumCanvas
                      isPlaying={isPlaying}
                      enableAnimations={enableAnimations}
                      positionMs={playback?.positionMs ?? 0}
                      volume={volume}
                      muted={muted}
                      eqEnabled={config?.playback.eqEnabled ?? false}
                      eqBands={config?.playback.eqBands ?? []}
                      trackSeed={track.id}
                      analyserRef={webMediaAnalyserRef}
                    />
                  </div>

                  {/* 右列：曲目信息 + 增强型逐字 LRC 歌词（点击跳播） */}
                  <div className="min-w-0 space-y-4">
                    <div>
                      <h2 className="truncate text-2xl font-bold tracking-tight md:text-3xl">
                        {track.title}
                      </h2>
                      <p
                        className="mt-1 truncate text-sm"
                        style={{ color: 'var(--yg-fg-secondary)' }}
                      >
                        {track.artist} · {track.album}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {buildTrackBadges(track).map((badge) => (
                          <span
                            key={badge}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: 'var(--yg-stage-accent-soft)',
                              color: 'var(--yg-stage-accent)',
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
                              backgroundColor: 'var(--yg-subtle-fill)',
                              color: 'var(--yg-fg-secondary)',
                            }}
                          >
                            {(audioStream.sampleRateHz / 1000).toFixed(1)} kHz
                            {audioStream.bitDepth !== undefined
                              ? ` / ${audioStream.bitDepth}-bit`
                              : ''}
                            {audioStream.channels !== undefined
                              ? ` / ${audioStream.channels}ch`
                              : ''}
                          </span>
                        )}
                        {config?.playback.audioBitstreamPassthrough && (
                          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                            源码直通 (实验性)
                          </span>
                        )}
                      </div>
                    </div>

                    <LyricsPanel
                      lyrics={playback?.currentLyrics ?? null}
                      positionMs={playback?.positionMs ?? 0}
                      durationMs={durationMs}
                      isPlaying={isPlaying}
                      enableAnimations={enableAnimations}
                      onSeekTo={(targetMs) => {
                        void window.ygMusic.seekTo(targetMs);
                      }}
                    />
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* 底部感应自动隐藏玻璃播控栏（含进度/音量拖拽锁定防打断） */}
      <footer
        className={`yg-glass-surface absolute bottom-4 left-5 right-5 z-30 rounded-2xl border px-5 py-3 transition-all duration-300 ${
          hud.bottomVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-6 opacity-0'
        }`}
        style={{ boxShadow: 'var(--yg-shadow-floating)' }}
      >
        {playback?.filterToast != null && (
          <div
            className="yg-glass-surface pointer-events-none absolute -top-11 left-1/2 -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-lg"
            style={{ color: 'var(--yg-stage-accent)' }}
          >
            {playback.filterToast.message}
          </div>
        )}

        {/* 进度条行（拖拽期间锁定底栏防隐藏） */}
        <div className="mb-2.5 flex w-full items-center gap-3">
          <span
            className="w-11 text-right font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            {formatDurationMs(displayPosMs)}
          </span>
          <input
            type="range"
            aria-label="舞台播放进度"
            min={0}
            max={Math.max(durationMs, 1)}
            value={Math.min(displayPosMs, Math.max(durationMs, 1))}
            disabled={track === null || durationMs <= 0}
            onPointerDown={(e) => {
              const nextVal = Number(e.currentTarget.value);
              setDraggingSeekMs(nextVal);
              void window.ygMusic.beginSeekPreview(nextVal);
            }}
            onChange={(e) => {
              const nextVal = Number(e.target.value);
              setDraggingSeekMs(nextVal);
              void window.ygMusic.updateSeekPreview(nextVal);
            }}
            onPointerUp={commitSeekDrag}
            onPointerCancel={commitSeekDrag}
            onBlur={commitSeekDrag}
            className="yg-range flex-1 disabled:opacity-40"
          />
          <span
            className="w-11 font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            {formatDurationMs(durationMs)}
          </span>
        </div>

        {/* 主控制按钮行 */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title={`播放模式：${PLAY_MODE_META[playMode].label}`}
              onClick={() => {
                void cyclePlayMode();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--yg-fg-secondary)' }}
            >
              {renderPlayModeIcon()}
            </button>

            <div
              className="flex items-center rounded-full border p-0.5 text-[10px]"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: 'var(--yg-subtle-fill)',
              }}
            >
              {MEDIA_FILTERS.map((item) => {
                const active = mediaFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      void setMediaFilter(item.id);
                    }}
                    className="rounded-full px-2 py-0.5 font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--yg-stage-accent-soft)' : 'transparent',
                      color: active ? 'var(--yg-stage-accent)' : 'var(--yg-fg-muted)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="上一首"
              onClick={() => {
                void playPrevious();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--yg-fg-primary)' }}
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={() => {
                void togglePlayPause();
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full transition-transform hover:brightness-110 active:scale-95"
              style={{
                backgroundColor: 'var(--yg-stage-accent)',
                color: isLight ? '#ffffff' : '#09141a',
              }}
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>

            <button
              type="button"
              aria-label="下一首"
              onClick={() => {
                void playNext();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--yg-fg-primary)' }}
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>

          <div className="relative flex items-center justify-end gap-2">
            <button
              type="button"
              title="播放队列 (L)"
              aria-label="播放队列"
              onClick={() => setQueueDrawerOpen(!queueDrawerOpen)}
              className="flex h-8 items-center gap-1 rounded-lg border px-2 text-xs transition-colors hover:bg-white/10"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: queueDrawerOpen ? 'var(--yg-stage-accent-soft)' : 'transparent',
                color: queueDrawerOpen ? 'var(--yg-stage-accent)' : 'var(--yg-fg-secondary)',
              }}
            >
              <ListMusic className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px]">{playback?.filteredQueue.length ?? 0}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                title="选择音频输出设备"
                onClick={() => {
                  const nextOpen = !deviceMenuOpen;
                  setStreamMenuOpen(false);
                  setDeviceMenuOpen(nextOpen);
                  if (nextOpen) {
                    void refreshAudioDevices();
                  }
                }}
                className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: deviceMenuOpen ? 'var(--yg-stage-accent)' : 'var(--yg-fg-secondary)',
                }}
              >
                <Speaker className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">输出</span>
              </button>

              {deviceMenuOpen && (
                <div
                  className="yg-glass-surface absolute bottom-11 right-0 z-40 w-72 rounded-xl border p-2"
                  style={{ boxShadow: 'var(--yg-shadow-floating)' }}
                >
                  <div
                    className="px-2 pb-1.5 pt-0.5 text-[11px] font-semibold"
                    style={{ color: 'var(--yg-fg-secondary)' }}
                  >
                    音频输出设备路由 ({audioDevices.length})
                  </div>
                  <div className="yg-scroll max-h-48 space-y-0.5 overflow-y-auto">
                    {audioDevices.map((dev) => {
                      const selected = dev.id === selectedDeviceId;
                      return (
                        <button
                          key={dev.id}
                          type="button"
                          onClick={() => {
                            void setAudioDevice(dev.id);
                            setDeviceMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-white/10"
                          style={{
                            backgroundColor: selected
                              ? 'var(--yg-stage-accent-soft)'
                              : 'transparent',
                            color: selected ? 'var(--yg-stage-accent)' : 'var(--yg-fg-primary)',
                          }}
                        >
                          <span className="truncate">{dev.name}</span>
                          {selected && <span className="ml-2 shrink-0 text-[10px]">当前</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              aria-label={muted ? '取消静音' : '静音'}
              onClick={() => {
                void window.ygMusic.toggleMute();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: muted ? 'var(--yg-danger)' : 'var(--yg-fg-secondary)' }}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>

            <input
              type="range"
              aria-label="舞台音量"
              min={0}
              max={100}
              value={muted ? 0 : volume}
              onPointerDown={() => setDraggingVolume(true)}
              onPointerUp={() => setDraggingVolume(false)}
              onPointerCancel={() => setDraggingVolume(false)}
              onBlur={() => setDraggingVolume(false)}
              onChange={(e) => {
                void window.ygMusic.setVolume(Number(e.target.value));
              }}
              className="yg-range w-20 sm:w-24"
            />
          </div>
        </div>
      </footer>
    </section>
  );
}
