use std::fs;
use std::path::{Path, PathBuf};

/// 跨平台路径分隔符归一化，与 packages/core 的确定性曲目键规则保持一致。
pub fn normalize_media_path(raw: &str) -> String {
    raw.trim().replace('\\', "/")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CueTrackEntry {
    pub track_no: u32,
    pub title: String,
    pub performer: String,
    pub audio_file_path: String,
    pub start_ms: u64,
    pub end_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCueSheet {
    pub cue_path: String,
    pub album_title: String,
    pub album_performer: String,
    pub genre: Option<String>,
    pub date: Option<String>,
    pub referenced_audio_files: Vec<String>,
    pub tracks: Vec<CueTrackEntry>,
}

/// 将 CUE `mm:ss:ff`（每 1 秒 75 帧）精确换算为毫秒。
pub fn parse_cue_timestamp_ms(raw: &str) -> Option<u64> {
    let mut parts = raw.trim().split(':');
    let minutes: u64 = parts.next()?.parse().ok()?;
    let seconds: u64 = parts.next()?.parse().ok()?;
    let frames: u64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || seconds >= 60 || frames >= 75 {
        return None;
    }
    let frame_ms = (frames * 1000 + 37) / 75;
    Some((minutes * 60 + seconds) * 1000 + frame_ms)
}

fn unquote(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        trimmed.to_string()
    }
}

fn parse_file_directive(rest: &str) -> Option<String> {
    let trimmed = rest.trim();
    if let Some(after_open) = trimmed.strip_prefix('"') {
        let close_idx = after_open.find('"')?;
        return Some(after_open[..close_idx].to_string());
    }
    trimmed.split_whitespace().next().map(ToString::to_string)
}

/// 解析 .cue 文本内容，并基于 cue 所在目录解析关联音频文件的完整路径。
pub fn parse_cue_content(cue_path: &Path, content: &str) -> ParsedCueSheet {
    let base_dir = cue_path.parent().unwrap_or_else(|| Path::new("."));
    let clean_content = content.strip_prefix('\u{feff}').unwrap_or(content);

    let mut album_title = String::new();
    let mut album_performer = String::new();
    let mut genre: Option<String> = None;
    let mut date: Option<String> = None;
    let mut current_file: Option<String> = None;
    let mut referenced_audio_files: Vec<String> = Vec::new();

    struct RawTrack {
        track_no: u32,
        title: Option<String>,
        performer: Option<String>,
        audio_file_path: String,
        index01_ms: Option<u64>,
        index00_ms: Option<u64>,
    }

    let mut raw_tracks: Vec<RawTrack> = Vec::new();

    for line in clean_content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let mut tokens = trimmed.splitn(2, char::is_whitespace);
        let keyword = tokens.next().unwrap_or_default().to_ascii_uppercase();
        let rest = tokens.next().unwrap_or_default().trim();

        match keyword.as_str() {
            "REM" => {
                let mut rem_parts = rest.splitn(2, char::is_whitespace);
                let rem_key = rem_parts.next().unwrap_or_default().to_ascii_uppercase();
                let rem_val = unquote(rem_parts.next().unwrap_or_default());
                if rem_key == "GENRE" && !rem_val.is_empty() {
                    genre = Some(rem_val);
                } else if rem_key == "DATE" && !rem_val.is_empty() {
                    date = Some(rem_val);
                }
            }
            "FILE" => {
                if let Some(rel_name) = parse_file_directive(rest) {
                    let resolved: PathBuf = base_dir.join(&rel_name);
                    let normalized = normalize_media_path(&resolved.to_string_lossy());
                    if !referenced_audio_files.contains(&normalized) {
                        referenced_audio_files.push(normalized.clone());
                    }
                    current_file = Some(normalized);
                }
            }
            "TRACK" => {
                let mut track_parts = rest.split_whitespace();
                let track_no = track_parts
                    .next()
                    .and_then(|s| s.parse::<u32>().ok())
                    .unwrap_or(0);
                let track_kind = track_parts.next().unwrap_or_default().to_ascii_uppercase();
                if track_no > 0
                    && track_kind == "AUDIO"
                    && let Some(ref audio_file) = current_file
                {
                    raw_tracks.push(RawTrack {
                        track_no,
                        title: None,
                        performer: None,
                        audio_file_path: audio_file.clone(),
                        index01_ms: None,
                        index00_ms: None,
                    });
                }
            }
            "TITLE" => {
                let value = unquote(rest);
                if let Some(last_track) = raw_tracks.last_mut() {
                    last_track.title = Some(value);
                } else if album_title.is_empty() {
                    album_title = value;
                }
            }
            "PERFORMER" => {
                let value = unquote(rest);
                if let Some(last_track) = raw_tracks.last_mut() {
                    last_track.performer = Some(value);
                } else if album_performer.is_empty() {
                    album_performer = value;
                }
            }
            "INDEX" => {
                let mut idx_parts = rest.split_whitespace();
                let idx_no = idx_parts.next().unwrap_or_default();
                let ts_str = idx_parts.next().unwrap_or_default();
                if let (Some(last_track), Some(ms)) =
                    (raw_tracks.last_mut(), parse_cue_timestamp_ms(ts_str))
                {
                    if idx_no == "01" {
                        last_track.index01_ms = Some(ms);
                    } else if idx_no == "00" {
                        last_track.index00_ms = Some(ms);
                    }
                }
            }
            _ => {}
        }
    }

    let mut tracks: Vec<CueTrackEntry> = Vec::with_capacity(raw_tracks.len());
    for i in 0..raw_tracks.len() {
        let current = &raw_tracks[i];
        let start_ms = current.index01_ms.or(current.index00_ms).unwrap_or(0);

        let end_ms = raw_tracks.get(i + 1).and_then(|next| {
            if next.audio_file_path == current.audio_file_path {
                next.index00_ms.or(next.index01_ms)
            } else {
                None
            }
        });

        let title = current
            .title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("Track {:02}", current.track_no));
        let performer = current
            .performer
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| album_performer.clone());

        tracks.push(CueTrackEntry {
            track_no: current.track_no,
            title,
            performer,
            audio_file_path: current.audio_file_path.clone(),
            start_ms,
            end_ms,
        });
    }

    ParsedCueSheet {
        cue_path: normalize_media_path(&cue_path.to_string_lossy()),
        album_title,
        album_performer,
        genre,
        date,
        referenced_audio_files,
        tracks,
    }
}

pub fn parse_cue_file(cue_path: &Path) -> Result<ParsedCueSheet, String> {
    let raw_bytes = fs::read(cue_path)
        .map_err(|err| format!("Failed to read CUE file '{}': {err}", cue_path.display()))?;
    let content = String::from_utf8_lossy(&raw_bytes);
    Ok(parse_cue_content(cue_path, &content))
}
