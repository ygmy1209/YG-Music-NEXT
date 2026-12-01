import { FolderSearch, ListMusic, Music2, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function Sidebar() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const importing = useDesktopStore((s) => s.importing);
  const selectPlaylist = useDesktopStore((s) => s.selectPlaylist);
  const createPlaylist = useDesktopStore((s) => s.createPlaylist);
  const importPaths = useDesktopStore((s) => s.importPaths);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const playlists = snapshot?.playlists ?? [];
  const activePlaylistId = snapshot?.activePlaylistId ?? 'builtin_all';
  const sampleMediaDir = snapshot?.sampleMediaDir ?? null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newName.trim();
    if (trimmed.length === 0) {
      setCreating(false);
      return;
    }
    void createPlaylist(trimmed);
    setNewName('');
    setCreating(false);
  };

  return (
    <aside
      className="flex w-56 shrink-0 flex-col border-r"
      style={{
        backgroundColor: 'var(--yg-surface-elevated)',
        borderColor: 'var(--yg-glass-border)',
      }}
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <span
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--yg-fg-muted)' }}
        >
          本地歌单
        </span>
        <button
          type="button"
          aria-label="新建歌单"
          onClick={() => setCreating((v) => !v)}
          className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-white/10"
          style={{ color: 'var(--yg-fg-secondary)' }}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {creating && (
        <form onSubmit={handleSubmit} className="px-3 pb-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreating(false);
                setNewName('');
              }
            }}
            placeholder="输入歌单名称并回车"
            className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yg-surface-base)',
              borderColor: 'var(--yg-accent)',
              color: 'var(--yg-fg-primary)',
            }}
          />
        </form>
      )}

      <nav className="yg-scroll flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {playlists.map((pl) => {
          const active = pl.id === activePlaylistId;
          return (
            <button
              key={pl.id}
              type="button"
              onClick={() => {
                void selectPlaylist(pl.id);
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors"
              style={{
                backgroundColor: active ? 'var(--yg-surface-active)' : 'transparent',
                color: active ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
              }}
            >
              {pl.isSystem ? (
                <Music2 className="h-4 w-4 shrink-0" style={{ color: 'var(--yg-accent)' }} />
              ) : (
                <ListMusic className="h-4 w-4 shrink-0" />
              )}
              <span className="truncate">{pl.name}</span>
            </button>
          );
        })}
      </nav>

      {sampleMediaDir !== null && (
        <div className="border-t p-3" style={{ borderColor: 'var(--yg-glass-border)' }}>
          <button
            type="button"
            disabled={importing}
            onClick={() => {
              void importPaths([sampleMediaDir]);
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:brightness-110 disabled:opacity-50"
            style={{
              borderColor: 'var(--yg-glass-border)',
              backgroundColor: 'var(--yg-accent-soft)',
              color: 'var(--yg-accent)',
            }}
          >
            <FolderSearch className="h-3.5 w-3.5" />
            <span>一键导入本地样本曲库</span>
          </button>
          <p className="mt-1.5 text-center text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
            自动扫描 tmp/音乐资源（含杜比全景声）
          </p>
        </div>
      )}
    </aside>
  );
}
