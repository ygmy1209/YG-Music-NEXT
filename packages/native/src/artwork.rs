use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::cue::normalize_media_path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedArtwork {
    pub hash: String,
    pub mime_type: String,
    pub file_path: String,
    pub byte_len: u64,
    pub deduplicated: bool,
}

pub fn mime_to_extension(mime_type: &str) -> &'static str {
    let lower = mime_type.trim().to_ascii_lowercase();
    match lower.as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/avif" => "avif",
        _ => "bin",
    }
}

/// 基于 BLAKE3 内容哈希将内嵌封面去重写入缓存目录：
/// - 相同封面字节仅落盘一次，跨专辑曲目共享同一文件；
/// - 使用临时文件 + 原子 rename 避免并发扫描写入损坏。
pub fn cache_artwork_bytes(
    cache_dir: &Path,
    bytes: &[u8],
    mime_type: &str,
) -> Result<CachedArtwork, String> {
    if bytes.is_empty() {
        return Err("Artwork bytes cannot be empty".to_string());
    }

    fs::create_dir_all(cache_dir).map_err(|err| {
        format!(
            "Failed to create artwork cache dir '{}': {err}",
            cache_dir.display()
        )
    })?;

    let hash = blake3::hash(bytes).to_hex().to_string();
    let ext = mime_to_extension(mime_type);
    let target_path = cache_dir.join(format!("{hash}.{ext}"));
    let normalized_target = normalize_media_path(&target_path.to_string_lossy());

    if target_path.exists() {
        return Ok(CachedArtwork {
            hash,
            mime_type: mime_type.to_string(),
            file_path: normalized_target,
            byte_len: bytes.len() as u64,
            deduplicated: true,
        });
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_path = cache_dir.join(format!("{hash}.{nonce}.{}.tmp", std::process::id()));

    fs::write(&temp_path, bytes).map_err(|err| {
        format!(
            "Failed to write temporary artwork '{}': {err}",
            temp_path.display()
        )
    })?;

    if let Err(rename_err) = fs::rename(&temp_path, &target_path) {
        let _ = fs::remove_file(&temp_path);
        // 并发线程若抢先落盘同一哈希文件，则视作去重命中
        if target_path.exists() {
            return Ok(CachedArtwork {
                hash,
                mime_type: mime_type.to_string(),
                file_path: normalized_target,
                byte_len: bytes.len() as u64,
                deduplicated: true,
            });
        }
        return Err(format!(
            "Failed to atomically commit artwork '{}': {rename_err}",
            target_path.display()
        ));
    }

    Ok(CachedArtwork {
        hash,
        mime_type: mime_type.to_string(),
        file_path: normalized_target,
        byte_len: bytes.len() as u64,
        deduplicated: false,
    })
}
