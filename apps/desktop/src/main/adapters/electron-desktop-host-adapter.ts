import type { DesktopHostPort, SystemMediaMetadata } from '@yg-music/core';
import { WINDOW_SIZE_PRESETS, type WindowSizePreset } from '@yg-music/shared';
import { app, type BrowserWindow } from 'electron';

/**
 * Electron 桌面宿主能力适配器（Milestone 4 基础窗口与任务栏进度实现，
 * Milestone 6 将继续补全托盘菜单、系统字体枚举与 SMTC/Now Playing/MPRIS2 集成）。
 */
export class ElectronDesktopHostAdapter implements DesktopHostPort {
  private readonly getWindow: () => BrowserWindow | null;

  public constructor(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow;
  }

  public async minimizeWindow(): Promise<void> {
    this.getWindow()?.minimize();
  }

  public async toggleMaximizeFromAnyState(): Promise<void> {
    const win = this.getWindow();
    if (win === null) {
      return;
    }
    if (win.isFullScreen()) {
      win.setFullScreen(false);
      win.maximize();
      return;
    }
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  }

  public async setFullscreen(enabled: boolean): Promise<void> {
    this.getWindow()?.setFullScreen(enabled);
  }

  public async applyWindowPreset(preset: WindowSizePreset): Promise<void> {
    const win = this.getWindow();
    if (win === null) {
      return;
    }
    const spec = WINDOW_SIZE_PRESETS[preset];
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    }
    if (win.isMaximized()) {
      win.unmaximize();
    }
    win.setSize(spec.width, spec.height, true);
    win.center();
  }

  public async hideToTray(): Promise<void> {
    this.getWindow()?.hide();
  }

  public async quitApp(): Promise<void> {
    app.quit();
  }

  public async setTaskbarProgress(progress: number | null): Promise<void> {
    const win = this.getWindow();
    if (win === null || win.isDestroyed()) {
      return;
    }
    if (progress === null) {
      win.setProgressBar(-1);
    } else {
      win.setProgressBar(Math.max(0, Math.min(1, progress)));
    }
  }

  public async listSystemFonts(): Promise<readonly string[]> {
    return ['default'];
  }

  public async syncSystemMediaControls(_metadata: SystemMediaMetadata): Promise<void> {
    // Milestone 6 将接入 Windows SMTC / macOS Now Playing / Linux MPRIS2
  }
}
