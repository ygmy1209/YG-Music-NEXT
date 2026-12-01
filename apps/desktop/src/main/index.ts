import { createReadStream, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { KeyboardInputEvent } from '@yg-music/core';
import type {
  MediaFilterMode,
  PlaybackSource,
  PlayMode,
  ShortcutAction,
  TrackEditableMetadata,
} from '@yg-music/shared';
import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron';
import {
  type AppSettingsPatch,
  IPC_CHANNELS,
  type LibrarySection,
  type MediaSessionAction,
  type WebMediaRendererEvent,
} from '../shared/ipc-contract.ts';
import { ElectronDesktopHostAdapter } from './adapters/electron-desktop-host-adapter.ts';
import { DesktopAppRuntime } from './runtime/desktop-app-runtime.ts';
import { createAppWindowIcon } from './utils/app-icons.ts';
import {
  resolveInitialWindowBounds,
  shouldHideToTrayOnClose,
} from './utils/window-lifecycle-rules.ts';

const MAIN_MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const IS_SMOKE_TEST = process.env.YG_SMOKE_TEST === '1';

if (process.platform === 'win32') {
  // 显式注册 Windows AppUserModelId，保证 SMTC 媒体卡片与任务栏缩略图按钮稳定生效
  app.setAppUserModelId('com.ygmusic.next');
}

// Linux 下自动检测 Wayland / X11
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}

// 允许 MediaSession 静音保活锚点在 libmpv 独立播音或启动恢复时无需手势即激活 SMTC/NowPlaying/MPRIS2
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 强制本地回环地址绕过系统代理，避免 dev 模式 http://127.0.0.1:5173 触发 ERR_CONNECTION_REFUSED
app.commandLine.appendSwitch('proxy-bypass-list', '<local>;localhost;127.0.0.1;[::1]');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'yg-artwork',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
  {
    scheme: 'yg-media',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let runtime: DesktopAppRuntime | null = null;
let hostAdapter: ElectronDesktopHostAdapter | null = null;
let isQuitting = false;

const MEDIA_MIME_MAP: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
};

function guessMediaMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MEDIA_MIME_MAP[ext] ?? 'application/octet-stream';
}

function createRangeResponse(filePath: string, rangeHeader: string | null): Response {
  const stats = statSync(filePath);
  const totalSize = stats.size;
  const contentType = guessMediaMime(filePath);

  if (rangeHeader === null || !rangeHeader.startsWith('bytes=')) {
    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(totalSize),
        'Accept-Ranges': 'bytes',
      },
    });
  }

  const [startRaw, endRaw] = rangeHeader.replace('bytes=', '').split('-');
  const start = startRaw !== undefined && startRaw.length > 0 ? Number(startRaw) : 0;
  const end =
    endRaw !== undefined && endRaw.length > 0
      ? Math.min(Number(endRaw), totalSize - 1)
      : totalSize - 1;

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    start >= totalSize
  ) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${totalSize}` },
    });
  }

  const chunkLength = end - start + 1;
  const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream;
  return new Response(stream, {
    status: 206,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(chunkLength),
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

function registerProtocols(activeRuntime: DesktopAppRuntime): void {
  protocol.handle('yg-artwork', async (request) => {
    const url = new URL(request.url);
    const hash = url.pathname.replace(/^\/+/, '');
    const resolved = await activeRuntime.resolveArtworkPath(hash);
    if (resolved === null) {
      return new Response('Artwork not found', { status: 404 });
    }
    const bytes = await readFile(resolved.filePath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': resolved.mimeType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });

  protocol.handle('yg-media', async (request) => {
    const url = new URL(request.url);
    const encodedId = url.pathname.replace(/^\/+/, '');
    const trackId = decodeURIComponent(encodedId);
    const filePath = await activeRuntime.resolveTrackFilePath(trackId);
    if (filePath === null) {
      return new Response('Track not found', { status: 404 });
    }
    return createRangeResponse(filePath, request.headers.get('range'));
  });
}

function registerIpcHandlers(
  activeRuntime: DesktopAppRuntime,
  desktopHost: ElectronDesktopHostAdapter,
): void {
  ipcMain.handle(IPC_CHANNELS.GET_BOOTSTRAP_STATE, async () => activeRuntime.getSnapshot());
  ipcMain.handle(IPC_CHANNELS.SET_LIBRARY_SECTION, async (_evt, section: LibrarySection) =>
    activeRuntime.setLibrarySection(section),
  );
  ipcMain.handle(IPC_CHANNELS.LIST_PLAYLIST_TRACKS, async (_evt, playlistId: string) =>
    activeRuntime.selectPlaylist(playlistId),
  );
  ipcMain.handle(IPC_CHANNELS.SELECT_ALBUM, async (_evt, albumName: string) =>
    activeRuntime.selectAlbum(albumName),
  );
  ipcMain.handle(IPC_CHANNELS.BACK_TO_ALBUM_LIST, async () => activeRuntime.backToAlbumList());
  ipcMain.handle(IPC_CHANNELS.SELECT_ARTIST, async (_evt, artistName: string) =>
    activeRuntime.selectArtist(artistName),
  );
  ipcMain.handle(IPC_CHANNELS.BACK_TO_ARTIST_LIST, async () => activeRuntime.backToArtistList());

  ipcMain.handle(IPC_CHANNELS.CREATE_PLAYLIST, async (_evt, name: string) =>
    activeRuntime.createPlaylist(name),
  );
  ipcMain.handle(
    IPC_CHANNELS.REQUEST_CREATE_PLAYLIST,
    async (_evt, name: string, options?: { readonly switchToCreated?: boolean }) =>
      activeRuntime.requestCreatePlaylist(name, options),
  );
  ipcMain.handle(
    IPC_CHANNELS.REQUEST_RENAME_PLAYLIST,
    async (_evt, playlistId: string, name: string) =>
      activeRuntime.requestRenamePlaylist(playlistId, name),
  );
  ipcMain.handle(IPC_CHANNELS.CONFIRM_DUPLICATE_PLAYLIST, async () =>
    activeRuntime.confirmDuplicatePlaylistAction(),
  );
  ipcMain.handle(IPC_CHANNELS.CANCEL_DUPLICATE_PLAYLIST, async () =>
    activeRuntime.cancelDuplicatePlaylistAction(),
  );
  ipcMain.handle(IPC_CHANNELS.DELETE_PLAYLIST, async (_evt, playlistId: string) =>
    activeRuntime.deletePlaylist(playlistId),
  );
  ipcMain.handle(
    IPC_CHANNELS.ADD_TRACKS_TO_PLAYLIST,
    async (_evt, targetPlaylistId: string, trackIds: readonly string[]) =>
      activeRuntime.addTracksToPlaylist(targetPlaylistId, trackIds),
  );
  ipcMain.handle(
    IPC_CHANNELS.REMOVE_TRACKS_FROM_PLAYLIST,
    async (_evt, playlistId: string, trackIds: readonly string[]) =>
      activeRuntime.removeTracksFromPlaylist(playlistId, trackIds),
  );

  ipcMain.handle(IPC_CHANNELS.GET_TRACK_DETAIL, async (_evt, trackId: string) =>
    activeRuntime.getTrackDetail(trackId),
  );
  ipcMain.handle(
    IPC_CHANNELS.SAVE_TRACK_METADATA,
    async (_evt, trackId: string, metadata: TrackEditableMetadata) =>
      activeRuntime.saveTrackMetadata(trackId, metadata),
  );
  ipcMain.handle(IPC_CHANNELS.REVEAL_TRACK_IN_FOLDER, async (_evt, trackId: string) =>
    activeRuntime.revealTrackInFolder(trackId),
  );
  ipcMain.handle(IPC_CHANNELS.IMPORT_FILES_DIALOG, async (_evt, targetPlaylistId: string) => {
    if (mainWindow === null) {
      return { addedCount: 0, skippedCount: 0, snapshot: await activeRuntime.getSnapshot() };
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地音频或视频文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '音视频与分轨文件',
          extensions: [
            'flac',
            'mp3',
            'm4a',
            'wav',
            'ape',
            'ogg',
            'opus',
            'aac',
            'wma',
            'alac',
            'aiff',
            'dsf',
            'dff',
            'cue',
            'mp4',
            'mkv',
            'webm',
            'mov',
            'avi',
            'ts',
            'm2ts',
          ],
        },
        { name: '全部文件', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { addedCount: 0, skippedCount: 0, snapshot: await activeRuntime.getSnapshot() };
    }
    return activeRuntime.importPaths(picked.filePaths, targetPlaylistId);
  });

  ipcMain.handle(IPC_CHANNELS.IMPORT_FOLDER_DIALOG, async (_evt, targetPlaylistId: string) => {
    if (mainWindow === null) {
      return { addedCount: 0, skippedCount: 0, snapshot: await activeRuntime.getSnapshot() };
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地音乐/视频目录',
      properties: ['openDirectory', 'multiSelections'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { addedCount: 0, skippedCount: 0, snapshot: await activeRuntime.getSnapshot() };
    }
    return activeRuntime.importPaths(picked.filePaths, targetPlaylistId);
  });

  ipcMain.handle(
    IPC_CHANNELS.IMPORT_PATHS,
    async (_evt, paths: readonly string[], targetPlaylistId: string) =>
      activeRuntime.importPaths(paths, targetPlaylistId),
  );

  ipcMain.handle(
    IPC_CHANNELS.PLAY_TRACK_FROM_LIST,
    async (_evt, playlistId: string, trackId: string) =>
      activeRuntime.playTrackFromList(playlistId, trackId),
  );
  ipcMain.handle(IPC_CHANNELS.PLAY_ALL, async (_evt, playlistId: string) =>
    activeRuntime.playAll(playlistId),
  );
  ipcMain.handle(
    IPC_CHANNELS.PLAY_TRACK_FROM_SOURCE,
    async (_evt, source: PlaybackSource, trackId: string, orderedTrackIds?: readonly string[]) =>
      activeRuntime.playTrackFromSource(source, trackId, orderedTrackIds),
  );
  ipcMain.handle(
    IPC_CHANNELS.PLAY_ALL_FROM_SOURCE,
    async (_evt, source: PlaybackSource, orderedTrackIds?: readonly string[]) =>
      activeRuntime.playAllFromSource(source, orderedTrackIds),
  );
  ipcMain.handle(IPC_CHANNELS.SELECT_TRACK_IN_QUEUE, async (_evt, trackId: string) =>
    activeRuntime.selectTrackInQueue(trackId),
  );
  ipcMain.handle(IPC_CHANNELS.TOGGLE_PLAY_PAUSE, async () => activeRuntime.togglePlayPause());
  ipcMain.handle(IPC_CHANNELS.PLAY_NEXT, async () => activeRuntime.playNext());
  ipcMain.handle(IPC_CHANNELS.PLAY_PREVIOUS, async () => activeRuntime.playPrevious());
  ipcMain.handle(IPC_CHANNELS.STOP_PLAYBACK, async () => activeRuntime.stopPlayback());
  ipcMain.handle(IPC_CHANNELS.SEEK_PREVIEW_START, async (_evt, positionMs: number) => {
    activeRuntime.beginSeekPreview(positionMs);
  });
  ipcMain.handle(IPC_CHANNELS.SEEK_PREVIEW_MOVE, async (_evt, positionMs: number) => {
    activeRuntime.updateSeekPreview(positionMs);
  });
  ipcMain.handle(IPC_CHANNELS.SEEK_PREVIEW_COMMIT, async () => activeRuntime.commitSeekPreview());
  ipcMain.handle(IPC_CHANNELS.SEEK_TO, async (_evt, positionMs: number) =>
    activeRuntime.seekTo(positionMs),
  );
  ipcMain.handle(IPC_CHANNELS.SEEK_BY_DELTA, async (_evt, deltaMs: number) =>
    activeRuntime.seekByDelta(deltaMs),
  );
  ipcMain.handle(IPC_CHANNELS.SET_VOLUME, async (_evt, volume: number) =>
    activeRuntime.setVolume(volume),
  );
  ipcMain.handle(IPC_CHANNELS.ADJUST_VOLUME_BY, async (_evt, delta: number) =>
    activeRuntime.adjustVolumeBy(delta),
  );
  ipcMain.handle(IPC_CHANNELS.TOGGLE_MUTE, async () => activeRuntime.toggleMute());
  ipcMain.handle(IPC_CHANNELS.CYCLE_PLAY_MODE, async () => activeRuntime.cyclePlayMode());
  ipcMain.handle(IPC_CHANNELS.SET_PLAY_MODE, async (_evt, mode: PlayMode) =>
    activeRuntime.setPlayMode(mode),
  );
  ipcMain.handle(IPC_CHANNELS.SET_MEDIA_FILTER, async (_evt, filter: MediaFilterMode) =>
    activeRuntime.setMediaFilter(filter),
  );
  ipcMain.handle(IPC_CHANNELS.LIST_AUDIO_DEVICES, async () => activeRuntime.listAudioDevices());
  ipcMain.handle(IPC_CHANNELS.SET_AUDIO_DEVICE, async (_evt, deviceId: string) =>
    activeRuntime.setAudioDevice(deviceId),
  );
  ipcMain.handle(IPC_CHANNELS.SELECT_AUDIO_TRACK, async (_evt, streamId: number) =>
    activeRuntime.selectAudioTrack(streamId),
  );
  ipcMain.handle(IPC_CHANNELS.SELECT_SUBTITLE_TRACK, async (_evt, streamId: number | null) =>
    activeRuntime.selectSubtitleTrack(streamId),
  );
  ipcMain.handle(IPC_CHANNELS.SET_VIDEO_VIEWPORT, async (_evt, width: number, height: number) => {
    activeRuntime.setVideoViewport(width, height);
  });

  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, async (_evt, patch: AppSettingsPatch) =>
    activeRuntime.updateSettings(patch),
  );
  ipcMain.handle(IPC_CHANNELS.SELECT_THEME, async (_evt, themeId: string) =>
    activeRuntime.selectTheme(themeId),
  );
  ipcMain.handle(IPC_CHANNELS.IMPORT_THEME_JSON, async (_evt, rawJson: string) =>
    activeRuntime.importThemeJson(rawJson),
  );
  ipcMain.handle(IPC_CHANNELS.IMPORT_THEME_DIALOG, async () => {
    if (mainWindow === null) {
      return {
        ok: false,
        canceled: true,
        theme: null,
        error: null,
        snapshot: await activeRuntime.getSnapshot(),
      };
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入自定义 JSON 主题配置',
      properties: ['openFile'],
      filters: [{ name: '摇光主题配置 (*.json)', extensions: ['json'] }],
    });
    const filePath = picked.filePaths[0];
    if (picked.canceled || filePath === undefined) {
      return {
        ok: false,
        canceled: true,
        theme: null,
        error: null,
        snapshot: await activeRuntime.getSnapshot(),
      };
    }
    try {
      const rawJson = await readFile(filePath, 'utf8');
      return activeRuntime.importThemeJson(rawJson);
    } catch (error) {
      return {
        ok: false,
        canceled: false,
        theme: null,
        error: `无法读取主题文件：${error instanceof Error ? error.message : String(error)}`,
        snapshot: await activeRuntime.getSnapshot(),
      };
    }
  });
  ipcMain.handle(IPC_CHANNELS.EXPORT_THEME_DIALOG, async (_evt, themeId: string) => {
    if (mainWindow === null) {
      return { ok: false, canceled: true, filePath: null, error: null };
    }
    const serialized = activeRuntime.serializeThemeForExport(themeId);
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: '导出主题 JSON 配置文件',
      defaultPath: `${themeId}.yg-theme.json`,
      filters: [{ name: '摇光主题配置 (*.json)', extensions: ['json'] }],
    });
    if (saved.canceled || saved.filePath === undefined || saved.filePath.length === 0) {
      return { ok: false, canceled: true, filePath: null, error: null };
    }
    try {
      await writeFile(saved.filePath, serialized, 'utf8');
      return { ok: true, canceled: false, filePath: saved.filePath, error: null };
    } catch (error) {
      return {
        ok: false,
        canceled: false,
        filePath: null,
        error: `导出主题失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });
  ipcMain.handle(IPC_CHANNELS.DELETE_CUSTOM_THEME, async (_evt, themeId: string) =>
    activeRuntime.deleteCustomTheme(themeId),
  );

  ipcMain.handle(IPC_CHANNELS.SET_SHORTCUTS_ENABLED, async (_evt, enabled: boolean) =>
    activeRuntime.setShortcutsEnabled(enabled),
  );
  ipcMain.handle(IPC_CHANNELS.START_SHORTCUT_RECORDING, async (_evt, action: ShortcutAction) =>
    activeRuntime.startShortcutRecording(action),
  );
  ipcMain.handle(IPC_CHANNELS.CANCEL_SHORTCUT_RECORDING, async () =>
    activeRuntime.cancelShortcutRecording(),
  );
  ipcMain.handle(IPC_CHANNELS.RECORD_SHORTCUT_KEY, async (_evt, event: KeyboardInputEvent) =>
    activeRuntime.recordShortcutKey(event),
  );
  ipcMain.handle(IPC_CHANNELS.CLEAR_SHORTCUT_BINDING, async (_evt, action: ShortcutAction) =>
    activeRuntime.clearShortcutBinding(action),
  );
  ipcMain.handle(IPC_CHANNELS.RESET_SHORTCUTS, async () =>
    activeRuntime.resetShortcutsToDefaults(),
  );

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, async () => desktopHost.minimizeWindow());
  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, async () =>
    desktopHost.toggleMaximizeFromAnyState(),
  );
  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_FULLSCREEN, async () =>
    activeRuntime.toggleFullscreen(),
  );
  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, async () => {
    mainWindow?.close();
  });
  ipcMain.handle(IPC_CHANNELS.APP_QUIT, async () => {
    isQuitting = true;
    await activeRuntime.quitApp();
  });

  ipcMain.handle(IPC_CHANNELS.LIST_SYSTEM_FONTS, async () => activeRuntime.listSystemFonts());
  ipcMain.handle(IPC_CHANNELS.ADD_WATCH_FOLDER_DIALOG, async () => {
    if (mainWindow === null) {
      return {
        ok: false,
        canceled: true,
        addedTrackCount: 0,
        error: null,
        snapshot: await activeRuntime.getSnapshot(),
      };
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '添加后台监控音乐/视频目录',
      properties: ['openDirectory'],
    });
    const folderPath = picked.filePaths[0];
    if (picked.canceled || folderPath === undefined) {
      return {
        ok: false,
        canceled: true,
        addedTrackCount: 0,
        error: null,
        snapshot: await activeRuntime.getSnapshot(),
      };
    }
    return activeRuntime.addWatchFolder(folderPath);
  });
  ipcMain.handle(IPC_CHANNELS.ADD_WATCH_FOLDER, async (_evt, folderPath: string) =>
    activeRuntime.addWatchFolder(folderPath),
  );
  ipcMain.handle(
    IPC_CHANNELS.TOGGLE_WATCH_FOLDER,
    async (_evt, folderId: string, enabled: boolean) =>
      activeRuntime.toggleWatchFolder(folderId, enabled),
  );
  ipcMain.handle(IPC_CHANNELS.REMOVE_WATCH_FOLDER, async (_evt, folderId: string) =>
    activeRuntime.removeWatchFolder(folderId),
  );
  ipcMain.handle(IPC_CHANNELS.RESCAN_WATCH_FOLDERS, async (_evt, folderId?: string) =>
    activeRuntime.rescanWatchFolders(folderId),
  );

  ipcMain.on(IPC_CHANNELS.WEB_MEDIA_EVENT, (_evt, event: WebMediaRendererEvent) => {
    activeRuntime.handleWebMediaEvent(event);
  });

  ipcMain.on(IPC_CHANNELS.MEDIA_SESSION_ACTION, (_evt, action: MediaSessionAction) => {
    void activeRuntime.handleMediaSessionAction(action);
  });
}

function configureContentSecurityPolicy(isDevServer: boolean): void {
  const cspPolicy = isDevServer
    ? "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: yg-artwork:; media-src 'self' yg-media: blob:; connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*;"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: yg-artwork:; media-src 'self' yg-media: blob:; connect-src 'self';";

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [cspPolicy],
      },
    });
  });
}

async function loadDevUrlWithRetry(win: BrowserWindow, url: string): Promise<void> {
  const maxAttempts = 6;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await win.loadURL(url);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  throw lastError;
}

async function createMainWindow(
  activeRuntime: DesktopAppRuntime,
  desktopHost: ElectronDesktopHostAdapter,
): Promise<BrowserWindow> {
  const preset = activeRuntime.configManager.getConfig().general.windowSizePreset;
  const initialBounds = resolveInitialWindowBounds(preset);

  const win = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: 850,
    minHeight: 570,
    center: true,
    icon: createAppWindowIcon(),
    title: '摇光音乐 · YG-Music-NEXT',
    backgroundColor: '#131c22',
    frame: false,
    show: !IS_SMOKE_TEST,
    webPreferences: {
      preload: join(MAIN_MODULE_DIR, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.on('close', (event) => {
    const minimizeToTrayOnClose =
      activeRuntime.configManager.getConfig().general.minimizeToTrayOnClose;
    if (
      shouldHideToTrayOnClose({
        isQuitting,
        minimizeToTrayOnClose,
        hasTray: desktopHost.hasTray(),
      })
    ) {
      event.preventDefault();
      void desktopHost.hideToTray();
    }
  });

  win.on('blur', () => {
    void activeRuntime.handleWindowBlur();
  });

  win.on('show', () => {
    desktopHost.syncWindowAttached();
  });

  win.on('hide', () => {
    desktopHost.syncWindowAttached();
  });

  win.on('enter-full-screen', () => {
    activeRuntime.setFullscreenState(true);
  });

  win.on('leave-full-screen', () => {
    activeRuntime.setFullscreenState(false);
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (devServerUrl !== undefined && devServerUrl.length > 0) {
    await loadDevUrlWithRetry(win, devServerUrl);
  } else {
    await win.loadFile(join(MAIN_MODULE_DIR, '../renderer/index.html'));
  }

  return win;
}

async function bootstrap(): Promise<void> {
  if (!IS_SMOKE_TEST) {
    const acquiredLock = app.requestSingleInstanceLock();
    if (!acquiredLock) {
      app.quit();
      return;
    }
    app.on('second-instance', () => {
      hostAdapter?.showAndFocusWindow();
    });
  }

  const customUserData = process.env.YG_USER_DATA_DIR;
  if (customUserData !== undefined && customUserData.trim().length > 0) {
    app.setPath('userData', customUserData.trim());
  }

  await app.whenReady();

  const desktopHost = new ElectronDesktopHostAdapter({
    getWindow: () => mainWindow,
    isSmokeTest: IS_SMOKE_TEST,
    onBeforeQuitRequested: () => {
      isQuitting = true;
    },
    onMediaAction: (action) => {
      void runtime?.handleMediaSessionAction(action);
    },
    onMediaSessionUpdate: (update) => {
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.MEDIA_SESSION_UPDATE, update);
      }
    },
  });
  hostAdapter = desktopHost;

  const activeRuntime = new DesktopAppRuntime({
    userDataDir: app.getPath('userData'),
    desktopHost,
    revealInFolder: (filePath) => {
      shell.showItemInFolder(filePath);
    },
    forceFallbackEngine: process.env.YG_FORCE_WEBMEDIA_FALLBACK === '1',
    audioNullForTest: IS_SMOKE_TEST,
    onSnapshotChanged: (snapshot) => {
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.STATE_UPDATED, snapshot);
      }
    },
    onVideoFrame: (frame) => {
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.VIDEO_FRAME, frame);
      }
    },
    onWebMediaCommand: (command) => {
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.WEB_MEDIA_COMMAND, command);
      }
    },
  });

  runtime = activeRuntime;
  await activeRuntime.initialize();
  configureContentSecurityPolicy(
    process.env.ELECTRON_RENDERER_URL !== undefined && process.env.ELECTRON_RENDERER_URL.length > 0,
  );
  registerProtocols(activeRuntime);
  registerIpcHandlers(activeRuntime, desktopHost);

  desktopHost.initializeTray();
  mainWindow = await createMainWindow(activeRuntime, desktopHost);
  desktopHost.syncWindowAttached();

  if (process.env.YG_SMOKE_TEST === '1') {
    const runImportAndPlay = process.env.YG_SMOKE_IMPORT_PLAY === '1';
    try {
      const smokeResult = (await mainWindow.webContents.executeJavaScript(`
        (async () => {
          const bridgeReady = typeof window.ygMusic === 'object' && window.ygMusic !== null;
          if (!bridgeReady) return { ok: false, reason: 'window.ygMusic missing' };
          const state = await window.ygMusic.getBootstrapState();
          await new Promise((r) => setTimeout(r, 350));
          const root = document.getElementById('root');
          const textLen = (root?.innerText ?? '').trim().length;
          let importedCount = 0;
          let playedAtmosM4a = false;
          let playedAtmosMp4 = false;
          let playedFlac = false;
          let nextPlayMode = state.playback.playMode;
          let albumCount = 0;
          let artistCount = 0;
          let duplicateIntercepted = false;
          let trackDetailOk = false;
          let themeSwitchOk = false;
          let bitstreamToggleOk = false;
          let shortcutConflictOk = false;
          let watchFolderLifecycleOk = false;
          const systemFontsCount = Array.isArray(state.systemFonts) ? state.systemFonts.length : 0;
          const mediaSessionApiReady = typeof navigator.mediaSession === 'object';
          if (${runImportAndPlay ? 'true' : 'false'} && state.sampleMediaDir) {
            // 验证 Milestone 6 后台监控目录（Rust notify + SQLite watch_folders）增删启停闭环
            const wfAdded = await window.ygMusic.addWatchFolder(state.sampleMediaDir);
            const wfItem = wfAdded.snapshot.watchFolders[0];
            if (wfAdded.ok && wfItem) {
              const wfPaused = await window.ygMusic.toggleWatchFolder(wfItem.id, false);
              const wfRemoved = await window.ygMusic.removeWatchFolder(wfItem.id);
              watchFolderLifecycleOk =
                wfPaused.watchFolders[0]?.enabled === false && wfRemoved.watchFolders.length === 0;
            }

            // 验证 Milestone 5B 纯 JSON 主题切换 + 实验性源码直通开关 + ShortcutManager 录制冲突拦截
            const switchedTheme = await window.ygMusic.selectTheme('porcelain-mist');
            const restoredTheme = await window.ygMusic.selectTheme('cyan-mist');
            themeSwitchOk = switchedTheme.theme.id === 'porcelain-mist' && restoredTheme.theme.id === 'cyan-mist';

            const passthroughOn = await window.ygMusic.updateSettings({
              playback: { audioBitstreamPassthrough: true, eqEnabled: true },
            });
            const passthroughOff = await window.ygMusic.updateSettings({
              playback: { audioBitstreamPassthrough: false, eqEnabled: false },
            });
            bitstreamToggleOk =
              passthroughOn.config.playback.audioBitstreamPassthrough === true &&
              passthroughOff.config.playback.audioBitstreamPassthrough === false;

            await window.ygMusic.startShortcutRecording('minimizeWindow');
            const conflictRec = await window.ygMusic.recordShortcutKey({ key: ' ', code: 'Space' });
            shortcutConflictOk = conflictRec.result.kind === 'recording-conflict';
            await window.ygMusic.resetShortcutsToDefaults();

            const imported = await window.ygMusic.importPaths([state.sampleMediaDir], 'builtin_all');
            importedCount = imported.addedCount;
            albumCount = imported.snapshot.albums.length;
            artistCount = imported.snapshot.artists.length;
            const tracks = imported.snapshot.activeTracks;
            const atmosM4a = tracks.find((t) => t.filePath.toLowerCase().endsWith('.m4a'));
            const atmosMp4 = tracks.find((t) => t.mediaType === 'video' && t.filePath.includes('杜比'));
            const flac = tracks.find((t) => t.filePath.toLowerCase().endsWith('.flac'));

            // 验证 Milestone 5A 歌单新建 + 同名强确认拦截 + 专辑/歌手下钻 + 曲目详情探测
            const plRes = await window.ygMusic.requestCreatePlaylist('冒烟测试歌单', { switchToCreated: false });
            const dupRes = await window.ygMusic.requestCreatePlaylist('冒烟测试歌单', { switchToCreated: false });
            duplicateIntercepted = dupRes.result.status === 'needs-confirmation';
            await window.ygMusic.cancelDuplicatePlaylistAction();
            if (plRes.result.status === 'completed') {
              await window.ygMusic.deletePlaylist(plRes.result.playlist.id);
            }
            if (imported.snapshot.albums[0]) {
              await window.ygMusic.selectAlbum(imported.snapshot.albums[0].name);
              await window.ygMusic.backToAlbumList();
            }
            if (imported.snapshot.artists[0]) {
              await window.ygMusic.selectArtist(imported.snapshot.artists[0].name);
              await window.ygMusic.backToArtistList();
            }
            await window.ygMusic.selectPlaylist('builtin_all');

            if (atmosM4a) {
              const s1 = await window.ygMusic.playTrackFromList('builtin_all', atmosM4a.id);
              await window.ygMusic.seekTo(5000);
              await window.ygMusic.setVolume(72);
              playedAtmosM4a = s1.playback.currentTrack?.id === atmosM4a.id;
            }
            if (flac) {
              const detail = await window.ygMusic.getTrackDetail(flac.id);
              trackDetailOk = detail !== null && detail.editable === true;
              const s2 = await window.ygMusic.playTrackFromList('builtin_all', flac.id);
              playedFlac = s2.playback.currentTrack?.id === flac.id;
            }
            if (atmosMp4) {
              const s3 = await window.ygMusic.playTrackFromList('builtin_all', atmosMp4.id);
              await new Promise((r) => setTimeout(r, 350));
              playedAtmosMp4 = s3.playback.currentTrack?.id === atmosMp4.id;
            }
            const cycled = await window.ygMusic.cyclePlayMode();
            nextPlayMode = cycled.playback.playMode;
            await window.ygMusic.stopPlayback();
          }
          return {
            ok: textLen > 0,
            textLen,
            backend: state.engine.backend,
            apiVersion: state.engine.apiVersion,
            playlistCount: state.playlists.length,
            audioDeviceCount: state.audioDevices.length,
            importedCount,
            albumCount,
            artistCount,
            duplicateIntercepted,
            trackDetailOk,
            themeSwitchOk,
            bitstreamToggleOk,
            shortcutConflictOk,
            watchFolderLifecycleOk,
            systemFontsCount,
            mediaSessionApiReady,
            playedAtmosM4a,
            playedFlac,
            playedAtmosMp4,
            nextPlayMode,
            nodeExposed: typeof window.require !== 'undefined' || typeof window.process !== 'undefined'
          };
        })()
      `)) as Record<string, unknown>;
      console.log(`YG_ELECTRON_SMOKE_RESULT:${JSON.stringify(smokeResult)}`);
      activeRuntime.dispose();
      app.exit(smokeResult.ok === true && smokeResult.nodeExposed === false ? 0 : 1);
    } catch (error) {
      console.error('YG_ELECTRON_SMOKE_ERROR:', error);
      activeRuntime.dispose();
      app.exit(1);
    }
  }

  app.on('activate', () => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      hostAdapter?.showAndFocusWindow();
      return;
    }
    if (BrowserWindow.getAllWindows().length === 0 && runtime !== null && hostAdapter !== null) {
      const currentHost = hostAdapter;
      void createMainWindow(runtime, currentHost).then((win) => {
        mainWindow = win;
        currentHost.syncWindowAttached();
      });
    }
  });
}

app.on('window-all-closed', () => {
  if (!isQuitting && hostAdapter?.hasTray()) {
    return;
  }
  runtime?.dispose();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  hostAdapter?.destroyTray();
  runtime?.dispose();
});

void bootstrap().catch((error) => {
  console.error('[FATAL] Failed to bootstrap YG-Music-NEXT:', error);
  app.exit(1);
});
