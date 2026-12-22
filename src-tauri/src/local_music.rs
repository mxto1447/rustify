use crate::config;
use crate::models::TrackInfo;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::path::Path;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::{MetadataRevision, StandardTagKey};
use symphonia::core::probe::Hint;

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus", "webm"];
const MAX_SCAN_DEPTH: usize = 6;
const MAX_LOCAL_TRACKS: usize = 5000;

pub fn scan_local_tracks(dirs: &[String], media_port: u16, media_token: &str) -> Vec<TrackInfo> {
    let mut tracks = Vec::new();
    for dir_str in dirs {
        let p = Path::new(dir_str);
        if p.exists() && p.is_dir() {
            walk_dir(p, 0, media_port, media_token, &mut tracks);
        }
    }
    tracks.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    tracks
}

fn walk_dir(
    dir: &Path,
    depth: usize,
    media_port: u16,
    media_token: &str,
    out: &mut Vec<TrackInfo>,
) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_LOCAL_TRACKS {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_LOCAL_TRACKS {
            break;
        }
        let path = entry.path();
        if path.is_dir() {
            walk_dir(&path, depth + 1, media_port, media_token, out);
        } else if path.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if AUDIO_EXTS.contains(&ext.as_str()) {
                out.push(build_track_info(&path, &ext, media_port, media_token));
            }
        }
    }
}

struct ExtractedMetadata {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    duration_ms: u64,
    cover_url: Option<String>,
}

fn apply_revision(
    rev: &MetadataRevision,
    meta: &mut ExtractedMetadata,
    full_path: &str,
    media_port: u16,
    media_token: &str,
) {
    for tag in rev.tags() {
        let val = tag.value.to_string();
        let trimmed = val.trim();
        if trimmed.is_empty() {
            continue;
        }
        match tag.std_key {
            Some(StandardTagKey::TrackTitle) if meta.title.is_none() => {
                meta.title = Some(trimmed.to_string());
            }
            Some(StandardTagKey::Artist) | Some(StandardTagKey::AlbumArtist)
                if meta.artist.is_none() =>
            {
                meta.artist = Some(trimmed.to_string());
            }
            Some(StandardTagKey::Album) if meta.album.is_none() => {
                meta.album = Some(trimmed.to_string());
            }
            _ => {}
        }
    }

    if meta.cover_url.is_none() && media_port > 0 {
        if let Some(vis) = rev.visuals().first() {
            if !vis.data.is_empty() {
                let ext = if vis.media_type.eq_ignore_ascii_case("image/png") {
                    "png"
                } else {
                    "jpg"
                };
                let hash = format!("{:x}", Sha256::digest(full_path.as_bytes()));
                let short_hash = &hash[..24];
                let cover_path = config::local_covers_dir().join(format!("{}.{}", short_hash, ext));
                if !cover_path.exists() {
                    let _ = fs::write(&cover_path, &vis.data);
                }
                if cover_path.exists() {
                    let abs = cover_path.to_string_lossy().to_string();
                    let url = if media_token.is_empty() {
                        format!(
                            "http://127.0.0.1:{}/file?path={}",
                            media_port,
                            urlencoding::encode(&abs)
                        )
                    } else {
                        format!(
                            "http://127.0.0.1:{}/file?path={}&token={}",
                            media_port,
                            urlencoding::encode(&abs),
                            urlencoding::encode(media_token)
                        )
                    };
                    meta.cover_url = Some(url);
                }
            }
        }
    }
}

fn extract_audio_metadata(
    path: &Path,
    ext: &str,
    full_path: &str,
    media_port: u16,
    media_token: &str,
) -> ExtractedMetadata {
    let mut meta = ExtractedMetadata {
        title: None,
        artist: None,
        album: None,
        duration_ms: 0,
        cover_url: None,
    };

    let Ok(file) = File::open(path) else {
        return meta;
    };
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(ext);
    }

    let Ok(mut probed) = symphonia::default::get_probe().format(
        &hint,
        mss,
        &Default::default(),
        &Default::default(),
    ) else {
        return meta;
    };

    if let Some(track) = probed.format.default_track() {
        if let (Some(n_frames), Some(sr)) = (
            track.codec_params.n_frames,
            track.codec_params.sample_rate,
        ) {
            if sr > 0 {
                meta.duration_ms = n_frames.saturating_mul(1000) / (sr as u64);
            }
        }
    }

    if let Some(rev) = probed.format.metadata().current() {
        apply_revision(rev, &mut meta, full_path, media_port, media_token);
    }
    if let Some(probed_meta) = probed.metadata.get() {
        if let Some(rev) = probed_meta.current() {
            apply_revision(rev, &mut meta, full_path, media_port, media_token);
        }
    }

    meta
}

fn build_track_info(
    path: &Path,
    ext: &str,
    media_port: u16,
    media_token: &str,
) -> TrackInfo {
    let full = path.to_string_lossy().to_string();
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Pista local".to_string());

    let (fallback_artist, fallback_title) = if let Some((a, t)) = stem.split_once(" - ") {
        (a.trim().to_string(), t.trim().to_string())
    } else {
        ("Archivo local".to_string(), stem)
    };

    let fallback_album = path
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Música local".to_string());

    let parsed = extract_audio_metadata(path, ext, &full, media_port, media_token);

    TrackInfo {
        id: format!("local:{}", full),
        uri: format!("local:{}", full),
        title: parsed.title.unwrap_or(fallback_title),
        artist: parsed.artist.unwrap_or(fallback_artist),
        album: parsed.album.unwrap_or(fallback_album),
        duration_ms: parsed.duration_ms,
        cover_url: parsed.cover_url,
        source: "local".to_string(),
        local_path: Some(full),
        explicit: false,
        artist_id: None,
        album_id: None,
    }
}
