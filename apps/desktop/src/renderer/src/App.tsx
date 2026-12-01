import { normalizeShortcutEvent, shouldBypassForFocusedInput } from '@yg-music/core';
import { SHORTCUT_ACTION_META, type ShortcutAction } from '@yg-music/shared';
import { useEffect, useRef } from 'react';
import { AddToPlaylistModal } from './components/AddToPlaylistModal.tsx';
import { AlbumGridView } from './components/AlbumGridView.tsx';
import { ArtistGridView } from './components/ArtistGridView.tsx';
import { ConfirmModals } from './components/ConfirmModals.tsx';
import { PlaybackBar } from './components/PlaybackBar.tsx';
import { QueueDrawer } from './components/QueueDrawer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { TrackContextMenu } from './components/TrackContextMenu.tsx';
import { TrackInfoModal } from './components/TrackInfoModal.tsx';
import { TrackList } from './components/TrackList.tsx';
import { VideoStage } from './components/VideoStage.tsx';
import { trackListMachine } from './store/track-list-machine.ts';
import { useDesktopStore } from './store/use-desktop-store.ts';
import { isEditableElement } from './utils/format.ts';
import { createMediaSessionBridge } from './utils/media-session-bridge.ts';

const ALL_SHORTCUT_ACTIONS: readonly ShortcutAction[] = SHORTCUT_ACTION_META.map(
  (item) => item.action,
);

function getShortcutLabel(action: ShortcutAction): string {
  return SHORTCUT_ACTION_META.find((item) => item.action === action)?.label ?? action;
}

export function App() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const viewMode = useDesktopStore((s) => s.viewMode);
  const statusBanner = useDesktopStore((s) => s.statusBanner);
  const bootstrap = useDesktopStore((s) => s.bootstrap);
  const setSnapshot = useDesktopStore((s) => s.setSnapshot);
  const setStatusBanner = useDesktopStore((s) => s.setStatusBanner);
  const setViewMode = useDesktopStore((s) => s.setViewMode);
  const togglePlayPause = useDesktopStore((s) => s.togglePlayPause);
  const playNext = useDesktopStore((s) => s.playNext);
  const playPrevious = useDesktopStore((s) => s.playPrevious);
  const seekByDelta = useDesktopStore((s) => s.seekByDelta);
  const adjustVolumeBy = useDesktopStore((s) => s.adjustVolumeBy);
  const requestSearchFocus = useDesktopStore((s) => s.requestSearchFocus);
  const setQueueDrawerOpen = useDesktopStore((s) => s.setQueueDrawerOpen);
  const cancelDuplicatePlaylist = useDesktopStore((s) => s.cancelDuplicatePlaylist);
  const closeDeletePlaylistModal = useDesktopStore((s) => s.closeDeletePlaylistModal);
  const closeRemoveConfirmModal = useDesktopStore((s) => s.closeRemoveConfirmModal);
  const closeSettingsModal = useDesktopStore((s) => s.closeSettingsModal);
  const closeTrackInfoModal = useDesktopStore((s) => s.closeTrackInfoModal);
  const closeAddToPlaylistModal = useDesktopStore((s) => s.closeAddToPlaylistModal);
  const closeContextMenu = useDesktopStore((s) => s.closeContextMenu);
  const recordShortcutKey = useDesktopStore((s) => s.recordShortcutKey);
  const toggleFullscreen = useDesktopStore((s) => s.toggleFullscreen);
  const quitApp = useDesktopStore((s) => s.quitApp);

  const webMediaVideoRef = useRef<HTMLVideoElement | null>(null);
  const webMediaAudioRef = useRef<HTMLAudioElement | null>(null);
  const webMediaAnalyserRef = useRef<AnalyserNode | null>(null);
  const webAudioContextRef = useRef<AudioContext | null>(null);
  const connectedWebMediaElementsRef = useRef<WeakSet<HTMLMediaElement>>(new WeakSet());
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

  // 三端系统媒体中心联动（Windows SMTC / macOS Now Playing / Linux MPRIS2）
  useEffect(() => {
    const bridge = createMediaSessionBridge((action) => {
      window.ygMusic.sendMediaSessionAction(action);
    });

    const unsubMediaSession = window.ygMusic.onMediaSessionUpdate((update) => {
      const backend = useDesktopStore.getState().snapshot?.engine.backend ?? 'libmpv';
      bridge.applyUpdate(update, { useKeepAliveAnchor: backend === 'libmpv' });
    });

    return () => {
      unsubMediaSession();
      bridge.dispose();
    };
  }, []);

  // 自动淡出顶部状态横幅
  useEffect(() => {
    if (statusBanner === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStatusBanner(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [statusBanner, setStatusBanner]);

  // 全局 11 项快捷键派发（复用 @yg-music/core 规范化、录制加锁、输入框放行与 Esc 分层关闭栈）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const store = useDesktopStore.getState();
      const snap = store.snapshot;

      // 1. 最高优先级：快捷键录制态全局加锁，屏蔽一切常规快捷键与页面滚动
      const recordingAction = snap?.shortcutState.recordingAction ?? null;
      if (recordingAction !== null) {
        event.preventDefault();
        event.stopPropagation();
        void recordShortcutKey({
          key: event.key,
          code: event.code,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          metaKey: event.metaKey,
        }).then((response) => {
          if (response.result.kind === 'recording-bound') {
            setStatusBanner(
              `已绑定「${getShortcutLabel(response.result.action)}」为 ${response.result.keyCombo}`,
            );
          } else if (response.result.kind === 'recording-conflict') {
            setStatusBanner(
              `按键 ${response.result.keyCombo} 与「${getShortcutLabel(response.result.conflictingAction)}」冲突，已保留原绑定`,
            );
          }
        });
        return;
      }

      // 2. 内置固定 Esc 分层关闭栈（不受全局快捷键开关影响）
      if (event.key === 'Escape') {
        if (snap?.pendingDuplicatePlaylist !== null && snap !== undefined) {
          event.preventDefault();
          void cancelDuplicatePlaylist();
          return;
        }
        if (store.deletePlaylistModal !== null) {
          event.preventDefault();
          closeDeletePlaylistModal();
          return;
        }
        if (store.removeConfirmModal !== null) {
          event.preventDefault();
          closeRemoveConfirmModal();
          return;
        }
        if (store.settingsModalOpen) {
          event.preventDefault();
          closeSettingsModal();
          return;
        }
        if (store.trackInfoModalTrackId !== null) {
          event.preventDefault();
          closeTrackInfoModal();
          return;
        }
        if (store.addToPlaylistModal !== null) {
          event.preventDefault();
          closeAddToPlaylistModal();
          return;
        }
        if (store.contextMenu !== null) {
          event.preventDefault();
          closeContextMenu();
          return;
        }
        if (store.queueDrawerOpen) {
          event.preventDefault();
          setQueueDrawerOpen(false);
          return;
        }
        if (store.viewMode === 'stage') {
          event.preventDefault();
          if (snap?.isFullscreen) {
            void toggleFullscreen();
          } else {
            setViewMode('library');
          }
          return;
        }
        if (trackListMachine.getState().selection.selectedTrackIds.length > 0) {
          event.preventDefault();
          trackListMachine.clearSelection();
        }
        return;
      }

      if (snap === null || !snap.config.shortcuts.enabled) {
        return;
      }

      const kbEvent = {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        isInputFocused: isEditableElement(event.target),
      };

      const normalized = normalizeShortcutEvent(kbEvent);
      if (normalized === null) {
        return;
      }

      // 3. 输入框焦点智能放行（单键 / Shift 组合放行打字，Ctrl/Alt 与 F1~F12 照常生效）
      if (shouldBypassForFocusedInput(kbEvent, normalized)) {
        return;
      }

      const bindings = snap.config.shortcuts.bindings;
      let matchedAction: ShortcutAction | null = null;
      for (const action of ALL_SHORTCUT_ACTIONS) {
        if (bindings[action] === normalized) {
          matchedAction = action;
          break;
        }
      }

      if (matchedAction === null) {
        return;
      }

      switch (matchedAction) {
        case 'playPause':
          event.preventDefault();
          void togglePlayPause();
          break;
        case 'seekBackward5s':
          event.preventDefault();
          void seekByDelta(-5_000);
          break;
        case 'seekForward5s':
          event.preventDefault();
          void seekByDelta(5_000);
          break;
        case 'volumeUp':
          event.preventDefault();
          void adjustVolumeBy(5);
          break;
        case 'volumeDown':
          event.preventDefault();
          void adjustVolumeBy(-5);
          break;
        case 'previousTrack':
          event.preventDefault();
          void playPrevious();
          break;
        case 'nextTrack':
          event.preventDefault();
          void playNext();
          break;
        case 'toggleQueue':
          event.preventDefault();
          setQueueDrawerOpen(!store.queueDrawerOpen);
          break;
        case 'focusSearch': {
          const nav = snap.navigation;
          const isTrackListVisible =
            store.viewMode === 'library' &&
            (nav.section === 'playlists' ||
              (nav.section === 'albums' && nav.activeAlbumName !== null) ||
              (nav.section === 'artists' && nav.activeArtistName !== null));
          if (isTrackListVisible) {
            event.preventDefault();
            requestSearchFocus();
          }
          break;
        }
        case 'minimizeWindow':
          event.preventDefault();
          void window.ygMusic.minimizeWindow();
          break;
        case 'quitApp':
          event.preventDefault();
          void quitApp();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    togglePlayPause,
    playNext,
    playPrevious,
    seekByDelta,
    adjustVolumeBy,
    requestSearchFocus,
    setQueueDrawerOpen,
    setViewMode,
    setStatusBanner,
    cancelDuplicatePlaylist,
    closeDeletePlaylistModal,
    closeRemoveConfirmModal,
    closeSettingsModal,
    closeTrackInfoModal,
    closeAddToPlaylistModal,
    closeContextMenu,
    recordShortcutKey,
    toggleFullscreen,
    quitApp,
  ]);

  // WebMediaFallbackAdapter 渲染层 HTML5 媒体执行器（仅在未安装 libmpv 时激活，附带真实 WebAudio FFT 分析器）
  useEffect(() => {
    const ensureAnalyserConnected = (el: HTMLMediaElement) => {
      if (connectedWebMediaElementsRef.current.has(el)) {
        if (webAudioContextRef.current?.state === 'suspended') {
          void webAudioContextRef.current.resume().catch(() => {});
        }
        return;
      }
      try {
        const audioCtx = webAudioContextRef.current ?? new AudioContext();
        webAudioContextRef.current = audioCtx;
        const analyser = webMediaAnalyserRef.current ?? audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        webMediaAnalyserRef.current = analyser;
        const source = audioCtx.createMediaElementSource(el);
        source.connect(analyser);
        analyser.connect(audioCtx.destination);
        connectedWebMediaElementsRef.current.add(el);
      } catch {
        // 浏览器策略或不支持场景下静默回退至相位谐波频谱
      }
    };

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
          el.crossOrigin = 'anonymous';
          el.src = cmd.mediaUrl;
          el.currentTime = cmd.startPositionMs / 1000;
          if (cmd.autoPlay) {
            ensureAnalyserConnected(el);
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
            ensureAnalyserConnected(el);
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

  const nav = snapshot?.navigation;
  const renderLibraryMain = () => {
    if (nav?.section === 'albums' && nav.activeAlbumName === null) {
      return <AlbumGridView />;
    }
    if (nav?.section === 'artists' && nav.activeArtistName === null) {
      return <ArtistGridView />;
    }
    return <TrackList />;
  };

  const isStage = viewMode === 'stage';

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--yg-surface-base)', color: 'var(--yg-fg-primary)' }}
    >
      {!isStage && <TopBar />}

      {statusBanner !== null && (
        <div
          className="yg-glass-surface pointer-events-none fixed right-5 top-16 z-[70] rounded-xl border px-3.5 py-2 text-xs font-medium"
          style={{ color: 'var(--yg-accent)', boxShadow: 'var(--yg-shadow-floating)' }}
        >
          {statusBanner}
        </div>
      )}

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {isStage ? (
          <VideoStage
            webMediaVideoRef={webMediaVideoRef}
            webMediaAnalyserRef={webMediaAnalyserRef}
            webMediaVideoHandlers={bindMediaEvents('video')}
          />
        ) : (
          <>
            <Sidebar />
            {renderLibraryMain()}
          </>
        )}
      </main>

      {!isStage && <PlaybackBar />}

      {/* 悬浮层、设置中心与强确认弹窗 */}
      <QueueDrawer />
      <TrackContextMenu />
      <AddToPlaylistModal />
      <TrackInfoModal />
      <SettingsModal />
      <ConfirmModals />

      {/* 隐藏的 WebMediaFallback 音频承载元素 */}
      {snapshot?.engine.backend === 'web-media-fallback' && (
        <audio ref={webMediaAudioRef} className="hidden" {...bindMediaEvents('audio')}>
          <track kind="captions" />
        </audio>
      )}
    </div>
  );
}
