import {
  type InsertPosition,
  type PlaylistItemRecord,
  type PlaylistRecord,
  SYSTEM_ALL_PLAYLIST_ID,
  type TrackRecord,
  UNKNOWN_ALBUM_NAME,
  UNKNOWN_ARTIST_NAME,
} from '@yg-music/shared';
import type { ClockPort, LibraryPort, ScannedMediaItem } from '../ports/index.ts';

const RANK_STEP = 1024;

export type IdGenerator = () => string;

export interface PlaylistServiceDependencies {
  readonly library: LibraryPort;
  readonly clock: ClockPort;
  readonly generateId: IdGenerator;
}

export interface ImportTracksOptions {
  /** 当前所在歌单 ID；无论何值均先双归属录入 builtin_all */
  readonly targetPlaylistId: string;
  readonly insertPosition: InsertPosition;
}

export interface ImportTracksResult {
  readonly importedTrackIds: readonly string[];
  readonly addedToAllCount: number;
  readonly addedToTargetCount: number;
  readonly reusedEditedMetadataCount: number;
}

export type PendingDuplicateAction =
  | { readonly kind: 'create'; readonly name: string }
  | { readonly kind: 'rename'; readonly playlistId: string; readonly name: string };

export type PlaylistMutationResult =
  | { readonly status: 'completed'; readonly playlist: PlaylistRecord }
  | { readonly status: 'cancelled'; readonly reason: 'empty-name' | 'unchanged' | 'not-found' }
  | {
      readonly status: 'needs-confirmation';
      readonly pendingAction: PendingDuplicateAction;
      readonly message: string;
    };

export interface DeletePlaylistResult {
  readonly deleted: boolean;
  readonly reason?: 'system-playlist-protected' | 'not-found';
  readonly fallbackPlaylistId: string;
}

export interface RemoveTracksResult {
  readonly scope: 'current-playlist' | 'all-playlists';
  readonly removedCount: number;
}

/**
 * 确定性曲目唯一键：标准化路径（跨平台斜杠归一化）+ CUE 分轨号。
 */
export function buildDeterministicTrackId(filePath: string, cueTrackNo = 0): string {
  const normalizedPath = filePath.trim().replaceAll('\\', '/');
  return `${normalizedPath}::cue:${cueTrackNo}`;
}

export function buildSortKey(value: string): string {
  return value.trim().toLocaleLowerCase('zh-CN');
}

function buildTrackRecordFromScan(
  item: ScannedMediaItem,
  existing: TrackRecord | null,
): TrackRecord {
  const id = buildDeterministicTrackId(item.filePath, item.cueTrackNo);

  if (existing?.hasUserEditedMetadata) {
    return {
      ...existing,
      startMs: item.startMs,
      endMs: item.endMs,
      durationMs: item.durationMs,
      artworkHash: existing.artworkHash ?? item.artworkHash,
      ...(item.technicalInfo !== undefined ? { technicalInfo: item.technicalInfo } : {}),
      fileSize: item.fileSize,
      mtimeMs: item.mtimeMs,
      isMissing: false,
    };
  }

  const title = item.title.trim() || item.filePath;
  const artist = item.artist.trim() || UNKNOWN_ARTIST_NAME;
  const album = item.album.trim() || UNKNOWN_ALBUM_NAME;

  return {
    id,
    filePath: item.filePath,
    cueTrackNo: item.cueTrackNo,
    startMs: item.startMs,
    endMs: item.endMs,
    mediaType: item.mediaType,
    title,
    titleSortKey: buildSortKey(title),
    artist,
    artistSortKey: buildSortKey(artist),
    album,
    albumSortKey: buildSortKey(album),
    durationMs: item.durationMs,
    artworkHash: item.artworkHash,
    ...(item.technicalInfo !== undefined ? { technicalInfo: item.technicalInfo } : {}),
    fileSize: item.fileSize,
    mtimeMs: item.mtimeMs,
    isMissing: false,
    hasUserEditedMetadata: false,
  };
}

function computeInsertRanks(
  count: number,
  bounds: { minRank: number | null; maxRank: number | null },
  insertPosition: InsertPosition,
): number[] {
  if (count <= 0) {
    return [];
  }
  const ranks: number[] = [];

  if (insertPosition === 'top') {
    const anchor = bounds.minRank ?? 0;
    // 批量顶部插入保持批次原有顺序：第 0 条排最顶，最后一条紧贴旧首条之上
    for (let i = 0; i < count; i += 1) {
      ranks.push(anchor - (count - i) * RANK_STEP);
    }
    return ranks;
  }

  const anchor = bounds.maxRank ?? 0;
  for (let i = 0; i < count; i += 1) {
    ranks.push(anchor + (i + 1) * RANK_STEP);
  }
  return ranks;
}

export class PlaylistService {
  private readonly library: LibraryPort;
  private readonly clock: ClockPort;
  private readonly generateId: IdGenerator;

  private pendingDuplicateAction: PendingDuplicateAction | null = null;
  private blurLocked = false;

  public constructor(deps: PlaylistServiceDependencies) {
    this.library = deps.library;
    this.clock = deps.clock;
    this.generateId = deps.generateId;
  }

  public isBlurLocked(): boolean {
    return this.blurLocked;
  }

  public getPendingDuplicateAction(): PendingDuplicateAction | null {
    return this.pendingDuplicateAction;
  }

  /**
   * 曲库导入：严格执行双归属原则（全部歌曲 + 当前自定义歌单）、同歌单去重、
   * 跨歌单复用用户已编辑元数据、O(1) 顶部/底部插入排序。
   */
  public async importTracks(
    scannedItems: readonly ScannedMediaItem[],
    options: ImportTracksOptions,
  ): Promise<ImportTracksResult> {
    await this.library.ensureSystemPlaylist(this.clock.now());

    // 同批次按确定性 ID 去重
    const uniqueScanned: ScannedMediaItem[] = [];
    const seenBatchIds = new Set<string>();
    for (const item of scannedItems) {
      const id = buildDeterministicTrackId(item.filePath, item.cueTrackNo);
      if (!seenBatchIds.has(id)) {
        seenBatchIds.add(id);
        uniqueScanned.push(item);
      }
    }

    const candidateIds = uniqueScanned.map((item) =>
      buildDeterministicTrackId(item.filePath, item.cueTrackNo),
    );
    const existingList = await this.library.listTracksByIds(candidateIds);
    const existingMap = new Map<string, TrackRecord>();
    for (const track of existingList) {
      existingMap.set(track.id, track);
    }

    let reusedEditedMetadataCount = 0;
    const recordsToUpsert: TrackRecord[] = [];
    for (const item of uniqueScanned) {
      const id = buildDeterministicTrackId(item.filePath, item.cueTrackNo);
      const existing = existingMap.get(id) ?? null;
      if (existing?.hasUserEditedMetadata) {
        reusedEditedMetadataCount += 1;
      }
      recordsToUpsert.push(buildTrackRecordFromScan(item, existing));
    }

    await this.library.upsertTracks(recordsToUpsert);

    const addedToAllCount = await this.insertUniqueIntoPlaylist(
      SYSTEM_ALL_PLAYLIST_ID,
      candidateIds,
      options.insertPosition,
    );

    let addedToTargetCount = 0;
    if (options.targetPlaylistId !== SYSTEM_ALL_PLAYLIST_ID) {
      const targetPlaylist = await this.library.getPlaylistById(options.targetPlaylistId);
      if (targetPlaylist !== null) {
        addedToTargetCount = await this.insertUniqueIntoPlaylist(
          targetPlaylist.id,
          candidateIds,
          options.insertPosition,
        );
      }
    }

    return {
      importedTrackIds: candidateIds,
      addedToAllCount,
      addedToTargetCount,
      reusedEditedMetadataCount,
    };
  }

  /**
   * 跨歌单收藏：过滤去重并遵循插入位置设置。
   */
  public async addTracksToPlaylist(
    targetPlaylistId: string,
    trackIds: readonly string[],
    insertPosition: InsertPosition,
  ): Promise<number> {
    if (targetPlaylistId === SYSTEM_ALL_PLAYLIST_ID) {
      return 0;
    }
    const target = await this.library.getPlaylistById(targetPlaylistId);
    if (target === null) {
      return 0;
    }

    const existingTracks = await this.library.listTracksByIds(trackIds);
    const validIds = new Set(existingTracks.map((t) => t.id));
    const orderedValidIds = trackIds.filter((id) => validIds.has(id));

    return this.insertUniqueIntoPlaylist(targetPlaylistId, orderedValidIds, insertPosition);
  }

  /**
   * “添加到歌单”弹窗的目标歌单列表：自动隐藏全部歌曲及当前所在歌单。
   */
  public async getAvailableTargetPlaylists(
    currentPlaylistId: string | null,
  ): Promise<readonly PlaylistRecord[]> {
    const all = await this.library.listPlaylists();
    return all.filter((pl) => !pl.isSystem && pl.id !== currentPlaylistId);
  }

  /**
   * 新建歌单（含同名防误建拦截与失焦锁定）。
   */
  public async requestCreatePlaylist(rawName: string): Promise<PlaylistMutationResult> {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
      return { status: 'cancelled', reason: 'empty-name' };
    }

    const playlists = await this.library.listPlaylists();
    const hasDuplicate = playlists.some((pl) => pl.name.trim() === trimmed);

    if (hasDuplicate) {
      const pendingAction: PendingDuplicateAction = { kind: 'create', name: trimmed };
      this.pendingDuplicateAction = pendingAction;
      this.blurLocked = true;
      return {
        status: 'needs-confirmation',
        pendingAction,
        message: '已存在同名歌单，是否继续创建？',
      };
    }

    const playlist = await this.createPlaylistDirectly(trimmed, playlists);
    return { status: 'completed', playlist };
  }

  /**
   * 重命名歌单（支持全部歌曲与自定义歌单，含同名防误建拦截与失焦锁定）。
   */
  public async requestRenamePlaylist(
    playlistId: string,
    rawName: string,
  ): Promise<PlaylistMutationResult> {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
      return { status: 'cancelled', reason: 'empty-name' };
    }

    const playlists = await this.library.listPlaylists();
    const target = playlists.find((pl) => pl.id === playlistId);
    if (target === undefined) {
      return { status: 'cancelled', reason: 'not-found' };
    }
    if (target.name.trim() === trimmed) {
      return { status: 'cancelled', reason: 'unchanged' };
    }

    const hasDuplicate = playlists.some((pl) => pl.id !== playlistId && pl.name.trim() === trimmed);
    if (hasDuplicate) {
      const pendingAction: PendingDuplicateAction = {
        kind: 'rename',
        playlistId,
        name: trimmed,
      };
      this.pendingDuplicateAction = pendingAction;
      this.blurLocked = true;
      return {
        status: 'needs-confirmation',
        pendingAction,
        message: '已存在同名歌单，是否继续创建？',
      };
    }

    await this.library.renamePlaylist(playlistId, trimmed);
    return {
      status: 'completed',
      playlist: { ...target, name: trimmed },
    };
  }

  /**
   * 同名确认框点击“是的”：放行同名新建或重命名并解锁失焦。
   */
  public async confirmDuplicateAction(): Promise<PlaylistRecord | null> {
    const action = this.pendingDuplicateAction;
    this.pendingDuplicateAction = null;
    this.blurLocked = false;

    if (action === null) {
      return null;
    }

    const playlists = await this.library.listPlaylists();
    if (action.kind === 'create') {
      return this.createPlaylistDirectly(action.name, playlists);
    }

    const target = playlists.find((pl) => pl.id === action.playlistId);
    if (target === undefined) {
      return null;
    }
    await this.library.renamePlaylist(action.playlistId, action.name);
    return { ...target, name: action.name };
  }

  /**
   * 同名确认框点击“不要！”：取消本次操作并解锁失焦。
   */
  public cancelDuplicateAction(): void {
    this.pendingDuplicateAction = null;
    this.blurLocked = false;
  }

  /**
   * 删除自定义歌单：禁止删除系统默认歌单；若删除当前查看歌单则回退 builtin_all。
   */
  public async deletePlaylist(
    playlistId: string,
    activePlaylistId: string,
  ): Promise<DeletePlaylistResult> {
    const target = await this.library.getPlaylistById(playlistId);
    if (target === null) {
      return { deleted: false, reason: 'not-found', fallbackPlaylistId: activePlaylistId };
    }
    if (target.isSystem || target.id === SYSTEM_ALL_PLAYLIST_ID) {
      return {
        deleted: false,
        reason: 'system-playlist-protected',
        fallbackPlaylistId: activePlaylistId,
      };
    }

    await this.library.deletePlaylist(playlistId);
    const fallbackPlaylistId =
      activePlaylistId === playlistId ? SYSTEM_ALL_PLAYLIST_ID : activePlaylistId;
    return { deleted: true, fallbackPlaylistId };
  }

  /**
   * 差异化曲目移除作用域：
   * - 自定义歌单：仅解除与该歌单关联，全部歌曲与其他歌单保持不变；
   * - 全部歌曲：从软件所有歌单及曲库记录中彻底移除（不删除磁盘文件）。
   */
  public async removeTracksFromPlaylist(
    playlistId: string,
    trackIds: readonly string[],
  ): Promise<RemoveTracksResult> {
    const uniqueIds = [...new Set(trackIds)];
    if (uniqueIds.length === 0) {
      return {
        scope: playlistId === SYSTEM_ALL_PLAYLIST_ID ? 'all-playlists' : 'current-playlist',
        removedCount: 0,
      };
    }

    if (playlistId === SYSTEM_ALL_PLAYLIST_ID) {
      await this.library.deleteTracksCompletely(uniqueIds);
      return { scope: 'all-playlists', removedCount: uniqueIds.length };
    }

    await this.library.removePlaylistItems(playlistId, uniqueIds);
    return { scope: 'current-playlist', removedCount: uniqueIds.length };
  }

  private async createPlaylistDirectly(
    name: string,
    existingPlaylists: readonly PlaylistRecord[],
  ): Promise<PlaylistRecord> {
    const maxSortOrder = existingPlaylists.reduce((max, pl) => Math.max(pl.sortOrder, max), 0);
    const playlist: PlaylistRecord = {
      id: this.generateId(),
      name,
      isSystem: false,
      sortOrder: maxSortOrder + 1,
      createdAt: this.clock.now(),
    };
    await this.library.createPlaylist(playlist);
    return playlist;
  }

  private async insertUniqueIntoPlaylist(
    playlistId: string,
    orderedTrackIds: readonly string[],
    insertPosition: InsertPosition,
  ): Promise<number> {
    const existingItems = await this.library.listPlaylistItems(playlistId);
    const existingSet = new Set(existingItems.map((item) => item.trackId));

    const toInsertIds: string[] = [];
    const seen = new Set<string>();
    for (const trackId of orderedTrackIds) {
      if (!existingSet.has(trackId) && !seen.has(trackId)) {
        seen.add(trackId);
        toInsertIds.push(trackId);
      }
    }

    if (toInsertIds.length === 0) {
      return 0;
    }

    const bounds = await this.library.getPlaylistRankBounds(playlistId);
    const ranks = computeInsertRanks(toInsertIds.length, bounds, insertPosition);
    const now = this.clock.now();

    const items: PlaylistItemRecord[] = [];
    for (let i = 0; i < toInsertIds.length; i += 1) {
      const trackId = toInsertIds[i];
      const positionRank = ranks[i];
      if (trackId !== undefined && positionRank !== undefined) {
        items.push({
          playlistId,
          trackId,
          positionRank,
          addedAt: now,
        });
      }
    }

    await this.library.addPlaylistItems(items);
    return items.length;
  }
}
