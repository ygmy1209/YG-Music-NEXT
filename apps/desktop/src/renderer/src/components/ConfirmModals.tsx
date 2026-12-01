import { AlertTriangle, Trash2 } from 'lucide-react';
import { useDesktopStore } from '../store/use-desktop-store.ts';

/**
 * 统一承载 Milestone 5A 的强确认弹窗：
 * 1. 同名歌单强确认弹窗（“是的” / “不要！”，z-60 位于所有弹窗之上）
 * 2. 删除自定义歌单作用域确认弹窗
 * 3. 从当前歌单 / 全部歌单移除曲目的差异化作用域确认弹窗
 */
export function ConfirmModals() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const confirmDuplicatePlaylist = useDesktopStore((s) => s.confirmDuplicatePlaylist);
  const cancelDuplicatePlaylist = useDesktopStore((s) => s.cancelDuplicatePlaylist);

  const deletePlaylistModal = useDesktopStore((s) => s.deletePlaylistModal);
  const closeDeletePlaylistModal = useDesktopStore((s) => s.closeDeletePlaylistModal);
  const deletePlaylist = useDesktopStore((s) => s.deletePlaylist);

  const removeConfirmModal = useDesktopStore((s) => s.removeConfirmModal);
  const closeRemoveConfirmModal = useDesktopStore((s) => s.closeRemoveConfirmModal);
  const removeTracksFromPlaylist = useDesktopStore((s) => s.removeTracksFromPlaylist);

  const pendingDuplicate = snapshot?.pendingDuplicatePlaylist ?? null;

  return (
    <>
      {/* 1. 删除自定义歌单确认弹窗 */}
      {deletePlaylistModal !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认删除歌单"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeDeletePlaylistModal();
            }
          }}
        >
          <div
            className="yg-glass-surface w-full max-w-sm rounded-2xl border p-5"
            style={{ boxShadow: 'var(--yg-shadow-floating)' }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: 'rgba(239, 68, 68, 0.16)', color: 'var(--yg-danger)' }}
              >
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">
                  删除歌单「{deletePlaylistModal.playlist.name}」？
                </h3>
                <p
                  className="mt-1.5 text-xs leading-relaxed"
                  style={{ color: 'var(--yg-fg-secondary)' }}
                >
                  仅删除该自定义歌单分组；其中的 {deletePlaylistModal.trackCount}{' '}
                  首曲目仍保留在「全部歌曲」及本地磁盘中，不会被删除。
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDeletePlaylistModal}
                className="rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  void deletePlaylist(deletePlaylistModal.playlist.id);
                }}
                className="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:brightness-110"
                style={{ backgroundColor: 'var(--yg-danger)' }}
              >
                确认删除歌单
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. 差异化作用域移除曲目确认弹窗 */}
      {removeConfirmModal !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认移除曲目"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeRemoveConfirmModal();
            }
          }}
        >
          <div
            className="yg-glass-surface w-full max-w-sm rounded-2xl border p-5"
            style={{ boxShadow: 'var(--yg-shadow-floating)' }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: removeConfirmModal.isSystemAll
                    ? 'rgba(239, 68, 68, 0.16)'
                    : 'var(--yg-accent-soft)',
                  color: removeConfirmModal.isSystemAll ? 'var(--yg-danger)' : 'var(--yg-accent)',
                }}
              >
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">
                  {removeConfirmModal.isSystemAll
                    ? `从全部歌单移除这 ${removeConfirmModal.trackIds.length} 首曲目？`
                    : `从「${removeConfirmModal.playlistName}」移出这 ${removeConfirmModal.trackIds.length} 首曲目？`}
                </h3>
                <p
                  className="mt-1.5 text-xs leading-relaxed"
                  style={{ color: 'var(--yg-fg-secondary)' }}
                >
                  {removeConfirmModal.isSystemAll
                    ? '该操作会将所选曲目从「全部歌曲」及所有自定义歌单中彻底移除，但不会删除你电脑上的本地音视频文件。'
                    : '仅解除与当前自定义歌单的关联，所选曲目仍完整保留在「全部歌曲」与其他歌单中。'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeRemoveConfirmModal}
                className="rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  void removeTracksFromPlaylist(
                    removeConfirmModal.playlistId,
                    removeConfirmModal.trackIds,
                  );
                }}
                className="rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors hover:brightness-110"
                style={{
                  backgroundColor: removeConfirmModal.isSystemAll
                    ? 'var(--yg-danger)'
                    : 'var(--yg-accent)',
                  color: removeConfirmModal.isSystemAll ? '#ffffff' : '#09141a',
                }}
              >
                {removeConfirmModal.isSystemAll ? '确认从全部歌单移除' : '确认移出'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. 同名歌单强确认弹窗（z-60 保证在添加到歌单弹窗之上也可叠加确认） */}
      {pendingDuplicate !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="同名歌单确认"
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4"
        >
          <div
            className="yg-glass-surface w-full max-w-sm rounded-2xl border p-5"
            style={{ boxShadow: 'var(--yg-shadow-floating)' }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: 'var(--yg-accent-soft)', color: 'var(--yg-accent)' }}
              >
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">已存在同名歌单</h3>
                <p
                  className="mt-1.5 text-xs leading-relaxed"
                  style={{ color: 'var(--yg-fg-secondary)' }}
                >
                  {pendingDuplicate.pendingAction.kind === 'rename'
                    ? `已存在名为「${pendingDuplicate.pendingAction.name}」的歌单，是否仍要重命名为相同名称？`
                    : `已存在名为「${pendingDuplicate.pendingAction.name}」的歌单，是否继续创建？`}
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void cancelDuplicatePlaylist();
                }}
                className="rounded-lg border px-4 py-1.5 text-xs font-medium transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-primary)',
                }}
              >
                不要！
              </button>
              <button
                type="button"
                onClick={() => {
                  void confirmDuplicatePlaylist();
                }}
                className="rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors hover:brightness-110"
                style={{
                  backgroundColor: 'var(--yg-accent)',
                  color: '#09141a',
                }}
              >
                是的
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
