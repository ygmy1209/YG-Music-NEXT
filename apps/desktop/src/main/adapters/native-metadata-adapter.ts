import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { MetadataAndProbePort, ScannedMediaItem } from '@yg-music/core';
import {
  type NativeAddonBinding,
  type NativeMetadataWritePatch,
  requireNativeBinding,
} from '@yg-music/native';
import {
  type ArtworkCacheRecord,
  type AudioTrackStream,
  type LyricLine,
  type LyricSyllable,
  type LyricsDocument,
  type MediaTechnicalInfo,
  type SubtitleTrackStream,
  type TrackEditableMetadata,
  UNKNOWN_ALBUM_NAME,
  UNKNOWN_ARTIST_NAME,
  type VideoTrackStream,
} from '@yg-music/shared';

const execFileAsync = promisify(execFile);

interface FfprobeStream {
  readonly index?: number;
  readonly codec_type?: string;
  readonly codec_name?: string;
  readonly profile?: string;
  readonly sample_rate?: string;
  readonly bits_per_raw_sample?: string;
  readonly bit_rate?: string;
  readonly channels?: number;
  readonly channel_layout?: string;
  readonly width?: number;
  readonly height?: number;
  readonly avg_frame_rate?: string;
  readonly color_transfer?: string;
  readonly disposition?: { readonly default?: number };
  readonly tags?: Record<string, string>;
}

interface FfprobeOutput {
  readonly format?: {
    readonly format_name?: string;
    readonly duration?: string;
    readonly bit_rate?: string;
  };
  readonly streams?: readonly FfprobeStream[];
}

function parseFrameRate(raw?: string): number | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  const [numStr, denStr] = raw.split('/');
  const num = Number(numStr);
  const den = denStr !== undefined ? Number(denStr) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) {
    return undefined;
  }
  return Math.round((num / den) * 1000) / 1000;
}

function parseHdrFormat(transfer?: string): NonNullable<VideoTrackStream['hdrFormat']> {
  if (transfer === 'smpte2084') {
    return 'hdr10';
  }
  if (transfer === 'arib-std-b67') {
    return 'hlg';
  }
  return 'sdr';
}

function parseTimestampMs(raw: string): number | null {
  const match = /^(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?$/.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const mins = Number(match[1]);
  const secs = Number(match[2]);
  const frac = match[3] ?? '0';
  const ms = Number(frac.padEnd(3, '0').slice(0, 3));
  return (mins * 60 + secs) * 1000 + ms;
}

/**
 * 解析标准 LRC 与增强型逐字 LRC（`<mm:ss.xx>字`）为结构化歌词行。
 */
export function parseLrcContent(
  content: string,
  format: LyricsDocument['format'],
  source: LyricsDocument['source'],
): LyricsDocument {
  if (source === 'none' || content.trim().length === 0) {
    return { format: 'plain', source: 'none', lines: [] };
  }

  const lines: LyricLine[] = [];
  const lineTagRegex = /\[(\d{1,3}:\d{2}(?:\.\d{1,3})?)\]/g;
  const syllableRegex = /<(\d{1,3}:\d{2}(?:\.\d{1,3})?)>([^<]*)/g;

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const timestamps: number[] = [];
    for (const match of trimmed.matchAll(lineTagRegex)) {
      const tsStr = match[1];
      if (tsStr !== undefined) {
        const ms = parseTimestampMs(tsStr);
        if (ms !== null) {
          timestamps.push(ms);
        }
      }
    }

    if (timestamps.length === 0) {
      continue;
    }

    const body = trimmed.replace(lineTagRegex, '').trim();
    const syllables: LyricSyllable[] = [];
    if (format === 'enhanced-lrc' || body.includes('<')) {
      const matches = [...body.matchAll(syllableRegex)];
      for (let i = 0; i < matches.length; i += 1) {
        const current = matches[i];
        const next = matches[i + 1];
        const startStr = current?.[1];
        const text = current?.[2] ?? '';
        const startMs = startStr !== undefined ? parseTimestampMs(startStr) : null;
        if (startMs === null) {
          continue;
        }
        const nextStr = next?.[1];
        const nextMs = nextStr !== undefined ? parseTimestampMs(nextStr) : null;
        syllables.push({
          startMs,
          endMs: nextMs ?? startMs + 360,
          text,
        });
      }
    }

    const plainText = syllables.length > 0 ? syllables.map((s) => s.text).join('') : body;

    for (const startMs of timestamps) {
      lines.push({
        startMs,
        text: plainText,
        ...(syllables.length > 0 ? { syllables } : {}),
      });
    }
  }

  lines.sort((a, b) => a.startMs - b.startMs);

  // 合并同时间戳双语歌词（首行为主歌词，次行为译文）并补全每行 endMs 以便精确逐字渲染
  const merged: LyricLine[] = [];
  for (const line of lines) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.startMs === line.startMs &&
      prev.translation === undefined &&
      line.text.length > 0 &&
      line.text !== prev.text
    ) {
      merged[merged.length - 1] = {
        ...prev,
        translation: line.text,
      };
      continue;
    }
    merged.push(line);
  }

  const finalized: LyricLine[] = merged.map((line, index) => {
    const nextLine = merged[index + 1];
    const lineEndMs =
      nextLine !== undefined && nextLine.startMs > line.startMs ? nextLine.startMs : undefined;
    let normalizedSyllables = line.syllables;
    if (
      normalizedSyllables !== undefined &&
      normalizedSyllables.length > 0 &&
      lineEndMs !== undefined
    ) {
      const last = normalizedSyllables[normalizedSyllables.length - 1];
      if (last !== undefined && lineEndMs > last.startMs) {
        const cappedEnd = Math.min(lineEndMs, last.startMs + 2_500);
        normalizedSyllables = [
          ...normalizedSyllables.slice(0, -1),
          { ...last, endMs: Math.max(last.startMs + 120, cappedEnd) },
        ];
      }
    }
    return {
      ...line,
      ...(lineEndMs !== undefined ? { endMs: lineEndMs } : {}),
      ...(normalizedSyllables !== undefined ? { syllables: normalizedSyllables } : {}),
    };
  });

  const hasSyllables = finalized.some((l) => (l.syllables?.length ?? 0) > 0);
  const resolvedFormat: LyricsDocument['format'] = hasSyllables ? 'enhanced-lrc' : format;
  return { format: resolvedFormat, source, lines: finalized };
}

export interface NativeMetadataAdapterOptions {
  readonly artworkCacheDir: string;
  readonly nativeBinding?: NativeAddonBinding;
  readonly ffprobeBinary?: string;
  readonly onArtworkDiscovered?: (record: ArtworkCacheRecord) => Promise<void> | void;
}

/**
 * 宿主元数据扫描、无损标签直写与音视频流深层探测适配器：
 * - 扫描/封面哈希缓存/CUE 分轨/标签直写统一收口至 Rust @yg-music/native；
 * - 音视频流编码、杜比全景声声道、HDR 与字幕轨道探测收口至 ffprobe / libavformat。
 */
export class NativeMetadataAndProbeAdapter implements MetadataAndProbePort {
  private readonly artworkCacheDir: string;
  private readonly nativeBinding: NativeAddonBinding | undefined;
  private readonly ffprobeBinary: string;
  private readonly onArtworkDiscovered:
    | ((record: ArtworkCacheRecord) => Promise<void> | void)
    | undefined;

  public constructor(options: NativeMetadataAdapterOptions) {
    this.artworkCacheDir = options.artworkCacheDir;
    this.nativeBinding = options.nativeBinding;
    this.ffprobeBinary = options.ffprobeBinary ?? 'ffprobe';
    this.onArtworkDiscovered = options.onArtworkDiscovered;
  }

  private getNative(): NativeAddonBinding {
    return this.nativeBinding ?? requireNativeBinding();
  }

  public async scanPaths(paths: readonly string[]): Promise<readonly ScannedMediaItem[]> {
    const batch = this.getNative().scanMediaPaths([...paths], this.artworkCacheDir);
    const items: ScannedMediaItem[] = [];

    for (const track of batch.tracks) {
      if (
        this.onArtworkDiscovered !== undefined &&
        track.artworkHash != null &&
        track.artworkPath != null
      ) {
        await this.onArtworkDiscovered({
          hash: track.artworkHash,
          mimeType: track.artworkMime ?? 'image/jpeg',
          thumbPath: track.artworkPath,
          fullPath: track.artworkPath,
          dominantColor: 'oklch(0.62 0.10 205)',
        });
      }

      let durationMs = Math.round(track.durationMs);
      let technicalInfo: MediaTechnicalInfo | undefined;

      const lowerPath = track.filePath.toLowerCase();
      const shouldProbeContainer =
        track.mediaType === 'video' ||
        lowerPath.endsWith('.m4a') ||
        lowerPath.endsWith('.mp4') ||
        lowerPath.endsWith('.mkv') ||
        lowerPath.endsWith('.mka') ||
        (durationMs === 0 && track.parseWarning == null);

      // 视频容器、M4A/MP4（可能含杜比全景声 EAC3/AC4）或 lofty 未识别出时长的流使用 ffprobe 补充深层流参数
      if (shouldProbeContainer) {
        const probed = await this.probeWithDuration(track.filePath).catch(() => null);
        if (probed !== null) {
          technicalInfo = probed.info;
          if (durationMs === 0 && probed.durationMs > 0) {
            durationMs = probed.durationMs;
          }
        }
      }

      if (
        technicalInfo === undefined &&
        track.mediaType === 'audio' &&
        (track.sampleRateHz != null || track.bitrateKbps != null || track.bitDepth != null)
      ) {
        const ext = lowerPath.split('.').pop() ?? 'audio';
        technicalInfo = {
          containerFormat: ext,
          ...(track.bitrateKbps != null ? { overallBitrateKbps: track.bitrateKbps } : {}),
          audioStreams: [
            {
              id: 0,
              codec: ext,
              ...(track.sampleRateHz != null ? { sampleRateHz: track.sampleRateHz } : {}),
              ...(track.bitDepth != null ? { bitDepth: track.bitDepth } : {}),
              ...(track.bitrateKbps != null ? { bitrateKbps: track.bitrateKbps } : {}),
              ...(track.channels != null ? { channels: track.channels } : {}),
              isDefault: true,
            },
          ],
          videoStreams: [],
          subtitleStreams: [],
        };
      }

      items.push({
        filePath: track.filePath,
        cueTrackNo: track.cueTrackNo,
        startMs: Math.round(track.startMs),
        endMs: track.endMs != null ? Math.round(track.endMs) : null,
        mediaType: track.mediaType === 'video' ? 'video' : 'audio',
        title: track.title,
        artist: track.artist.trim() || UNKNOWN_ARTIST_NAME,
        album: track.album.trim() || UNKNOWN_ALBUM_NAME,
        durationMs,
        artworkHash: track.artworkHash ?? null,
        ...(technicalInfo !== undefined ? { technicalInfo } : {}),
        fileSize: Math.round(track.fileSize),
        mtimeMs: Math.round(track.mtimeMs),
      });
    }

    return items;
  }

  public async probeTechnicalInfo(filePath: string): Promise<MediaTechnicalInfo> {
    const probed = await this.probeWithDuration(filePath);
    return probed.info;
  }

  public async readLyrics(filePath: string): Promise<LyricsDocument> {
    const raw = this.getNative().readLyricsForMedia(filePath);
    return parseLrcContent(raw.content, raw.format, raw.source);
  }

  public async readRawTrackTags(filePath: string): Promise<{
    readonly albumArtist: string;
    readonly trackNumber: number | null;
    readonly year: number | null;
    readonly genre: string;
    readonly lyricsText: string;
    readonly lyricsSource: LyricsDocument['source'];
    readonly fileSize: number;
    readonly mtimeMs: number;
  }> {
    const native = this.getNative();
    const record = native.readMediaMetadata(filePath, null);
    const rawLyrics = native.readLyricsForMedia(filePath);
    return {
      albumArtist: record.albumArtist ?? '',
      trackNumber: record.trackNumber ?? null,
      year: record.year ?? null,
      genre: record.genre ?? '',
      lyricsText: rawLyrics.content,
      lyricsSource: rawLyrics.source,
      fileSize: Math.round(record.fileSize),
      mtimeMs: Math.round(record.mtimeMs),
    };
  }

  public async writeMetadata(filePath: string, metadata: TrackEditableMetadata): Promise<void> {
    const patch: NativeMetadataWritePatch = {
      ...(metadata.title !== undefined ? { title: metadata.title } : {}),
      ...(metadata.artist !== undefined ? { artist: metadata.artist } : {}),
      ...(metadata.album !== undefined ? { album: metadata.album } : {}),
      ...(metadata.albumArtist !== undefined ? { albumArtist: metadata.albumArtist } : {}),
      ...(metadata.trackNumber !== undefined ? { trackNumber: metadata.trackNumber } : {}),
      ...(metadata.year !== undefined ? { year: metadata.year } : {}),
      ...(metadata.genre !== undefined ? { genre: metadata.genre } : {}),
      ...(metadata.lyrics !== undefined ? { lyrics: metadata.lyrics } : {}),
    };
    this.getNative().writeAudioMetadata(filePath, patch);
  }

  public async checkFileExists(filePath: string): Promise<boolean> {
    return existsSync(filePath);
  }

  private async probeWithDuration(
    filePath: string,
  ): Promise<{ readonly info: MediaTechnicalInfo; readonly durationMs: number }> {
    const { stdout } = await execFileAsync(
      this.ffprobeBinary,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { maxBuffer: 8 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout) as FfprobeOutput;
    const streams = parsed.streams ?? [];

    const audioStreams: AudioTrackStream[] = [];
    const videoStreams: VideoTrackStream[] = [];
    const subtitleStreams: SubtitleTrackStream[] = [];

    for (const s of streams) {
      const id = s.index ?? 0;
      const codec = s.codec_name ?? 'unknown';
      const isDefault = s.disposition?.default === 1;
      const language = s.tags?.language;
      const title = s.tags?.title;

      if (s.codec_type === 'audio') {
        const sampleRateHz = s.sample_rate !== undefined ? Number(s.sample_rate) : undefined;
        const bitDepth =
          s.bits_per_raw_sample !== undefined ? Number(s.bits_per_raw_sample) : undefined;
        const bitrateKbps =
          s.bit_rate !== undefined ? Math.round(Number(s.bit_rate) / 1000) : undefined;
        audioStreams.push({
          id,
          codec,
          ...(s.profile !== undefined ? { profile: s.profile } : {}),
          ...(language !== undefined ? { language } : {}),
          ...(title !== undefined ? { title } : {}),
          ...(sampleRateHz !== undefined && Number.isFinite(sampleRateHz) ? { sampleRateHz } : {}),
          ...(bitDepth !== undefined && Number.isFinite(bitDepth) && bitDepth > 0
            ? { bitDepth }
            : {}),
          ...(bitrateKbps !== undefined && Number.isFinite(bitrateKbps) ? { bitrateKbps } : {}),
          ...(s.channels !== undefined ? { channels: s.channels } : {}),
          ...(s.channel_layout !== undefined ? { channelLayout: s.channel_layout } : {}),
          isDefault,
        });
      } else if (s.codec_type === 'video' && codec !== 'mjpeg' && codec !== 'png') {
        const fps = parseFrameRate(s.avg_frame_rate);
        const bitDepth =
          s.bits_per_raw_sample !== undefined ? Number(s.bits_per_raw_sample) : undefined;
        videoStreams.push({
          id,
          codec,
          ...(s.profile !== undefined ? { profile: s.profile } : {}),
          width: s.width ?? 0,
          height: s.height ?? 0,
          ...(fps !== undefined ? { fps } : {}),
          ...(bitDepth !== undefined && Number.isFinite(bitDepth) && bitDepth > 0
            ? { bitDepth }
            : {}),
          hdrFormat: parseHdrFormat(s.color_transfer),
        });
      } else if (s.codec_type === 'subtitle') {
        subtitleStreams.push({
          id,
          codec,
          ...(language !== undefined ? { language } : {}),
          ...(title !== undefined ? { title } : {}),
          external: false,
          isDefault,
        });
      }
    }

    const overallBitrateKbps =
      parsed.format?.bit_rate !== undefined
        ? Math.round(Number(parsed.format.bit_rate) / 1000)
        : undefined;
    const durationSec = parsed.format?.duration !== undefined ? Number(parsed.format.duration) : 0;

    return {
      durationMs:
        Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : 0,
      info: {
        containerFormat: parsed.format?.format_name ?? 'unknown',
        ...(overallBitrateKbps !== undefined && Number.isFinite(overallBitrateKbps)
          ? { overallBitrateKbps }
          : {}),
        audioStreams,
        videoStreams,
        subtitleStreams,
      },
    };
  }
}
