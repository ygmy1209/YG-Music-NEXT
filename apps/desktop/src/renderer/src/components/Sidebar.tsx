import {
  Disc3,
  FolderSearch,
  ListMusic,
  Music2,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { LibrarySection } from '../../../shared/ipc-contract.ts';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function Sidebar() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const importing = useDesktopStore((s) => s.importing);
  const setLibrarySection = useDesktopStore((s) => s.setLibrarySection);
  const selectPlaylist = useDesktopStore((s) => s.selectPlaylist);
  const requestCreatePlaylist = useDesktopStore((s) => s.requestCreatePlaylist);
  const requestRenamePlaylist = useDesktopStore((s) => s.requestRenamePlaylist);
  const openDeletePlaylistModal = useDesktopStore((s) => s.openDeletePlaylistModal);
  const importPaths = useDesktopStore((s) => s.importPaths);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const createInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const submittingCreateRef = useRef(false);
  const submittingRenameRef = useRef(false);

  const playlists = snapshot?.playlists ?? [];
  const counts = snapshot?.playlistTrackCounts ?? {};
  const nav = snapshot?.navigation;
  const activeSection: LibrarySection = nav?.section ?? 'playlists';
  const activePlaylistId = nav?.activePlaylistId ?? 'builtin_all';
  const pendingDuplicate = snapshot?.pendingDuplicatePlaylist ?? null;
  const sampleMediaDir = snapshot?.sampleMediaDir ?? null;
  const blurLocked = pendingDuplicate !== null;

  useEffect(() => {
    if (creating) {
      createInputRef.current?.focus();
    }
  }, [creating]);

  useEffect(() => {
    if (renamingId !== null) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  // 当同名强确认弹窗完成后（不再有 pendingDuplicate），自动清理对应行内编辑态
  const prevPendingRef = useRef(pendingDuplicate);
  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = pendingDuplicate;
    if (prev !== null && pendingDuplicate === null) {
      if (prev.pendingAction.kind === 'create' && creating) {
        setCreating(false);
        setNewName('');
      }
      if (prev.pendingAction.kind === 'rename' && renamingId === prev.pendingAction.playlistId) {
        setRenamingId(null);
        setRenameValue('');
      }
    }
  }, [pendingDuplicate, creating, renamingId]);

  const submitCreate = async () => {
    if (submittingCreateRef.current) {
      return;
    }
    const trimmed = newName.trim();
    if (trimmed.length === 0) {
      setCreating(false);
      setNewName('');
      return;
    }
    submittingCreateRef.current = true;
    try {
      const res = await requestCreatePlaylist(trimmed, { switchToCreated: true });
      if (res.result.status !== 'needs-confirmation') {
        setCreating(false);
        setNewName('');
      }
    } finally {
      submittingCreateRef.current = false;
    }
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCreate();
  };

  const submitRename = async (playlistId: string) => {
    if (submittingRenameRef.current) {
      return;
    }
    const trimmed = renameValue.trim();
    if (trimmed.length === 0) {
      setRenamingId(null);
      setRenameValue('');
      return;
    }
    submittingRenameRef.current = true;
    try {
      const res = await requestRenamePlaylist(playlistId, trimmed);
      if (res.result.status !== 'needs-confirmation') {
        setRenamingId(null);
        setRenameValue('');
      }
    } finally {
      submittingRenameRef.current = false;
    }
  };

  return (
    <aside
      className="flex w-60 shrink-0 flex-col border-r"
      style={{
        backgroundColor: 'var(--yg-surface-elevated)',
        borderColor: 'var(--yg-glass-border)',
      }}
    >
      {/* 曲库二级视图导航：歌单 / 专辑 / 歌手 */}
      <div
        className="space-y-1 border-b px-2.5 py-3"
        style={{ borderColor: 'var(--yg-glass-border)' }}
      >
        <span
          className="block px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--yg-fg-muted)' }}
        >
          曲库视图
        </span>

        <button
          type="button"
          onClick={() => {
            void setLibrarySection('playlists');
          }}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-white/[0.06]"
          style={{
            backgroundColor:
              activeSection === 'playlists' ? 'var(--yg-surface-active)' : 'transparent',
            color:
              activeSection === 'playlists' ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <ListMusic
              className="h-3.5 w-3.5"
              style={{ color: activeSection === 'playlists' ? 'var(--yg-accent)' : undefined }}
            />
            <span>本地歌单</span>
          </span>
          <span className="font-mono text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
            {playlists.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            void setLibrarySection('albums');
          }}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-white/[0.06]"
          style={{
            backgroundColor:
              activeSection === 'albums' ? 'var(--yg-surface-active)' : 'transparent',
            color: activeSection === 'albums' ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <Disc3
              className="h-3.5 w-3.5"
              style={{ color: activeSection === 'albums' ? 'var(--yg-accent)' : undefined }}
            />
            <span>专辑</span>
          </span>
          <span className="font-mono text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
            {snapshot?.albums.length ?? 0}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            void setLibrarySection('artists');
          }}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-white/[0.06]"
          style={{
            backgroundColor:
              activeSection === 'artists' ? 'var(--yg-surface-active)' : 'transparent',
            color: activeSection === 'artists' ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <UserRound
              className="h-3.5 w-3.5"
              style={{ color: activeSection === 'artists' ? 'var(--yg-accent)' : undefined }}
            />
            <span>歌手</span>
          </span>
          <span className="font-mono text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
            {snapshot?.artists.length ?? 0}
          </span>
        </button>
      </div>

      {/* 歌单标题与新建入口 */}
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <span
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--yg-fg-muted)' }}
        >
          我的歌单
        </span>
        <button
          type="button"
          aria-label="新建歌单"
          title="行内新建歌单"
          onClick={() => {
            setRenamingId(null);
            setCreating(true);
          }}
          className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-white/10"
          style={{ color: 'var(--yg-fg-secondary)' }}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 行内新建歌单输入框（受同名强确认失焦锁保护） */}
      {creating && (
        <form onSubmit={handleCreateSubmit} className="px-3 pb-2">
          <input
            ref={createInputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onBlur={() => {
              if (blurLocked) {
                return;
              }
              void submitCreate();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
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

      {/* 歌单列表 */}
      <nav className="yg-scroll flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {playlists.map((pl) => {
          const active = activeSection === 'playlists' && pl.id === activePlaylistId;
          const isRenaming = renamingId === pl.id;
          const trackCount = counts[pl.id] ?? 0;

          if (isRenaming) {
            return (
              <form
                key={pl.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitRename(pl.id);
                }}
                className="px-1 py-0.5"
              >
                <input
                  ref={renameInputRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => {
                    if (blurLocked) {
                      return;
                    }
                    void submitRename(pl.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setRenamingId(null);
                      setRenameValue('');
                    }
                  }}
                  aria-label="重命名歌单"
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--yg-surface-base)',
                    borderColor: 'var(--yg-accent)',
                    color: 'var(--yg-fg-primary)',
                  }}
                />
              </form>
            );
          }

          return (
            <div
              key={pl.id}
              className="group flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-white/[0.05]"
              style={{
                backgroundColor: active ? 'var(--yg-surface-active)' : undefined,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  void selectPlaylist(pl.id);
                }}
                onDoubleClick={() => {
                  setCreating(false);
                  setRenamingId(pl.id);
                  setRenameValue(pl.name);
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-xs font-medium"
                style={{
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

              <span
                className="shrink-0 pr-1 font-mono text-[10px] group-hover:hidden"
                style={{ color: 'var(--yg-fg-muted)' }}
              >
                {trackCount}
              </span>

              <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                <button
                  type="button"
                  aria-label={`重命名 ${pl.name}`}
                  title="重命名歌单"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCreating(false);
                    setRenamingId(pl.id);
                    setRenameValue(pl.name);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-white/10"
                  style={{ color: 'var(--yg-fg-muted)' }}
                >
                  <Pencil className="h-3 w-3" />
                </button>
                {!pl.isSystem && (
                  <button
                    type="button"
                    aria-label={`删除 ${pl.name}`}
                    title="删除歌单"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDeletePlaylistModal({ playlist: pl, trackCount });
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-red-500/20"
                    style={{ color: 'var(--yg-danger)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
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
