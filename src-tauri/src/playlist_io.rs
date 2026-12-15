use crate::config;
use crate::models::{M3uEntry, TrackInfo};
use std::fs;
use std::path::Path;

fn parse_artist_title(raw: &str) -> (String, String) {
    let trimmed = raw.trim();
    if let Some((artist, title)) = trimmed.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (a.to_string(), t.to_string());
        }
    }
    (String::new(), trimmed.to_string())
}

fn fallback_from_path(raw_path: &str) -> (String, String) {
    let p = Path::new(raw_path);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(raw_path)
        .trim();
    parse_artist_title(stem)
}

pub fn parse_m3u_content(content: &str) -> Vec<M3uEntry> {
    let mut entries = Vec::new();
    let mut pending_meta: Option<(u64, String, String)> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}');
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            if let Some(rest) = line.strip_prefix("#EXTINF:") {
                let (dur_part, label_part) = rest.split_once(',').unwrap_or((rest, ""));
                let secs = dur_part.trim().parse::<i64>().unwrap_or(0);
                let dur_ms = if secs > 0 { (secs as u64) * 1000 } else { 0 };
                let (artist, title) = parse_artist_title(label_part);
                pending_meta = Some((dur_ms, artist, title));
            }
            continue;
        }

        let (duration_ms, artist, title) = match pending_meta.take() {
            Some((dur, art, tit)) if !tit.is_empty() => (dur, art, tit),
            Some((dur, _, _)) => {
                let (art, tit) = fallback_from_path(line);
                (dur, art, tit)
            }
            None => {
                let (art, tit) = fallback_from_path(line);
                (0, art, tit)
            }
        };

        entries.push(M3uEntry {
            title,
            artist,
            duration_ms,
            raw_path: line.to_string(),
        });
    }

    entries
}

pub fn parse_m3u_file(path: &str) -> Result<Vec<M3uEntry>, String> {
    let clean = path.trim();
    if clean.is_empty() {
        return Err("Ruta de archivo .m3u vacía".to_string());
    }
    let content = fs::read_to_string(clean)
        .map_err(|e| format!("No se pudo leer el archivo M3U: {e}"))?;
    let entries = parse_m3u_content(&content);
    if entries.is_empty() {
        return Err("El archivo M3U no contiene pistas válidas".to_string());
    }
    Ok(entries)
}

pub fn export_playlist_m3u(
    path: &str,
    playlist_name: &str,
    tracks: &[TrackInfo],
) -> Result<usize, String> {
    let clean = path.trim();
    if clean.is_empty() {
        return Err("Ruta de exportación vacía".to_string());
    }
    let mut out = String::from("#EXTM3U\n");
    if !playlist_name.trim().is_empty() {
        out.push_str(&format!("#PLAYLIST:{}\n", playlist_name.trim()));
    }

    for tr in tracks {
        let secs = if tr.duration_ms > 0 {
            (tr.duration_ms / 1000) as i64
        } else {
            -1
        };
        let label = if tr.artist.trim().is_empty() {
            tr.title.trim().to_string()
        } else {
            format!("{} - {}", tr.artist.trim(), tr.title.trim())
        };
        out.push_str(&format!("#EXTINF:{secs},{label}\n"));
        let location = tr
            .local_path
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                if tr.source == "youtube" && !tr.id.trim().is_empty() {
                    format!("https://music.youtube.com/watch?v={}", tr.id.trim())
                } else {
                    tr.uri.clone()
                }
            });
        out.push_str(&format!("{location}\n"));
    }

    config::write_atomic(Path::new(clean), out.as_bytes())?;
    Ok(tracks.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_extm3u_and_fallback_entries() {
        let sample = "#EXTM3U\n#PLAYLIST:Mix\n#EXTINF:215,Daft Punk - Veridis Quo\nC:\\Music\\Veridis Quo.flac\nhttps://music.youtube.com/watch?v=abc123\n";
        let items = parse_m3u_content(sample);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].artist, "Daft Punk");
        assert_eq!(items[0].title, "Veridis Quo");
        assert_eq!(items[0].duration_ms, 215_000);
        assert_eq!(items[1].raw_path, "https://music.youtube.com/watch?v=abc123");
    }

    #[test]
    fn exports_valid_m3u_roundtrip() {
        let dir = std::env::temp_dir().join(format!("rustify-m3u-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("export.m3u8");
        let tracks = vec![TrackInfo {
            id: "vid1".into(),
            uri: "ytm:vid1".into(),
            title: "Midnight City".into(),
            artist: "M83".into(),
            album: "Hurry Up".into(),
            duration_ms: 243_000,
            cover_url: None,
            source: "youtube".into(),
            local_path: None,
            explicit: false,
            artist_id: None,
            album_id: None,
        }];
        let count = export_playlist_m3u(file.to_str().unwrap(), "V2 Mix", &tracks).unwrap();
        assert_eq!(count, 1);
        let parsed = parse_m3u_file(file.to_str().unwrap()).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].artist, "M83");
        assert_eq!(parsed[0].title, "Midnight City");
        assert_eq!(
            parsed[0].raw_path,
            "https://music.youtube.com/watch?v=vid1"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
