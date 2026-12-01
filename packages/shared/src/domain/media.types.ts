export type MediaType = 'audio' | 'video';

export type MediaFilterMode = 'all' | 'audio' | 'video';

export type PlayMode = 'list-loop' | 'single-loop' | 'shuffle' | 'sequential';

export type InsertPosition = 'top' | 'bottom';

export type SortField = 'title' | 'artist' | 'album' | 'durationMs';

export type SortDirection = 'asc' | 'desc' | 'default';

export type ReplayGainMode = 'off' | 'track' | 'album';

export const SYSTEM_ALL_PLAYLIST_ID = 'builtin_all';
export const SYSTEM_ALL_PLAYLIST_DEFAULT_NAME = '全部歌曲';
export const UNKNOWN_ALBUM_NAME = '未知专辑';
export const UNKNOWN_ARTIST_NAME = '未知艺术家';

export type PlaybackSource =
  | { readonly kind: 'playlist'; readonly playlistId: string }
  | { readonly kind: 'album'; readonly albumName: string }
  | { readonly kind: 'artist'; readonly artistName: string };

export interface AudioTrackStream {
  readonly id: number;
  readonly codec: string;
  readonly profile?: string;
  readonly language?: string;
  readonly title?: string;
  readonly sampleRateHz?: number;
  readonly bitDepth?: number;
  readonly bitrateKbps?: number;
  readonly channels?: number;
  readonly channelLayout?: string;
  readonly isDefault: boolean;
}

export interface VideoTrackStream {
  readonly id: number;
  readonly codec: string;
  readonly profile?: string;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly bitDepth?: number;
  readonly hdrFormat?: 'sdr' | 'hdr10' | 'hdr10+' | 'hlg' | 'dolby-vision';
}

export interface SubtitleTrackStream {
  readonly id: number;
  readonly codec: string;
  readonly language?: string;
  readonly title?: string;
  readonly external: boolean;
  readonly isDefault: boolean;
}

export interface MediaTechnicalInfo {
  readonly containerFormat: string;
  readonly overallBitrateKbps?: number;
  readonly audioStreams: readonly AudioTrackStream[];
  readonly videoStreams: readonly VideoTrackStream[];
  readonly subtitleStreams: readonly SubtitleTrackStream[];
}

export interface TrackRecord {
  readonly id: string;
  readonly filePath: string;
  /** 0 表示独立媒体文件；>0 表示关联 .cue 文件中的虚拟分轨序号 */
  readonly cueTrackNo: number;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly mediaType: MediaType;
  readonly title: string;
  readonly titleSortKey: string;
  readonly artist: string;
  readonly artistSortKey: string;
  readonly album: string;
  readonly albumSortKey: string;
  readonly durationMs: number;
  readonly artworkHash: string | null;
  readonly technicalInfo?: MediaTechnicalInfo;
  readonly fileSize: number;
  readonly mtimeMs: number;
  readonly isMissing: boolean;
  /** 标记是否经过用户手工编辑元数据；跨歌单导入复用时保留用户编辑结果 */
  readonly hasUserEditedMetadata: boolean;
}

export interface PlaylistRecord {
  readonly id: string;
  readonly name: string;
  readonly isSystem: boolean;
  readonly sortOrder: number;
  readonly createdAt: number;
}

export interface PlaylistItemRecord {
  readonly playlistId: string;
  readonly trackId: string;
  readonly positionRank: number;
  readonly addedAt: number;
}

export interface WatchFolderRecord {
  readonly id: string;
  readonly folderPath: string;
  readonly enabled: boolean;
  readonly lastScanAt: number | null;
}

export interface ArtworkCacheRecord {
  readonly hash: string;
  readonly mimeType: string;
  readonly thumbPath: string;
  readonly fullPath: string;
  readonly dominantColor: string;
}

export interface AudioOutputDevice {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly supportsExclusive: boolean;
}

export interface LiveMediaTrackItem {
  readonly id: number;
  readonly type: 'audio' | 'sub' | 'video';
  readonly title: string;
  readonly lang: string | null;
  readonly codec: string | null;
  readonly selected: boolean;
  readonly external: boolean;
  readonly channels: number | null;
  readonly sampleRateHz: number | null;
}

export interface LiveMediaTracksState {
  readonly audioTracks: readonly LiveMediaTrackItem[];
  readonly subtitleTracks: readonly LiveMediaTrackItem[];
  readonly activeAudioTrackId: number | null;
  readonly activeSubtitleTrackId: number | null;
}

export interface LyricSyllable {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
}

export interface LyricLine {
  readonly startMs: number;
  readonly endMs?: number;
  readonly text: string;
  readonly translation?: string;
  readonly syllables?: readonly LyricSyllable[];
}

export interface LyricsDocument {
  readonly format: 'lrc' | 'enhanced-lrc' | 'ttml' | 'plain';
  readonly source: 'embedded' | 'sidecar' | 'none';
  readonly lines: readonly LyricLine[];
}

export interface TrackEditableMetadata {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly albumArtist?: string;
  readonly trackNumber?: number;
  readonly year?: number;
  readonly genre?: string;
  readonly lyrics?: string;
}
