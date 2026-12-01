/**
 * @yg-music/native — Rust (napi-rs) 原生引擎 TypeScript 契约骨架。
 * Milestone 3 将在此接入 lofty 标签读写、jwalk 并行扫描、blake3 封面去重、
 * notify 目录监控与 libmpv 零拷贝 GPU 纹理管线。
 */
export interface NativeEngineHealth {
  readonly crateName: string;
  readonly crateVersion: string;
  readonly nativeBinaryLoaded: boolean;
  readonly capabilities: {
    readonly libmpvDirectPlay: boolean;
    readonly loftyMetadataWrite: boolean;
    readonly parallelScanner: boolean;
    readonly watchFolders: boolean;
  };
}

export function getNativeEngineHealth(): NativeEngineHealth {
  return {
    crateName: 'yg-music-native',
    crateVersion: '0.1.0',
    nativeBinaryLoaded: false,
    capabilities: {
      libmpvDirectPlay: false,
      loftyMetadataWrite: false,
      parallelScanner: false,
      watchFolders: false,
    },
  };
}
