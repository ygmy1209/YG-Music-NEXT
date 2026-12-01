use std::path::Path;
#[cfg(not(feature = "test-noop"))]
use std::sync::Mutex;

use napi::bindgen_prelude::{Buffer, Error, Result};
#[cfg(not(feature = "test-noop"))]
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;

use crate::artwork::{CachedArtwork, cache_artwork_bytes as cache_artwork_bytes_impl};
use crate::cue::{
    CueTrackEntry, ParsedCueSheet, normalize_media_path as normalize_media_path_impl,
    parse_cue_file,
};
use crate::metadata::{
    LyricsReadResult, MetadataWritePatch, ScannedMediaRecord,
    read_lyrics_for_media as read_lyrics_impl, read_media_metadata as read_media_metadata_impl,
    write_audio_metadata as write_audio_metadata_impl,
};
use crate::scanner::{ScanBatchResult, scan_media_paths as scan_media_paths_impl};
#[cfg(not(feature = "test-noop"))]
use crate::watcher::MediaFolderWatcher;
use crate::watcher::MediaWatchEvent;

#[napi(object)]
pub struct NativeCapabilitiesDto {
    pub libmpv_direct_play: bool,
    pub lofty_metadata_write: bool,
    pub parallel_scanner: bool,
    pub watch_folders: bool,
    pub cue_parser: bool,
    pub blake3_artwork_cache: bool,
}

#[napi(object)]
pub struct NativeHealthDto {
    pub crate_name: String,
    pub crate_version: String,
    pub native_binary_loaded: bool,
    pub capabilities: NativeCapabilitiesDto,
}

#[napi(object)]
pub struct ScannedMediaRecordDto {
    pub file_path: String,
    pub cue_track_no: u32,
    pub start_ms: f64,
    pub end_ms: Option<f64>,
    pub media_type: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: Option<String>,
    pub track_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: f64,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u32>,
    pub bitrate_kbps: Option<u32>,
    pub channels: Option<u32>,
    pub artwork_hash: Option<String>,
    pub artwork_path: Option<String>,
    pub artwork_mime: Option<String>,
    pub file_size: f64,
    pub mtime_ms: f64,
    pub parse_warning: Option<String>,
}

impl From<ScannedMediaRecord> for ScannedMediaRecordDto {
    fn from(value: ScannedMediaRecord) -> Self {
        Self {
            file_path: value.file_path,
            cue_track_no: value.cue_track_no,
            start_ms: value.start_ms as f64,
            end_ms: value.end_ms.map(|v| v as f64),
            media_type: value.media_type,
            title: value.title,
            artist: value.artist,
            album: value.album,
            album_artist: value.album_artist,
            track_number: value.track_number,
            year: value.year,
            genre: value.genre,
            duration_ms: value.duration_ms as f64,
            sample_rate_hz: value.sample_rate_hz,
            bit_depth: value.bit_depth,
            bitrate_kbps: value.bitrate_kbps,
            channels: value.channels,
            artwork_hash: value.artwork_hash,
            artwork_path: value.artwork_path,
            artwork_mime: value.artwork_mime,
            file_size: value.file_size as f64,
            mtime_ms: value.mtime_ms as f64,
            parse_warning: value.parse_warning,
        }
    }
}

#[napi(object)]
pub struct ScanBatchDto {
    pub tracks: Vec<ScannedMediaRecordDto>,
    pub skipped_files: u32,
    pub warnings: Vec<String>,
}

impl From<ScanBatchResult> for ScanBatchDto {
    fn from(value: ScanBatchResult) -> Self {
        Self {
            tracks: value.tracks.into_iter().map(Into::into).collect(),
            skipped_files: value.skipped_files,
            warnings: value.warnings,
        }
    }
}

#[napi(object)]
pub struct MetadataWritePatchDto {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub lyrics: Option<String>,
}

impl From<MetadataWritePatchDto> for MetadataWritePatch {
    fn from(value: MetadataWritePatchDto) -> Self {
        Self {
            title: value.title,
            artist: value.artist,
            album: value.album,
            album_artist: value.album_artist,
            track_number: value.track_number,
            year: value.year,
            genre: value.genre,
            lyrics: value.lyrics,
        }
    }
}

#[napi(object)]
pub struct LyricsReadDto {
    pub source: String,
    pub format: String,
    pub content: String,
}

impl From<LyricsReadResult> for LyricsReadDto {
    fn from(value: LyricsReadResult) -> Self {
        Self {
            source: value.source,
            format: value.format,
            content: value.content,
        }
    }
}

#[napi(object)]
pub struct CachedArtworkDto {
    pub hash: String,
    pub mime_type: String,
    pub file_path: String,
    pub byte_len: f64,
    pub deduplicated: bool,
}

impl From<CachedArtwork> for CachedArtworkDto {
    fn from(value: CachedArtwork) -> Self {
        Self {
            hash: value.hash,
            mime_type: value.mime_type,
            file_path: value.file_path,
            byte_len: value.byte_len as f64,
            deduplicated: value.deduplicated,
        }
    }
}

#[napi(object)]
pub struct CueTrackDto {
    pub track_no: u32,
    pub title: String,
    pub performer: String,
    pub audio_file_path: String,
    pub start_ms: f64,
    pub end_ms: Option<f64>,
}

impl From<CueTrackEntry> for CueTrackDto {
    fn from(value: CueTrackEntry) -> Self {
        Self {
            track_no: value.track_no,
            title: value.title,
            performer: value.performer,
            audio_file_path: value.audio_file_path,
            start_ms: value.start_ms as f64,
            end_ms: value.end_ms.map(|v| v as f64),
        }
    }
}

#[napi(object)]
pub struct ParsedCueSheetDto {
    pub cue_path: String,
    pub album_title: String,
    pub album_performer: String,
    pub genre: Option<String>,
    pub date: Option<String>,
    pub referenced_audio_files: Vec<String>,
    pub tracks: Vec<CueTrackDto>,
}

impl From<ParsedCueSheet> for ParsedCueSheetDto {
    fn from(value: ParsedCueSheet) -> Self {
        Self {
            cue_path: value.cue_path,
            album_title: value.album_title,
            album_performer: value.album_performer,
            genre: value.genre,
            date: value.date,
            referenced_audio_files: value.referenced_audio_files,
            tracks: value.tracks.into_iter().map(Into::into).collect(),
        }
    }
}

#[napi(object)]
pub struct MediaWatchEventDto {
    pub kind: String,
    pub paths: Vec<String>,
}

impl From<MediaWatchEvent> for MediaWatchEventDto {
    fn from(value: MediaWatchEvent) -> Self {
        Self {
            kind: value.kind,
            paths: value.paths,
        }
    }
}

#[napi]
pub fn get_native_health() -> NativeHealthDto {
    NativeHealthDto {
        crate_name: env!("CARGO_PKG_NAME").to_string(),
        crate_version: env!("CARGO_PKG_VERSION").to_string(),
        native_binary_loaded: true,
        capabilities: NativeCapabilitiesDto {
            libmpv_direct_play: false,
            lofty_metadata_write: true,
            parallel_scanner: true,
            watch_folders: true,
            cue_parser: true,
            blake3_artwork_cache: true,
        },
    }
}

#[napi]
pub fn normalize_media_path(raw: String) -> String {
    normalize_media_path_impl(&raw)
}

#[napi]
pub fn scan_media_paths(paths: Vec<String>, artwork_cache_dir: Option<String>) -> ScanBatchDto {
    let cache_ref = artwork_cache_dir.as_deref().map(Path::new);
    scan_media_paths_impl(&paths, cache_ref).into()
}

#[napi]
pub fn read_media_metadata(
    file_path: String,
    artwork_cache_dir: Option<String>,
) -> Result<ScannedMediaRecordDto> {
    let cache_ref = artwork_cache_dir.as_deref().map(Path::new);
    read_media_metadata_impl(Path::new(&file_path), cache_ref)
        .map(Into::into)
        .map_err(Error::from_reason)
}

#[napi]
pub fn write_audio_metadata(file_path: String, patch: MetadataWritePatchDto) -> Result<()> {
    write_audio_metadata_impl(Path::new(&file_path), &patch.into()).map_err(Error::from_reason)
}

#[napi]
pub fn read_lyrics_for_media(file_path: String) -> LyricsReadDto {
    read_lyrics_impl(Path::new(&file_path)).into()
}

#[napi]
pub fn parse_cue_sheet(cue_path: String) -> Result<ParsedCueSheetDto> {
    parse_cue_file(Path::new(&cue_path))
        .map(Into::into)
        .map_err(Error::from_reason)
}

#[napi]
pub fn cache_artwork_bytes(
    cache_dir: String,
    data: Buffer,
    mime_type: String,
) -> Result<CachedArtworkDto> {
    cache_artwork_bytes_impl(Path::new(&cache_dir), data.as_ref(), &mime_type)
        .map(Into::into)
        .map_err(Error::from_reason)
}

#[cfg(not(feature = "test-noop"))]
#[napi]
pub struct NativeFolderWatcher {
    inner: Mutex<Option<MediaFolderWatcher>>,
}

#[cfg(not(feature = "test-noop"))]
#[napi]
impl NativeFolderWatcher {
    #[napi(constructor)]
    pub fn new(callback: ThreadsafeFunction<MediaWatchEventDto, ()>) -> Result<Self> {
        let watcher = MediaFolderWatcher::new(move |event| {
            callback.call(Ok(event.into()), ThreadsafeFunctionCallMode::NonBlocking);
        })
        .map_err(Error::from_reason)?;

        Ok(Self {
            inner: Mutex::new(Some(watcher)),
        })
    }

    #[napi]
    pub fn watch_folder(&self, folder_path: String) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("Watcher lock poisoned"))?;
        let watcher = guard
            .as_mut()
            .ok_or_else(|| Error::from_reason("Watcher already stopped"))?;
        watcher
            .watch_folder(Path::new(&folder_path))
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn unwatch_folder(&self, folder_path: String) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("Watcher lock poisoned"))?;
        let watcher = guard
            .as_mut()
            .ok_or_else(|| Error::from_reason("Watcher already stopped"))?;
        watcher
            .unwatch_folder(Path::new(&folder_path))
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn list_watched(&self) -> Result<Vec<String>> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("Watcher lock poisoned"))?;
        Ok(guard
            .as_ref()
            .map(MediaFolderWatcher::list_watched)
            .unwrap_or_default())
    }

    #[napi]
    pub fn stop(&self) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("Watcher lock poisoned"))?;
        guard.take();
        Ok(())
    }
}
