use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use notify::event::{EventKind, ModifyKind};
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};

use crate::cue::normalize_media_path;
use crate::metadata::{classify_media_extension, is_cue_extension, is_lyrics_extension};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaWatchEvent {
    pub kind: String,
    pub paths: Vec<String>,
}

fn is_relevant_media_path(path: &Path) -> bool {
    classify_media_extension(path).is_some() || is_cue_extension(path) || is_lyrics_extension(path)
}

pub fn classify_notify_event(event: &Event) -> Option<MediaWatchEvent> {
    let kind = match &event.kind {
        EventKind::Create(_) => "created",
        EventKind::Remove(_) => "removed",
        EventKind::Modify(ModifyKind::Name(_)) => "renamed",
        EventKind::Modify(_) => "modified",
        _ => return None,
    };

    let relevant_paths: Vec<String> = event
        .paths
        .iter()
        .filter(|p| is_relevant_media_path(p))
        .map(|p| normalize_media_path(&p.to_string_lossy()))
        .collect();

    if relevant_paths.is_empty() {
        return None;
    }

    Some(MediaWatchEvent {
        kind: kind.to_string(),
        paths: relevant_paths,
    })
}

/// 跨平台本地媒体库目录增量监听器（基于 notify RecommendedWatcher）。
pub struct MediaFolderWatcher {
    watcher: RecommendedWatcher,
    watched_dirs: Arc<Mutex<HashSet<PathBuf>>>,
}

impl MediaFolderWatcher {
    pub fn new<F>(on_event: F) -> Result<Self, String>
    where
        F: Fn(MediaWatchEvent) + Send + Sync + 'static,
    {
        let callback = Arc::new(on_event);
        let watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                if let Ok(event) = res
                    && let Some(mapped) = classify_notify_event(&event)
                {
                    callback(mapped);
                }
            },
            Config::default(),
        )
        .map_err(|err| format!("Failed to initialize folder watcher: {err}"))?;

        Ok(Self {
            watcher,
            watched_dirs: Arc::new(Mutex::new(HashSet::new())),
        })
    }

    pub fn watch_folder(&mut self, folder: &Path) -> Result<(), String> {
        if !folder.exists() || !folder.is_dir() {
            return Err(format!(
                "Watch folder does not exist or is not a directory: '{}'",
                folder.display()
            ));
        }

        let canonical = folder.to_path_buf();
        let mut dirs = self
            .watched_dirs
            .lock()
            .map_err(|_| "Watch folder lock poisoned".to_string())?;
        if dirs.contains(&canonical) {
            return Ok(());
        }

        self.watcher
            .watch(&canonical, RecursiveMode::Recursive)
            .map_err(|err| format!("Failed to watch folder '{}': {err}", canonical.display()))?;
        dirs.insert(canonical);
        Ok(())
    }

    pub fn unwatch_folder(&mut self, folder: &Path) -> Result<(), String> {
        let canonical = folder.to_path_buf();
        let mut dirs = self
            .watched_dirs
            .lock()
            .map_err(|_| "Watch folder lock poisoned".to_string())?;
        if !dirs.remove(&canonical) {
            return Ok(());
        }

        self.watcher
            .unwatch(&canonical)
            .map_err(|err| format!("Failed to unwatch folder '{}': {err}", canonical.display()))?;
        Ok(())
    }

    pub fn list_watched(&self) -> Vec<String> {
        let Ok(dirs) = self.watched_dirs.lock() else {
            return Vec::new();
        };
        let mut list: Vec<String> = dirs
            .iter()
            .map(|p| normalize_media_path(&p.to_string_lossy()))
            .collect();
        list.sort();
        list
    }
}
