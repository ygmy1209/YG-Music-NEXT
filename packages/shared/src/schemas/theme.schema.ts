import { z } from 'zod';

const CssColorSchema = z.string().min(3).max(64);
const CssBackgroundSchema = z.string().min(3).max(240);
const CssShadowSchema = z.string().min(1).max(200);

export const ThemeDesignTokensSchema = z.object({
  surfaceBase: CssColorSchema,
  surfaceElevated: CssColorSchema,
  surfaceHover: CssColorSchema,
  surfaceActive: CssColorSchema,
  glassFill: CssColorSchema,
  /** 遵循视觉规范：轻量毛玻璃模糊半径严格克制在 8~16px 区间 */
  glassBlurPx: z.number().min(8).max(16),
  glassHighlightBorder: CssColorSchema,
  glassInnerHighlight: CssShadowSchema,
  ambientScrim: CssBackgroundSchema,
  fgPrimary: CssColorSchema,
  fgSecondary: CssColorSchema,
  fgMuted: CssColorSchema,
  accentBrand: CssColorSchema,
  accentBrandSoft: CssColorSchema,
  danger: CssColorSchema,
  radiusSmPx: z.number().min(0).max(24),
  radiusMdPx: z.number().min(0).max(32),
  radiusLgPx: z.number().min(0).max(40),
  shadowFloating: CssShadowSchema,
});
export type ThemeDesignTokens = z.infer<typeof ThemeDesignTokensSchema>;

export const ThemeConfigSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(64),
  author: z.string().min(1).max(64).optional(),
  appearance: z.enum(['dark', 'light']),
  tokens: ThemeDesignTokensSchema,
});
export type ThemeConfig = z.infer<typeof ThemeConfigSchema>;

export const DEFAULT_CYAN_THEME: ThemeConfig = {
  schemaVersion: 1,
  id: 'cyan-mist',
  name: '默认青色',
  author: 'YG-Music',
  appearance: 'dark',
  tokens: {
    surfaceBase: 'oklch(0.16 0.012 225)',
    surfaceElevated: 'oklch(0.20 0.014 225)',
    surfaceHover: 'oklch(0.24 0.016 225)',
    surfaceActive: 'oklch(0.28 0.025 210)',
    glassFill: 'rgba(18, 26, 32, 0.62)',
    glassBlurPx: 12,
    glassHighlightBorder: 'rgba(255, 255, 255, 0.12)',
    glassInnerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.09)',
    ambientScrim: 'linear-gradient(90deg, rgba(12, 18, 22, 0.88) 0%, rgba(12, 18, 22, 0.35) 100%)',
    fgPrimary: 'oklch(0.96 0.006 220)',
    fgSecondary: 'oklch(0.78 0.012 220)',
    fgMuted: 'oklch(0.58 0.012 220)',
    accentBrand: 'oklch(0.76 0.12 200)',
    accentBrandSoft: 'oklch(0.76 0.12 200 / 0.18)',
    danger: 'oklch(0.66 0.19 25)',
    radiusSmPx: 8,
    radiusMdPx: 12,
    radiusLgPx: 18,
    shadowFloating: '0 12px 32px rgba(0, 0, 0, 0.36)',
  },
};

export const OBSIDIAN_SLATE_THEME: ThemeConfig = {
  schemaVersion: 1,
  id: 'obsidian-slate',
  name: '黑曜石灰',
  author: 'YG-Music',
  appearance: 'dark',
  tokens: {
    surfaceBase: 'oklch(0.15 0.005 260)',
    surfaceElevated: 'oklch(0.19 0.006 260)',
    surfaceHover: 'oklch(0.23 0.008 260)',
    surfaceActive: 'oklch(0.27 0.014 250)',
    glassFill: 'rgba(20, 21, 25, 0.66)',
    glassBlurPx: 12,
    glassHighlightBorder: 'rgba(255, 255, 255, 0.11)',
    glassInnerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    ambientScrim: 'linear-gradient(90deg, rgba(14, 15, 19, 0.90) 0%, rgba(14, 15, 19, 0.42) 100%)',
    fgPrimary: 'oklch(0.95 0.004 260)',
    fgSecondary: 'oklch(0.76 0.008 260)',
    fgMuted: 'oklch(0.56 0.008 260)',
    accentBrand: 'oklch(0.78 0.085 245)',
    accentBrandSoft: 'oklch(0.78 0.085 245 / 0.18)',
    danger: 'oklch(0.66 0.19 25)',
    radiusSmPx: 8,
    radiusMdPx: 12,
    radiusLgPx: 18,
    shadowFloating: '0 12px 32px rgba(0, 0, 0, 0.42)',
  },
};

export const AMBER_VINYL_THEME: ThemeConfig = {
  schemaVersion: 1,
  id: 'amber-vinyl',
  name: '暖琥珀黑胶',
  author: 'YG-Music',
  appearance: 'dark',
  tokens: {
    surfaceBase: 'oklch(0.16 0.010 55)',
    surfaceElevated: 'oklch(0.20 0.012 55)',
    surfaceHover: 'oklch(0.24 0.014 55)',
    surfaceActive: 'oklch(0.28 0.024 62)',
    glassFill: 'rgba(27, 22, 18, 0.66)',
    glassBlurPx: 11,
    glassHighlightBorder: 'rgba(255, 236, 205, 0.12)',
    glassInnerHighlight: 'inset 0 1px 0 rgba(255, 236, 205, 0.08)',
    ambientScrim: 'linear-gradient(90deg, rgba(20, 16, 13, 0.88) 0%, rgba(20, 16, 13, 0.36) 100%)',
    fgPrimary: 'oklch(0.95 0.008 75)',
    fgSecondary: 'oklch(0.78 0.015 70)',
    fgMuted: 'oklch(0.58 0.014 65)',
    accentBrand: 'oklch(0.78 0.125 72)',
    accentBrandSoft: 'oklch(0.78 0.125 72 / 0.18)',
    danger: 'oklch(0.66 0.19 25)',
    radiusSmPx: 8,
    radiusMdPx: 12,
    radiusLgPx: 18,
    shadowFloating: '0 12px 32px rgba(0, 0, 0, 0.4)',
  },
};

export const INDIGO_AURORA_THEME: ThemeConfig = {
  schemaVersion: 1,
  id: 'indigo-aurora',
  name: '深靛极光',
  author: 'YG-Music',
  appearance: 'dark',
  tokens: {
    surfaceBase: 'oklch(0.16 0.018 275)',
    surfaceElevated: 'oklch(0.20 0.020 275)',
    surfaceHover: 'oklch(0.24 0.022 275)',
    surfaceActive: 'oklch(0.28 0.032 275)',
    glassFill: 'rgba(20, 20, 36, 0.64)',
    glassBlurPx: 13,
    glassHighlightBorder: 'rgba(220, 228, 255, 0.13)',
    glassInnerHighlight: 'inset 0 1px 0 rgba(220, 228, 255, 0.09)',
    ambientScrim: 'linear-gradient(90deg, rgba(14, 15, 28, 0.88) 0%, rgba(14, 15, 28, 0.36) 100%)',
    fgPrimary: 'oklch(0.96 0.008 270)',
    fgSecondary: 'oklch(0.78 0.016 270)',
    fgMuted: 'oklch(0.58 0.015 270)',
    accentBrand: 'oklch(0.75 0.13 275)',
    accentBrandSoft: 'oklch(0.75 0.13 275 / 0.20)',
    danger: 'oklch(0.66 0.19 25)',
    radiusSmPx: 8,
    radiusMdPx: 12,
    radiusLgPx: 18,
    shadowFloating: '0 12px 32px rgba(5, 6, 18, 0.44)',
  },
};

export const PORCELAIN_MIST_THEME: ThemeConfig = {
  schemaVersion: 1,
  id: 'porcelain-mist',
  name: '青瓷素白',
  author: 'YG-Music',
  appearance: 'light',
  tokens: {
    surfaceBase: 'oklch(0.97 0.006 215)',
    surfaceElevated: 'oklch(0.935 0.009 215)',
    surfaceHover: 'oklch(0.905 0.012 215)',
    surfaceActive: 'oklch(0.87 0.022 205)',
    glassFill: 'rgba(244, 249, 251, 0.76)',
    glassBlurPx: 12,
    glassHighlightBorder: 'rgba(18, 34, 46, 0.11)',
    glassInnerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.72)',
    ambientScrim:
      'linear-gradient(90deg, rgba(242, 247, 250, 0.90) 0%, rgba(242, 247, 250, 0.45) 100%)',
    fgPrimary: 'oklch(0.20 0.018 225)',
    fgSecondary: 'oklch(0.40 0.016 225)',
    fgMuted: 'oklch(0.56 0.014 225)',
    accentBrand: 'oklch(0.53 0.13 205)',
    accentBrandSoft: 'oklch(0.53 0.13 205 / 0.14)',
    danger: 'oklch(0.56 0.20 25)',
    radiusSmPx: 8,
    radiusMdPx: 12,
    radiusLgPx: 18,
    shadowFloating: '0 12px 32px rgba(15, 32, 46, 0.12)',
  },
};

export const BUILTIN_THEMES: readonly ThemeConfig[] = [
  DEFAULT_CYAN_THEME,
  OBSIDIAN_SLATE_THEME,
  AMBER_VINYL_THEME,
  INDIGO_AURORA_THEME,
  PORCELAIN_MIST_THEME,
];

export function findBuiltinTheme(themeId: string): ThemeConfig | undefined {
  return BUILTIN_THEMES.find((theme) => theme.id === themeId);
}
