import type { AppConfig, ThemeConfig, TrackRecord } from '@yg-music/shared';

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function buildTrackBadges(track: TrackRecord): readonly string[] {
  const badges: string[] = [];
  const info = track.technicalInfo;
  const primaryAudio = info?.audioStreams[0];
  const primaryVideo = info?.videoStreams[0];

  if (track.mediaType === 'video') {
    if (primaryVideo !== undefined && primaryVideo.height > 0) {
      badges.push(`${primaryVideo.height}p`);
    } else {
      badges.push('VIDEO');
    }
    if (primaryVideo?.hdrFormat !== undefined && primaryVideo.hdrFormat !== 'sdr') {
      badges.push(primaryVideo.hdrFormat.toUpperCase());
    }
  }

  if (primaryAudio !== undefined) {
    const codec = primaryAudio.codec.toLowerCase();
    const profile = (primaryAudio.profile ?? '').toLowerCase();
    if (
      profile.includes('atmos') ||
      codec === 'eac3' ||
      codec === 'ac4' ||
      codec === 'truehd' ||
      codec === 'mlp'
    ) {
      badges.push('ATMOS / DOLBY');
    } else if (codec === 'flac' || codec === 'alac' || codec === 'ape' || codec === 'wav') {
      badges.push(codec.toUpperCase());
    } else if (codec.length > 0 && codec !== 'unknown') {
      badges.push(codec.toUpperCase());
    }

    if (
      (primaryAudio.bitDepth !== undefined && primaryAudio.bitDepth >= 24) ||
      (primaryAudio.sampleRateHz !== undefined && primaryAudio.sampleRateHz > 48000)
    ) {
      badges.push('Hi-Res');
    }
  } else {
    const ext = track.filePath.split('.').pop()?.toUpperCase();
    if (ext !== undefined && ext.length > 0 && ext.length <= 5) {
      badges.push(ext);
    }
  }

  return badges.slice(0, 3);
}

const DEFAULT_FONT_STACK =
  '"Segoe UI Variable", "PingFang SC", "Microsoft YaHei UI", system-ui, -apple-system, sans-serif';

const FONT_FAMILY_MAP: Readonly<Record<string, string>> = {
  default: DEFAULT_FONT_STACK,
  'yahei-sc': '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", system-ui, sans-serif',
  'harmony-clean':
    '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Segoe UI Variable", system-ui, sans-serif',
  'geek-mono': '"JetBrains Mono", "Cascadia Code", "SF Mono", "Microsoft YaHei UI", monospace',
};

export function resolveFontFamilyStack(fontFamily: string): string {
  const mapped = FONT_FAMILY_MAP[fontFamily];
  if (mapped !== undefined) {
    return mapped;
  }
  const trimmed = fontFamily.trim();
  if (trimmed.length === 0) {
    return DEFAULT_FONT_STACK;
  }
  return `"${trimmed.replaceAll('"', '')}", ${DEFAULT_FONT_STACK}`;
}

export function applyThemeTokensToRoot(theme: ThemeConfig, general?: AppConfig['general']): void {
  const root = document.documentElement;
  const t = theme.tokens;
  root.dataset.appearance = theme.appearance;
  root.style.colorScheme = theme.appearance;
  root.style.setProperty('--yg-surface-base', t.surfaceBase);
  root.style.setProperty('--yg-surface-elevated', t.surfaceElevated);
  root.style.setProperty('--yg-surface-hover', t.surfaceHover);
  root.style.setProperty('--yg-surface-active', t.surfaceActive);
  root.style.setProperty('--yg-glass-fill', t.glassFill);
  root.style.setProperty('--yg-glass-blur', `${t.glassBlurPx}px`);
  root.style.setProperty('--yg-glass-border', t.glassHighlightBorder);
  root.style.setProperty('--yg-glass-inner-highlight', t.glassInnerHighlight);
  root.style.setProperty('--yg-ambient-scrim', t.ambientScrim);
  root.style.setProperty('--yg-fg-primary', t.fgPrimary);
  root.style.setProperty('--yg-fg-secondary', t.fgSecondary);
  root.style.setProperty('--yg-fg-muted', t.fgMuted);
  root.style.setProperty('--yg-accent', t.accentBrand);
  root.style.setProperty('--yg-accent-soft', t.accentBrandSoft);
  root.style.setProperty('--yg-danger', t.danger);
  root.style.setProperty('--yg-radius-sm', `${t.radiusSmPx}px`);
  root.style.setProperty('--yg-radius-md', `${t.radiusMdPx}px`);
  root.style.setProperty('--yg-radius-lg', `${t.radiusLgPx}px`);
  root.style.setProperty('--yg-shadow-floating', t.shadowFloating);

  if (general !== undefined) {
    root.dataset.animations = general.enableAnimations ? 'on' : 'off';
    root.style.fontSize = `${general.fontSizePx}px`;
    root.style.setProperty('--yg-font-family', resolveFontFamilyStack(general.fontFamily));
  }
}

export function getArtworkUrl(artworkHash: string | null): string | null {
  if (artworkHash === null || artworkHash.length === 0) {
    return null;
  }
  return `yg-artwork://cover/${artworkHash}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const unit = units[idx] ?? 'B';
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(2)} ${unit}`;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}
