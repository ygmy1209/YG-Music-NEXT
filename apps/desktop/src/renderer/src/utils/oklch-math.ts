export interface OklchColor {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

export interface AmbientPalette {
  readonly accent: string;
  readonly accentSoft: string;
  readonly glow: string;
  readonly accentOklch: OklchColor;
  readonly backdropOklch: OklchColor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function srgbChannelToLinear(channel255: number): number {
  const c = clamp(channel255, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * 标准 sRGB (0~255) -> OKLCH 转换（基于 Björn Ottosson OKLab 矩阵）。
 */
export function rgbToOklch(r: number, g: number, b: number): OklchColor {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(a, bLab);
  let H = (Math.atan2(bLab, a) * 180) / Math.PI;
  if (!Number.isFinite(H)) {
    H = 210;
  } else if (H < 0) {
    H += 360;
  }

  return {
    l: clamp(L, 0, 1),
    c: Math.max(0, C),
    h: H,
  };
}

function formatOklch(color: OklchColor, alpha?: number): string {
  const lStr = color.l.toFixed(3);
  const cStr = color.c.toFixed(3);
  const hStr = color.h.toFixed(1);
  if (alpha !== undefined) {
    return `oklch(${lStr} ${cStr} ${hStr} / ${alpha.toFixed(2)})`;
  }
  return `oklch(${lStr} ${cStr} ${hStr})`;
}

/**
 * OKLCH 明度与彩度安全约束：
 * 无论专辑封面是纯白、纯黑还是高饱和荧光色，都将氛围强调色与背景晕染严格约束在可读性安全区间内，
 * 确保深色/浅色主题下文字与控制栏始终保持高对比度且视觉克制不刺眼。
 */
export function deriveConstrainedOklchAmbient(
  r: number,
  g: number,
  b: number,
  appearance: 'dark' | 'light',
): AmbientPalette {
  const raw = rgbToOklch(r, g, b);
  const safeHue = raw.c < 0.02 ? 210 : raw.h;

  if (appearance === 'light') {
    const accentOklch: OklchColor = {
      l: clamp(raw.l, 0.46, 0.56),
      c: clamp(Math.max(raw.c * 0.75, 0.08), 0.08, 0.14),
      h: safeHue,
    };
    const backdropOklch: OklchColor = {
      l: clamp(raw.l, 0.88, 0.94),
      c: clamp(raw.c * 0.25, 0.02, 0.05),
      h: safeHue,
    };
    return {
      accent: formatOklch(accentOklch),
      accentSoft: formatOklch(accentOklch, 0.14),
      glow: formatOklch(backdropOklch, 0.72),
      accentOklch,
      backdropOklch,
    };
  }

  const accentOklch: OklchColor = {
    l: clamp(raw.l, 0.7, 0.8),
    c: clamp(Math.max(raw.c * 0.78, 0.07), 0.07, 0.14),
    h: safeHue,
  };
  const backdropOklch: OklchColor = {
    l: clamp(raw.l * 0.4, 0.22, 0.3),
    c: clamp(raw.c * 0.45, 0.04, 0.08),
    h: safeHue,
  };

  return {
    accent: formatOklch(accentOklch),
    accentSoft: formatOklch(accentOklch, 0.18),
    glow: formatOklch(backdropOklch, 0.62),
    accentOklch,
    backdropOklch,
  };
}
