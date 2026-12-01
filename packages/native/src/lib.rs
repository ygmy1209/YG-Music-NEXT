//! YG-Music-NEXT Rust 原生引擎核心（Milestone 3）：
//! - 并行递归目录扫描（jwalk）
//! - 无损音频元数据读写与内嵌/外置歌词解析（lofty）
//! - BLAKE3 内容寻址封面去重缓存（blake3）
//! - CUE 整轨镜像虚拟分轨解析（75fps 帧级毫秒偏移）
//! - 跨平台媒体目录增量监听（notify）

pub mod artwork;
pub mod cue;
pub mod metadata;
pub mod mpv;
pub mod napi_bridge;
pub mod scanner;
pub mod watcher;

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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::mpsc;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use crate::artwork::cache_artwork_bytes;
    use crate::cue::{normalize_media_path, parse_cue_content, parse_cue_timestamp_ms};
    use crate::health;
    use crate::metadata::{
        MetadataWritePatch, read_lyrics_for_media, read_media_metadata, write_audio_metadata,
    };
    use crate::scanner::scan_media_paths;
    use crate::watcher::MediaFolderWatcher;

    fn repo_tmp_sandbox(case_name: &str) -> PathBuf {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = manifest_dir
            .join("../../tmp/test-fixtures/native-rust")
            .join(format!("{case_name}-{nonce}"));
        fs::create_dir_all(&dir).expect("create sandbox dir under tmp/");
        dir
    }

    fn minimal_wav_bytes() -> Vec<u8> {
        let sample_rate: u32 = 8000;
        let channels: u16 = 1;
        let bits: u16 = 16;
        let num_samples: u32 = 8000; // 1.0s
        let byte_rate = sample_rate * u32::from(channels) * u32::from(bits) / 8;
        let block_align = channels * bits / 8;
        let data_size = num_samples * u32::from(block_align);

        let mut buf = Vec::with_capacity(44 + data_size as usize);
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&(36 + data_size).to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&channels.to_le_bytes());
        buf.extend_from_slice(&sample_rate.to_le_bytes());
        buf.extend_from_slice(&byte_rate.to_le_bytes());
        buf.extend_from_slice(&block_align.to_le_bytes());
        buf.extend_from_slice(&bits.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_size.to_le_bytes());
        buf.resize(44 + data_size as usize, 0);
        buf
    }

    #[test]
    fn reports_crate_health_and_normalizes_paths() {
        let status = health();
        assert_eq!(status.crate_name, "yg-music-native");
        assert_eq!(status.crate_version, "0.1.0");
        assert_eq!(
            normalize_media_path(r"  D:\Music\Album\01.flac  "),
            "D:/Music/Album/01.flac"
        );
    }

    #[test]
    fn parses_cue_timestamps_and_virtual_track_ranges() {
        assert_eq!(parse_cue_timestamp_ms("00:00:00"), Some(0));
        assert_eq!(parse_cue_timestamp_ms("01:02:38"), Some(62_507));
        assert_eq!(parse_cue_timestamp_ms("00:60:00"), None);
        assert_eq!(parse_cue_timestamp_ms("00:01:75"), None);

        let cue = r#"REM GENRE Classical
REM DATE 2025
PERFORMER "Fixture Orchestra"
TITLE "Lossless Collection"
FILE "disc.wav" WAVE
  TRACK 01 AUDIO
    TITLE "Prelude"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Finale"
    PERFORMER "Soloist"
    INDEX 00 00:00:30
    INDEX 01 00:00:38
"#;
        let parsed = parse_cue_content(Path::new("/music/album/disc.cue"), cue);
        assert_eq!(parsed.album_title, "Lossless Collection");
        assert_eq!(parsed.genre.as_deref(), Some("Classical"));
        assert_eq!(parsed.date.as_deref(), Some("2025"));
        assert_eq!(parsed.tracks.len(), 2);
        assert_eq!(parsed.tracks[0].start_ms, 0);
        assert_eq!(parsed.tracks[0].end_ms, Some(400));
        assert_eq!(parsed.tracks[0].performer, "Fixture Orchestra");
        assert_eq!(parsed.tracks[1].start_ms, 507);
        assert_eq!(parsed.tracks[1].end_ms, None);
        assert_eq!(parsed.tracks[1].performer, "Soloist");
    }

    #[test]
    fn deduplicates_artwork_via_blake3_content_hash() {
        let sandbox = repo_tmp_sandbox("artwork");
        let cache_dir = sandbox.join("covers");
        let fake_jpeg = b"\xFF\xD8\xFF\xE0FAKE_JPEG_PAYLOAD_FOR_DEDUP";

        let first = cache_artwork_bytes(&cache_dir, fake_jpeg, "image/jpeg").expect("first cache");
        let second =
            cache_artwork_bytes(&cache_dir, fake_jpeg, "image/jpeg").expect("second cache");

        assert!(!first.deduplicated);
        assert!(second.deduplicated);
        assert_eq!(first.hash, second.hash);
        assert_eq!(first.file_path, second.file_path);
        assert!(Path::new(&first.file_path).exists());

        let _ = fs::remove_dir_all(&sandbox);
    }

    #[test]
    fn writes_and_reads_back_lossless_tags_and_sidecar_lyrics() {
        let sandbox = repo_tmp_sandbox("lofty-rw");
        let wav_path = sandbox.join("sample.wav");
        let lrc_path = sandbox.join("sample.lrc");
        fs::write(&wav_path, minimal_wav_bytes()).expect("write sample wav");
        fs::write(&lrc_path, "[00:00.00]测试外置歌词\n").expect("write sidecar lrc");

        write_audio_metadata(
            &wav_path,
            &MetadataWritePatch {
                title: Some("摇光序曲".to_string()),
                artist: Some("测试艺术家".to_string()),
                album: Some("测试专辑".to_string()),
                track_number: Some(3),
                year: Some(2026),
                genre: Some("OST".to_string()),
                ..MetadataWritePatch::default()
            },
        )
        .expect("write wav metadata");

        let meta = read_media_metadata(&wav_path, None).expect("read back wav metadata");
        assert_eq!(meta.title, "摇光序曲");
        assert_eq!(meta.artist, "测试艺术家");
        assert_eq!(meta.album, "测试专辑");
        assert_eq!(meta.track_number, Some(3));
        assert_eq!(meta.year, Some(2026));
        assert!(meta.duration_ms >= 900);

        let lyrics = read_lyrics_for_media(&wav_path);
        assert_eq!(lyrics.source, "sidecar");
        assert_eq!(lyrics.format, "lrc");
        assert!(lyrics.content.contains("测试外置歌词"));

        // 源文件缺失时必须拒绝写入
        let missing = sandbox.join("deleted.wav");
        assert!(write_audio_metadata(&missing, &MetadataWritePatch::default()).is_err());

        let _ = fs::remove_dir_all(&sandbox);
    }

    #[test]
    fn scans_directories_in_parallel_expands_cue_and_tolerates_corrupted_media() {
        let sandbox = repo_tmp_sandbox("scanner");
        let album_dir = sandbox.join("cd-image");
        let loose_dir = sandbox.join("loose");
        fs::create_dir_all(&album_dir).expect("create album dir");
        fs::create_dir_all(&loose_dir).expect("create loose dir");

        fs::write(album_dir.join("disc.wav"), minimal_wav_bytes()).expect("write disc wav");
        fs::write(
            album_dir.join("disc.cue"),
            "PERFORMER \"Band\"\nTITLE \"Live\"\nFILE \"disc.wav\" WAVE\n  TRACK 01 AUDIO\n    TITLE \"Opening\"\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    TITLE \"Encore\"\n    INDEX 01 00:00:38\n",
        )
        .expect("write cue");
        fs::write(
            loose_dir.join("Artist A - Loose Song.wav"),
            minimal_wav_bytes(),
        )
        .expect("write loose wav");
        fs::write(loose_dir.join("broken.mp3"), b"NOT_AN_MP3").expect("write broken mp3");
        fs::write(loose_dir.join("ignore.txt"), b"plain text").expect("write txt");

        let cache_dir = sandbox.join("cover-cache");
        let batch = scan_media_paths(&[sandbox.to_string_lossy().to_string()], Some(&cache_dir));

        // 2 个 CUE 分轨 + 1 个散轨 WAV + 1 个损坏 MP3（带告警容错）= 4 条；母 disc.wav 不重复入库，ignore.txt 自动过滤
        assert_eq!(batch.tracks.len(), 4);
        assert_eq!(
            batch.tracks.iter().filter(|t| t.cue_track_no > 0).count(),
            2
        );
        assert!(
            batch
                .tracks
                .iter()
                .any(|t| t.file_path.ends_with("broken.mp3") && t.parse_warning.is_some())
        );

        let _ = fs::remove_dir_all(&sandbox);
    }

    #[test]
    fn watches_media_folder_and_filters_non_media_events() {
        let sandbox = repo_tmp_sandbox("watcher");
        let (tx, rx) = mpsc::channel();

        let mut watcher = MediaFolderWatcher::new(move |evt| {
            let _ = tx.send(evt);
        })
        .expect("create watcher");

        watcher.watch_folder(&sandbox).expect("watch sandbox");
        assert_eq!(watcher.list_watched().len(), 1);

        // 写入非媒体文件（应被过滤）与合法媒体文件（应触发事件）
        fs::write(sandbox.join("notes.txt"), b"ignored").expect("write txt");
        let added_wav = sandbox.join("incoming.wav");
        fs::write(&added_wav, minimal_wav_bytes()).expect("write incoming wav");

        let received = rx
            .recv_timeout(Duration::from_secs(3))
            .expect("receive media watch event");
        assert!(received.paths.iter().any(|p| p.ends_with("incoming.wav")));
        assert!(received.paths.iter().all(|p| !p.ends_with("notes.txt")));

        watcher.unwatch_folder(&sandbox).expect("unwatch sandbox");
        assert!(watcher.list_watched().is_empty());

        let _ = fs::remove_dir_all(&sandbox);
    }

    #[test]
    fn probes_libmpv_and_runs_headless_playback_when_dll_present() {
        let probe = crate::mpv::probe_libmpv(None);
        if !probe.available {
            // 未下载 libmpv 动态库时允许优雅降级跳过真实解码校验
            assert!(probe.error.is_some());
            return;
        }

        assert!(probe.library_path.is_some());
        assert!(probe.api_version.as_deref().unwrap_or("").starts_with("2."));

        let sandbox = repo_tmp_sandbox("mpv-smoke");
        let wav_path = sandbox.join("tone.wav");
        fs::write(&wav_path, minimal_wav_bytes()).expect("write wav");

        let (tx, rx) = mpsc::channel();
        let player = crate::mpv::MpvPlayer::new(None, true, move |evt| {
            let _ = tx.send(evt);
        })
        .expect("create MpvPlayer");

        let devices_json = player
            .get_property_string("audio-device-list")
            .expect("query audio-device-list")
            .unwrap_or_default();
        assert!(devices_json.starts_with('['));

        player
            .load_file(&wav_path.to_string_lossy(), None, None, true, false)
            .expect("load wav in libmpv");

        let mut loaded = false;
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            if let Ok(evt) = rx.recv_timeout(Duration::from_millis(200))
                && evt.kind == "file-loaded"
            {
                loaded = true;
                break;
            }
        }
        assert!(loaded, "expected file-loaded event from libmpv");

        player.pause().expect("pause");
        player.stop().expect("stop");
        player.destroy();

        let _ = fs::remove_dir_all(&sandbox);
    }
}
