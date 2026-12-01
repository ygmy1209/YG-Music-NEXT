import type { MediaFilterMode, PlayMode } from '@yg-music/shared';
import {
  ArrowRight,
  Disc3,
  Film,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Speaker,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { formatDurationMs, getArtworkUrl } from '../utils/format.ts';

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

export function PlaybackBar() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const viewMode = useDesktopStore((s) => s.viewMode);
  const setViewMode = useDesktopStore((s) => s.setViewMode);
  const togglePlayPause = useDesktopStore((s) => s.togglePlayPause);
  const playNext = useDesktopStore((s) => s.playNext);
  const playPrevious = useDesktopStore((s) => s.playPrevious);
  const cyclePlayMode = useDesktopStore((s) => s.cyclePlayMode);
  const setMediaFilter = useDesktopStore((s) => s.setMediaFilter);
  const setAudioDevice = useDesktopStore((s) => s.setAudioDevice);
  const refreshAudioDevices = useDesktopStore((s) => s.refreshAudioDevices);
  const queueDrawerOpen = useDesktopStore((s) => s.queueDrawerOpen);
  const setQueueDrawerOpen = useDesktopStore((s) => s.setQueueDrawerOpen);

  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [draggingSeekMs, setDraggingSeekMs] = useState<number | null>(null);

  const playback = snapshot?.playback;
  const track = playback?.currentTrack ?? null;
  const isPlaying = playback?.status === 'playing';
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
  const coverUrl = getArtworkUrl(track?.artworkHash ?? null);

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

  const commitSeekDrag = () => {
    if (draggingSeekMs === null) {
      return;
    }
    setDraggingSeekMs(null);
    void window.ygMusic.commitSeekPreview();
  };

  return (
    <footer className="yg-glass-surface relative z-20 flex h-22 shrink-0 items-center justify-between gap-4 border-t px-5">
      {playback?.filterToast != null && (
        <div
          className="yg-glass-surface pointer-events-none absolute -top-11 left-1/2 -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-lg"
          style={{ color: 'var(--yg-accent)' }}
        >
          {playback.filterToast.message}
        </div>
      )}

      {/* 左区：当前播放曲目 */}
      <button
        type="button"
        onClick={() => setViewMode(viewMode === 'stage' ? 'library' : 'stage')}
        className="flex w-64 min-w-0 items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-white/[0.06]"
      >
        <div
          className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg"
          style={{ backgroundColor: 'var(--yg-surface-elevated)' }}
        >
          {coverUrl !== null ? (
            <img src={coverUrl} alt={track?.album ?? ''} className="h-full w-full object-cover" />
          ) : track?.mediaType === 'video' ? (
            <Film className="h-5 w-5" style={{ color: 'var(--yg-accent)' }} />
          ) : (
            <Disc3 className="h-5 w-5" style={{ color: 'var(--yg-fg-muted)' }} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{track?.title ?? '未在播放'}</div>
          <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
            {track !== null ? `${track.artist} · ${track.album}` : '双击曲库曲目开始试听'}
          </div>
        </div>
      </button>

      {/* 中区：播控与进度条 */}
      <div className="flex max-w-xl flex-1 flex-col items-center gap-1.5">
        <div className="flex items-center gap-3">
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
              backgroundColor: 'var(--yg-accent)',
              color: snapshot?.theme.appearance === 'light' ? '#ffffff' : '#09141a',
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

          <div
            className="ml-1 flex items-center rounded-full border p-0.5 text-[10px]"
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
                    backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                    color: active ? 'var(--yg-accent)' : 'var(--yg-fg-muted)',
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex w-full items-center gap-2.5">
          <span
            className="w-11 text-right font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--yg-fg-muted)' }}
          >
            {formatDurationMs(displayPosMs)}
          </span>
          <input
            type="range"
            aria-label="播放进度"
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
            onBlur={commitSeekDrag}
            className="yg-range flex-1 disabled:opacity-40"
          />
          <span
            className="w-11 font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--yg-fg-muted)' }}
          >
            {formatDurationMs(durationMs)}
          </span>
        </div>
      </div>

      {/* 右区：队列抽屉 + 输出设备路由 + 音量控制 */}
      <div className="relative flex w-76 items-center justify-end gap-2">
        <button
          type="button"
          title="播放队列 (L)"
          aria-label="播放队列"
          onClick={() => setQueueDrawerOpen(!queueDrawerOpen)}
          className="flex h-8 items-center gap-1 rounded-lg border px-2 text-xs transition-colors hover:bg-white/10"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: queueDrawerOpen ? 'var(--yg-accent-soft)' : 'transparent',
            color: queueDrawerOpen ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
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
              setDeviceMenuOpen(nextOpen);
              if (nextOpen) {
                void refreshAudioDevices();
              }
            }}
            className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors hover:bg-white/10"
            style={{
              borderColor: 'var(--yg-glass-border)',
              color: deviceMenuOpen ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
            }}
          >
            <Speaker className="h-3.5 w-3.5" />
            <span className="max-w-20 truncate">输出</span>
          </button>

          {deviceMenuOpen && (
            <div
              className="yg-glass-surface absolute bottom-11 right-0 z-30 w-72 rounded-xl border p-2"
              style={{ boxShadow: 'var(--yg-shadow-floating)' }}
            >
              <div className="flex items-center justify-between px-2 pb-1.5 pt-0.5">
                <span
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--yg-fg-secondary)' }}
                >
                  音频输出设备路由 ({audioDevices.length})
                </span>
                <ListMusic className="h-3.5 w-3.5" style={{ color: 'var(--yg-accent)' }} />
              </div>
              <div className="yg-scroll max-h-52 space-y-0.5 overflow-y-auto">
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
                        backgroundColor: selected ? 'var(--yg-accent-soft)' : 'transparent',
                        color: selected ? 'var(--yg-accent)' : 'var(--yg-fg-primary)',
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
          aria-label="音量"
          min={0}
          max={100}
          value={muted ? 0 : volume}
          onChange={(e) => {
            void window.ygMusic.setVolume(Number(e.target.value));
          }}
          className="yg-range w-24"
        />
      </div>
    </footer>
  );
}
