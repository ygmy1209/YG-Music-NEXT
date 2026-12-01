import type { WindowSizePreset } from '@yg-music/shared';
import type { DesktopHostPort, SystemMediaMetadata } from '../../ports/index.ts';

export class FakeDesktopHost implements DesktopHostPort {
  public taskbarProgressHistory: (number | null)[] = [];
  public lastMediaMetadata: SystemMediaMetadata | null = null;
  public appliedWindowPresets: WindowSizePreset[] = [];
  public minimizedCount = 0;
  public quitCount = 0;
  public hiddenToTrayCount = 0;

  public async minimizeWindow(): Promise<void> {
    this.minimizedCount += 1;
  }

  public async toggleMaximizeFromAnyState(): Promise<void> {}

  public async setFullscreen(_enabled: boolean): Promise<void> {}

  public async applyWindowPreset(preset: WindowSizePreset): Promise<void> {
    this.appliedWindowPresets.push(preset);
  }

  public async hideToTray(): Promise<void> {
    this.hiddenToTrayCount += 1;
  }

  public async quitApp(): Promise<void> {
    this.quitCount += 1;
  }

  public async setTaskbarProgress(progress: number | null): Promise<void> {
    this.taskbarProgressHistory.push(progress);
  }

  public async listSystemFonts(): Promise<readonly string[]> {
    return ['Microsoft YaHei', 'Noto Sans CJK SC', 'Segoe UI'];
  }

  public async syncSystemMediaControls(metadata: SystemMediaMetadata): Promise<void> {
    this.lastMediaMetadata = metadata;
  }
}
