import { SYSTEM_ALL_PLAYLIST_ID } from '@yg-music/shared';
import { FolderOpen, Info, ListPlus, Play, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { trackListMachine } from '../store/track-list-machine.ts';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function TrackContextMenu() {
  const menu = useDesktopStore((s) => s.contextMenu);
  const snapshot = useDesktopStore((s) => s.snapshot);
  const closeContextMenu = useDesktopStore((s) => s.closeContextMenu);
  const playTrackFromSource = useDesktopStore((s) => s.playTrackFromSource);
  const openAddToPlaylistModal = useDesktopStore((s) => s.openAddToPlaylistModal);
  const openTrackInfoModal = useDesktopStore((s) => s.openTrackInfoModal);
  const openRemoveConfirmModal = useDesktopStore((s) => s.openRemoveConfirmModal);
  const revealTrackInFolder = useDesktopStore((s) => s.revealTrackInFolder);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number }>({
    left: 0,
    top: 0,
  });

  useLayoutEffect(() => {
    if (menu === null) {
      return;
    }
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 224;
    const height = el?.offsetHeight ?? 240;
    const padding = 8;
    const clampedLeft = Math.min(menu.x, window.innerWidth - width - padding);
    const clampedTop = Math.min(menu.y, window.innerHeight - height - padding);
    setPosition({
      left: Math.max(padding, clampedLeft),
      top: Math.max(padding, clampedTop),
    });
  }, [menu]);

  useEffect(() => {
    if (menu === null) {
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current !== null && !menuRef.current.contains(e.target as Node)) {
        closeContextMenu();
      }
    };
    const onScroll = () => closeContextMenu();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', onScroll);
    };
  }, [menu, closeContextMenu]);

  if (menu === null) {
    return null;
  }

  const isBatch = menu.scope.mode === 'batch';
  const count = menu.scope.trackIds.length;
  const nav = snapshot?.navigation;
  const isPlaylistView = nav?.section === 'playlists';
  const currentPlaylistId = isPlaylistView
    ? (nav?.activePlaylistId ?? SYSTEM_ALL_PLAYLIST_ID)
    : SYSTEM_ALL_PLAYLIST_ID;
  const currentPlaylistName =
    snapshot?.playlists.find((p) => p.id === currentPlaylistId)?.name ?? '全部歌曲';
  const isSystemAll = currentPlaylistId === SYSTEM_ALL_PLAYLIST_ID;

  const handlePlay = () => {
    const displayedIds = trackListMachine.getState().displayedTracks.map((t) => t.id);
    if (isBatch) {
      void playTrackFromSource(menu.source, menu.targetTrack.id, menu.scope.trackIds);
    } else {
      void playTrackFromSource(menu.source, menu.targetTrack.id, displayedIds);
    }
    closeContextMenu();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={isBatch ? '批量曲目右键菜单' : '单曲右键菜单'}
      className="yg-glass-surface fixed z-50 w-56 rounded-xl border p-1.5 text-xs"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        boxShadow: 'var(--yg-shadow-floating)',
      }}
    >
      <div
        className="mb-1 border-b px-2.5 py-1.5"
        style={{ borderColor: 'var(--yg-glass-border)' }}
      >
        <div className="truncate font-semibold" style={{ color: 'var(--yg-fg-primary)' }}>
          {isBatch ? `批量操作 · 已选 ${count} 首` : menu.targetTrack.title}
        </div>
        <div className="truncate text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
          {isBatch ? '保留当前多选选区' : `${menu.targetTrack.artist} · ${menu.targetTrack.album}`}
        </div>
      </div>

      <button
        type="button"
        role="menuitem"
        onClick={handlePlay}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
        style={{ color: 'var(--yg-fg-primary)' }}
      >
        <Play className="h-3.5 w-3.5" style={{ color: 'var(--yg-accent)' }} />
        <span>{isBatch ? `播放所选 ${count} 首` : '立即播放'}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          openAddToPlaylistModal({
            trackIds: menu.scope.trackIds,
            sourcePlaylistId: isPlaylistView ? currentPlaylistId : null,
          });
        }}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
        style={{ color: 'var(--yg-fg-primary)' }}
      >
        <ListPlus className="h-3.5 w-3.5" style={{ color: 'var(--yg-fg-secondary)' }} />
        <span>{isBatch ? `添加 ${count} 首到歌单…` : '添加到歌单…'}</span>
      </button>

      {!isBatch && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openTrackInfoModal(menu.targetTrack.id);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-primary)' }}
          >
            <Info className="h-3.5 w-3.5" style={{ color: 'var(--yg-fg-secondary)' }} />
            <span>音乐信息与标签编辑</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void revealTrackInFolder(menu.targetTrack.id);
              closeContextMenu();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-primary)' }}
          >
            <FolderOpen className="h-3.5 w-3.5" style={{ color: 'var(--yg-fg-secondary)' }} />
            <span>打开文件所在位置</span>
          </button>
        </>
      )}

      <div className="my-1 border-t" style={{ borderColor: 'var(--yg-glass-border)' }} />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          openRemoveConfirmModal({
            trackIds: menu.scope.trackIds,
            playlistId: currentPlaylistId,
            playlistName: currentPlaylistName,
            isSystemAll,
          });
        }}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-red-500/15"
        style={{ color: 'var(--yg-danger)' }}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>
          {isSystemAll
            ? isBatch
              ? `从全部歌单移除 (${count} 首)`
              : '从全部歌单移除'
            : isBatch
              ? `从当前歌单移出 (${count} 首)`
              : '从当前歌单移出'}
        </span>
      </button>
    </div>
  );
}
