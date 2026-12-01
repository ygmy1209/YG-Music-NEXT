import { type TrackRecord, UNKNOWN_ALBUM_NAME, UNKNOWN_ARTIST_NAME } from '@yg-music/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { AsyncEpochGuard } from './async-epoch-guard.ts';

export type NavigationChannel = 'playlist' | 'album' | 'artist' | 'album-cover';

export interface AlbumGroup {
  readonly name: string;
  readonly sortKey: string;
  readonly isUnknown: boolean;
  readonly firstArtist: string;
  readonly trackCount: number;
  readonly firstTrackId: string;
  readonly firstArtworkHash: string | null;
  readonly tracks: readonly TrackRecord[];
}

export interface ArtistGroup {
  readonly name: string;
  readonly sortKey: string;
  readonly isUnknown: boolean;
  readonly trackCount: number;
  readonly tracks: readonly TrackRecord[];
}

export interface LibraryNavigationState {
  readonly activePlaylistId: string | null;
  readonly activePlaylistTracks: readonly TrackRecord[];
  readonly playlistLoading: boolean;
  readonly playlistScrollResetToken: number;

  readonly activeAlbumName: string | null;
  readonly activeAlbumTracks: readonly TrackRecord[];
  readonly activeAlbumCoverHash: string | null;
  readonly albumLoading: boolean;
  readonly albumScrollResetToken: number;

  readonly activeArtistName: string | null;
  readonly activeArtistTracks: readonly TrackRecord[];
  readonly artistLoading: boolean;
  readonly artistScrollResetToken: number;
}

function compareChinesePinnedLast(
  nameA: string,
  unknownA: boolean,
  nameB: string,
  unknownB: boolean,
): number {
  if (unknownA && !unknownB) {
    return 1;
  }
  if (!unknownA && unknownB) {
    return -1;
  }
  return nameA.localeCompare(nameB, 'zh-CN', { sensitivity: 'base' });
}

/**
 * 基于全部歌曲按专辑名自动聚合；无专辑标签归入“未知专辑”并固定排在末尾。
 */
export function aggregateAlbums(tracks: readonly TrackRecord[]): readonly AlbumGroup[] {
  const buckets = new Map<string, TrackRecord[]>();

  for (const track of tracks) {
    const normalizedName = track.album.trim() || UNKNOWN_ALBUM_NAME;
    const bucket = buckets.get(normalizedName);
    if (bucket === undefined) {
      buckets.set(normalizedName, [track]);
    } else {
      bucket.push(track);
    }
  }

  const groups: AlbumGroup[] = [];
  for (const [name, groupTracks] of buckets.entries()) {
    const first = groupTracks[0];
    if (first === undefined) {
      continue;
    }
    const isUnknown = name === UNKNOWN_ALBUM_NAME;
    const firstWithArtwork = isUnknown
      ? undefined
      : groupTracks.find((track) => track.artworkHash !== null);
    groups.push({
      name,
      sortKey: first.albumSortKey.trim() || name.toLocaleLowerCase('zh-CN'),
      isUnknown,
      firstArtist: first.artist.trim() || UNKNOWN_ARTIST_NAME,
      trackCount: groupTracks.length,
      firstTrackId: first.id,
      firstArtworkHash: isUnknown ? null : (firstWithArtwork?.artworkHash ?? null),
      tracks: groupTracks,
    });
  }

  return groups.sort((a, b) =>
    compareChinesePinnedLast(a.sortKey, a.isUnknown, b.sortKey, b.isUnknown),
  );
}

/**
 * 基于全部歌曲按艺术家名自动聚合；无艺术家标签归入“未知艺术家”并固定排在末尾。
 */
export function aggregateArtists(tracks: readonly TrackRecord[]): readonly ArtistGroup[] {
  const buckets = new Map<string, TrackRecord[]>();

  for (const track of tracks) {
    const normalizedName = track.artist.trim() || UNKNOWN_ARTIST_NAME;
    const bucket = buckets.get(normalizedName);
    if (bucket === undefined) {
      buckets.set(normalizedName, [track]);
    } else {
      bucket.push(track);
    }
  }

  const groups: ArtistGroup[] = [];
  for (const [name, groupTracks] of buckets.entries()) {
    const first = groupTracks[0];
    if (first === undefined) {
      continue;
    }
    groups.push({
      name,
      sortKey: first.artistSortKey.trim() || name.toLocaleLowerCase('zh-CN'),
      isUnknown: name === UNKNOWN_ARTIST_NAME,
      trackCount: groupTracks.length,
      tracks: groupTracks,
    });
  }

  return groups.sort((a, b) =>
    compareChinesePinnedLast(a.sortKey, a.isUnknown, b.sortKey, b.isUnknown),
  );
}

/**
 * 歌单 / 专辑 / 歌手快速切换状态机：
 * - 通过 AsyncEpochGuard 保证快速连切时严格丢弃过期异步加载结果；
 * - 切换时递增滚回顶部令牌；
 * - 缓存专辑封面且跳过“未知专辑”的封面提取。
 */
export class LibraryNavigationMachine {
  public readonly store: StoreApi<LibraryNavigationState>;

  private readonly epochGuard = new AsyncEpochGuard<NavigationChannel>();
  private readonly albumCoverCache = new Map<string, string | null>();

  public constructor() {
    this.store = createStore<LibraryNavigationState>(() => ({
      activePlaylistId: null,
      activePlaylistTracks: [],
      playlistLoading: false,
      playlistScrollResetToken: 0,

      activeAlbumName: null,
      activeAlbumTracks: [],
      activeAlbumCoverHash: null,
      albumLoading: false,
      albumScrollResetToken: 0,

      activeArtistName: null,
      activeArtistTracks: [],
      artistLoading: false,
      artistScrollResetToken: 0,
    }));
  }

  public getState(): LibraryNavigationState {
    return this.store.getState();
  }

  public getCachedAlbumCover(albumName: string): string | null | undefined {
    return this.albumCoverCache.get(albumName);
  }

  public clearAlbumCoverCache(): void {
    this.albumCoverCache.clear();
  }

  public async selectPlaylist(
    playlistId: string,
    loadTracks: (playlistId: string) => Promise<readonly TrackRecord[]>,
  ): Promise<boolean> {
    const token = this.epochGuard.begin('playlist');
    const prev = this.store.getState();

    this.store.setState({
      activePlaylistId: playlistId,
      playlistLoading: true,
      playlistScrollResetToken: prev.playlistScrollResetToken + 1,
    });

    const tracks = await loadTracks(playlistId);
    if (!this.epochGuard.isCurrent(token)) {
      return false;
    }

    this.store.setState({
      activePlaylistId: playlistId,
      activePlaylistTracks: tracks,
      playlistLoading: false,
    });
    return true;
  }

  public async selectAlbum(
    albumName: string,
    loadTracks: (albumName: string) => Promise<readonly TrackRecord[]>,
    loadCoverHash?: (firstTrack: TrackRecord) => Promise<string | null>,
  ): Promise<boolean> {
    const albumToken = this.epochGuard.begin('album');
    const coverToken = this.epochGuard.begin('album-cover');
    const prev = this.store.getState();

    this.store.setState({
      activeAlbumName: albumName,
      albumLoading: true,
      albumScrollResetToken: prev.albumScrollResetToken + 1,
    });

    const tracks = await loadTracks(albumName);
    if (!this.epochGuard.isCurrent(albumToken)) {
      return false;
    }

    let resolvedCover: string | null = null;
    if (albumName !== UNKNOWN_ALBUM_NAME) {
      if (this.albumCoverCache.has(albumName)) {
        resolvedCover = this.albumCoverCache.get(albumName) ?? null;
      } else {
        const representativeTrack = tracks.find((track) => track.artworkHash !== null) ?? tracks[0];
        if (representativeTrack !== undefined) {
          if (loadCoverHash !== undefined) {
            const fetched = await loadCoverHash(representativeTrack);
            if (!this.epochGuard.isCurrent(coverToken) || !this.epochGuard.isCurrent(albumToken)) {
              return false;
            }
            resolvedCover = fetched;
          } else {
            resolvedCover = representativeTrack.artworkHash;
          }
          this.albumCoverCache.set(albumName, resolvedCover);
        }
      }
    }

    this.store.setState({
      activeAlbumName: albumName,
      activeAlbumTracks: tracks,
      activeAlbumCoverHash: resolvedCover,
      albumLoading: false,
    });
    return true;
  }

  public backToAlbumList(): void {
    this.epochGuard.invalidate('album');
    this.epochGuard.invalidate('album-cover');
    this.store.setState({
      activeAlbumName: null,
      activeAlbumTracks: [],
      activeAlbumCoverHash: null,
      albumLoading: false,
    });
  }

  public async selectArtist(
    artistName: string,
    loadTracks: (artistName: string) => Promise<readonly TrackRecord[]>,
  ): Promise<boolean> {
    const token = this.epochGuard.begin('artist');
    const prev = this.store.getState();

    this.store.setState({
      activeArtistName: artistName,
      artistLoading: true,
      artistScrollResetToken: prev.artistScrollResetToken + 1,
    });

    const tracks = await loadTracks(artistName);
    if (!this.epochGuard.isCurrent(token)) {
      return false;
    }

    this.store.setState({
      activeArtistName: artistName,
      activeArtistTracks: tracks,
      artistLoading: false,
    });
    return true;
  }

  public backToArtistList(): void {
    this.epochGuard.invalidate('artist');
    this.store.setState({
      activeArtistName: null,
      activeArtistTracks: [],
      artistLoading: false,
    });
  }

  /**
   * 原地刷新当前所在歌单/专辑/歌手的曲目数据（增删改标签后保持当前滚动位置不跳顶）。
   */
  public syncActivePlaylistTracks(playlistId: string, tracks: readonly TrackRecord[]): void {
    const prev = this.store.getState();
    if (prev.activePlaylistId === playlistId) {
      this.store.setState({ activePlaylistTracks: tracks });
    }
  }

  public syncActiveAlbumTracks(albumName: string, tracks: readonly TrackRecord[]): void {
    const prev = this.store.getState();
    if (prev.activeAlbumName === albumName) {
      const nextCover =
        albumName === UNKNOWN_ALBUM_NAME
          ? null
          : (tracks.find((track) => track.artworkHash !== null)?.artworkHash ?? null);
      if (albumName !== UNKNOWN_ALBUM_NAME) {
        this.albumCoverCache.set(albumName, nextCover);
      }
      this.store.setState({
        activeAlbumTracks: tracks,
        activeAlbumCoverHash: nextCover,
      });
    }
  }

  public syncActiveArtistTracks(artistName: string, tracks: readonly TrackRecord[]): void {
    const prev = this.store.getState();
    if (prev.activeArtistName === artistName) {
      this.store.setState({ activeArtistTracks: tracks });
    }
  }
}
