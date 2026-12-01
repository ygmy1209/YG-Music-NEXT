import type { DesktopHostPort, SystemMediaMetadata } from '@yg-music/core';
import { WINDOW_SIZE_PRESETS, type WindowSizePreset } from '@yg-music/shared';
import { app, type BrowserWindow, Menu, type ThumbarButton, Tray } from 'electron';
import type { MediaSessionAction, MediaSessionUpdateDto } from '../../shared/ipc-contract.ts';
import { createThumbarIcons, createTrayIcon, type ThumbarIconSet } from '../utils/app-icons.ts';
import { enumerateSystemFonts } from '../utils/system-fonts.ts';
import { buildTrayTooltip, buildTrayTrackLabel } from '../utils/window-lifecycle-rules.ts';

export interface ElectronDesktopHostAdapterOptions {
  readonly getWindow: () => BrowserWindow | null;
  readonly isSmokeTest?: boolean;
  readonly onBeforeQuitRequested?: () => void;
  readonly onMediaAction?: (action: MediaSessionAction) => void;
  readonly onMediaSessionUpdate?: (update: MediaSessionUpdateDto) => void;
}

/**
 * Electron 桌面宿主能力适配器（单一收口）：
 * - 窗口 7 档预设居中、全屏→最大化平滑衔接、隐藏至托盘与彻底退出
 * - 跨平台系统托盘动态菜单（当前曲目/播控/显隐/退出）
 * - Windows 任务栏进度条（含暂停态高亮）与缩略图播控按钮（setThumbarButtons）
 * - 三端系统媒体中心联动（Windows SMTC / macOS Now Playing / Linux MPRIS2）
 * - 跨平台本机系统字体枚举与缓存
 */
export class ElectronDesktopHostAdapter implements DesktopHostPort {
  private readonly getWindow: () => BrowserWindow | null;
  private readonly isSmokeTest: boolean;
  private readonly onBeforeQuitRequested: (() => void) | undefined;
  private readonly onMediaAction: ((action: MediaSessionAction) => void) | undefined;
  private readonly onMediaSessionUpdate: ((update: MediaSessionUpdateDto) => void) | undefined;

  private tray: Tray | null = null;
  private thumbarIcons: ThumbarIconSet | null = null;
  private lastMediaMetadata: SystemMediaMetadata | null = null;
  private lastTaskbarProgress: number | null = null;
  private cachedSystemFonts: readonly string[] | null = null;

  public constructor(options: ElectronDesktopHostAdapterOptions) {
    this.getWindow = options.getWindow;
    this.isSmokeTest = options.isSmokeTest === true;
    this.onBeforeQuitRequested = options.onBeforeQuitRequested;
    this.onMediaAction = options.onMediaAction;
    this.onMediaSessionUpdate = options.onMediaSessionUpdate;
  }

  public initializeTray(): void {
    if (this.isSmokeTest || this.tray !== null) {
      return;
    }
    try {
      const icon = createTrayIcon();
      const tray = new Tray(icon);
      tray.setToolTip(buildTrayTooltip(this.lastMediaMetadata));
      tray.on('click', () => {
        if (process.platform !== 'darwin') {
          this.showAndFocusWindow();
        }
      });
      tray.on('double-click', () => {
        this.showAndFocusWindow();
      });
      this.tray = tray;
      this.refreshTrayMenu();
    } catch {
      // 无系统托盘守护进程的极简 Linux 桌面环境下静默降级，不阻塞启动
      this.tray = null;
    }
  }

  public hasTray(): boolean {
    return this.tray !== null && !this.tray.isDestroyed();
  }

  public destroyTray(): void {
    if (this.tray !== null && !this.tray.isDestroyed()) {
      this.tray.destroy();
    }
    this.tray = null;
  }

  public showAndFocusWindow(): void {
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    win.focus();
    this.refreshTrayMenu();
    this.syncWindowsThumbar();
  }

  public syncWindowAttached(): void {
    this.refreshTrayMenu();
    this.syncWindowsThumbar();
  }

  public async minimizeWindow(): Promise<void> {
    const win = this.getWindow();
    if (win !== null && !win.isDestroyed()) {
      win.minimize();
    }
  }

  public async toggleMaximizeFromAnyState(): Promise<void> {
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    if (win.isFullScreen()) {
      // 平滑处理全屏 → 最大化衔接：等待系统离开全屏后再执行最大化，避免被窗口管理器忽略
      let maximized = false;
      const applyMaximize = () => {
        if (maximized || win.isDestroyed()) {
          return;
        }
        maximized = true;
        if (!win.isMaximized()) {
          win.maximize();
        }
      };
      win.once('leave-full-screen', applyMaximize);
      win.setFullScreen(false);
      setTimeout(() => {
        if (!maximized && !win.isDestroyed() && !win.isFullScreen()) {
          applyMaximize();
        }
      }, 220);
      return;
    }
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  }

  public async setFullscreen(enabled: boolean): Promise<void> {
    const win = this.getWindow();
    if (win !== null && !win.isDestroyed()) {
      win.setFullScreen(enabled);
    }
  }

  public async applyWindowPreset(preset: WindowSizePreset): Promise<void> {
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    const spec = WINDOW_SIZE_PRESETS[preset];
    const applySizeAndCenter = () => {
      if (win.isDestroyed()) {
        return;
      }
      if (win.isMaximized()) {
        win.unmaximize();
      }
      win.setSize(spec.width, spec.height, true);
      win.center();
    };

    if (win.isFullScreen()) {
      let applied = false;
      const onLeftFullscreen = () => {
        if (applied) {
          return;
        }
        applied = true;
        applySizeAndCenter();
      };
      win.once('leave-full-screen', onLeftFullscreen);
      win.setFullScreen(false);
      setTimeout(() => {
        if (!applied && !win.isDestroyed() && !win.isFullScreen()) {
          onLeftFullscreen();
        }
      }, 220);
      return;
    }

    applySizeAndCenter();
  }

  public async hideToTray(): Promise<void> {
    const win = this.getWindow();
    if (win !== null && !win.isDestroyed()) {
      win.hide();
    }
    this.refreshTrayMenu();
  }

  public async quitApp(): Promise<void> {
    this.onBeforeQuitRequested?.();
    this.destroyTray();
    app.quit();
  }

  public async setTaskbarProgress(progress: number | null): Promise<void> {
    this.lastTaskbarProgress = progress;
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    if (progress === null) {
      win.setProgressBar(-1);
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    const mode = this.lastMediaMetadata?.status === 'paused' ? 'paused' : 'normal';
    win.setProgressBar(clamped, { mode });
  }

  public async listSystemFonts(): Promise<readonly string[]> {
    if (this.cachedSystemFonts !== null) {
      return this.cachedSystemFonts;
    }
    try {
      this.cachedSystemFonts = await enumerateSystemFonts();
    } catch {
      this.cachedSystemFonts = [];
    }
    return this.cachedSystemFonts;
  }

  public async syncSystemMediaControls(metadata: SystemMediaMetadata): Promise<void> {
    this.lastMediaMetadata = metadata;
    this.refreshTrayMenu();
    this.syncWindowsThumbar();

    if (this.lastTaskbarProgress !== null) {
      await this.setTaskbarProgress(this.lastTaskbarProgress);
    }

    const active = metadata.status !== 'stopped' && metadata.title.trim().length > 0;
    this.onMediaSessionUpdate?.({
      enabled: active,
      title: metadata.title,
      artist: metadata.artist,
      album: metadata.album,
      artworkUrl:
        metadata.artworkPath !== null && metadata.artworkPath.length > 0
          ? `yg-artwork://cover/${metadata.artworkPath}`
          : null,
      durationMs: metadata.durationMs,
      positionMs: metadata.positionMs,
      status: metadata.status,
    });
  }

  public clearSystemMediaControls(): void {
    this.onMediaSessionUpdate?.({
      enabled: false,
      title: '',
      artist: '',
      album: '',
      artworkUrl: null,
      durationMs: 0,
      positionMs: 0,
      status: 'stopped',
    });
  }

  private refreshTrayMenu(): void {
    if (this.tray === null || this.tray.isDestroyed()) {
      return;
    }
    const win = this.getWindow();
    const isVisible = win !== null && !win.isDestroyed() && win.isVisible();
    const isPlaying = this.lastMediaMetadata?.status === 'playing';
    const hasTrack =
      this.lastMediaMetadata !== null &&
      this.lastMediaMetadata.title.trim().length > 0 &&
      this.lastMediaMetadata.status !== 'stopped';

    this.tray.setToolTip(buildTrayTooltip(this.lastMediaMetadata));

    const menu = Menu.buildFromTemplate([
      {
        label: buildTrayTrackLabel(this.lastMediaMetadata),
        enabled: false,
      },
      { type: 'separator' },
      {
        label: isPlaying ? '暂停播放' : hasTrack ? '继续播放' : '开始播放',
        click: () => {
          this.onMediaAction?.({ type: 'toggle-play-pause' });
        },
      },
      {
        label: '上一首',
        click: () => {
          this.onMediaAction?.({ type: 'previous' });
        },
      },
      {
        label: '下一首',
        click: () => {
          this.onMediaAction?.({ type: 'next' });
        },
      },
      { type: 'separator' },
      {
        label: isVisible ? '最小化到托盘' : '显示主窗口',
        click: () => {
          if (isVisible) {
            void this.hideToTray();
          } else {
            this.showAndFocusWindow();
          }
        },
      },
      {
        label: '彻底退出摇光音乐',
        click: () => {
          void this.quitApp();
        },
      },
    ]);

    this.tray.setContextMenu(menu);
  }

  private syncWindowsThumbar(): void {
    if (process.platform !== 'win32' || this.isSmokeTest) {
      return;
    }
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    if (this.thumbarIcons === null) {
      this.thumbarIcons = createThumbarIcons();
    }
    const isPlaying = this.lastMediaMetadata?.status === 'playing';
    const buttons: ThumbarButton[] = [
      {
        tooltip: '上一首',
        icon: this.thumbarIcons.previous,
        click: () => {
          this.onMediaAction?.({ type: 'previous' });
        },
      },
      {
        tooltip: isPlaying ? '暂停' : '播放',
        icon: isPlaying ? this.thumbarIcons.pause : this.thumbarIcons.play,
        click: () => {
          this.onMediaAction?.({ type: 'toggle-play-pause' });
        },
      },
      {
        tooltip: '下一首',
        icon: this.thumbarIcons.next,
        click: () => {
          this.onMediaAction?.({ type: 'next' });
        },
      },
    ];
    try {
      win.setThumbarButtons(buttons);
    } catch {
      // 窗口未完全就绪或非 Windows 宿主时忽略
    }
  }
}
