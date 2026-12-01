use std::collections::HashSet;
use std::path::{Path, PathBuf};

use jwalk::WalkDir;

use crate::cue::{normalize_media_path, parse_cue_file};
use crate::metadata::{
    ScannedMediaRecord, classify_media_extension, is_cue_extension, read_media_metadata,
};

#[derive(Debug, Clone)]
pub struct ScanBatchResult {
    pub tracks: Vec<ScannedMediaRecord>,
    pub skipped_files: u32,
    pub warnings: Vec<String>,
}

fn collect_candidate_files(inputs: &[String]) -> (Vec<PathBuf>, Vec<PathBuf>, Vec<String>) {
    let mut cue_files: Vec<PathBuf> = Vec::new();
    let mut media_files: Vec<PathBuf> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for raw in inputs {
        let path = PathBuf::from(raw);
        if !path.exists() {
            warnings.push(format!("Path does not exist: {raw}"));
            continue;
        }

        if path.is_file() {
            let norm = normalize_media_path(&path.to_string_lossy());
            if seen.insert(norm) {
                if is_cue_extension(&path) {
                    cue_files.push(path);
                } else if classify_media_extension(&path).is_some() {
                    media_files.push(path);
                }
            }
            continue;
        }

        for entry_res in WalkDir::new(&path).skip_hidden(true).follow_links(false) {
            match entry_res {
                Ok(entry) => {
                    if !entry.file_type().is_file() {
                        continue;
                    }
                    let file_path = entry.path();
                    let norm = normalize_media_path(&file_path.to_string_lossy());
                    if !seen.insert(norm) {
                        continue;
                    }
                    if is_cue_extension(&file_path) {
                        cue_files.push(file_path);
                    } else if classify_media_extension(&file_path).is_some() {
                        media_files.push(file_path);
                    }
                }
                Err(err) => {
                    warnings.push(format!("Directory traversal error: {err}"));
                }
            }
        }
    }

    cue_files.sort();
    media_files.sort();
    (cue_files, media_files, warnings)
}

/// 并行递归扫描本地媒体文件与文件夹：
/// 1. 优先解析 `.cue` 整轨镜像，展开为带精确毫秒起止偏移的虚拟分轨，避免母文件被重复入库；
/// 2. 逐文件解析元数据与 BLAKE3 封面缓存，损坏文件记录告警但不中断整体导入。
pub fn scan_media_paths(inputs: &[String], artwork_cache_dir: Option<&Path>) -> ScanBatchResult {
    let (cue_files, media_files, mut warnings) = collect_candidate_files(inputs);
    let mut tracks: Vec<ScannedMediaRecord> = Vec::new();
    let mut cue_claimed_audio_files: HashSet<String> = HashSet::new();
    let mut skipped_files: u32 = 0;

    for cue_path in &cue_files {
        match parse_cue_file(cue_path) {
            Ok(sheet) => {
                if sheet.tracks.is_empty() {
                    warnings.push(format!("CUE sheet has no AUDIO tracks: {}", sheet.cue_path));
                    continue;
                }

                for ref_audio in &sheet.referenced_audio_files {
                    if Path::new(ref_audio).exists() {
                        cue_claimed_audio_files.insert(ref_audio.to_ascii_lowercase());
                    }
                }

                for cue_track in sheet.tracks {
                    let audio_path = Path::new(&cue_track.audio_file_path);
                    if !audio_path.exists() {
                        warnings.push(format!(
                            "CUE referenced audio missing: {}",
                            cue_track.audio_file_path
                        ));
                        skipped_files += 1;
                        continue;
                    }

                    let base_meta = match read_media_metadata(audio_path, artwork_cache_dir) {
                        Ok(meta) => meta,
                        Err(err) => {
                            warnings.push(err);
                            skipped_files += 1;
                            continue;
                        }
                    };

                    let computed_duration_ms = match cue_track.end_ms {
                        Some(end_ms) => end_ms.saturating_sub(cue_track.start_ms),
                        None => base_meta.duration_ms.saturating_sub(cue_track.start_ms),
                    };

                    let album_name = if !sheet.album_title.is_empty() {
                        sheet.album_title.clone()
                    } else {
                        base_meta.album.clone()
                    };

                    let artist_name = if !cue_track.performer.is_empty() {
                        cue_track.performer
                    } else if !sheet.album_performer.is_empty() {
                        sheet.album_performer.clone()
                    } else {
                        base_meta.artist.clone()
                    };

                    tracks.push(ScannedMediaRecord {
                        file_path: normalize_media_path(&audio_path.to_string_lossy()),
                        cue_track_no: cue_track.track_no,
                        start_ms: cue_track.start_ms,
                        end_ms: cue_track.end_ms,
                        media_type: "audio".to_string(),
                        title: cue_track.title,
                        artist: artist_name,
                        album: album_name,
                        album_artist: if sheet.album_performer.is_empty() {
                            base_meta.album_artist
                        } else {
                            Some(sheet.album_performer.clone())
                        },
                        track_number: Some(cue_track.track_no),
                        year: sheet
                            .date
                            .as_deref()
                            .and_then(|d| d.get(..4))
                            .and_then(|y| y.parse::<u32>().ok())
                            .or(base_meta.year),
                        genre: sheet.genre.clone().or(base_meta.genre),
                        duration_ms: computed_duration_ms,
                        sample_rate_hz: base_meta.sample_rate_hz,
                        bit_depth: base_meta.bit_depth,
                        bitrate_kbps: base_meta.bitrate_kbps,
                        channels: base_meta.channels,
                        artwork_hash: base_meta.artwork_hash,
                        artwork_path: base_meta.artwork_path,
                        artwork_mime: base_meta.artwork_mime,
                        file_size: base_meta.file_size,
                        mtime_ms: base_meta.mtime_ms,
                        parse_warning: base_meta.parse_warning,
                    });
                }
            }
            Err(err) => {
                warnings.push(err);
                skipped_files += 1;
            }
        }
    }

    for media_path in &media_files {
        let norm_lower = normalize_media_path(&media_path.to_string_lossy()).to_ascii_lowercase();
        if cue_claimed_audio_files.contains(&norm_lower) {
            continue;
        }
        match read_media_metadata(media_path, artwork_cache_dir) {
            Ok(record) => {
                if let Some(ref warn) = record.parse_warning {
                    warnings.push(format!("{}: {warn}", record.file_path));
                }
                tracks.push(record);
            }
            Err(err) => {
                warnings.push(err);
                skipped_files += 1;
            }
        }
    }

    ScanBatchResult {
        tracks,
        skipped_files,
        warnings,
    }
}
