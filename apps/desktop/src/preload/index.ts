import type { MediaFilterMode, PlayMode } from '@yg-music/shared';
import { contextBridge, ipcRenderer } from 'electron';
import {
  type DesktopAppSnapshot,
  type ImportMediaResultDto,
  IPC_CHANNELS,
  type VideoFramePacket,
  type WebMediaCommand,
  type WebMediaRendererEvent,
  type YgMusicBridgeApi,
} from '../shared/ipc-contract.ts';

/**
 * 最小权限 Preload 受控桥接层（运行在 sandbox: true, contextIsolation: true 下）：
 * - 严禁暴露裸 ipcRenderer、fs、path 或 Node/Electron 原生对象；
 * - 仅通过显式白名单方法映射已定义的 IPC 通道。
 */
const bridgeApi: YgMusicBridgeApi = {
  getBootstrapState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_BOOTSTRAP_STATE) as Promise<DesktopAppSnapshot>,

  selectPlaylist: (playlistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.LIST_PLAYLIST_TRACKS,
      playlistId,
    ) as Promise<DesktopAppSnapshot>,

  createPlaylist: (name: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_PLAYLIST, name) as Promise<DesktopAppSnapshot>,

  importFilesDialog: (targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_FILES_DIALOG,
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  importFolderDialog: (targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_FOLDER_DIALOG,
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  importPaths: (paths: readonly string[], targetPlaylistId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.IMPORT_PATHS,
      [...paths],
      targetPlaylistId,
    ) as Promise<ImportMediaResultDto>,

  playTrackFromList: (playlistId: string, trackId: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.PLAY_TRACK_FROM_LIST,
      playlistId,
      trackId,
    ) as Promise<DesktopAppSnapshot>,

  playAll: (playlistId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PLAY_ALL, playlistId) as Promise<DesktopAppSnapshot>,

  togglePlayPause: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_PLAY_PAUSE) as Promise<DesktopAppSnapshot>,

  playNext: () => ipcRenderer.invoke(IPC_CHANNELS.PLAY_NEXT) as Promise<DesktopAppSnapshot>,

  playPrevious: () => ipcRenderer.invoke(IPC_CHANNELS.PLAY_PREVIOUS) as Promise<DesktopAppSnapshot>,

  stopPlayback: () => ipcRenderer.invoke(IPC_CHANNELS.STOP_PLAYBACK) as Promise<DesktopAppSnapshot>,

  beginSeekPreview: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_START, positionMs) as Promise<void>,

  updateSeekPreview: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_MOVE, positionMs) as Promise<void>,

  commitSeekPreview: () => ipcRenderer.invoke(IPC_CHANNELS.SEEK_PREVIEW_COMMIT) as Promise<void>,

  seekTo: (positionMs: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEEK_TO, positionMs) as Promise<void>,

  setVolume: (volume: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_VOLUME, volume) as Promise<void>,

  toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_MUTE) as Promise<void>,

  cyclePlayMode: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CYCLE_PLAY_MODE) as Promise<DesktopAppSnapshot>,

  setPlayMode: (mode: PlayMode) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_PLAY_MODE, mode) as Promise<DesktopAppSnapshot>,

  setMediaFilter: (filter: MediaFilterMode) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_MEDIA_FILTER, filter) as Promise<DesktopAppSnapshot>,

  listAudioDevices: () => ipcRenderer.invoke(IPC_CHANNELS.LIST_AUDIO_DEVICES),

  setAudioDevice: (deviceId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_AUDIO_DEVICE, deviceId) as Promise<DesktopAppSnapshot>,

  setVideoViewport: (width: number, height: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_VIDEO_VIEWPORT, width, height) as Promise<void>,

  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE) as Promise<void>,

  toggleMaximizeWindow: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE) as Promise<void>,

  closeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE) as Promise<void>,

  onStateUpdated: (listener: (snapshot: DesktopAppSnapshot) => void) => {
    const handler = (_event: unknown, snapshot: DesktopAppSnapshot): void => {
      listener(snapshot);
    };
    ipcRenderer.on(IPC_CHANNELS.STATE_UPDATED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.STATE_UPDATED, handler);
    };
  },

  onVideoFrame: (listener: (frame: VideoFramePacket) => void) => {
    const handler = (_event: unknown, frame: VideoFramePacket): void => {
      listener(frame);
    };
    ipcRenderer.on(IPC_CHANNELS.VIDEO_FRAME, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.VIDEO_FRAME, handler);
    };
  },

  onWebMediaCommand: (listener: (command: WebMediaCommand) => void) => {
    const handler = (_event: unknown, command: WebMediaCommand): void => {
      listener(command);
    };
    ipcRenderer.on(IPC_CHANNELS.WEB_MEDIA_COMMAND, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WEB_MEDIA_COMMAND, handler);
    };
  },

  sendWebMediaEvent: (event: WebMediaRendererEvent) => {
    ipcRenderer.send(IPC_CHANNELS.WEB_MEDIA_EVENT, event);
  },
};

contextBridge.exposeInMainWorld('ygMusic', bridgeApi);
