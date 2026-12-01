import { Check, ListMusic, Plus, X } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function AddToPlaylistModal() {
  const modal = useDesktopStore((s) => s.addToPlaylistModal);
  const snapshot = useDesktopStore((s) => s.snapshot);
  const closeModal = useDesktopStore((s) => s.closeAddToPlaylistModal);
  const requestCreatePlaylist = useDesktopStore((s) => s.requestCreatePlaylist);
  const addTracksToPlaylist = useDesktopStore((s) => s.addTracksToPlaylist);

  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [creating, setCreating] = useState(false);
  const [addedFeedback, setAddedFeedback] = useState<Readonly<Record<string, string>>>({});
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  const pendingDuplicate = snapshot?.pendingDuplicatePlaylist ?? null;
  const prevPendingRef = useRef(pendingDuplicate);

  useEffect(() => {
    if (modal !== null) {
      setNewPlaylistName('');
      setAddedFeedback({});
    }
  }, [modal]);

  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = pendingDuplicate;
    if (modal !== null && prev !== null && pendingDuplicate === null) {
      setNewPlaylistName('');
      quickInputRef.current?.focus();
    }
  }, [modal, pendingDuplicate]);

  // 自动隐藏系统默认“全部歌曲”与当前所在歌单（严格遵循 PlaylistService 规则）
  const availablePlaylists = useMemo(() => {
    const all = snapshot?.playlists ?? [];
    if (modal === null) {
      return [];
    }
    return all.filter((pl) => !pl.isSystem && pl.id !== modal.sourcePlaylistId);
  }, [snapshot?.playlists, modal]);

  if (modal === null) {
    return null;
  }

  const counts = snapshot?.playlistTrackCounts ?? {};

  const handleQuickCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (trimmed.length === 0 || creating) {
      return;
    }
    setCreating(true);
    try {
      // switchToCreated: false -> 弹窗内快捷新建后保持弹窗不关闭、不切走后台视图
      const res = await requestCreatePlaylist(trimmed, { switchToCreated: false });
      if (res.result.status !== 'needs-confirmation') {
        setNewPlaylistName('');
        quickInputRef.current?.focus();
      }
    } finally {
      setCreating(false);
    }
  };

  const handleAdd = async (playlistId: string) => {
    const res = await addTracksToPlaylist(playlistId, modal.trackIds);
    setAddedFeedback((prev) => ({
      ...prev,
      [playlistId]: res.addedCount > 0 ? `已加入 ${res.addedCount} 首` : '已全部存在',
    }));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="添加到歌单"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeModal();
        }
      }}
    >
      <div
        className="yg-glass-surface flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border"
        style={{ boxShadow: 'var(--yg-shadow-floating)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">添加到歌单</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
              已选择 {modal.trackIds.length} 首曲目 · 可连续收藏至多个自定义歌单
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={closeModal}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 弹窗内快捷新建歌单（创建后保持弹窗打开） */}
        <form
          onSubmit={(e) => {
            void handleQuickCreate(e);
          }}
          className="flex items-center gap-2 border-b px-5 py-3"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <input
            ref={quickInputRef}
            type="text"
            value={newPlaylistName}
            onChange={(e) => setNewPlaylistName(e.target.value)}
            placeholder="快捷新建歌单名称（创建后保持弹窗打开）"
            className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yg-surface-base)',
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-primary)',
            }}
          />
          <button
            type="submit"
            disabled={creating || newPlaylistName.trim().length === 0}
            className="flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--yg-accent)',
              color: '#09141a',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新建</span>
          </button>
        </form>

        <div className="yg-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          {availablePlaylists.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
              暂无可选目标歌单，可在上方输入名称快捷新建
            </div>
          ) : (
            availablePlaylists.map((pl) => {
              const feedback = addedFeedback[pl.id];
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    void handleAdd(pl.id);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.08]"
                  style={{
                    borderColor:
                      feedback !== undefined ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                    backgroundColor:
                      feedback !== undefined ? 'var(--yg-accent-soft)' : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ListMusic className="h-4 w-4 shrink-0" style={{ color: 'var(--yg-accent)' }} />
                    <div className="min-w-0">
                      <div
                        className="truncate text-xs font-medium"
                        style={{ color: 'var(--yg-fg-primary)' }}
                      >
                        {pl.name}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        当前 {counts[pl.id] ?? 0} 首曲目
                      </div>
                    </div>
                  </div>

                  {feedback !== undefined ? (
                    <span
                      className="flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{ color: 'var(--yg-accent)' }}
                    >
                      <Check className="h-3 w-3" />
                      <span>{feedback}</span>
                    </span>
                  ) : (
                    <span className="shrink-0 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                      点击添加
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div
          className="flex justify-end border-t px-5 py-3"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <button
            type="button"
            onClick={closeModal}
            className="rounded-lg border px-4 py-1.5 text-xs font-medium transition-colors hover:bg-white/10"
            style={{
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-primary)',
            }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
