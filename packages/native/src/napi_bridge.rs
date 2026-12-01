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
#[cfg(not(feature = "test-noop"))]
use crate::mpv::MpvPlayer;
use crate::mpv::{
    LibmpvProbeInfo, MpvEventRecord, VideoFrameSnapshot, probe_libmpv as probe_libmpv_impl,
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

#[napi(object)]
pub struct LibmpvProbeDto {
    pub available: bool,
    pub library_path: Option<String>,
    pub api_version: Option<String>,
    pub error: Option<String>,
}

impl From<LibmpvProbeInfo> for LibmpvProbeDto {
    fn from(value: LibmpvProbeInfo) -> Self {
        Self {
            available: value.available,
            library_path: value.library_path,
            api_version: value.api_version,
            error: value.error,
        }
    }
}

#[napi(object)]
pub struct NativeMpvEventDto {
    pub kind: String,
    pub position_ms: Option<f64>,
    pub duration_ms: Option<f64>,
    pub paused: Option<bool>,
    pub reason: Option<String>,
    pub error: Option<String>,
    pub video_width: Option<u32>,
    pub video_height: Option<u32>,
    pub json_payload: Option<String>,
}

impl From<MpvEventRecord> for NativeMpvEventDto {
    fn from(value: MpvEventRecord) -> Self {
        Self {
            kind: value.kind,
            position_ms: value.position_ms,
            duration_ms: value.duration_ms,
            paused: value.paused,
            reason: value.reason,
            error: value.error,
            video_width: value.video_width,
            video_height: value.video_height,
            json_payload: value.json_payload,
        }
    }
}

#[napi(object)]
pub struct NativeVideoFrameDto {
    pub width: u32,
    pub height: u32,
    pub seq: f64,
    pub data: Buffer,
}

impl From<VideoFrameSnapshot> for NativeVideoFrameDto {
    fn from(value: VideoFrameSnapshot) -> Self {
        Self {
            width: value.width,
            height: value.height,
            seq: value.seq as f64,
            data: Buffer::from(value.rgba),
        }
    }
}

#[napi]
pub fn get_native_health() -> NativeHealthDto {
    let mpv_probe = probe_libmpv_impl(None);
    NativeHealthDto {
        crate_name: env!("CARGO_PKG_NAME").to_string(),
        crate_version: env!("CARGO_PKG_VERSION").to_string(),
        native_binary_loaded: true,
        capabilities: NativeCapabilitiesDto {
            libmpv_direct_play: mpv_probe.available,
            lofty_metadata_write: true,
            parallel_scanner: true,
            watch_folders: true,
            cue_parser: true,
            blake3_artwork_cache: true,
        },
    }
}

#[napi]
pub fn probe_libmpv_status(custom_path: Option<String>) -> LibmpvProbeDto {
    probe_libmpv_impl(custom_path.as_deref()).into()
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

#[cfg(not(feature = "test-noop"))]
#[napi]
pub struct NativeMpvPlayer {
    inner: Mutex<Option<MpvPlayer>>,
}

#[cfg(not(feature = "test-noop"))]
#[napi]
impl NativeMpvPlayer {
    #[napi(constructor)]
    pub fn new(
        custom_library_path: Option<String>,
        audio_null_for_test: Option<bool>,
        callback: ThreadsafeFunction<NativeMpvEventDto, ()>,
    ) -> Result<Self> {
        let player = MpvPlayer::new(
            custom_library_path.as_deref(),
            audio_null_for_test.unwrap_or(false),
            move |event| {
                callback.call(Ok(event.into()), ThreadsafeFunctionCallMode::NonBlocking);
            },
        )
        .map_err(Error::from_reason)?;

        Ok(Self {
            inner: Mutex::new(Some(player)),
        })
    }

    #[napi]
    pub fn library_path(&self) -> Result<String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        Ok(player.library_path().to_string())
    }

    #[napi]
    pub fn api_version(&self) -> Result<String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        Ok(player.api_version())
    }

    #[napi]
    pub fn load_file(
        &self,
        file_path: String,
        start_sec: Option<f64>,
        end_sec: Option<f64>,
        auto_play: Option<bool>,
        enable_video: Option<bool>,
    ) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player
            .load_file(
                &file_path,
                start_sec,
                end_sec,
                auto_play.unwrap_or(true),
                enable_video.unwrap_or(false),
            )
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn play(&self) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.play().map_err(Error::from_reason)
    }

    #[napi]
    pub fn pause(&self) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.pause().map_err(Error::from_reason)
    }

    #[napi]
    pub fn stop(&self) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.stop().map_err(Error::from_reason)
    }

    #[napi]
    pub fn seek_seconds(&self, seconds: f64) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.seek_seconds(seconds).map_err(Error::from_reason)
    }

    #[napi]
    pub fn set_volume(&self, volume: f64) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.set_volume(volume).map_err(Error::from_reason)
    }

    #[napi]
    pub fn set_muted(&self, muted: bool) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.set_muted(muted).map_err(Error::from_reason)
    }

    #[napi]
    pub fn set_property_string(&self, name: String, value: String) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player
            .set_property_string(&name, &value)
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn get_property_string(&self, name: String) -> Result<Option<String>> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player
            .get_property_string(&name)
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn command(&self, args: Vec<String>) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        player.command(&refs).map_err(Error::from_reason)
    }

    #[napi]
    pub fn set_video_viewport(&self, width: u32, height: u32) -> Result<()> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        player.set_video_viewport(width, height);
        Ok(())
    }

    #[napi]
    pub fn take_video_frame(&self, after_seq: f64) -> Result<Option<NativeVideoFrameDto>> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        let player = guard
            .as_ref()
            .ok_or_else(|| Error::from_reason("MpvPlayer already destroyed"))?;
        let seq = if after_seq.is_finite() && after_seq >= 0.0 {
            after_seq as u64
        } else {
            0
        };
        Ok(player.take_video_frame(seq).map(Into::into))
    }

    #[napi]
    pub fn destroy(&self) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| Error::from_reason("MpvPlayer lock poisoned"))?;
        if let Some(player) = guard.take() {
            player.destroy();
        }
        Ok(())
    }
}
