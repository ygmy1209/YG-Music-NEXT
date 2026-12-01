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
