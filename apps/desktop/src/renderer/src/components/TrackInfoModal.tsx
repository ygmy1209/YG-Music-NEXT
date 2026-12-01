import type { TrackEditableMetadata } from '@yg-music/shared';
import {
  AlertCircle,
  Cpu,
  Disc3,
  FileText,
  Film,
  FolderOpen,
  Music,
  Save,
  Tag,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import type { TrackDetailDto } from '../../../shared/ipc-contract.ts';
import { useDesktopStore } from '../store/use-desktop-store.ts';
import { formatDurationMs, formatFileSize, getArtworkUrl } from '../utils/format.ts';

type DetailTab = 'metadata' | 'technical';

export function TrackInfoModal() {
  const trackId = useDesktopStore((s) => s.trackInfoModalTrackId);
  const closeModal = useDesktopStore((s) => s.closeTrackInfoModal);
  const setSnapshot = useDesktopStore((s) => s.setSnapshot);
  const setStatusBanner = useDesktopStore((s) => s.setStatusBanner);
  const revealTrackInFolder = useDesktopStore((s) => s.revealTrackInFolder);

  const [tab, setTab] = useState<DetailTab>('metadata');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<TrackDetailDto | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [albumArtist, setAlbumArtist] = useState('');
  const [trackNumber, setTrackNumber] = useState('');
  const [year, setYear] = useState('');
  const [genre, setGenre] = useState('');
  const [lyrics, setLyrics] = useState('');

  useEffect(() => {
    if (trackId === null) {
      setDetail(null);
      setErrorText(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorText(null);
    setTab('metadata');

    void window.ygMusic
      .getTrackDetail(trackId)
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setDetail(loaded);
        if (loaded !== null) {
          setTitle(loaded.track.title);
          setArtist(loaded.track.artist);
          setAlbum(loaded.track.album);
          setAlbumArtist(loaded.albumArtist);
          setTrackNumber(loaded.trackNumber !== null ? String(loaded.trackNumber) : '');
          setYear(loaded.year !== null ? String(loaded.year) : '');
          setGenre(loaded.genre);
          setLyrics(loaded.lyricsText);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setErrorText(
            `读取曲目信息失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [trackId]);

  if (trackId === null) {
    return null;
  }

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (detail === null || !detail.editable || saving) {
      return;
    }

    const parsedTrackNo = trackNumber.trim().length > 0 ? Number(trackNumber.trim()) : undefined;
    const parsedYear = year.trim().length > 0 ? Number(year.trim()) : undefined;

    if (
      parsedTrackNo !== undefined &&
      (!Number.isInteger(parsedTrackNo) || parsedTrackNo < 0 || parsedTrackNo > 9999)
    ) {
      setErrorText('曲目号必须为有效整数');
      return;
    }
    if (
      parsedYear !== undefined &&
      (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > 9999)
    ) {
      setErrorText('年份必须为 4 位整数');
      return;
    }

    const patch: TrackEditableMetadata = {
      title: title.trim(),
      artist: artist.trim(),
      album: album.trim(),
      ...(albumArtist.trim().length > 0 ? { albumArtist: albumArtist.trim() } : {}),
      ...(parsedTrackNo !== undefined ? { trackNumber: parsedTrackNo } : {}),
      ...(parsedYear !== undefined ? { year: parsedYear } : {}),
      ...(genre.trim().length > 0 ? { genre: genre.trim() } : {}),
      ...(lyrics !== detail.lyricsText ? { lyrics } : {}),
    };

    setSaving(true);
    setErrorText(null);
    try {
      const result = await window.ygMusic.saveTrackMetadata(detail.track.id, patch);
      if (!result.ok) {
        setErrorText(result.error ?? '保存失败');
        return;
      }
      setSnapshot(result.snapshot);
      setStatusBanner(`已无损写入「${result.track?.title ?? title}」的音频元数据`);
      closeModal();
    } catch (error) {
      setErrorText(`写入异常：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const coverUrl = getArtworkUrl(detail?.track.artworkHash ?? null);
  const tech = detail?.technicalInfo ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="音乐信息与无损元数据编辑"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeModal();
        }
      }}
    >
      <div
        className="yg-glass-surface flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{ boxShadow: 'var(--yg-shadow-floating)' }}
      >
        {/* 顶栏 */}
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: 'var(--yg-surface-elevated)',
              }}
            >
              {coverUrl !== null ? (
                <img src={coverUrl} alt="" className="h-full w-full object-cover" />
              ) : detail?.track.mediaType === 'video' ? (
                <Film className="h-5 w-5" style={{ color: 'var(--yg-accent)' }} />
              ) : (
                <Disc3 className="h-5 w-5" style={{ color: 'var(--yg-fg-muted)' }} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold">
                  {detail?.track.title ?? '音乐信息'}
                </h2>
                {detail?.track.hasUserEditedMetadata && (
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: 'var(--yg-accent-soft)',
                      color: 'var(--yg-accent)',
                    }}
                  >
                    已手工修订
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                {detail !== null
                  ? `${formatDurationMs(detail.track.durationMs)} · ${formatFileSize(detail.track.fileSize)}`
                  : '正在读取文件标签与流技术参数...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {detail?.fileExists && (
              <button
                type="button"
                title="在文件管理器中定位"
                onClick={() => {
                  void revealTrackInFolder(detail.track.id);
                }}
                className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>定位文件</span>
              </button>
            )}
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
        </div>

        {/* 标签切换 */}
        <div
          className="flex items-center gap-2 border-b px-5 py-2"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <button
            type="button"
            onClick={() => setTab('metadata')}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: tab === 'metadata' ? 'var(--yg-accent-soft)' : 'transparent',
              color: tab === 'metadata' ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
            }}
          >
            <Tag className="h-3.5 w-3.5" />
            <span>元数据编辑 (lofty 无损直写)</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('technical')}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: tab === 'technical' ? 'var(--yg-accent-soft)' : 'transparent',
              color: tab === 'technical' ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
            }}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>音视频流技术参数</span>
          </button>
        </div>

        {loading || detail === null ? (
          <div
            className="flex flex-1 items-center justify-center py-16 text-xs"
            style={{ color: 'var(--yg-fg-muted)' }}
          >
            {errorText ?? '正在加载音视频元数据与流信息...'}
          </div>
        ) : tab === 'metadata' ? (
          <form
            onSubmit={(e) => {
              void handleSave(e);
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="yg-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              {!detail.editable && detail.editableReason !== null && (
                <div
                  className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                  style={{
                    borderColor: 'rgba(250, 204, 21, 0.35)',
                    backgroundColor: 'rgba(250, 204, 21, 0.08)',
                    color: '#fde68a',
                  }}
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{detail.editableReason}</span>
                </div>
              )}

              {errorText !== null && (
                <div
                  className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                  style={{
                    borderColor: 'rgba(239, 68, 68, 0.45)',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    color: 'var(--yg-danger)',
                  }}
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorText}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    曲目标题
                  </span>
                  <input
                    type="text"
                    value={title}
                    disabled={!detail.editable}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    歌手 / 艺术家
                  </span>
                  <input
                    type="text"
                    value={artist}
                    disabled={!detail.editable}
                    onChange={(e) => setArtist(e.target.value)}
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    专辑名称
                  </span>
                  <input
                    type="text"
                    value={album}
                    disabled={!detail.editable}
                    onChange={(e) => setAlbum(e.target.value)}
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    专辑艺术家
                  </span>
                  <input
                    type="text"
                    value={albumArtist}
                    disabled={!detail.editable}
                    onChange={(e) => setAlbumArtist(e.target.value)}
                    placeholder="可选"
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    曲目号
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={trackNumber}
                    disabled={!detail.editable}
                    onChange={(e) => setTrackNumber(e.target.value)}
                    placeholder="如 1"
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    年份
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={year}
                    disabled={!detail.editable}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder="如 2024"
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    流派
                  </span>
                  <input
                    type="text"
                    value={genre}
                    disabled={!detail.editable}
                    onChange={(e) => setGenre(e.target.value)}
                    placeholder="如 Pop / ACG"
                    className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--yg-surface-base)',
                      borderColor: 'var(--yg-glass-border)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px]" style={{ color: 'var(--yg-fg-secondary)' }}>
                    歌词内容（保存将直写为音频内嵌歌词标签）
                  </span>
                  <span className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                    来源：
                    {detail.lyricsSource === 'embedded'
                      ? '文件内嵌'
                      : detail.lyricsSource === 'sidecar'
                        ? '同名外置 LRC/TTML'
                        : '无'}
                  </span>
                </div>
                <textarea
                  rows={5}
                  value={lyrics}
                  disabled={!detail.editable}
                  onChange={(e) => setLyrics(e.target.value)}
                  placeholder="[00:00.00] 支持 LRC / 增强型逐字 LRC 歌词"
                  className="yg-scroll w-full resize-none rounded-lg border px-3 py-2 font-mono text-[11px] leading-relaxed outline-none disabled:opacity-55"
                  style={{
                    backgroundColor: 'var(--yg-surface-base)',
                    borderColor: 'var(--yg-glass-border)',
                    color: 'var(--yg-fg-primary)',
                  }}
                />
              </label>

              <div
                className="rounded-lg border px-3 py-2 text-[11px] select-text"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  backgroundColor: 'rgba(0,0,0,0.2)',
                  color: 'var(--yg-fg-muted)',
                }}
              >
                <span className="font-semibold">本地路径：</span>
                <span className="break-all font-mono">{detail.track.filePath}</span>
              </div>
            </div>

            <div
              className="flex items-center justify-end gap-2 border-t px-5 py-3"
              style={{ borderColor: 'var(--yg-glass-border)' }}
            >
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg border px-4 py-1.5 text-xs font-medium transition-colors hover:bg-white/10"
                style={{
                  borderColor: 'var(--yg-glass-border)',
                  color: 'var(--yg-fg-secondary)',
                }}
              >
                取消
              </button>
              {detail.editable && (
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--yg-accent)',
                    color: '#09141a',
                  }}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? '正在写入文件...' : '无损写回原文件'}</span>
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="yg-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
            <div
              className="grid grid-cols-2 gap-3 rounded-xl border p-3.5"
              style={{
                borderColor: 'var(--yg-glass-border)',
                backgroundColor: 'rgba(0,0,0,0.22)',
              }}
            >
              <div>
                <div className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                  容器封装格式
                </div>
                <div className="mt-0.5 font-mono font-medium">
                  {tech?.containerFormat ?? '未知'}
                </div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                  总码率 / 文件大小
                </div>
                <div className="mt-0.5 font-mono font-medium">
                  {tech?.overallBitrateKbps !== undefined ? `${tech.overallBitrateKbps} kbps` : '—'}{' '}
                  · {formatFileSize(detail.track.fileSize)}
                </div>
              </div>
              <div className="col-span-2 select-text">
                <div className="text-[10px]" style={{ color: 'var(--yg-fg-muted)' }}>
                  文件路径
                </div>
                <div className="mt-0.5 break-all font-mono text-[11px]">
                  {detail.track.filePath}
                </div>
              </div>
            </div>

            {/* 音频流 */}
            <div className="space-y-2">
              <div
                className="flex items-center gap-1.5 font-semibold"
                style={{ color: 'var(--yg-accent)' }}
              >
                <Music className="h-3.5 w-3.5" />
                <span>音频轨道 ({tech?.audioStreams.length ?? 0})</span>
              </div>
              {(tech?.audioStreams ?? []).length === 0 ? (
                <p className="text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                  未探测到音频流详情
                </p>
              ) : (
                tech?.audioStreams.map((stream) => (
                  <div
                    key={stream.id}
                    className="rounded-xl border p-3 font-mono text-[11px]"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-surface-base)',
                    }}
                  >
                    <div className="font-sans text-xs font-semibold">
                      #{stream.id} · {stream.codec.toUpperCase()}
                      {stream.profile !== undefined ? ` (${stream.profile})` : ''}
                      {stream.isDefault ? ' · 默认' : ''}
                    </div>
                    <div
                      className="mt-1 flex flex-wrap gap-x-4 gap-y-1"
                      style={{ color: 'var(--yg-fg-secondary)' }}
                    >
                      {stream.sampleRateHz !== undefined && (
                        <span>采样率 {(stream.sampleRateHz / 1000).toFixed(1)} kHz</span>
                      )}
                      {stream.bitDepth !== undefined && <span>位深 {stream.bitDepth}-bit</span>}
                      {stream.bitrateKbps !== undefined && (
                        <span>码率 {stream.bitrateKbps} kbps</span>
                      )}
                      {stream.channels !== undefined && (
                        <span>
                          声道 {stream.channels}ch
                          {stream.channelLayout !== undefined ? ` (${stream.channelLayout})` : ''}
                        </span>
                      )}
                      {stream.language !== undefined && <span>语言 {stream.language}</span>}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* 视频流 */}
            {(tech?.videoStreams.length ?? 0) > 0 && (
              <div className="space-y-2">
                <div
                  className="flex items-center gap-1.5 font-semibold"
                  style={{ color: 'var(--yg-accent)' }}
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>视频轨道 ({tech?.videoStreams.length ?? 0})</span>
                </div>
                {tech?.videoStreams.map((stream) => (
                  <div
                    key={stream.id}
                    className="rounded-xl border p-3 font-mono text-[11px]"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-surface-base)',
                    }}
                  >
                    <div className="font-sans text-xs font-semibold">
                      #{stream.id} · {stream.codec.toUpperCase()}
                      {stream.profile !== undefined ? ` (${stream.profile})` : ''}
                    </div>
                    <div
                      className="mt-1 flex flex-wrap gap-x-4 gap-y-1"
                      style={{ color: 'var(--yg-fg-secondary)' }}
                    >
                      <span>
                        分辨率 {stream.width}×{stream.height}
                      </span>
                      {stream.fps !== undefined && <span>帧率 {stream.fps} fps</span>}
                      {stream.bitDepth !== undefined && <span>色深 {stream.bitDepth}-bit</span>}
                      {stream.hdrFormat !== undefined && (
                        <span>动态范围 {stream.hdrFormat.toUpperCase()}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 字幕流 */}
            {(tech?.subtitleStreams.length ?? 0) > 0 && (
              <div className="space-y-2">
                <div
                  className="flex items-center gap-1.5 font-semibold"
                  style={{ color: 'var(--yg-accent)' }}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>字幕轨道 ({tech?.subtitleStreams.length ?? 0})</span>
                </div>
                {tech?.subtitleStreams.map((stream) => (
                  <div
                    key={stream.id}
                    className="rounded-xl border p-3 text-[11px]"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-surface-base)',
                    }}
                  >
                    #{stream.id} · {stream.codec.toUpperCase()}
                    {stream.title !== undefined ? ` · ${stream.title}` : ''}
                    {stream.language !== undefined ? ` (${stream.language})` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
