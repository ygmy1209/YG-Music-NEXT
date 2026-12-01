import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const artworkCacheTable = sqliteTable('artwork_cache', {
  hash: text('hash').primaryKey(),
  mimeType: text('mime_type').notNull(),
  thumbPath: text('thumb_path').notNull(),
  fullPath: text('full_path').notNull(),
  dominantColor: text('dominant_color').notNull(),
});

export const tracksTable = sqliteTable(
  'tracks',
  {
    id: text('id').primaryKey(),
    filePath: text('file_path').notNull(),
    cueTrackNo: integer('cue_track_no').notNull().default(0),
    startMs: integer('start_ms').notNull().default(0),
    endMs: integer('end_ms'),
    mediaType: text('media_type').notNull(),
    title: text('title').notNull(),
    titleSortKey: text('title_sort_key').notNull(),
    artist: text('artist').notNull(),
    artistSortKey: text('artist_sort_key').notNull(),
    album: text('album').notNull(),
    albumSortKey: text('album_sort_key').notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    artworkHash: text('artwork_hash').references(() => artworkCacheTable.hash, {
      onDelete: 'set null',
    }),
    codecInfoJson: text('codec_info_json'),
    fileSize: integer('file_size').notNull().default(0),
    mtimeMs: integer('mtime_ms').notNull().default(0),
    isMissing: integer('is_missing', { mode: 'boolean' }).notNull().default(false),
    hasUserEditedMetadata: integer('has_user_edited_metadata', { mode: 'boolean' })
      .notNull()
      .default(false),
  },
  (table) => [
    index('idx_tracks_file_path').on(table.filePath),
    index('idx_tracks_album_sort').on(table.albumSortKey),
    index('idx_tracks_artist_sort').on(table.artistSortKey),
  ],
);

export const playlistsTable = sqliteTable('playlists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: integer('created_at').notNull(),
});

export const playlistItemsTable = sqliteTable(
  'playlist_items',
  {
    playlistId: text('playlist_id')
      .notNull()
      .references(() => playlistsTable.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => tracksTable.id, { onDelete: 'cascade' }),
    positionRank: real('position_rank').notNull(),
    addedAt: integer('added_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.playlistId, table.trackId] }),
    index('idx_playlist_items_rank').on(table.playlistId, table.positionRank),
  ],
);

export const watchFoldersTable = sqliteTable('watch_folders', {
  id: text('id').primaryKey(),
  folderPath: text('folder_path').notNull().unique(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastScanAt: integer('last_scan_at'),
});

export const LIBRARY_SCHEMA = {
  artworkCacheTable,
  tracksTable,
  playlistsTable,
  playlistItemsTable,
  watchFoldersTable,
};
