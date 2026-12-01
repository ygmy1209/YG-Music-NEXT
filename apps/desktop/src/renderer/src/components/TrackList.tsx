import { Film, FolderPlus, Music, Play, Volume2 } from 'lucide-react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { buildTrackBadges, formatDurationMs, getArtworkUrl } from '../utils/format.ts';

export function TrackList() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const importing = useDesktopStore((s) => s.importing);
  const playTrack = useDesktopStore((s) => s.playTrack);
  const playAll = useDesktopStore((s) => s.playAll);
  const importFolder = useDesktopStore((s) => s.importFolder);
  const importPaths = useDesktopStore((s) => s.importPaths);

  const activePlaylist = snapshot?.playlists.find((p) => p.id === snapshot.activePlaylistId);
  const tracks = snapshot?.activeTracks ?? [];
  const currentTrackId = snapshot?.playback.currentTrack?.id ?? null;
  const playbackStatus = snapshot?.playback.status ?? 'idle';
  const sampleMediaDir = snapshot?.sampleMediaDir ?? null;

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      style={{ backgroundColor: 'var(--yg-surface-base)' }}
    >
      <div
        className="flex shrink-0 items-center justify-between border-b px-6 py-4"
        style={{ borderColor: 'var(--yg-glass-border)' }}
      >
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            {activePlaylist?.name ?? '全部歌曲'}
          </h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
            共 {tracks.length} 首曲目 · 双击即可原生直解播放
          </p>
        </div>

        <button
          type="button"
          disabled={tracks.length === 0}
          onClick={() => {
            if (snapshot !== null) {
              void playAll(snapshot.activePlaylistId);
            }
          }}
          className="flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-transform hover:brightness-110 active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: 'var(--yg-accent)',
            color: '#09141a',
          }}
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          <span>播放全部</span>
        </button>
      </div>

      {tracks.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <div
            className="flex h-16 w-16 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--yg-surface-elevated)', color: 'var(--yg-fg-muted)' }}
          >
            <Music className="h-8 w-8" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">当前歌单还没有音视频曲目</p>
            <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
              支持 FLAC、MP3、WAV、M4A 杜比全景声、MP4/MKV 视频与 CUE 分轨镜像
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={importing}
              onClick={() => {
                void importFolder();
              }}
              className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors hover:brightness-110"
              style={{ backgroundColor: 'var(--yg-accent)', color: '#09141a' }}
            >
              <FolderPlus className="h-4 w-4" />
              <span>选择目录导入</span>
            </button>
            {sampleMediaDir !== null && (
              <button
                type="button"
                disabled={importing}
                onClick={() => {
                  void importPaths([sampleMediaDir]);
                }}
                className="rounded-lg border px-4 py-2 text-xs font-medium transition-colors hover:bg-white/5"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-primary)',
                }}
              >
                导入本地测试样本
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="yg-scroll min-h-0 flex-1 overflow-y-auto px-4 py-2">
          <div
            className="grid grid-cols-[44px_minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(0,1.3fr)_76px] items-center gap-3 px-3 py-2 text-[11px] font-medium"
            style={{ color: 'var(--yg-fg-muted)' }}
          >
            <span className="text-center">#</span>
            <span>标题 / 格式</span>
            <span>歌手</span>
            <span>专辑</span>
            <span className="text-right">时长</span>
          </div>

          <div role="listbox" aria-label="曲目列表" className="space-y-0.5 pb-4">
            {tracks.map((track, idx) => {
              const isCurrent = track.id === currentTrackId;
              const coverUrl = getArtworkUrl(track.artworkHash);
              const badges = buildTrackBadges(track);

              return (
                <div
                  key={track.id}
                  role="option"
                  aria-selected={isCurrent}
                  tabIndex={0}
                  onDoubleClick={() => {
                    if (snapshot !== null) {
                      void playTrack(snapshot.activePlaylistId, track.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && snapshot !== null) {
                      void playTrack(snapshot.activePlaylistId, track.id);
                    }
                  }}
                  className="group grid cursor-pointer grid-cols-[44px_minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(0,1.3fr)_76px] items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-white/[0.05]"
                  style={{
                    backgroundColor: isCurrent ? 'var(--yg-surface-active)' : undefined,
                  }}
                >
                  <div className="flex items-center justify-center text-xs">
                    {isCurrent ? (
                      <Volume2
                        className={`h-4 w-4 ${playbackStatus === 'playing' ? 'animate-pulse' : ''}`}
                        style={{ color: 'var(--yg-accent)' }}
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label={`播放 ${track.title}`}
                        onClick={() => {
                          if (snapshot !== null) {
                            void playTrack(snapshot.activePlaylistId, track.id);
                          }
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-xs"
                        style={{ color: 'var(--yg-fg-muted)' }}
                      >
                        <span className="group-hover:hidden">{idx + 1}</span>
                        <Play className="hidden h-3.5 w-3.5 fill-current group-hover:block" />
                      </button>
                    )}
                  </div>

                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md"
                      style={{ backgroundColor: 'var(--yg-surface-elevated)' }}
                    >
                      {coverUrl !== null ? (
                        <img
                          src={coverUrl}
                          alt={track.album}
                          className="h-full w-full object-cover"
                        />
                      ) : track.mediaType === 'video' ? (
                        <Film className="h-4 w-4" style={{ color: 'var(--yg-accent)' }} />
                      ) : (
                        <Music className="h-4 w-4" style={{ color: 'var(--yg-fg-muted)' }} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="truncate text-xs font-medium"
                          style={{
                            color: isCurrent ? 'var(--yg-accent)' : 'var(--yg-fg-primary)',
                          }}
                        >
                          {track.title}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {badges.map((badge) => (
                          <span
                            key={badge}
                            className="rounded px-1.5 py-0.2 text-[10px] font-medium"
                            style={{
                              backgroundColor:
                                badge.includes('ATMOS') || badge === 'Hi-Res'
                                  ? 'var(--yg-accent-soft)'
                                  : 'rgba(255,255,255,0.07)',
                              color:
                                badge.includes('ATMOS') || badge === 'Hi-Res'
                                  ? 'var(--yg-accent)'
                                  : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {badge}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <span className="truncate text-xs" style={{ color: 'var(--yg-fg-secondary)' }}>
                    {track.artist}
                  </span>

                  <span className="truncate text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
                    {track.album}
                  </span>

                  <span
                    className="text-right font-mono text-xs tabular-nums"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    {formatDurationMs(track.durationMs)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
