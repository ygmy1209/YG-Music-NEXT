import { Disc3, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { getArtworkUrl } from '../utils/format.ts';

export function AlbumGridView() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const selectAlbum = useDesktopStore((s) => s.selectAlbum);
  const [filterText, setFilterText] = useState('');

  const albums = snapshot?.albums ?? [];
  const filteredAlbums = useMemo(() => {
    const q = filterText.trim().toLocaleLowerCase('zh-CN');
    if (q.length === 0) {
      return albums;
    }
    return albums.filter(
      (album) =>
        album.name.toLocaleLowerCase('zh-CN').includes(q) ||
        album.firstArtist.toLocaleLowerCase('zh-CN').includes(q),
    );
  }, [albums, filterText]);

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
          <h1 className="text-lg font-semibold tracking-tight">专辑</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
            共 {albums.length} 张专辑 · 按中文拼音自动聚合，未知专辑固定置底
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
            placeholder="快速定位专辑或歌手"
            className="w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yg-surface-elevated)',
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-primary)',
            }}
          />
        </div>
      </div>

      {filteredAlbums.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Disc3 className="h-10 w-10" style={{ color: 'var(--yg-fg-muted)' }} />
          <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
            {albums.length === 0 ? '曲库中还没有专辑，先导入本地音乐吧' : '没有匹配的专辑'}
          </p>
        </div>
      ) : (
        <div className="yg-scroll min-h-0 flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filteredAlbums.map((album) => {
              const coverUrl = album.isUnknown ? null : getArtworkUrl(album.firstArtworkHash);
              return (
                <button
                  key={album.name}
                  type="button"
                  onClick={() => {
                    void selectAlbum(album.name);
                  }}
                  className="group flex flex-col overflow-hidden rounded-xl border p-3 text-left transition-colors hover:bg-white/[0.06]"
                  style={{
                    backgroundColor: 'var(--yg-surface-elevated)',
                    borderColor: 'var(--yg-glass-border)',
                  }}
                >
                  <div
                    className="relative aspect-square w-full overflow-hidden rounded-lg"
                    style={{ backgroundColor: 'var(--yg-surface-base)' }}
                  >
                    {coverUrl !== null ? (
                      <img
                        src={coverUrl}
                        alt={album.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Disc3 className="h-10 w-10" style={{ color: 'var(--yg-fg-muted)' }} />
                      </div>
                    )}
                    <span
                      className="absolute bottom-2 right-2 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium"
                      style={{
                        backgroundColor: 'rgba(10, 16, 20, 0.78)',
                        color: 'var(--yg-fg-primary)',
                      }}
                    >
                      {album.trackCount} 首
                    </span>
                  </div>

                  <div className="mt-2.5 min-w-0">
                    <div
                      className="truncate text-xs font-semibold"
                      style={{ color: 'var(--yg-fg-primary)' }}
                    >
                      {album.name}
                    </div>
                    <div
                      className="mt-0.5 truncate text-[11px]"
                      style={{ color: 'var(--yg-fg-muted)' }}
                    >
                      {album.firstArtist}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
