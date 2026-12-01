import type { MediaSessionAction, MediaSessionUpdateDto } from '../../../shared/ipc-contract.ts';
import { buildSilentKeepAliveWavBytes } from './media-session-wav.ts';

export interface MediaSessionBridgeController {
  applyUpdate(
    update: MediaSessionUpdateDto,
    options: { readonly useKeepAliveAnchor: boolean },
  ): void;
  dispose(): void;
}

/**
 * 渲染层系统媒体中心桥接器（驱动 Windows SMTC / macOS Now Playing / Linux MPRIS2）：
 * - 当后端为 libmpv（独立于 Chromium 音频管线发声）时，自动启用非静音 10 秒超低幅值 WAV 保活锚点，
 *   防止 Chromium 忽略无活跃 `<audio>` 的 MediaSession 注册；
 * - 当后端为 WebMediaFallbackAdapter 时复用页面已有 `<audio>/<video>`，不重复启锚点；
 * - 双向同步曲目元数据、封面、进度条以及播控按钮动作。
 */
export function createMediaSessionBridge(
  sendAction: (action: MediaSessionAction) => void,
): MediaSessionBridgeController {
  const mediaSession = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
  let anchorAudio: HTMLAudioElement | null = null;
  let anchorBlobUrl: string | null = null;
  let disposed = false;

  const ensureKeepAliveAnchor = (): HTMLAudioElement => {
    if (anchorAudio !== null) {
      return anchorAudio;
    }
    const wavBytes = buildSilentKeepAliveWavBytes(10, 8000);
    const wavCopy = new Uint8Array(wavBytes.byteLength);
    wavCopy.set(wavBytes);
    const blob = new Blob([wavCopy], { type: 'audio/wav' });
    anchorBlobUrl = URL.createObjectURL(blob);

    const audio = new Audio();
    audio.src = anchorBlobUrl;
    audio.loop = true;
    audio.muted = false;
    audio.volume = 0.001;
    audio.preload = 'auto';
    anchorAudio = audio;
    return audio;
  };

  const stopAnchor = (resetPosition: boolean) => {
    if (anchorAudio === null) {
      return;
    }
    try {
      anchorAudio.pause();
      if (resetPosition) {
        anchorAudio.currentTime = 0;
      }
    } catch {
      // 忽略释放阶段的媒体元素状态异常
    }
  };

  const registerActionHandlers = () => {
    if (mediaSession === undefined) {
      return;
    }
    const safeBind = (
      action: MediaSessionActionName,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // 个别平台不支持全部动作（如 stop/seekto）时静默跳过
      }
    };

    safeBind('play', () => sendAction({ type: 'play' }));
    safeBind('pause', () => sendAction({ type: 'pause' }));
    safeBind('stop', () => sendAction({ type: 'stop' }));
    safeBind('previoustrack', () => sendAction({ type: 'previous' }));
    safeBind('nexttrack', () => sendAction({ type: 'next' }));
    safeBind('seekbackward', (details) => {
      const seconds =
        typeof details.seekOffset === 'number' && details.seekOffset > 0 ? details.seekOffset : 5;
      sendAction({ type: 'seek-by-delta', deltaMs: -Math.round(seconds * 1000) });
    });
    safeBind('seekforward', (details) => {
      const seconds =
        typeof details.seekOffset === 'number' && details.seekOffset > 0 ? details.seekOffset : 5;
      sendAction({ type: 'seek-by-delta', deltaMs: Math.round(seconds * 1000) });
    });
    safeBind('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        sendAction({
          type: 'seek-to',
          positionMs: Math.max(0, Math.round(details.seekTime * 1000)),
        });
      }
    });
  };

  const clearActionHandlers = () => {
    if (mediaSession === undefined) {
      return;
    }
    const actions: readonly MediaSessionActionName[] = [
      'play',
      'pause',
      'stop',
      'previoustrack',
      'nexttrack',
      'seekbackward',
      'seekforward',
      'seekto',
    ];
    for (const action of actions) {
      try {
        mediaSession.setActionHandler(action, null);
      } catch {
        // ignore
      }
    }
  };

  registerActionHandlers();

  return {
    applyUpdate(update, options) {
      if (disposed || mediaSession === undefined) {
        return;
      }

      if (!update.enabled || update.status === 'stopped') {
        stopAnchor(true);
        mediaSession.playbackState = 'none';
        mediaSession.metadata = null;
        try {
          mediaSession.setPositionState();
        } catch {
          // ignore
        }
        return;
      }

      if (options.useKeepAliveAnchor) {
        const anchor = ensureKeepAliveAnchor();
        if (update.status === 'playing') {
          if (anchor.paused) {
            void anchor.play().catch(() => {
              // 若 WASAPI 独占模式占用输出设备，静默放行绝不干扰 libmpv
            });
          }
        } else {
          stopAnchor(false);
        }
      } else {
        stopAnchor(true);
      }

      const artwork: MediaImage[] =
        update.artworkUrl !== null
          ? [
              {
                src: update.artworkUrl,
                sizes: '512x512',
                type: 'image/jpeg',
              },
            ]
          : [];

      if (typeof MediaMetadata !== 'undefined') {
        mediaSession.metadata = new MediaMetadata({
          title: update.title,
          artist: update.artist,
          album: update.album,
          artwork,
        });
      }

      mediaSession.playbackState = update.status === 'playing' ? 'playing' : 'paused';

      if (update.durationMs > 0) {
        const durationSec = update.durationMs / 1000;
        const positionSec = Math.max(0, Math.min(durationSec, update.positionMs / 1000));
        try {
          mediaSession.setPositionState({
            duration: durationSec,
            playbackRate: update.status === 'playing' ? 1 : 0,
            position: positionSec,
          });
        } catch {
          // ignore invalid range
        }
      }
    },

    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stopAnchor(true);
      clearActionHandlers();
      if (mediaSession !== undefined) {
        mediaSession.playbackState = 'none';
        mediaSession.metadata = null;
      }
      if (anchorAudio !== null) {
        anchorAudio.removeAttribute('src');
        anchorAudio.load();
        anchorAudio = null;
      }
      if (anchorBlobUrl !== null) {
        URL.revokeObjectURL(anchorBlobUrl);
        anchorBlobUrl = null;
      }
    },
  };
}

type MediaSessionActionName =
  | 'play'
  | 'pause'
  | 'stop'
  | 'previoustrack'
  | 'nexttrack'
  | 'seekbackward'
  | 'seekforward'
  | 'seekto';
