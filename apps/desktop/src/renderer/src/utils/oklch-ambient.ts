import type { ThemeConfig } from '@yg-music/shared';
import {
  type AmbientPalette,
  deriveConstrainedOklchAmbient,
  type OklchColor,
  rgbToOklch,
} from './oklch-math.ts';

export { type AmbientPalette, deriveConstrainedOklchAmbient, type OklchColor, rgbToOklch };

const ambientCache = new Map<string, AmbientPalette>();

/**
 * 从当前播放曲目的专辑封面（yg-artwork://）离屏 24×24 采样并提取 OKLCH 受控氛围调色板。
 */
export async function extractAmbientPaletteFromArtwork(
  artworkHash: string,
  coverUrl: string,
  appearance: 'dark' | 'light',
): Promise<AmbientPalette | null> {
  const cacheKey = `${artworkHash}:${appearance}`;
  const cached = ambientCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx === null) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let weightedR = 0;
        let weightedG = 0;
        let weightedB = 0;
        let totalWeight = 0;

        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3] ?? 0;
          if (alpha < 128) {
            continue;
          }
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const maxCh = Math.max(r, g, b);
          const minCh = Math.min(r, g, b);
          const chroma = (maxCh - minCh) / 255;
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

          const lumaWeight = luma > 0.08 && luma < 0.92 ? 1 : 0.15;
          const weight = (0.15 + chroma * chroma * 2.5) * lumaWeight;
          weightedR += r * weight;
          weightedG += g * weight;
          weightedB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight <= 0) {
          resolve(null);
          return;
        }

        const palette = deriveConstrainedOklchAmbient(
          weightedR / totalWeight,
          weightedG / totalWeight,
          weightedB / totalWeight,
          appearance,
        );
        if (ambientCache.size > 200) {
          ambientCache.clear();
        }
        ambientCache.set(cacheKey, palette);
        resolve(palette);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = coverUrl;
  });
}

export function applyStageAmbientPalette(palette: AmbientPalette | null, theme: ThemeConfig): void {
  const root = document.documentElement;
  if (palette === null) {
    root.style.setProperty('--yg-stage-accent', theme.tokens.accentBrand);
    root.style.setProperty('--yg-stage-accent-soft', theme.tokens.accentBrandSoft);
    root.style.setProperty(
      '--yg-stage-glow',
      theme.appearance === 'light' ? 'oklch(0.90 0.03 210 / 0.55)' : 'oklch(0.24 0.04 210 / 0.55)',
    );
    return;
  }
  root.style.setProperty('--yg-stage-accent', palette.accent);
  root.style.setProperty('--yg-stage-accent-soft', palette.accentSoft);
  root.style.setProperty('--yg-stage-glow', palette.glow);
}
