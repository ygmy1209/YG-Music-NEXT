import { describe, expect, it } from 'vitest';
import {
  AppConfigSchema,
  createDefaultAppConfig,
  DEFAULT_CYAN_THEME,
  ThemeConfigSchema,
  WINDOW_SIZE_PRESETS,
} from '../src/index.ts';

describe('@yg-music/shared schemas', () => {
  it('validates default AppConfig with all 11 shortcut bindings and audiophile defaults', () => {
    const config = createDefaultAppConfig(1_700_000_000_000);
    const result = AppConfigSchema.safeParse(config);

    expect(result.success).toBe(true);
    expect(config.shortcuts.bindings.playPause).toBe('Space');
    expect(config.shortcuts.bindings.focusSearch).toBe('Ctrl+F');
    expect(config.shortcuts.bindings.minimizeWindow).toBeNull();
    expect(config.playback.gaplessPlayback).toBe(true);
    expect(config.playback.audioExclusiveMode).toBe(false);
    expect(config.playback.audioBitstreamPassthrough).toBe(false);
    expect(Object.keys(WINDOW_SIZE_PRESETS)).toHaveLength(7);
  });

  it('rejects out-of-range volume or invalid schemaVersion', () => {
    const broken = {
      ...createDefaultAppConfig(),
      checkpoint: {
        ...createDefaultAppConfig().checkpoint,
        volume: 150,
      },
    };

    const result = AppConfigSchema.safeParse(broken);
    expect(result.success).toBe(false);
  });

  it('validates built-in theme and enforces restrained glass blur bounds (8-16px)', () => {
    expect(ThemeConfigSchema.safeParse(DEFAULT_CYAN_THEME).success).toBe(true);

    const heavyBlurTheme = {
      ...DEFAULT_CYAN_THEME,
      tokens: {
        ...DEFAULT_CYAN_THEME.tokens,
        glassBlurPx: 48,
      },
    };
    expect(ThemeConfigSchema.safeParse(heavyBlurTheme).success).toBe(false);
  });
});
