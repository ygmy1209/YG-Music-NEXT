import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { LibraryPort } from '@yg-music/core';
import {
  type ArtworkCacheRecord,
  type MediaTechnicalInfo,
  type MediaType,
  type PlaylistItemRecord,
  type PlaylistRecord,
  SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
  type WatchFolderRecord,
} from '@yg-music/shared';
import Database from 'better-sqlite3';
import { and, asc, count, eq, inArray, max, min } from 'drizzle-orm';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { buildPinyinSortKey } from '../db/pinyin-sort.ts';
import {
  artworkCacheTable,
  LIBRARY_SCHEMA,
  playlistItemsTable,
  playlistsTable,
  tracksTable,
  watchFoldersTable,
} from '../db/schema.ts';

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS artwork_cache (
  hash TEXT PRIMARY KEY NOT NULL,
  mime_type TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  full_path TEXT NOT NULL,
  dominant_color TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY NOT NULL,
  file_path TEXT NOT NULL,
  cue_track_no INTEGER NOT NULL DEFAULT 0,
  start_ms INTEGER NOT NULL DEFAULT 0,
  end_ms INTEGER,
  media_type TEXT NOT NULL,
  title TEXT NOT NULL,
  title_sort_key TEXT NOT NULL,
  artist TEXT NOT NULL,
  artist_sort_key TEXT NOT NULL,
  album TEXT NOT NULL,
  album_sort_key TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  artwork_hash TEXT REFERENCES artwork_cache(hash) ON DELETE SET NULL,
  codec_info_json TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  is_missing INTEGER NOT NULL DEFAULT 0,
  has_user_edited_metadata INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tracks_file_path ON tracks(file_path);
CREATE INDEX IF NOT EXISTS idx_tracks_album_sort ON tracks(album_sort_key);
CREATE INDEX IF NOT EXISTS idx_tracks_artist_sort ON tracks(artist_sort_key);

CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS playlist_items (
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position_rank REAL NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_playlist_items_rank
  ON playlist_items(playlist_id, position_rank);

CREATE TABLE IF NOT EXISTS watch_folders (
  id TEXT PRIMARY KEY NOT NULL,
  folder_path TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_scan_at INTEGER
);
`;

function parseCodecInfo(raw: string | null): MediaTechnicalInfo | undefined {
  if (raw === null || raw.trim().length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as MediaTechnicalInfo;
  } catch {
    return undefined;
  }
}

function rowToTrackRecord(row: typeof tracksTable.$inferSelect): TrackRecord {
  const technicalInfo = parseCodecInfo(row.codecInfoJson);
  return {
    id: row.id,
    filePath: row.filePath,
    cueTrackNo: row.cueTrackNo,
    startMs: row.startMs,
    endMs: row.endMs,
    mediaType: (row.mediaType === 'video' ? 'video' : 'audio') as MediaType,
    title: row.title,
    titleSortKey: row.titleSortKey,
    artist: row.artist,
    artistSortKey: row.artistSortKey,
    album: row.album,
    albumSortKey: row.albumSortKey,
    durationMs: row.durationMs,
    artworkHash: row.artworkHash,
    ...(technicalInfo !== undefined ? { technicalInfo } : {}),
    fileSize: row.fileSize,
    mtimeMs: row.mtimeMs,
    isMissing: row.isMissing,
    hasUserEditedMetadata: row.hasUserEditedMetadata,
  };
}

export interface SqliteLibraryAdapterOptions {
  readonly nativeBinding?: string;
}

/**
 * 基于 SQLite (better-sqlite3 WAL 模式) + Drizzle ORM 的曲库存储适配器：
 * - 完整实现 packages/core 的 LibraryPort 契约；
 * - 支持 O(1) 浮点 position_rank 顶/底部插入与跨歌单级联删除；
 * - 入库时自动预计算跨平台一致的中文拼音排序键，支撑万级曲库毫秒检索与排序。
 */
export class SqliteLibraryAdapter implements LibraryPort {
  private readonly sqlite: Database.Database;
  private readonly db: BetterSQLite3Database<typeof LIBRARY_SCHEMA>;

  public constructor(dbPath: string, options?: SqliteLibraryAdapterOptions) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    const nativeBinding = options?.nativeBinding ?? process.env.YG_SQLITE_NATIVE_BINDING;
    this.sqlite =
      nativeBinding !== undefined && nativeBinding.trim().length > 0
        ? new Database(dbPath, { nativeBinding: nativeBinding.trim() })
        : new Database(dbPath);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('synchronous = NORMAL');
    this.sqlite.pragma('foreign_keys = ON');
    this.sqlite.pragma('temp_store = MEMORY');
    this.sqlite.exec(BOOTSTRAP_SQL);
    this.db = drizzle({ client: this.sqlite, schema: LIBRARY_SCHEMA });
  }

  public getJournalMode(): string {
    const result = this.sqlite.pragma('journal_mode', { simple: true });
    return typeof result === 'string' ? result : String(result);
  }

  public close(): void {
    this.sqlite.close();
  }

  public async upsertArtworkCache(record: ArtworkCacheRecord): Promise<void> {
    this.db
      .insert(artworkCacheTable)
      .values({
        hash: record.hash,
        mimeType: record.mimeType,
        thumbPath: record.thumbPath,
        fullPath: record.fullPath,
        dominantColor: record.dominantColor,
      })
      .onConflictDoUpdate({
        target: artworkCacheTable.hash,
        set: {
          mimeType: record.mimeType,
          thumbPath: record.thumbPath,
          fullPath: record.fullPath,
          dominantColor: record.dominantColor,
        },
      })
      .run();
  }

  public async getArtworkCache(hash: string): Promise<ArtworkCacheRecord | null> {
    const row = this.db
      .select()
      .from(artworkCacheTable)
      .where(eq(artworkCacheTable.hash, hash))
      .get();
    return row ?? null;
  }

  public async ensureSystemPlaylist(nowMs: number): Promise<PlaylistRecord> {
    const existing = await this.getPlaylistById(SYSTEM_ALL_PLAYLIST_ID);
    if (existing !== null) {
      return existing;
    }

    const systemPlaylist: PlaylistRecord = {
      id: SYSTEM_ALL_PLAYLIST_ID,
      name: SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
      isSystem: true,
      sortOrder: 0,
      createdAt: nowMs,
    };

    this.db
      .insert(playlistsTable)
      .values(systemPlaylist)
      .onConflictDoNothing({ target: playlistsTable.id })
      .run();

    return (await this.getPlaylistById(SYSTEM_ALL_PLAYLIST_ID)) ?? systemPlaylist;
  }

  public async listPlaylists(): Promise<readonly PlaylistRecord[]> {
    return this.db
      .select()
      .from(playlistsTable)
      .orderBy(asc(playlistsTable.sortOrder), asc(playlistsTable.createdAt))
      .all();
  }

  public async countTracksPerPlaylist(): Promise<Readonly<Record<string, number>>> {
    const rows = this.db
      .select({
        playlistId: playlistItemsTable.playlistId,
        total: count(),
      })
      .from(playlistItemsTable)
      .groupBy(playlistItemsTable.playlistId)
      .all();

    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.playlistId] = Number(row.total);
    }
    return counts;
  }

  public async getPlaylistById(playlistId: string): Promise<PlaylistRecord | null> {
    const row = this.db
      .select()
      .from(playlistsTable)
      .where(eq(playlistsTable.id, playlistId))
      .get();
    return row ?? null;
  }

  public async createPlaylist(playlist: PlaylistRecord): Promise<void> {
    this.db.insert(playlistsTable).values(playlist).run();
  }

  public async renamePlaylist(playlistId: string, name: string): Promise<void> {
    this.db.update(playlistsTable).set({ name }).where(eq(playlistsTable.id, playlistId)).run();
  }

  public async deletePlaylist(playlistId: string): Promise<void> {
    this.db.delete(playlistsTable).where(eq(playlistsTable.id, playlistId)).run();
  }

  public async getTrackById(trackId: string): Promise<TrackRecord | null> {
    const row = this.db.select().from(tracksTable).where(eq(tracksTable.id, trackId)).get();
    return row !== undefined ? rowToTrackRecord(row) : null;
  }

  public async listTracksByIds(trackIds: readonly string[]): Promise<readonly TrackRecord[]> {
    if (trackIds.length === 0) {
      return [];
    }
    const uniqueIds = [...new Set(trackIds)];
    const rows = this.db.select().from(tracksTable).where(inArray(tracksTable.id, uniqueIds)).all();
    return rows.map(rowToTrackRecord);
  }

  public async upsertTracks(tracks: readonly TrackRecord[]): Promise<void> {
    if (tracks.length === 0) {
      return;
    }

    const tx = this.sqlite.transaction((batch: readonly TrackRecord[]) => {
      for (const track of batch) {
        const titleSortKey = buildPinyinSortKey(track.title);
        const artistSortKey = buildPinyinSortKey(track.artist);
        const albumSortKey = buildPinyinSortKey(track.album);
        const codecInfoJson =
          track.technicalInfo !== undefined ? JSON.stringify(track.technicalInfo) : null;

        // 仅当关联 artwork_hash 已在缓存表登记时建立外键引用，否则置空避免孤立外键报错
        const resolvedArtworkHash =
          track.artworkHash !== null &&
          this.db
            .select({ hash: artworkCacheTable.hash })
            .from(artworkCacheTable)
            .where(eq(artworkCacheTable.hash, track.artworkHash))
            .get() !== undefined
            ? track.artworkHash
            : null;

        const values = {
          id: track.id,
          filePath: track.filePath,
          cueTrackNo: track.cueTrackNo,
          startMs: track.startMs,
          endMs: track.endMs,
          mediaType: track.mediaType,
          title: track.title,
          titleSortKey,
          artist: track.artist,
          artistSortKey,
          album: track.album,
          albumSortKey,
          durationMs: track.durationMs,
          artworkHash: resolvedArtworkHash,
          codecInfoJson,
          fileSize: track.fileSize,
          mtimeMs: track.mtimeMs,
          isMissing: track.isMissing,
          hasUserEditedMetadata: track.hasUserEditedMetadata,
        };

        this.db
          .insert(tracksTable)
          .values(values)
          .onConflictDoUpdate({
            target: tracksTable.id,
            set: {
              filePath: values.filePath,
              cueTrackNo: values.cueTrackNo,
              startMs: values.startMs,
              endMs: values.endMs,
              mediaType: values.mediaType,
              title: values.title,
              titleSortKey: values.titleSortKey,
              artist: values.artist,
              artistSortKey: values.artistSortKey,
              album: values.album,
              albumSortKey: values.albumSortKey,
              durationMs: values.durationMs,
              artworkHash: values.artworkHash,
              codecInfoJson: values.codecInfoJson,
              fileSize: values.fileSize,
              mtimeMs: values.mtimeMs,
              isMissing: values.isMissing,
              hasUserEditedMetadata: values.hasUserEditedMetadata,
            },
          })
          .run();
      }
    });

    tx(tracks);
  }

  public async deleteTracksCompletely(trackIds: readonly string[]): Promise<void> {
    if (trackIds.length === 0) {
      return;
    }
    const uniqueIds = [...new Set(trackIds)];
    // 外键 ON DELETE CASCADE 自动清理所有歌单内关联记录
    this.db.delete(tracksTable).where(inArray(tracksTable.id, uniqueIds)).run();
  }

  public async listPlaylistItems(playlistId: string): Promise<readonly PlaylistItemRecord[]> {
    return this.db
      .select()
      .from(playlistItemsTable)
      .where(eq(playlistItemsTable.playlistId, playlistId))
      .orderBy(asc(playlistItemsTable.positionRank))
      .all();
  }

  public async listPlaylistTracks(playlistId: string): Promise<readonly TrackRecord[]> {
    const rows = this.db
      .select({ track: tracksTable })
      .from(playlistItemsTable)
      .innerJoin(tracksTable, eq(playlistItemsTable.trackId, tracksTable.id))
      .where(eq(playlistItemsTable.playlistId, playlistId))
      .orderBy(asc(playlistItemsTable.positionRank))
      .all();
    return rows.map((row) => rowToTrackRecord(row.track));
  }

  public async getPlaylistRankBounds(
    playlistId: string,
  ): Promise<{ minRank: number | null; maxRank: number | null }> {
    const row = this.db
      .select({
        minRank: min(playlistItemsTable.positionRank),
        maxRank: max(playlistItemsTable.positionRank),
      })
      .from(playlistItemsTable)
      .where(eq(playlistItemsTable.playlistId, playlistId))
      .get();

    return {
      minRank: row?.minRank ?? null,
      maxRank: row?.maxRank ?? null,
    };
  }

  public async addPlaylistItems(items: readonly PlaylistItemRecord[]): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const tx = this.sqlite.transaction((batch: readonly PlaylistItemRecord[]) => {
      for (const item of batch) {
        this.db
          .insert(playlistItemsTable)
          .values(item)
          .onConflictDoNothing({
            target: [playlistItemsTable.playlistId, playlistItemsTable.trackId],
          })
          .run();
      }
    });
    tx(items);
  }

  public async removePlaylistItems(playlistId: string, trackIds: readonly string[]): Promise<void> {
    if (trackIds.length === 0) {
      return;
    }
    const uniqueIds = [...new Set(trackIds)];
    this.db
      .delete(playlistItemsTable)
      .where(
        and(
          eq(playlistItemsTable.playlistId, playlistId),
          inArray(playlistItemsTable.trackId, uniqueIds),
        ),
      )
      .run();
  }

  public async listWatchFolders(): Promise<readonly WatchFolderRecord[]> {
    return this.db
      .select()
      .from(watchFoldersTable)
      .orderBy(asc(watchFoldersTable.folderPath))
      .all();
  }

  public async upsertWatchFolder(folder: WatchFolderRecord): Promise<void> {
    this.db
      .insert(watchFoldersTable)
      .values(folder)
      .onConflictDoUpdate({
        target: watchFoldersTable.id,
        set: {
          folderPath: folder.folderPath,
          enabled: folder.enabled,
          lastScanAt: folder.lastScanAt,
        },
      })
      .run();
  }

  public async removeWatchFolder(folderId: string): Promise<void> {
    this.db.delete(watchFoldersTable).where(eq(watchFoldersTable.id, folderId)).run();
  }
}
