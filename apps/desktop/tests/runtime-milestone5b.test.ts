import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeDesktopHost } from '@yg-music/core/testing';
import { loadNativeBinding } from '@yg-music/native';
import {
  BUILTIN_THEMES,
  createDefaultEqBands,
  DEFAULT_CYAN_THEME,
  ThemeConfigSchema,
} from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import {
  BITSTREAM_PASSTHROUGH_CODECS,
  DesktopAppRuntime,
  LibmpvPlaybackAdapter,
  parseMpvTrackList,
} from '../src/index.ts';
import {
  classifyStagePointerZone,
  evaluateStageHudVisibility,
} from '../src/renderer/src/components/stage/stage-auto-hide-rules.ts';
import {
  resolveTransitionEffect,
  TRANSITION_REGISTRY,
} from '../src/renderer/src/transitions/registry.ts';
import { deriveConstrainedOklchAmbient } from '../src/renderer/src/utils/oklch-math.ts';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CURRENT_DIR, '../../..');
const TMP_RUNTIME_ROOT = resolve(REPO_ROOT, 'tmp/test-fixtures/runtime-5b');

describe('Milestone 5B: JSON Theme Engine, OKLCH Ambiance, Transitions, Auto-Hide, Shortcuts & Audiophile Console', () => {
  it('validates all built-in pure-JSON themes and enforces restrained 8-16px glass blur', () => {
    expect(BUILTIN_THEMES.length).toBeGreaterThanOrEqual(5);
    for (const theme of BUILTIN_THEMES) {
      const parsed = ThemeConfigSchema.safeParse(theme);
      expect(parsed.success).toBe(true);
      expect(theme.tokens.glassBlurPx).toBeGreaterThanOrEqual(8);
      expect(theme.tokens.glassBlurPx).toBeLessThanOrEqual(16);
    }
    expect(BUILTIN_THEMES.some((t) => t.appearance === 'light')).toBe(true);
    expect(BUILTIN_THEMES.some((t) => t.id === 'cyan-mist')).toBe(true);
  });

  it('strictly clamps OKLCH ambient accents and backdrop glows for dark & light readability across extreme RGB inputs', () => {
    const extremeInputs: readonly [number, number, number][] = [
      [255, 255, 255],
      [0, 0, 0],
      [0, 255, 0],
      [255, 0, 128],
      [120, 120, 120],
    ];

    for (const [r, g, b] of extremeInputs) {
      const dark = deriveConstrainedOklchAmbient(r, g, b, 'dark');
      expect(dark.accentOklch.l).toBeGreaterThanOrEqual(0.7);
      expect(dark.accentOklch.l).toBeLessThanOrEqual(0.8);
      expect(dark.accentOklch.c).toBeGreaterThanOrEqual(0.07);
      expect(dark.accentOklch.c).toBeLessThanOrEqual(0.14);
      expect(dark.backdropOklch.l).toBeGreaterThanOrEqual(0.22);
      expect(dark.backdropOklch.l).toBeLessThanOrEqual(0.3);

      const light = deriveConstrainedOklchAmbient(r, g, b, 'light');
      expect(light.accentOklch.l).toBeGreaterThanOrEqual(0.46);
      expect(light.accentOklch.l).toBeLessThanOrEqual(0.56);
      expect(light.accentOklch.c).toBeGreaterThanOrEqual(0.08);
      expect(light.accentOklch.c).toBeLessThanOrEqual(0.14);
      expect(light.backdropOklch.l).toBeGreaterThanOrEqual(0.88);
      expect(light.backdropOklch.l).toBeLessThanOrEqual(0.94);
    }
  });

  it('resolves stage transitions from single registry and enforces global enableAnimations veto', () => {
    expect(TRANSITION_REGISTRY.length).toBeGreaterThanOrEqual(5);

    const blurEffect = resolveTransitionEffect('blur-dissolve', true);
    expect(blurEffect.id).toBe('blur-dissolve');

    const slideEffect = resolveTransitionEffect('slide-up', true);
    expect(slideEffect.id).toBe('slide-up');

    // 全局关闭动画开关拥有一票否决权 -> 无论选择何种转场都强制返回无过渡直切
    for (const item of TRANSITION_REGISTRY) {
      const vetoed = resolveTransitionEffect(item.id, false);
      expect(vetoed.id).toBe('instant');
      expect((vetoed.transition as { duration?: number }).duration).toBe(0);
    }
  });

  it('locks bottom playback HUD during seek/volume drag and classifies top/bottom sensing zones accurately', () => {
    expect(classifyStagePointerZone(30, 0, 800)).toBe('top');
    expect(classifyStagePointerZone(400, 0, 800)).toBe('middle');
    expect(classifyStagePointerZone(760, 0, 800)).toBe('bottom');

    // 播放中、中部静止超时 -> 顶底双栏收起，视频模式隐藏鼠标
    const hidden = evaluateStageHudVisibility({
      pointerZone: 'middle',
      transientRevealed: false,
      isDraggingSeek: false,
      isDraggingVolume: false,
      hasOpenOverlay: false,
      isPlaying: true,
      isVideo: true,
    });
    expect(hidden).toEqual({ topVisible: false, bottomVisible: false, shouldHideCursor: true });

    // 进度条拖拽期间即使指针滑出感应区 -> 底部控制栏仍被强制锁定显示防打断
    const seekLocked = evaluateStageHudVisibility({
      pointerZone: 'middle',
      transientRevealed: false,
      isDraggingSeek: true,
      isDraggingVolume: false,
      hasOpenOverlay: false,
      isPlaying: true,
      isVideo: true,
    });
    expect(seekLocked.bottomVisible).toBe(true);
    expect(seekLocked.shouldHideCursor).toBe(false);

    // 指针移入顶部感应区 -> 仅顶部控制栏显露
    const topSensed = evaluateStageHudVisibility({
      pointerZone: 'top',
      transientRevealed: false,
      isDraggingSeek: false,
      isDraggingVolume: false,
      hasOpenOverlay: false,
      isPlaying: true,
      isVideo: false,
    });
    expect(topSensed.topVisible).toBe(true);
    expect(topSensed.bottomVisible).toBe(false);
  });

  it('parses libmpv multi-audio and ASS subtitle track-list JSON accurately', () => {
    const sample = JSON.stringify([
      { id: 1, type: 'video', codec: 'hevc', selected: true },
      {
        id: 1,
        type: 'audio',
        title: 'Japanese Atmos',
        lang: 'jpn',
        codec: 'eac3',
        selected: true,
        'demux-channel-count': 6,
        'demux-samplerate': 48000,
      },
      {
        id: 2,
        type: 'audio',
        title: 'Commentary',
        lang: 'eng',
        codec: 'aac',
        selected: false,
        'demux-channel-count': 2,
        'demux-samplerate': 48000,
      },
      {
        id: 1,
        type: 'sub',
        title: '简体中文 ASS',
        lang: 'chi',
        codec: 'ass',
        selected: true,
        external: false,
      },
    ]);

    const parsed = parseMpvTrackList(sample);
    expect(parsed.audioTracks).toHaveLength(2);
    expect(parsed.activeAudioTrackId).toBe(1);
    expect(parsed.audioTracks[0]?.channels).toBe(6);
    expect(parsed.subtitleTracks).toHaveLength(1);
    expect(parsed.subtitleTracks[0]?.codec).toBe('ass');
    expect(parsed.activeSubtitleTrackId).toBe(1);
  });

  it('persists custom JSON themes, audiophile settings (including bitstream passthrough & 10-band EQ), and ShortcutManager recording across runtime restarts', async () => {
    const sandbox = join(TMP_RUNTIME_ROOT, `run-${Date.now()}`);
    const userDataDir = join(sandbox, 'user-data');
    await mkdir(userDataDir, { recursive: true });

    const host = new FakeDesktopHost();
    const runtime1 = new DesktopAppRuntime({
      userDataDir,
      desktopHost: host,
      forceFallbackEngine: true,
      audioNullForTest: true,
      onSnapshotChanged: () => {},
      onVideoFrame: () => {},
      onWebMediaCommand: () => {},
    });

    try {
      await runtime1.initialize();
      const initial = await runtime1.getSnapshot();

      // 音频源码直通（实验性功能）必须默认关闭
      expect(initial.config.playback.audioBitstreamPassthrough).toBe(false);
      expect(initial.theme.id).toBe('cyan-mist');

      // 1. 拒绝毛玻璃半径越界（>16px）的非法主题 JSON
      const invalidBlurTheme = {
        ...DEFAULT_CYAN_THEME,
        id: 'illegal-heavy-blur',
        name: '非法重度模糊',
        tokens: { ...DEFAULT_CYAN_THEME.tokens, glassBlurPx: 28 },
      };
      const badBlurRes = await runtime1.importThemeJson(JSON.stringify(invalidBlurTheme));
      expect(badBlurRes.ok).toBe(false);
      expect(badBlurRes.error).toContain('glassBlurPx');

      // 2. 拒绝覆盖内置预设主题 ID
      const overwriteBuiltin = await runtime1.importThemeJson(JSON.stringify(DEFAULT_CYAN_THEME));
      expect(overwriteBuiltin.ok).toBe(false);
      expect(overwriteBuiltin.error).toContain('受保护');

      // 3. 成功导入合法自定义 JSON 主题并自动激活
      const validCustom = {
        ...DEFAULT_CYAN_THEME,
        id: 'nordic-pine',
        name: '北欧松青',
        author: 'Community',
        tokens: {
          ...DEFAULT_CYAN_THEME.tokens,
          glassBlurPx: 14,
          accentBrand: 'oklch(0.75 0.11 160)',
        },
      };
      const importedRes = await runtime1.importThemeJson(JSON.stringify(validCustom));
      expect(importedRes.ok).toBe(true);
      expect(importedRes.snapshot.theme.id).toBe('nordic-pine');
      expect(importedRes.snapshot.customThemeIds).toContain('nordic-pine');

      // 4. 更新发烧友音频、源码直通、10 段 EQ、过场动画与窗口预设并原子落盘
      const customEq = createDefaultEqBands().map((b, idx) =>
        idx === 0 ? { ...b, gainDb: 4.5 } : b,
      );
      const updated = await runtime1.updateSettings({
        general: {
          enableAnimations: false,
          transitionEffectId: 'zoom-fade',
          fontSizePx: 18,
          windowSizePreset: 'lg',
        },
        playback: {
          audioExclusiveMode: true,
          audioBitstreamPassthrough: true,
          gaplessPlayback: false,
          replayGainMode: 'album',
          hdrToneMapping: false,
          eqEnabled: true,
          eqBands: customEq,
        },
        list: {
          insertPosition: 'bottom',
        },
      });
      expect(updated.config.playback.audioBitstreamPassthrough).toBe(true);
      expect(updated.config.playback.eqEnabled).toBe(true);
      expect(updated.config.playback.eqBands[0]?.gainDb).toBe(4.5);
      expect(updated.config.general.enableAnimations).toBe(false);
      expect(host.appliedWindowPresets).toContain('lg');

      // 5. 11 项快捷键录制：冲突拦截 -> 合法绑定 -> 窗口失焦安全取消录制
      await runtime1.startShortcutRecording('minimizeWindow');
      const conflict = await runtime1.recordShortcutKey({ key: ' ', code: 'Space' });
      expect(conflict.result.kind).toBe('recording-conflict');
      expect(conflict.snapshot.config.shortcuts.bindings.minimizeWindow).toBeNull();

      await runtime1.startShortcutRecording('minimizeWindow');
      const bound = await runtime1.recordShortcutKey({ key: 'm', ctrlKey: true });
      expect(bound.result.kind).toBe('recording-bound');
      expect(bound.snapshot.config.shortcuts.bindings.minimizeWindow).toBe('Ctrl+M');

      await runtime1.startShortcutRecording('quitApp');
      await runtime1.handleWindowBlur();
      expect((await runtime1.getSnapshot()).shortcutState.recordingAction).toBeNull();
    } finally {
      runtime1.dispose();
    }

    // 重启新实例验证自定义主题、发烧友设置与快捷键绑定全部原子持久化恢复
    const runtime2 = new DesktopAppRuntime({
      userDataDir,
      desktopHost: new FakeDesktopHost(),
      forceFallbackEngine: true,
      audioNullForTest: true,
      onSnapshotChanged: () => {},
      onVideoFrame: () => {},
      onWebMediaCommand: () => {},
    });

    try {
      await runtime2.initialize();
      const restored = await runtime2.getSnapshot();
      expect(restored.theme.id).toBe('nordic-pine');
      expect(restored.config.playback.audioBitstreamPassthrough).toBe(true);
      expect(restored.config.playback.eqEnabled).toBe(true);
      expect(restored.config.playback.replayGainMode).toBe('album');
      expect(restored.config.shortcuts.bindings.minimizeWindow).toBe('Ctrl+M');

      // 删除正在使用的自定义主题 -> 自动安全回退至默认青色主题
      const delRes = await runtime2.deleteCustomTheme('nordic-pine');
      expect(delRes.ok).toBe(true);
      expect(delRes.snapshot.theme.id).toBe('cyan-mist');
    } finally {
      runtime2.dispose();
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it('applies experimental Bitstream Passthrough (audio-spdif) and HDR tone-mapping directly to real libmpv', async () => {
    const binding = loadNativeBinding();
    if (binding === null) {
      return;
    }
    const probe = binding.probeLibmpvStatus(null);
    if (!probe.available) {
      return;
    }

    const adapter = new LibmpvPlaybackAdapter({
      nativeBinding: binding,
      audioNullForTest: true,
    });
    try {
      expect(adapter.getAudioSpdifValue()).toBe('');

      await adapter.setAudioBitstreamPassthrough(true);
      const spdifEnabled = adapter.getAudioSpdifValue();
      expect(spdifEnabled).toBe(BITSTREAM_PASSTHROUGH_CODECS);

      await adapter.setAudioBitstreamPassthrough(false);
      expect(adapter.getAudioSpdifValue()).toBe('');

      await adapter.setHdrToneMapping(true);
      await adapter.setHdrToneMapping(false);
    } finally {
      adapter.destroy();
    }
  });
});
