import { useEffect, useRef } from 'react';
import { PlaybackBar } from './components/PlaybackBar.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { TrackList } from './components/TrackList.tsx';
import { VideoStage } from './components/VideoStage.tsx';
import { useDesktopStore } from './store/use-desktop-store.ts';

export function App() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const viewMode = useDesktopStore((s) => s.viewMode);
  const statusBanner = useDesktopStore((s) => s.statusBanner);
  const bootstrap = useDesktopStore((s) => s.bootstrap);
  const setSnapshot = useDesktopStore((s) => s.setSnapshot);
  const setStatusBanner = useDesktopStore((s) => s.setStatusBanner);
  const togglePlayPause = useDesktopStore((s) => s.togglePlayPause);

  const webMediaVideoRef = useRef<HTMLVideoElement | null>(null);
  const webMediaAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeWebMediaTrackIdRef = useRef<string | null>(null);
  const activeWebMediaKindRef = useRef<'audio' | 'video'>('audio');

  useEffect(() => {
    void bootstrap();
    const unsubState = window.ygMusic.onStateUpdated((next) => {
      setSnapshot(next);
    });
    return () => {
      unsubState();
    };
  }, [bootstrap, setSnapshot]);

  // 自动淡出顶部导入状态横幅
  useEffect(() => {
    if (statusBanner === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStatusBanner(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [statusBanner, setStatusBanner]);

  // 空格键快捷播放/暂停（输入框自动放行）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.code === 'Space' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        void togglePlayPause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause]);

  // WebMediaFallbackAdapter 渲染层 HTML5 媒体执行器（仅在未安装 libmpv 时激活）
  useEffect(() => {
    const getActiveElement = (): HTMLMediaElement | null =>
      activeWebMediaKindRef.current === 'video'
        ? webMediaVideoRef.current
        : webMediaAudioRef.current;

    const unsub = window.ygMusic.onWebMediaCommand((cmd) => {
      switch (cmd.type) {
        case 'load': {
          activeWebMediaTrackIdRef.current = cmd.trackId;
          activeWebMediaKindRef.current = cmd.mediaType;
          const el = getActiveElement();
          if (el === null) {
            return;
          }
          el.src = cmd.mediaUrl;
          el.currentTime = cmd.startPositionMs / 1000;
          if (cmd.autoPlay) {
            void el.play().catch((err: unknown) => {
              window.ygMusic.sendWebMediaEvent({
                type: 'error',
                trackId: cmd.trackId,
                reason: err instanceof Error ? err.message : String(err),
              });
            });
          }
          break;
        }
        case 'play': {
          const el = getActiveElement();
          if (el !== null) {
            void el.play().catch(() => {});
          }
          break;
        }
        case 'pause':
          getActiveElement()?.pause();
          break;
        case 'stop': {
          const el = getActiveElement();
          if (el !== null) {
            el.pause();
            el.removeAttribute('src');
            el.load();
          }
          activeWebMediaTrackIdRef.current = null;
          break;
        }
        case 'seek': {
          const el = getActiveElement();
          if (el !== null) {
            el.currentTime = cmd.positionMs / 1000;
          }
          break;
        }
        case 'set-volume': {
          const normalized = Math.max(0, Math.min(1, cmd.volume / 100));
          if (webMediaAudioRef.current !== null) {
            webMediaAudioRef.current.volume = normalized;
          }
          if (webMediaVideoRef.current !== null) {
            webMediaVideoRef.current.volume = normalized;
          }
          break;
        }
        case 'set-muted': {
          if (webMediaAudioRef.current !== null) {
            webMediaAudioRef.current.muted = cmd.muted;
          }
          if (webMediaVideoRef.current !== null) {
            webMediaVideoRef.current.muted = cmd.muted;
          }
          break;
        }
        case 'set-audio-device': {
          const applySink = (el: HTMLMediaElement | null) => {
            if (el !== null && 'setSinkId' in el) {
              const sinkCapable = el as HTMLMediaElement & {
                setSinkId: (id: string) => Promise<void>;
              };
              void sinkCapable.setSinkId(cmd.deviceId).catch(() => {});
            }
          };
          applySink(webMediaAudioRef.current);
          applySink(webMediaVideoRef.current);
          break;
        }
        case 'refresh-audio-devices': {
          if (navigator.mediaDevices?.enumerateDevices !== undefined) {
            void navigator.mediaDevices
              .enumerateDevices()
              .then((list) => {
                const outputs = list
                  .filter((d) => d.kind === 'audiooutput')
                  .map((d) => ({
                    id: d.deviceId || 'default',
                    name: d.label || (d.deviceId === 'default' ? '系统默认输出' : '音频输出设备'),
                    isDefault: d.deviceId === 'default',
                    supportsExclusive: false,
                  }));
                window.ygMusic.sendWebMediaEvent({
                  type: 'audio-devices-changed',
                  devices: outputs,
                });
              })
              .catch(() => {});
          }
          break;
        }
        default:
          break;
      }
    });

    return unsub;
  }, []);

  const bindMediaEvents = (kind: 'audio' | 'video') => ({
    onPlay: () => {
      if (activeWebMediaKindRef.current === kind) {
        window.ygMusic.sendWebMediaEvent({ type: 'status', status: 'playing' });
      }
    },
    onPause: () => {
      if (activeWebMediaKindRef.current === kind && activeWebMediaTrackIdRef.current !== null) {
        window.ygMusic.sendWebMediaEvent({ type: 'status', status: 'paused' });
      }
    },
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      if (activeWebMediaKindRef.current === kind) {
        const el = e.currentTarget;
        window.ygMusic.sendWebMediaEvent({
          type: 'time-update',
          positionMs: Math.round(el.currentTime * 1000),
          durationMs: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : 0,
        });
      }
    },
    onEnded: () => {
      const trackId = activeWebMediaTrackIdRef.current;
      if (activeWebMediaKindRef.current === kind && trackId !== null) {
        window.ygMusic.sendWebMediaEvent({ type: 'ended', trackId });
      }
    },
    onError: () => {
      const trackId = activeWebMediaTrackIdRef.current;
      if (activeWebMediaKindRef.current === kind && trackId !== null) {
        window.ygMusic.sendWebMediaEvent({
          type: 'error',
          trackId,
          reason: 'WebMedia 兜底解码失败（可能为杜比全景声/不支持封装，请安装 libmpv）',
        });
      }
    },
  });

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--yg-surface-base)', color: 'var(--yg-fg-primary)' }}
    >
      <TopBar />

      {statusBanner !== null && (
        <div
          className="yg-glass-surface pointer-events-none fixed right-5 top-16 z-30 rounded-xl border px-3.5 py-2 text-xs font-medium"
          style={{ color: 'var(--yg-accent)', boxShadow: 'var(--yg-shadow-floating)' }}
        >
          {statusBanner}
        </div>
      )}

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {viewMode === 'library' ? (
          <>
            <Sidebar />
            <TrackList />
          </>
        ) : (
          <VideoStage
            webMediaVideoRef={webMediaVideoRef}
            webMediaVideoHandlers={bindMediaEvents('video')}
          />
        )}
      </main>

      <PlaybackBar />

      {/* 隐藏的 WebMediaFallback 音频承载元素 */}
      {snapshot?.engine.backend === 'web-media-fallback' && (
        <audio ref={webMediaAudioRef} className="hidden" {...bindMediaEvents('audio')}>
          <track kind="captions" />
        </audio>
      )}
    </div>
  );
}
