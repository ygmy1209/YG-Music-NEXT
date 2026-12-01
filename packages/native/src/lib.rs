//! YG-Music-NEXT Rust 原生引擎骨架。
//! 后续在 Milestone 3/4 接入 napi-rs、lofty 无损标签读写、并行扫描与 libmpv 零拷贝管线。

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NativeHealth {
    pub crate_name: &'static str,
    pub crate_version: &'static str,
}

pub fn health() -> NativeHealth {
    NativeHealth {
        crate_name: env!("CARGO_PKG_NAME"),
        crate_version: env!("CARGO_PKG_VERSION"),
    }
}

/// 跨平台路径分隔符归一化，与 packages/core 的确定性曲目键规则保持一致。
pub fn normalize_media_path(raw: &str) -> String {
    raw.trim().replace('\\', "/")
}

#[cfg(test)]
mod tests {
    use super::{health, normalize_media_path};

    #[test]
    fn reports_crate_health() {
        let status = health();
        assert_eq!(status.crate_name, "yg-music-native");
        assert_eq!(status.crate_version, "0.1.0");
    }

    #[test]
    fn normalizes_windows_and_unix_paths_identically() {
        assert_eq!(
            normalize_media_path(r"  D:\Music\Album\01.flac  "),
            "D:/Music/Album/01.flac"
        );
    }
}
