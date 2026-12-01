import {
  type PlaylistItemRecord,
  type PlaylistRecord,
  SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
  type WatchFolderRecord,
} from '@yg-music/shared';
import type { LibraryPort } from '../../ports/index.ts';

export class FakeLibraryRepository implements LibraryPort {
  private readonly playlists = new Map<string, PlaylistRecord>();
  private readonly tracks = new Map<string, TrackRecord>();
  private readonly playlistItems = new Map<string, Map<string, PlaylistItemRecord>>();
  private readonly watchFolders = new Map<string, WatchFolderRecord>();

  public async ensureSystemPlaylist(nowMs: number): Promise<PlaylistRecord> {
    const existing = this.playlists.get(SYSTEM_ALL_PLAYLIST_ID);
    if (existing !== undefined) {
      return existing;
    }

    const systemPlaylist: PlaylistRecord = {
      id: SYSTEM_ALL_PLAYLIST_ID,
      name: SYSTEM_ALL_PLAYLIST_DEFAULT_NAME,
      isSystem: true,
      sortOrder: 0,
      createdAt: nowMs,
    };
    this.playlists.set(systemPlaylist.id, systemPlaylist);
    this.playlistItems.set(systemPlaylist.id, new Map());
    return systemPlaylist;
  }

  public async listPlaylists(): Promise<readonly PlaylistRecord[]> {
    return [...this.playlists.values()].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  public async getPlaylistById(playlistId: string): Promise<PlaylistRecord | null> {
    return this.playlists.get(playlistId) ?? null;
  }

  public async createPlaylist(playlist: PlaylistRecord): Promise<void> {
    this.playlists.set(playlist.id, playlist);
    if (!this.playlistItems.has(playlist.id)) {
      this.playlistItems.set(playlist.id, new Map());
    }
  }

  public async renamePlaylist(playlistId: string, name: string): Promise<void> {
    const existing = this.playlists.get(playlistId);
    if (existing !== undefined) {
      this.playlists.set(playlistId, { ...existing, name });
    }
  }

  public async deletePlaylist(playlistId: string): Promise<void> {
    this.playlists.delete(playlistId);
    this.playlistItems.delete(playlistId);
  }

  public async getTrackById(trackId: string): Promise<TrackRecord | null> {
    return this.tracks.get(trackId) ?? null;
  }

  public async listTracksByIds(trackIds: readonly string[]): Promise<readonly TrackRecord[]> {
    const result: TrackRecord[] = [];
    for (const id of trackIds) {
      const track = this.tracks.get(id);
      if (track !== undefined) {
        result.push(track);
      }
    }
    return result;
  }

  public async upsertTracks(tracks: readonly TrackRecord[]): Promise<void> {
    for (const track of tracks) {
      this.tracks.set(track.id, track);
    }
  }

  public async deleteTracksCompletely(trackIds: readonly string[]): Promise<void> {
    const idSet = new Set(trackIds);
    for (const id of idSet) {
      this.tracks.delete(id);
    }
    for (const items of this.playlistItems.values()) {
      for (const id of idSet) {
        items.delete(id);
      }
    }
  }

  public async listPlaylistItems(playlistId: string): Promise<readonly PlaylistItemRecord[]> {
    const items = this.playlistItems.get(playlistId);
    if (items === undefined) {
      return [];
    }
    return [...items.values()].sort((a, b) => a.positionRank - b.positionRank);
  }

  public async listPlaylistTracks(playlistId: string): Promise<readonly TrackRecord[]> {
    const items = await this.listPlaylistItems(playlistId);
    const result: TrackRecord[] = [];
    for (const item of items) {
      const track = this.tracks.get(item.trackId);
      if (track !== undefined) {
        result.push(track);
      }
    }
    return result;
  }

  public async getPlaylistRankBounds(
    playlistId: string,
  ): Promise<{ minRank: number | null; maxRank: number | null }> {
    const items = await this.listPlaylistItems(playlistId);
    if (items.length === 0) {
      return { minRank: null, maxRank: null };
    }
    let minRank = Number.POSITIVE_INFINITY;
    let maxRank = Number.NEGATIVE_INFINITY;
    for (const item of items) {
      if (item.positionRank < minRank) {
        minRank = item.positionRank;
      }
      if (item.positionRank > maxRank) {
        maxRank = item.positionRank;
      }
    }
    return { minRank, maxRank };
  }

  public async addPlaylistItems(items: readonly PlaylistItemRecord[]): Promise<void> {
    for (const item of items) {
      let bucket = this.playlistItems.get(item.playlistId);
      if (bucket === undefined) {
        bucket = new Map();
        this.playlistItems.set(item.playlistId, bucket);
      }
      if (!bucket.has(item.trackId)) {
        bucket.set(item.trackId, item);
      }
    }
  }

  public async removePlaylistItems(playlistId: string, trackIds: readonly string[]): Promise<void> {
    const bucket = this.playlistItems.get(playlistId);
    if (bucket === undefined) {
      return;
    }
    for (const id of trackIds) {
      bucket.delete(id);
    }
  }

  public async listWatchFolders(): Promise<readonly WatchFolderRecord[]> {
    return [...this.watchFolders.values()];
  }

  public async upsertWatchFolder(folder: WatchFolderRecord): Promise<void> {
    this.watchFolders.set(folder.id, folder);
  }

  public async removeWatchFolder(folderId: string): Promise<void> {
    this.watchFolders.delete(folderId);
  }
}
