import { CornerDownLeft, Film, Music, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { trackListMachine, useTrackListState } from '../store/track-list-machine.ts';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { formatDurationMs } from '../utils/format.ts';

const MAX_DROPDOWN_PREVIEW = 80;

export function TrackSearchBox() {
  const search = useTrackListState((s) => s.search);
  const sourceCount = useTrackListState((s) => s.sourceTracks.length);
  const focusRequestToken = useDesktopStore((s) => s.searchFocusRequestToken);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusRequestToken === 0) {
      return;
    }
    const input = inputRef.current;
    if (input !== null) {
      input.focus();
      input.select();
      trackListMachine.focusSearch();
    }
  }, [focusRequestToken]);

  const hasClearable = search.query.length > 0 || search.filteredSnapshotIds !== null;
  const previewCandidates = search.candidates.slice(0, MAX_DROPDOWN_PREVIEW);

  return (
    <div className="relative flex items-center gap-2">
      {search.filterResultCount !== null && (
        <span
          className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-accent-soft)',
            color: 'var(--yg-accent)',
          }}
        >
          <span>已筛选 {search.filterResultCount} 首</span>
          <button
            type="button"
            aria-label="退出筛选"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              trackListMachine.clearSearchButton();
              inputRef.current?.focus();
            }}
            className="ml-0.5 rounded-full p-0.5 transition-colors hover:bg-white/15"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      )}

      <div className="relative w-64">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
          style={{ color: search.focused ? 'var(--yg-accent)' : 'var(--yg-fg-muted)' }}
        />
        <input
          ref={inputRef}
          type="text"
          value={search.query}
          disabled={sourceCount === 0}
          onFocus={() => trackListMachine.focusSearch()}
          onChange={(e) => trackListMachine.setSearchQuery(e.target.value)}
          onBlur={() => trackListMachine.blurSearch()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              trackListMachine.submitSearchEnter();
              if (!trackListMachine.getState().search.focused) {
                inputRef.current?.blur();
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              if (search.dropdownOpen) {
                trackListMachine.blurSearch();
                inputRef.current?.blur();
              } else if (hasClearable) {
                trackListMachine.clearSearchButton();
                inputRef.current?.blur();
              } else {
                inputRef.current?.blur();
              }
            }
          }}
          placeholder="搜索歌单内曲名 / 歌手 (Ctrl+F)"
          aria-label="搜索歌单内歌曲"
          className="w-full rounded-lg border py-1.5 pl-8 pr-7 text-xs outline-none transition-colors disabled:opacity-45"
          style={{
            backgroundColor: 'var(--yg-surface-elevated)',
            borderColor: search.focused ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
            color: 'var(--yg-fg-primary)',
          }}
        />

        {hasClearable && (
          <button
            type="button"
            aria-label="清除搜索"
            onMouseDown={(e) => {
              // 阻止失焦以实现清除后立即继续键入
              e.preventDefault();
            }}
            onClick={() => {
              trackListMachine.clearSearchButton();
              inputRef.current?.focus();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-muted)' }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        {/* 阶段 1：非侵入式悬浮候选预览，不抖动主曲目列表 */}
        {search.dropdownOpen && (
          <div
            role="listbox"
            aria-label="搜索候选结果"
            className="yg-glass-surface absolute right-0 top-10 z-30 w-88 overflow-hidden rounded-xl border"
            style={{ boxShadow: 'var(--yg-shadow-floating)' }}
          >
            <div
              className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
              style={{
                borderColor: 'var(--yg-glass-border)',
                color: 'var(--yg-fg-muted)',
              }}
            >
              <span>
                {search.candidates.length > 0
                  ? `匹配 ${search.candidates.length} 首（点击居中定位）`
                  : '未找到匹配曲目'}
              </span>
              {search.candidates.length > 0 && (
                <span className="flex items-center gap-1 text-[10px]">
                  <CornerDownLeft className="h-3 w-3" />
                  <span>回车筛选</span>
                </span>
              )}
            </div>

            {search.candidates.length === 0 ? (
              <div
                className="px-4 py-6 text-center text-xs"
                style={{ color: 'var(--yg-fg-muted)' }}
              >
                没有与「{search.query.trim()}」匹配的歌曲或歌手
              </div>
            ) : (
              <div className="yg-scroll max-h-72 overflow-y-auto p-1.5">
                {previewCandidates.map((track) => (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      trackListMachine.selectSearchCandidate(track.id);
                      inputRef.current?.blur();
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {track.mediaType === 'video' ? (
                        <Film
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--yg-accent)' }}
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
                          style={{ color: 'var(--yg-fg-primary)' }}
                        >
                          {track.title}
                        </div>
                        <div
                          className="truncate text-[11px]"
                          style={{ color: 'var(--yg-fg-muted)' }}
                        >
                          {track.artist} · {track.album}
                        </div>
                      </div>
                    </div>
                    <span
                      className="shrink-0 font-mono text-[11px] tabular-nums"
                      style={{ color: 'var(--yg-fg-muted)' }}
                    >
                      {formatDurationMs(track.durationMs)}
                    </span>
                  </button>
                ))}
                {search.candidates.length > MAX_DROPDOWN_PREVIEW && (
                  <div
                    className="px-2.5 py-1.5 text-center text-[10px]"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    仅预览前 {MAX_DROPDOWN_PREVIEW} 条，按 Enter 键在主列表查看全部{' '}
                    {search.candidates.length} 条结果
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
