use crate::models::TrackInfo;
use std::fs;
use std::path::Path;

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"];

pub fn scan_local_tracks(dirs: &[String]) -> Vec<TrackInfo> {
    let mut tracks = Vec::new();
    for dir_str in dirs {
        let p = Path::new(dir_str);
        if p.exists() && p.is_dir() {
            walk_dir(p, 0, &mut tracks);
        }
    }
    tracks.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    tracks
}

fn walk_dir(dir: &Path, depth: usize, out: &mut Vec<TrackInfo>) {
    if depth > 4 || out.len() >= 1000 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk_dir(&path, depth + 1, out);
        } else if path.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if AUDIO_EXTS.contains(&ext.as_str()) {
                let stem = path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Pista local".to_string());

                let (artist, title) = if let Some((a, t)) = stem.split_once(" - ") {
                    (a.trim().to_string(), t.trim().to_string())
                } else {
                    ("Archivo local".to_string(), stem)
                };

                let album = path
                    .parent()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Música local".to_string());

                let full = path.to_string_lossy().to_string();
                out.push(TrackInfo {
                    id: format!("local:{}", full),
                    uri: format!("local:{}", full),
                    title,
                    artist,
                    album,
                    duration_ms: 0,
                    cover_url: None,
                    source: "local".to_string(),
                    local_path: Some(full),
                    explicit: false,
                    artist_id: None,
                    album_id: None,
                });
            }
        }
    }
}
