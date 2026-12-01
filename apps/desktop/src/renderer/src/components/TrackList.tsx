import { useVirtualizer } from '@tanstack/react-virtual';
import { type SortField, SYSTEM_ALL_PLAYLIST_ID, UNKNOWN_ALBUM_NAME } from '@yg-music/shared';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  CheckSquare,
  Disc3,
  Film,
  FolderPlus,
  ListPlus,
  Music,
  Play,
  Trash2,
  UserRound,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { trackListMachine, useTrackListState } from '../store/track-list-machine.ts';
import { getActivePlaybackSource, useDesktopStore } from '../store/use-desktop-store.ts';
import {
  buildTrackBadges,
  formatDurationMs,
  getArtworkUrl,
  isEditableElement,
} from '../utils/format.ts';
import { TrackSearchBox } from './TrackSearchBox.tsx';

const ROW_HEIGHT_PX = 58;

export function TrackList() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const importing = useDesktopStore((s) => s.importing);
  const playTrackFromSource = useDesktopStore((s) => s.playTrackFromSource);
  const playAllFromSource = useDesktopStore((s) => s.playAllFromSource);
  const importFolder = useDesktopStore((s) => s.importFolder);
  const importPaths = useDesktopStore((s) => s.importPaths);
  const backToAlbumList = useDesktopStore((s) => s.backToAlbumList);
  const backToArtistList = useDesktopStore((s) => s.backToArtistList);
  const openContextMenu = useDesktopStore((s) => s.openContextMenu);
  const openAddToPlaylistModal = useDesktopStore((s) => s.openAddToPlaylistModal);
  const openRemoveConfirmModal = useDesktopStore((s) => s.openRemoveConfirmModal);

  const sourceTracks = useTrackListState((s) => s.sourceTracks);
  const displayedTracks = useTrackListState((s) => s.displayedTracks);
  const sort = useTrackListState((s) => s.sort);
  const search = useTrackListState((s) => s.search);
  const selection = useTrackListState((s) => s.selection);
  const scrollResetToken = useTrackListState((s) => s.scrollResetToken);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastLocateTokenRef = useRef<number>(0);

  const nav = snapshot?.navigation;
  const section = nav?.section ?? 'playlists';
  const activePlaylist = snapshot?.playlists.find((p) => p.id === nav?.activePlaylistId);
  const activeSource = useMemo(() => getActivePlaybackSource(snapshot), [snapshot]);

  const currentTrackId = snapshot?.playback.currentTrack?.id ?? null;
  const playbackStatus = snapshot?.playback.status ?? 'idle';
  const sampleMediaDir = snapshot?.sampleMediaDir ?? null;

  const selectedSet = useMemo(
    () => new Set(selection.selectedTrackIds),
    [selection.selectedTrackIds],
  );

  const virtualizer = useVirtualizer({
    count: displayedTracks.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 12,
  });

  // 切换歌单 / 专辑 / 歌手或回车筛选时自动滚回顶部
  useEffect(() => {
    if (scrollResetToken === 0) {
      return;
    }
    virtualizer.scrollToOffset(0);
  }, [scrollResetToken, virtualizer]);

  // 阶段 2 搜索定位：平滑滚动至目标曲目居中并配合 3 秒脉冲高亮
  useEffect(() => {
    const req = search.scrollToCenterRequest;
    if (req === null || req.token === lastLocateTokenRef.current) {
      return;
    }
    lastLocateTokenRef.current = req.token;
    const index = displayedTracks.findIndex((t) => t.id === req.trackId);
    if (index >= 0) {
      virtualizer.scrollToIndex(index, { align: 'center', behavior: 'smooth' });
    }
  }, [search.scrollToCenterRequest, displayedTracks, virtualizer]);

  // 修饰键状态同步、窗口失焦防粘连与 Ctrl+A 全选反转（输入框自动放行）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') {
        trackListMachine.setModifierKeyState('ctrl', true);
      } else if (event.key === 'Shift') {
        trackListMachine.setModifierKeyState('shift', true);
      } else if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'a'
      ) {
        const handled = trackListMachine.toggleSelectAll({
          isInputFocused: isEditableElement(document.activeElement),
        });
        if (handled) {
          event.preventDefault();
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') {
        trackListMachine.setModifierKeyState('ctrl', false);
      } else if (event.key === 'Shift') {
        trackListMachine.setModifierKeyState('shift', false);
      }
    };

    const onWindowBlur = () => {
      trackListMachine.handleWindowBlur();
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        trackListMachine.handleWindowBlur();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const renderSortIcon = (field: SortField) => {
    if (sort.field !== field || sort.direction === 'default') {
      return (
        <ArrowUpDown className="h-3 w-3 opacity-35 transition-opacity group-hover/col:opacity-75" />
      );
    }
    if (sort.direction === 'asc') {
      return <ArrowUp className="h-3 w-3" style={{ color: 'var(--yg-accent)' }} />;
    }
    return <ArrowDown className="h-3 w-3" style={{ color: 'var(--yg-accent)' }} />;
  };

  const handleBatchAddToPlaylist = () => {
    if (selection.selectedTrackIds.length === 0) {
      return;
    }
    openAddToPlaylistModal({
      trackIds: selection.selectedTrackIds,
      sourcePlaylistId: section === 'playlists' ? (nav?.activePlaylistId ?? null) : null,
    });
  };

  const handleBatchRemove = () => {
    if (selection.selectedTrackIds.length === 0) {
      return;
    }
    const targetPlaylistId =
      section === 'playlists'
        ? (nav?.activePlaylistId ?? SYSTEM_ALL_PLAYLIST_ID)
        : SYSTEM_ALL_PLAYLIST_ID;
    const targetPlaylistName =
      snapshot?.playlists.find((p) => p.id === targetPlaylistId)?.name ?? '全部歌曲';
    openRemoveConfirmModal({
      trackIds: selection.selectedTrackIds,
      playlistId: targetPlaylistId,
      playlistName: targetPlaylistName,
      isSystemAll: targetPlaylistId === SYSTEM_ALL_PLAYLIST_ID,
    });
  };

  const orderedDisplayedIds = useMemo(() => displayedTracks.map((t) => t.id), [displayedTracks]);

  const albumCoverUrl =
    section === 'albums' && nav?.activeAlbumName !== UNKNOWN_ALBUM_NAME
      ? getArtworkUrl(nav?.activeAlbumCoverHash ?? null)
      : null;

  const headingTitle =
    section === 'albums'
      ? (nav?.activeAlbumName ?? '专辑')
      : section === 'artists'
        ? (nav?.activeArtistName ?? '歌手')
        : (activePlaylist?.name ?? '全部歌曲');

  const headingSubtitle =
    search.filterResultCount !== null
      ? `筛选结果 ${displayedTracks.length} / ${sourceTracks.length} 首 · 双击播放`
      : `共 ${sourceTracks.length} 首曲目 · Ctrl/Shift 组合多选 · 右键打开菜单`;

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      style={{ backgroundColor: 'var(--yg-surface-base)' }}
    >
      {/* 顶部标题、返回按钮、搜索浮层与播放全部 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-4"
        style={{ borderColor: 'var(--yg-glass-border)' }}
      >
        <div className="flex min-w-0 items-center gap-3">
          {section === 'albums' && nav?.activeAlbumName !== null && (
            <>
              <button
                type="button"
                aria-label="返回专辑列表"
                onClick={() => {
                  void backToAlbumList();
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  backgroundColor: 'var(--yg-surface-elevated)',
                }}
              >
                {albumCoverUrl !== null ? (
                  <img
                    src={albumCoverUrl}
                    alt={headingTitle}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Disc3 className="h-5 w-5" style={{ color: 'var(--yg-fg-muted)' }} />
                )}
              </div>
            </>
          )}

          {section === 'artists' && nav?.activeArtistName !== null && (
            <>
              <button
                type="button"
                aria-label="返回歌手列表"
                onClick={() => {
                  void backToArtistList();
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  backgroundColor: 'var(--yg-accent-soft)',
                  color: 'var(--yg-accent)',
                }}
              >
                <UserRound className="h-5 w-5" />
              </div>
            </>
          )}

          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">{headingTitle}</h1>
            <p className="mt-0.5 truncate text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
              {headingSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <TrackSearchBox />

          <button
            type="button"
            disabled={displayedTracks.length === 0}
            onClick={() => {
              void playAllFromSource(activeSource, orderedDisplayedIds);
            }}
            className="flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-transform hover:brightness-110 active:scale-95 disabled:opacity-40"
            style={{
              backgroundColor: 'var(--yg-accent)',
              color: '#09141a',
            }}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>播放全部</span>
          </button>
        </div>
      </div>

      {/* 多选批量操作条 */}
      {selection.selectedTrackIds.length > 0 && (
        <div
          className="flex shrink-0 items-center justify-between border-b px-6 py-2 text-xs"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-accent-soft)',
          }}
        >
          <div
            className="flex items-center gap-2 font-medium"
            style={{ color: 'var(--yg-accent)' }}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            <span>已选中 {selection.selectedTrackIds.length} 首曲目</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBatchAddToPlaylist}
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-white/10"
              style={{
                borderColor: 'var(--yg-glass-border)',
                color: 'var(--yg-fg-primary)',
              }}
            >
              <ListPlus className="h-3.5 w-3.5" />
              <span>添加到歌单</span>
            </button>
            <button
              type="button"
              onClick={handleBatchRemove}
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-red-500/20"
              style={{
                borderColor: 'rgba(239, 68, 68, 0.35)',
                color: 'var(--yg-danger)',
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>
                {section === 'playlists' && nav?.activePlaylistId !== SYSTEM_ALL_PLAYLIST_ID
                  ? '移出当前歌单'
                  : '从全部歌单移除'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => trackListMachine.clearSelection()}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors hover:bg-white/10"
              style={{ color: 'var(--yg-fg-secondary)' }}
            >
              <X className="h-3.5 w-3.5" />
              <span>取消</span>
            </button>
          </div>
        </div>
      )}

      {sourceTracks.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <div
            className="flex h-16 w-16 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--yg-surface-elevated)', color: 'var(--yg-fg-muted)' }}
          >
            <Music className="h-8 w-8" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">当前列表还没有音视频曲目</p>
            <p className="text-xs" style={{ color: 'var(--yg-fg-muted)' }}>
              支持 FLAC、MP3、WAV、M4A 杜比全景声、MP4/MKV 视频与 CUE 分轨镜像
            </p>
          </div>
          {section === 'playlists' && (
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
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 固定表头（支持三态列排序） */}
          <div
            className="grid shrink-0 grid-cols-[44px_minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(0,1.3fr)_82px] items-center gap-3 border-b px-7 py-2 text-[11px] font-medium"
            style={{
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-muted)',
            }}
          >
            <span className="text-center">#</span>

            <button
              type="button"
              title="按曲名三态排序（升序 / 降序 / 默认）"
              onClick={() => trackListMachine.toggleSort('title')}
              className="group/col flex items-center gap-1 text-left transition-colors hover:text-white"
              style={{
                color: sort.field === 'title' ? 'var(--yg-accent)' : undefined,
              }}
            >
              <span>标题 / 格式</span>
              {renderSortIcon('title')}
            </button>

            <button
              type="button"
              title="按歌手三态排序（中文拼音升序 / 降序 / 默认）"
              onClick={() => trackListMachine.toggleSort('artist')}
              className="group/col flex items-center gap-1 text-left transition-colors hover:text-white"
              style={{
                color: sort.field === 'artist' ? 'var(--yg-accent)' : undefined,
              }}
            >
              <span>歌手</span>
              {renderSortIcon('artist')}
            </button>

            <button
              type="button"
              title="按专辑三态排序（中文拼音升序 / 降序 / 默认）"
              onClick={() => trackListMachine.toggleSort('album')}
              className="group/col flex items-center gap-1 text-left transition-colors hover:text-white"
              style={{
                color: sort.field === 'album' ? 'var(--yg-accent)' : undefined,
              }}
            >
              <span>专辑</span>
              {renderSortIcon('album')}
            </button>

            <button
              type="button"
              title="按时长三态排序（升序 / 降序 / 默认）"
              onClick={() => trackListMachine.toggleSort('durationMs')}
              className="group/col flex items-center justify-end gap-1 text-right transition-colors hover:text-white"
              style={{
                color: sort.field === 'durationMs' ? 'var(--yg-accent)' : undefined,
              }}
            >
              <span>时长</span>
              {renderSortIcon('durationMs')}
            </button>
          </div>

          {/* TanStack Virtual 万级虚拟滚动主体 */}
          <div
            ref={scrollContainerRef}
            role="listbox"
            aria-label="曲目列表"
            aria-multiselectable="true"
            className="yg-scroll min-h-0 flex-1 overflow-y-auto px-4 py-1.5"
          >
            <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const track = displayedTracks[virtualRow.index];
                if (track === undefined) {
                  return null;
                }
                const isCurrent = track.id === currentTrackId;
                const isSelected = selectedSet.has(track.id);
                const isHighlighted = search.highlightedTrackId === track.id;
                const coverUrl = getArtworkUrl(track.artworkHash);
                const badges = buildTrackBadges(track);

                return (
                  <div
                    key={track.id}
                    data-index={virtualRow.index}
                    data-track-id={track.id}
                    role="option"
                    aria-selected={isSelected || isCurrent}
                    tabIndex={0}
                    onClick={(e) => {
                      trackListMachine.clickRow(track.id, {
                        ctrlKey: e.ctrlKey || e.metaKey,
                        shiftKey: e.shiftKey,
                      });
                    }}
                    onDoubleClick={() => {
                      void playTrackFromSource(activeSource, track.id, orderedDisplayedIds);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const scope = trackListMachine.resolveContextMenuScope(track.id);
                      openContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        scope,
                        targetTrack: track,
                        source: activeSource,
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        void playTrackFromSource(activeSource, track.id, orderedDisplayedIds);
                      }
                    }}
                    className={`group absolute left-0 top-0 grid w-full cursor-pointer grid-cols-[44px_minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(0,1.3fr)_82px] items-center gap-3 rounded-lg px-3 transition-colors hover:bg-white/[0.05] ${
                      isHighlighted ? 'yg-locate-highlight' : ''
                    }`}
                    style={{
                      height: `${ROW_HEIGHT_PX - 2}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                      backgroundColor: isHighlighted
                        ? undefined
                        : isSelected
                          ? 'var(--yg-accent-soft)'
                          : isCurrent
                            ? 'var(--yg-surface-active)'
                            : undefined,
                      boxShadow:
                        isSelected && !isHighlighted ? 'inset 2px 0 0 var(--yg-accent)' : undefined,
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
                          onClick={(e) => {
                            e.stopPropagation();
                            void playTrackFromSource(activeSource, track.id, orderedDisplayedIds);
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-xs"
                          style={{ color: 'var(--yg-fg-muted)' }}
                        >
                          <span className="group-hover:hidden">{virtualRow.index + 1}</span>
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
                            loading="lazy"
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
                          {track.cueTrackNo > 0 && (
                            <span
                              className="shrink-0 rounded px-1 py-0.2 text-[9px] font-medium"
                              style={{
                                backgroundColor: 'rgba(255,255,255,0.08)',
                                color: 'var(--yg-fg-muted)',
                              }}
                            >
                              CUE #{track.cueTrackNo}
                            </span>
                          )}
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
        </div>
      )}
    </section>
  );
}
