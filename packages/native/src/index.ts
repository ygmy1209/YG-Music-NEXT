import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface NativeEngineCapabilities {
  readonly libmpvDirectPlay: boolean;
  readonly loftyMetadataWrite: boolean;
  readonly parallelScanner: boolean;
  readonly watchFolders: boolean;
  readonly cueParser: boolean;
  readonly blake3ArtworkCache: boolean;
}

export interface NativeEngineHealth {
  readonly crateName: string;
  readonly crateVersion: string;
  readonly nativeBinaryLoaded: boolean;
  readonly capabilities: NativeEngineCapabilities;
}

export interface LibmpvProbeInfo {
  readonly available: boolean;
  readonly libraryPath?: string | null;
  readonly apiVersion?: string | null;
  readonly error?: string | null;
}

export interface NativeMpvEvent {
  readonly kind:
    | 'file-loaded'
    | 'time-pos'
    | 'duration'
    | 'pause'
    | 'end-file'
    | 'audio-devices-changed'
    | 'tracks-changed'
    | 'video-reconfig'
    | 'error';
  readonly positionMs?: number | null;
  readonly durationMs?: number | null;
  readonly paused?: boolean | null;
  readonly reason?: string | null;
  readonly error?: string | null;
  readonly videoWidth?: number | null;
  readonly videoHeight?: number | null;
  readonly jsonPayload?: string | null;
}

export interface NativeVideoFrame {
  readonly width: number;
  readonly height: number;
  readonly seq: number;
  readonly data: Buffer;
}

export interface NativeMpvPlayerHandle {
  libraryPath(): string;
  apiVersion(): string;
  loadFile(
    filePath: string,
    startSec?: number | null,
    endSec?: number | null,
    autoPlay?: boolean | null,
    enableVideo?: boolean | null,
  ): void;
  play(): void;
  pause(): void;
  stop(): void;
  seekSeconds(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPropertyString(name: string, value: string): void;
  getPropertyString(name: string): string | null;
  command(args: string[]): void;
  setVideoViewport(width: number, height: number): void;
  takeVideoFrame(afterSeq: number): NativeVideoFrame | null;
  destroy(): void;
}

export interface NativeScannedMediaRecord {
  readonly filePath: string;
  readonly cueTrackNo: number;
  readonly startMs: number;
  readonly endMs?: number | null;
  readonly mediaType: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly albumArtist?: string | null;
  readonly trackNumber?: number | null;
  readonly year?: number | null;
  readonly genre?: string | null;
  readonly durationMs: number;
  readonly sampleRateHz?: number | null;
  readonly bitDepth?: number | null;
  readonly bitrateKbps?: number | null;
  readonly channels?: number | null;
  readonly artworkHash?: string | null;
  readonly artworkPath?: string | null;
  readonly artworkMime?: string | null;
  readonly fileSize: number;
  readonly mtimeMs: number;
  readonly parseWarning?: string | null;
}

export interface NativeScanBatch {
  readonly tracks: readonly NativeScannedMediaRecord[];
  readonly skippedFiles: number;
  readonly warnings: readonly string[];
}

export interface NativeMetadataWritePatch {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly albumArtist?: string;
  readonly trackNumber?: number;
  readonly year?: number;
  readonly genre?: string;
  readonly lyrics?: string;
}

export interface NativeLyricsReadResult {
  readonly source: 'embedded' | 'sidecar' | 'none';
  readonly format: 'lrc' | 'enhanced-lrc' | 'ttml' | 'plain';
  readonly content: string;
}

export interface NativeCachedArtwork {
  readonly hash: string;
  readonly mimeType: string;
  readonly filePath: string;
  readonly byteLen: number;
  readonly deduplicated: boolean;
}

export interface NativeCueTrack {
  readonly trackNo: number;
  readonly title: string;
  readonly performer: string;
  readonly audioFilePath: string;
  readonly startMs: number;
  readonly endMs?: number | null;
}

export interface NativeParsedCueSheet {
  readonly cuePath: string;
  readonly albumTitle: string;
  readonly albumPerformer: string;
  readonly genre?: string | null;
  readonly date?: string | null;
  readonly referencedAudioFiles: readonly string[];
  readonly tracks: readonly NativeCueTrack[];
}

export interface NativeMediaWatchEvent {
  readonly kind: 'created' | 'modified' | 'removed' | 'renamed';
  readonly paths: readonly string[];
}

export interface NativeFolderWatcherHandle {
  watchFolder(folderPath: string): void;
  unwatchFolder(folderPath: string): void;
  listWatched(): string[];
  stop(): void;
}

export interface NativeAddonBinding {
  getNativeHealth(): NativeEngineHealth;
  probeLibmpvStatus(customPath?: string | null): LibmpvProbeInfo;
  normalizeMediaPath(raw: string): string;
  scanMediaPaths(paths: string[], artworkCacheDir?: string | null): NativeScanBatch;
  readMediaMetadata(filePath: string, artworkCacheDir?: string | null): NativeScannedMediaRecord;
  writeAudioMetadata(filePath: string, patch: NativeMetadataWritePatch): void;
  readLyricsForMedia(filePath: string): NativeLyricsReadResult;
  parseCueSheet(cuePath: string): NativeParsedCueSheet;
  cacheArtworkBytes(cacheDir: string, data: Buffer, mimeType: string): NativeCachedArtwork;
  NativeFolderWatcher: new (
    callback: (err: Error | null, event: NativeMediaWatchEvent) => void,
  ) => NativeFolderWatcherHandle;
  NativeMpvPlayer: new (
    customLibraryPath: string | null | undefined,
    audioNullForTest: boolean | null | undefined,
    callback: (err: Error | null, event: NativeMpvEvent) => void,
  ) => NativeMpvPlayerHandle;
}

const NATIVE_MODULE_DIR = dirname(fileURLToPath(import.meta.url));

let cachedBinding: NativeAddonBinding | null | undefined;

function getBindingCandidateDirs(): readonly string[] {
  const candidates: string[] = [];
  const envDir = process.env.YG_NATIVE_BINDING_DIR;
  if (envDir !== undefined && envDir.trim().length > 0) {
    candidates.push(envDir.trim());
  }

  // 直接包内运行 / Vitest / electron-vite 打包至 apps/desktop/out/main 等场景全覆盖
  candidates.push(resolve(NATIVE_MODULE_DIR, '../binding'));
  candidates.push(resolve(NATIVE_MODULE_DIR, '../../../packages/native/binding'));
  candidates.push(resolve(NATIVE_MODULE_DIR, '../../../../packages/native/binding'));
  candidates.push(resolve(process.cwd(), 'packages/native/binding'));
  candidates.push(resolve(process.cwd(), '../../packages/native/binding'));

  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
    candidates.push(join(resourcesPath, 'native'));
    candidates.push(join(resourcesPath, 'binding'));
  }

  return [...new Set(candidates)];
}

function findCompiledNodeAddon(): string | null {
  const explicitFile = process.env.YG_NATIVE_ADDON_PATH;
  if (explicitFile !== undefined && explicitFile.trim().length > 0 && existsSync(explicitFile)) {
    return explicitFile.trim();
  }

  for (const dir of getBindingCandidateDirs()) {
    if (!existsSync(dir)) {
      continue;
    }
    const entries = readdirSync(dir);
    const exactPlatformArch = entries.find(
      (name) =>
        name.endsWith('.node') && name.includes(process.platform) && name.includes(process.arch),
    );
    if (exactPlatformArch !== undefined) {
      return join(dir, exactPlatformArch);
    }
    const anyNode = entries.find((name) => name.endsWith('.node'));
    if (anyNode !== undefined) {
      return join(dir, anyNode);
    }
  }

  return null;
}

export function loadNativeBinding(): NativeAddonBinding | null {
  if (cachedBinding !== undefined) {
    return cachedBinding;
  }
  const addonPath = findCompiledNodeAddon();
  if (addonPath === null) {
    cachedBinding = null;
    return null;
  }
  const require = createRequire(import.meta.url);
  cachedBinding = require(addonPath) as NativeAddonBinding;
  return cachedBinding;
}

export function requireNativeBinding(): NativeAddonBinding {
  const binding = loadNativeBinding();
  if (binding === null) {
    throw new Error(
      'Native addon @yg-music/native is not built yet. Run "pnpm --filter @yg-music/native run build:debug" first.',
    );
  }
  return binding;
}

export function getNativeEngineHealth(): NativeEngineHealth {
  const binding = loadNativeBinding();
  if (binding !== null) {
    return binding.getNativeHealth();
  }
  return {
    crateName: 'yg-music-native',
    crateVersion: '0.1.0',
    nativeBinaryLoaded: false,
    capabilities: {
      libmpvDirectPlay: false,
      loftyMetadataWrite: false,
      parallelScanner: false,
      watchFolders: false,
      cueParser: false,
      blake3ArtworkCache: false,
    },
  };
}
