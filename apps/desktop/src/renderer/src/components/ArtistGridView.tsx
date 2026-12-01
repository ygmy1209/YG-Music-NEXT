import { ChevronRight, Search, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function ArtistGridView() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const selectArtist = useDesktopStore((s) => s.selectArtist);
  const [filterText, setFilterText] = useState('');

  const artists = snapshot?.artists ?? [];
  const filteredArtists = useMemo(() => {
    const q = filterText.trim().toLocaleLowerCase('zh-CN');
    if (q.length === 0) {
      return artists;
    }
    return artists.filter((artist) => artist.name.toLocaleLowerCase('zh-CN').includes(q));
  }, [artists, filterText]);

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
          <h1 className="text-lg font-semibold tracking-tight">歌手</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
            共 {artists.length} 位艺术家 · 按中文拼音自动聚合，未知艺术家固定置底
          </p>
        </div>

        <div className="relative w-56">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--yg-fg-muted)' }}
          />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="快速定位歌手"
            className="w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yg-surface-elevated)',
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-primary)',
            }}
          />
        </div>
      </div>

      {filteredArtists.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <UserRound className="h-10 w-10" style={{ color: 'var(--yg-fg-muted)' }} />
          <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
            {artists.length === 0 ? '曲库中还没有歌手，先导入本地音乐吧' : '没有匹配的歌手'}
          </p>
        </div>
      ) : (
        <div className="yg-scroll min-h-0 flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredArtists.map((artist) => (
              <button
                key={artist.name}
                type="button"
                onClick={() => {
                  void selectArtist(artist.name);
                }}
                className="group flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors hover:bg-white/[0.06]"
                style={{
                  backgroundColor: 'var(--yg-surface-elevated)',
                  borderColor: 'var(--yg-glass-border)',
                }}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                    style={{
                      backgroundColor: artist.isUnknown
                        ? 'rgba(255,255,255,0.06)'
                        : 'var(--yg-accent-soft)',
                      color: artist.isUnknown ? 'var(--yg-fg-muted)' : 'var(--yg-accent)',
                    }}
                  >
                    {artist.isUnknown ? (
                      <UserRound className="h-4 w-4" />
                    ) : (
                      artist.name.slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <div
                      className="truncate text-xs font-semibold"
                      style={{ color: 'var(--yg-fg-primary)' }}
                    >
                      {artist.name}
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                      {artist.trackCount} 首曲目
                    </div>
                  </div>
                </div>

                <ChevronRight
                  className="h-4 w-4 shrink-0 opacity-45 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100"
                  style={{ color: 'var(--yg-fg-secondary)' }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
