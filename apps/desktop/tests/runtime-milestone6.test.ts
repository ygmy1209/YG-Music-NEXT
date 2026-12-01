import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { DesktopHostPort, SystemMediaMetadata } from '@yg-music/core';
import { WINDOW_SIZE_PRESETS, type WindowSizePreset } from '@yg-music/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { DesktopAppRuntime } from '../src/main/runtime/desktop-app-runtime.ts';
import {
  encodePngsToIco,
  encodeRgbaToPng,
  renderAppIconRgba,
  renderThumbarGlyphPng,
} from '../src/main/utils/png-encoder.ts';
import {
  enumerateSystemFonts,
  parseFcListOutput,
  parseWindowsRegFontsOutput,
  sanitizeSystemFonts,
} from '../src/main/utils/system-fonts.ts';
import {
  buildTrayTooltip,
  buildTrayTrackLabel,
  isPathInsideFolder,
  normalizeWatchFolderPath,
  resolveInitialWindowBounds,
  shouldHideToTrayOnClose,
} from '../src/main/utils/window-lifecycle-rules.ts';
import { buildSilentKeepAliveWavBytes } from '../src/renderer/src/utils/media-session-wav.ts';

class RecordingDesktopHost implements DesktopHostPort {
  public readonly mediaControlUpdates: SystemMediaMetadata[] = [];
  public readonly taskbarProgressUpdates: (number | null)[] = [];
  public readonly appliedWindowPresets: WindowSizePreset[] = [];
  public readonly fontsToReturn: readonly string[];

  public constructor(
    fonts: readonly string[] = ['Segoe UI', 'Microsoft YaHei UI', 'JetBrains Mono'],
  ) {
    this.fontsToReturn = fonts;
  }

  public async minimizeWindow(): Promise<void> {}
  public async toggleMaximizeFromAnyState(): Promise<void> {}
  public async setFullscreen(_enabled: boolean): Promise<void> {}
  public async applyWindowPreset(preset: WindowSizePreset): Promise<void> {
    this.appliedWindowPresets.push(preset);
  }
  public async hideToTray(): Promise<void> {}
  public async quitApp(): Promise<void> {}
  public async setTaskbarProgress(progress: number | null): Promise<void> {
    this.taskbarProgressUpdates.push(progress);
  }
  public async listSystemFonts(): Promise<readonly string[]> {
    return this.fontsToReturn;
  }
  public async syncSystemMediaControls(metadata: SystemMediaMetadata): Promise<void> {
    this.mediaControlUpdates.push(metadata);
  }
}

function createTinyValidWavFile(targetPath: string, durationSec = 0.25): void {
  const bytes = buildSilentKeepAliveWavBytes(durationSec, 8000);
  writeFileSync(targetPath, bytes);
}

async function waitForCondition(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 5_000,
  intervalMs = 80,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return true;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = resolve(
    process.cwd(),
    'tmp/test-fixtures',
    `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
  );
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Milestone 6: System Integration, Watch Folders, MediaSession & Packaging', () => {
  it('enforces window close-to-tray rules, 7 window size presets, and tray labels', () => {
    expect(
      shouldHideToTrayOnClose({ isQuitting: false, minimizeToTrayOnClose: true, hasTray: true }),
    ).toBe(true);
    expect(
      shouldHideToTrayOnClose({ isQuitting: true, minimizeToTrayOnClose: true, hasTray: true }),
    ).toBe(false);
    expect(
      shouldHideToTrayOnClose({ isQuitting: false, minimizeToTrayOnClose: false, hasTray: true }),
    ).toBe(false);
    expect(
      shouldHideToTrayOnClose({ isQuitting: false, minimizeToTrayOnClose: true, hasTray: false }),
    ).toBe(false);

    for (const preset of Object.keys(WINDOW_SIZE_PRESETS) as WindowSizePreset[]) {
      const bounds = resolveInitialWindowBounds(preset);
      expect(bounds.width).toBe(WINDOW_SIZE_PRESETS[preset].width);
      expect(bounds.height).toBe(WINDOW_SIZE_PRESETS[preset].height);
    }

    expect(buildTrayTrackLabel(null)).toContain('未在播放');
    expect(
      buildTrayTrackLabel({
        title: '夜曲',
        artist: '周杰伦',
        album: '十一月的萧邦',
        artworkPath: null,
        durationMs: 226_000,
        positionMs: 10_000,
        status: 'playing',
      }),
    ).toBe('▶ 夜曲 — 周杰伦');
    expect(
      buildTrayTooltip({
        title: '晴天',
        artist: '周杰伦',
        album: '叶惠美',
        artworkPath: null,
        durationMs: 269_000,
        positionMs: 0,
        status: 'paused',
      }),
    ).toBe('摇光音乐 · 晴天 - 周杰伦');

    expect(normalizeWatchFolderPath('D:\\Music\\Lossless\\')).toBe('D:/Music/Lossless');
    expect(isPathInsideFolder('D:\\Music\\Lossless\\sub\\a.flac', 'd:/music/lossless', true)).toBe(
      true,
    );
    expect(isPathInsideFolder('D:\\Music2\\a.flac', 'D:\\Music', true)).toBe(false);
  });

  it('encodes valid PNG/ICO app icons and Windows Thumbar glyph PNGs, and ships built-in icons', () => {
    const png32 = encodeRgbaToPng(32, 32, renderAppIconRgba(32));
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(png32.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);

    const ico = encodePngsToIco([
      { size: 16, png: encodeRgbaToPng(16, 16, renderAppIconRgba(16)) },
      { size: 32, png: png32 },
    ]);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);

    for (const glyph of ['previous', 'play', 'pause', 'next'] as const) {
      const glyphPng = renderThumbarGlyphPng(glyph, 32);
      expect(glyphPng.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
        true,
      );
    }

    const iconsDir = resolve(process.cwd(), 'apps/desktop/resources/icons');
    expect(existsSync(join(iconsDir, 'icon.png'))).toBe(true);
    expect(existsSync(join(iconsDir, 'icon.ico'))).toBe(true);
    expect(existsSync(join(iconsDir, 'tray-icon.png'))).toBe(true);
  });

  it('builds an inaudible 10s non-zero 16-bit PCM WAV anchor for libmpv MediaSession activation', () => {
    const wav = buildSilentKeepAliveWavBytes(10, 8000);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(Buffer.from(wav.subarray(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(wav.subarray(8, 12)).toString('ascii')).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(wav.byteLength).toBe(44 + 10 * 8000 * 2);

    let maxAbsSample = 0;
    for (let offset = 44; offset < wav.byteLength; offset += 2) {
      const sample = Math.abs(view.getInt16(offset, true));
      if (sample > maxAbsSample) {
        maxAbsSample = sample;
      }
    }
    // 精确控制在 ±1 LSB（约 -90dBFS，再配合 volume=0.001 完全不可闻，但非全零流）
    expect(maxAbsSample).toBe(1);
  });

  it('parses and sanitizes cross-platform system font lists and enumerates local OS fonts', async () => {
    const winSample = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts
    Microsoft YaHei & Microsoft YaHei UI (TrueType)    REG_SZ    msyh.ttc
    Microsoft YaHei Bold & Microsoft YaHei UI Bold (TrueType)    REG_SZ    msyhbd.ttc
    @SimSun (TrueType)    REG_SZ    simsun.ttc
    Segoe UI Variable Display Semibold (TrueType)    REG_SZ    SegUIVar.ttf
    JetBrains Mono Regular (OpenType)    REG_SZ    JetBrainsMono-Regular.otf
`;
    const winFonts = parseWindowsRegFontsOutput(winSample);
    expect(winFonts).toContain('Microsoft YaHei');
    expect(winFonts).toContain('Microsoft YaHei UI');
    expect(winFonts).toContain('Segoe UI Variable Display');
    expect(winFonts).toContain('JetBrains Mono');
    expect(winFonts.some((f) => f.startsWith('@'))).toBe(false);

    const fcSample = `
Noto Sans CJK SC,Noto Sans CJK SC Regular
Inter,Inter Medium
JetBrains Mono
`;
    const linuxFonts = parseFcListOutput(fcSample);
    expect(linuxFonts).toContain('Noto Sans CJK SC');
    expect(linuxFonts).toContain('Inter');
    expect(linuxFonts).toContain('JetBrains Mono');

    expect(sanitizeSystemFonts(['Segoe UI Bold', 'segoe ui', '  '])).toEqual(['Segoe UI']);

    const localFonts = await enumerateSystemFonts();
    expect(localFonts.length).toBeGreaterThan(0);
  });

  it('syncs Watch Folders via SQLite + live Rust notify watcher and handles MediaSession actions', async () => {
    const userDataDir = createTempDir('m6-userdata');
    const watchedDir = createTempDir('m6-watch');
    const stagingDir = createTempDir('m6-stage');

    const initialWav = join(watchedDir, '01-opening.wav');
    const incomingSourceWav = join(stagingDir, '02-incoming.wav');
    const incomingWatchedWav = join(watchedDir, '02-incoming.wav');
    createTinyValidWavFile(initialWav, 1);
    createTinyValidWavFile(incomingSourceWav, 1);

    const host = new RecordingDesktopHost(['Segoe UI', 'JetBrains Mono']);
    const runtime = new DesktopAppRuntime({
      userDataDir,
      desktopHost: host,
      forceFallbackEngine: true,
      audioNullForTest: true,
      watchDebounceMs: 80,
      onSnapshotChanged: () => {},
      onVideoFrame: () => {},
      onWebMediaCommand: () => {},
    });

    try {
      await runtime.initialize();
      const bootSnap = await runtime.getSnapshot();
      expect(bootSnap.systemFonts).toEqual(['Segoe UI', 'JetBrains Mono']);
      expect(bootSnap.watchFolders).toHaveLength(0);

      // 1. 添加监控目录：自动执行首次增量入库并落盘 SQLite watch_folders
      const addRes = await runtime.addWatchFolder(watchedDir);
      expect(addRes.ok).toBe(true);
      expect(addRes.addedTrackCount).toBe(1);
      expect(addRes.snapshot.watchFolders).toHaveLength(1);
      const watchFolder = addRes.snapshot.watchFolders[0];
      expect(watchFolder?.enabled).toBe(true);
      expect(watchFolder?.lastScanAt).not.toBeNull();
      expect(addRes.snapshot.activeTracks).toHaveLength(1);

      // 2. 向监控目录实时放入新音频文件，验证 Rust notify 后台增量自动同步入库
      copyFileSync(incomingSourceWav, incomingWatchedWav);
      const syncedNewTrack = await waitForCondition(async () => {
        const snap = await runtime.getSnapshot();
        return snap.activeTracks.some((t) => t.filePath.endsWith('02-incoming.wav'));
      }, 5_000);
      expect(syncedNewTrack).toBe(true);

      // 3. 删除监控目录中该音频文件，验证自动标记 isMissing=true 且保留曲库条目不丢失
      unlinkSync(incomingWatchedWav);
      const markedMissing = await waitForCondition(async () => {
        const snap = await runtime.getSnapshot();
        const found = snap.activeTracks.find((t) => t.filePath.endsWith('02-incoming.wav'));
        return found?.isMissing === true;
      }, 5_000);
      expect(markedMissing).toBe(true);

      // 4. 暂停监控目录 + 移除监控目录（已入库曲目保留）
      if (watchFolder !== undefined) {
        const pausedSnap = await runtime.toggleWatchFolder(watchFolder.id, false);
        expect(pausedSnap.watchFolders[0]?.enabled).toBe(false);

        const removedSnap = await runtime.removeWatchFolder(watchFolder.id);
        expect(removedSnap.watchFolders).toHaveLength(0);
        expect(removedSnap.activeTracks.length).toBeGreaterThanOrEqual(2);
      }

      // 5. 验证 MediaSession 动作路由与开关即时生效（关闭立即清零，开启立即回推）
      const snapWithTracks = await runtime.getSnapshot();
      const firstTrack = snapWithTracks.activeTracks[0];
      expect(firstTrack).toBeDefined();
      if (firstTrack !== undefined) {
        await runtime.playTrackFromList('builtin_all', firstTrack.id);
        expect(host.mediaControlUpdates.at(-1)?.status).toBe('playing');

        await runtime.handleMediaSessionAction({ type: 'pause' });
        expect(runtime.playbackController.getState().status).toBe('paused');
        expect(host.mediaControlUpdates.at(-1)?.status).toBe('paused');

        // 再次收到明确 pause 不应误反转为 playing
        await runtime.handleMediaSessionAction({ type: 'pause' });
        expect(runtime.playbackController.getState().status).toBe('paused');

        await runtime.handleMediaSessionAction({ type: 'play' });
        expect(runtime.playbackController.getState().status).toBe('playing');

        // 关闭系统媒体中心开关：立即下发 stopped 清空系统媒体卡片
        await runtime.updateSettings({ playback: { enableSystemMediaControls: false } });
        expect(host.mediaControlUpdates.at(-1)?.status).toBe('stopped');

        // 重新打开开关：立即恢复当前播放元数据同步
        await runtime.updateSettings({ playback: { enableSystemMediaControls: true } });
        expect(host.mediaControlUpdates.at(-1)?.status).toBe('playing');
        expect(host.mediaControlUpdates.at(-1)?.title).toBe(firstTrack.title);
      }
    } finally {
      runtime.dispose();
    }
  });

  it('ships valid cross-platform electron-builder config and split CI/Release workflows', () => {
    const repoRoot = process.cwd();
    const builderYml = readFileSync(resolve(repoRoot, 'apps/desktop/electron-builder.yml'), 'utf8');
    const ciYml = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const releaseYml = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');

    expect(builderYml).toContain('appId: com.ygmusic.next');
    expect(builderYml).toContain('target: nsis');
    expect(builderYml).toContain('target: portable');
    expect(builderYml).toContain('target: dmg');
    expect(builderYml).toContain('target: AppImage');
    expect(builderYml).toContain('target: deb');
    expect(builderYml).toContain('libmpv2 | libmpv1');
    expect(builderYml).toContain('GPL-3.0-or-later');

    expect(ciYml).toContain('pnpm run lint');
    expect(ciYml).toContain('pnpm run typecheck');
    expect(ciYml).toContain('pnpm run test');
    expect(ciYml).toContain('pnpm run check:native -- --strict');

    expect(releaseYml).toContain('"v*"');
    expect(releaseYml).toContain('workflow_dispatch');
    expect(releaseYml).toContain('windows-latest');
    expect(releaseYml).toContain('macos-14');
    expect(releaseYml).toContain('ubuntu-latest');
  });
});
