use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use lofty::config::WriteOptions;
use lofty::file::TaggedFile;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagItem};

use crate::artwork::cache_artwork_bytes;
use crate::cue::normalize_media_path;

pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "m4a", "aac", "ogg", "opus", "wav", "aiff", "aif", "ape", "wv", "dsf", "dff",
    "wma", "tak", "tta", "mka", "alac", "mpc",
];

pub const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "mov", "avi", "webm", "wmv", "flv", "ts", "m2ts", "rmvb", "mpg", "mpeg", "m4v",
    "vob",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Audio,
    Video,
}

impl MediaKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Audio => "audio",
            Self::Video => "video",
        }
    }
}

pub fn classify_media_extension(path: &Path) -> Option<MediaKind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if AUDIO_EXTENSIONS.contains(&ext.as_str()) {
        return Some(MediaKind::Audio);
    }
    if VIDEO_EXTENSIONS.contains(&ext.as_str()) {
        return Some(MediaKind::Video);
    }
    None
}

pub fn is_cue_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cue"))
}

pub fn is_lyrics_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lrc") || ext.eq_ignore_ascii_case("ttml"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedMediaRecord {
    pub file_path: String,
    pub cue_track_no: u32,
    pub start_ms: u64,
    pub end_ms: Option<u64>,
    pub media_type: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: Option<String>,
    pub track_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u32>,
    pub bitrate_kbps: Option<u32>,
    pub channels: Option<u32>,
    pub artwork_hash: Option<String>,
    pub artwork_path: Option<String>,
    pub artwork_mime: Option<String>,
    pub file_size: u64,
    pub mtime_ms: u64,
    pub parse_warning: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct MetadataWritePatch {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub lyrics: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LyricsReadResult {
    pub source: String,
    pub format: String,
    pub content: String,
}

/// 文件名智能兜底解析：优先按 `歌名 - 歌手` / `歌手 - 歌名` 拆解无标签文件。
pub fn fallback_title_artist_from_filename(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Unknown Track");

    if let Some((left, right)) = stem.split_once(" - ") {
        let l = left.trim();
        let r = right.trim();
        if !l.is_empty() && !r.is_empty() {
            return (l.to_string(), r.to_string());
        }
    }
    (stem.to_string(), String::new())
}

fn read_file_stat(path: &Path) -> Result<(u64, u64), String> {
    let meta = fs::metadata(path)
        .map_err(|err| format!("Failed to stat file '{}': {err}", path.display()))?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok((meta.len(), mtime_ms))
}

fn open_tagged_file(path: &Path) -> Result<TaggedFile, String> {
    let probed = Probe::open(path).map_err(|err| err.to_string())?;
    let guessed = probed.guess_file_type().map_err(|err| err.to_string())?;
    guessed.read().map_err(|err| err.to_string())
}

fn extract_embedded_lyrics_from_tag(tag: &Tag) -> Option<String> {
    tag.get_string(&ItemKey::Lyrics)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn detect_lyrics_format(content: &str, ext_hint: Option<&str>) -> &'static str {
    if ext_hint.is_some_and(|e| e.eq_ignore_ascii_case("ttml")) || content.contains("<tt") {
        return "ttml";
    }
    if content.contains('<') && content.contains('>') && content.contains('[') {
        return "enhanced-lrc";
    }
    if content.contains('[') && content.contains(':') {
        return "lrc";
    }
    "plain"
}

/// 读取单个本地音视频文件的元数据与内嵌封面（可选 BLAKE3 去重落盘缓存）。
/// 遇到损坏文件或不兼容容器时返回可读告警而非中断整个曲库扫描。
pub fn read_media_metadata(
    path: &Path,
    artwork_cache_dir: Option<&Path>,
) -> Result<ScannedMediaRecord, String> {
    let kind = classify_media_extension(path)
        .ok_or_else(|| format!("Unsupported media extension for '{}'", path.display()))?;
    let (file_size, mtime_ms) = read_file_stat(path)?;
    let (fallback_title, fallback_artist) = fallback_title_artist_from_filename(path);

    let mut record = ScannedMediaRecord {
        file_path: normalize_media_path(&path.to_string_lossy()),
        cue_track_no: 0,
        start_ms: 0,
        end_ms: None,
        media_type: kind.as_str().to_string(),
        title: fallback_title,
        artist: fallback_artist,
        album: String::new(),
        album_artist: None,
        track_number: None,
        year: None,
        genre: None,
        duration_ms: 0,
        sample_rate_hz: None,
        bit_depth: None,
        bitrate_kbps: None,
        channels: None,
        artwork_hash: None,
        artwork_path: None,
        artwork_mime: None,
        file_size,
        mtime_ms,
        parse_warning: None,
    };

    let tagged_file = match open_tagged_file(path) {
        Ok(file) => file,
        Err(err) => {
            record.parse_warning = Some(err);
            return Ok(record);
        }
    };

    let props = tagged_file.properties();
    record.duration_ms = props.duration().as_millis() as u64;
    record.sample_rate_hz = props.sample_rate();
    record.bit_depth = props.bit_depth().map(u32::from);
    record.bitrate_kbps = props.audio_bitrate().or_else(|| props.overall_bitrate());
    record.channels = props.channels().map(u32::from);

    if let Some(tag) = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())
    {
        if let Some(title) = tag
            .title()
            .map(|v| v.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            record.title = title;
        }
        if let Some(artist) = tag
            .artist()
            .map(|v| v.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            record.artist = artist;
        }
        if let Some(album) = tag
            .album()
            .map(|v| v.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            record.album = album;
        }
        record.album_artist = tag
            .get_string(&ItemKey::AlbumArtist)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        record.track_number = tag.track();
        record.year = tag.year();
        record.genre = tag
            .genre()
            .map(|v| v.trim().to_string())
            .filter(|s| !s.is_empty());

        let pictures = tag.pictures();
        let chosen_pic = pictures
            .iter()
            .find(|pic| pic.pic_type() == PictureType::CoverFront)
            .or_else(|| pictures.first());

        if let Some(pic) = chosen_pic {
            let mime = pic
                .mime_type()
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| "image/jpeg".to_string());
            if let Some(cache_dir) = artwork_cache_dir {
                if let Ok(cached) = cache_artwork_bytes(cache_dir, pic.data(), &mime) {
                    record.artwork_hash = Some(cached.hash);
                    record.artwork_path = Some(cached.file_path);
                    record.artwork_mime = Some(cached.mime_type);
                }
            } else {
                record.artwork_hash = Some(blake3::hash(pic.data()).to_hex().to_string());
                record.artwork_mime = Some(mime);
            }
        }
    }

    Ok(record)
}

/// 读取歌词：优先检查文件内嵌歌词，其次查找同名外置 `.ttml` / `.lrc` 文件。
pub fn read_lyrics_for_media(path: &Path) -> LyricsReadResult {
    if let Ok(tagged_file) = open_tagged_file(path)
        && let Some(tag) = tagged_file
            .primary_tag()
            .or_else(|| tagged_file.first_tag())
        && let Some(embedded) = extract_embedded_lyrics_from_tag(tag)
    {
        let format = detect_lyrics_format(&embedded, None).to_string();
        return LyricsReadResult {
            source: "embedded".to_string(),
            format,
            content: embedded,
        };
    }

    for ext in ["ttml", "lrc"] {
        let sidecar = path.with_extension(ext);
        if sidecar.exists()
            && let Ok(raw_bytes) = fs::read(&sidecar)
        {
            let text = String::from_utf8_lossy(&raw_bytes)
                .trim_start_matches('\u{feff}')
                .to_string();
            if !text.trim().is_empty() {
                let format = detect_lyrics_format(&text, Some(ext)).to_string();
                return LyricsReadResult {
                    source: "sidecar".to_string(),
                    format,
                    content: text,
                };
            }
        }
    }

    LyricsReadResult {
        source: "none".to_string(),
        format: "plain".to_string(),
        content: String::new(),
    }
}

/// 无损元数据直写（支持 MP3/FLAC/M4A/Opus/Ogg/WAV/AIFF/APE/WavPack/DSF 等）：
/// 若源文件已移动或删除则直接拒绝写入。
pub fn write_audio_metadata(path: &Path, patch: &MetadataWritePatch) -> Result<(), String> {
    if !path.exists() {
        return Err(format!(
            "Source media file does not exist: '{}'",
            path.display()
        ));
    }

    let mut tagged_file = open_tagged_file(path)
        .map_err(|err| format!("Failed to parse tags for '{}': {err}", path.display()))?;

    let primary_type = tagged_file.primary_tag_type();
    if tagged_file.primary_tag().is_none() {
        tagged_file.insert_tag(Tag::new(primary_type));
    }

    let tag = tagged_file.primary_tag_mut().ok_or_else(|| {
        format!(
            "Target format '{}' does not support writable tags",
            path.display()
        )
    })?;

    if let Some(ref title) = patch.title {
        tag.set_title(title.clone());
    }
    if let Some(ref artist) = patch.artist {
        tag.set_artist(artist.clone());
    }
    if let Some(ref album) = patch.album {
        tag.set_album(album.clone());
    }
    if let Some(ref album_artist) = patch.album_artist {
        tag.insert_text(ItemKey::AlbumArtist, album_artist.clone());
    }
    if let Some(track_no) = patch.track_number {
        tag.set_track(track_no);
    }
    if let Some(year) = patch.year {
        tag.set_year(year);
    }
    if let Some(ref genre) = patch.genre {
        tag.set_genre(genre.clone());
    }
    if let Some(ref lyrics) = patch.lyrics {
        tag.remove_key(&ItemKey::Lyrics);
        if !lyrics.is_empty() {
            tag.insert(TagItem::new(
                ItemKey::Lyrics,
                ItemValue::Text(lyrics.clone()),
            ));
        }
    }

    tag.save_to_path(path, WriteOptions::default())
        .map_err(|err| format!("Failed to write tags to '{}': {err}", path.display()))?;

    Ok(())
}
