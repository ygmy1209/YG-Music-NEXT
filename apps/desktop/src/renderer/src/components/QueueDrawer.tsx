import { Film, ListMusic, Music, Volume2, X } from 'lucide-react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { formatDurationMs } from '../utils/format.ts';

export function QueueDrawer() {
  const open = useDesktopStore((s) => s.queueDrawerOpen);
  const setOpen = useDesktopStore((s) => s.setQueueDrawerOpen);
  const snapshot = useDesktopStore((s) => s.snapshot);
  const selectTrackInQueue = useDesktopStore((s) => s.selectTrackInQueue);

  if (!open) {
    return null;
  }

  const queue = snapshot?.playback.filteredQueue ?? [];
  const currentId = snapshot?.playback.currentTrack?.id ?? null;

  return (
    <aside
      aria-label="当前播放队列"
      className="yg-glass-surface fixed bottom-24 right-4 top-16 z-40 flex w-84 flex-col overflow-hidden rounded-2xl border"
      style={{ boxShadow: 'var(--yg-shadow-floating)' }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--yg-glass-border)' }}
      >
        <div className="flex items-center gap-2">
          <ListMusic className="h-4 w-4" style={{ color: 'var(--yg-accent)' }} />
          <span className="text-xs font-semibold">播放队列 ({queue.length})</span>
        </div>
        <button
          type="button"
          aria-label="关闭播放队列"
          onClick={() => setOpen(false)}
          className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-white/10"
          style={{ color: 'var(--yg-fg-secondary)' }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {queue.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center px-4 text-center text-xs"
          style={{ color: 'var(--yg-fg-muted)' }}
        >
          当前播放队列为空
        </div>
      ) : (
        <div className="yg-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {queue.map((track) => {
            const active = track.id === currentId;
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => {
                  void selectTrackInQueue(track.id);
                }}
                className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
                style={{
                  backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {active ? (
                    <Volume2
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--yg-accent)' }}
                    />
                  ) : track.mediaType === 'video' ? (
                    <Film
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--yg-fg-muted)' }}
                    />
                  ) : (
                    <Music
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--yg-fg-muted)' }}
                    />
                  )}
                  <div className="min-w-0">
                    <div
                      className="truncate text-xs font-medium"
                      style={{ color: active ? 'var(--yg-accent)' : 'var(--yg-fg-primary)' }}
                    >
                      {track.title}
                    </div>
                    <div className="truncate text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                      {track.artist}
                    </div>
                  </div>
                </div>
                <span
                  className="shrink-0 font-mono text-[10px] tabular-nums"
                  style={{ color: 'var(--yg-fg-muted)' }}
                >
                  {formatDurationMs(track.durationMs)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
