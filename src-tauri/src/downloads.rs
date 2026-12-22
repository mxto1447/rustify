use crate::models::TrackInfo;
use crate::youtube_music;
use std::path::PathBuf;
use std::time::Duration;

const DOWNLOAD_TIMEOUT_SECS: u64 = 240;
const MIN_AUDIO_BYTES: usize = 16 * 1024;

/// Offline downloads live in the user's Music folder so they also show up in other players.
pub fn downloads_dir() -> PathBuf {
    let base = dirs::audio_dir().unwrap_or_else(crate::config::app_data_dir);
    let dir = base.join("Rustify");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn sanitize_file_component(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|c: char| c == '.' || c == ' ');
    let limited: String = trimmed.chars().take(90).collect();
    if limited.is_empty() {
        "Pista".to_string()
    } else {
        limited
    }
}

pub fn extension_for_mime(mime: &str) -> &'static str {
    let m = mime.to_ascii_lowercase();
    if m.contains("webm") {
        "webm"
    } else if m.contains("mpeg") {
        "mp3"
    } else if m.contains("ogg") {
        "ogg"
    } else {
        "m4a"
    }
}

/// Downloads a YouTube Music track by reusing the progressive RAM spooler (same bytes used
/// for playback, so a song that was just played is saved instantly without re-downloading).
pub async fn download_youtube_track(track: &TrackInfo) -> Result<PathBuf, String> {
    let vid = track.id.trim();
    if vid.is_empty() || track.source != "youtube" {
        return Err("Solo se pueden descargar pistas de YouTube Music.".to_string());
    }

    let handle = youtube_music::get_or_start_spool(vid);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(DOWNLOAD_TIMEOUT_SECS);
    loop {
        let (done, error) = {
            let st = handle
                .state
                .lock()
                .map_err(|_| "Estado de descarga no disponible.".to_string())?;
            (st.done, st.error.clone())
        };
        if let Some(e) = error {
            return Err(format!("No se pudo descargar: {}", e));
        }
        if done {
            break;
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("La descarga tardó demasiado. Inténtalo de nuevo.".to_string());
        }
        let _ = tokio::time::timeout(Duration::from_millis(500), handle.notify.notified()).await;
    }

    let (bytes, mime) = {
        let st = handle
            .state
            .lock()
            .map_err(|_| "Estado de descarga no disponible.".to_string())?;
        (st.data.clone(), st.mime_type.clone())
    };
    if bytes.len() < MIN_AUDIO_BYTES {
        return Err("El audio descargado está incompleto.".to_string());
    }

    let name = format!(
        "{} - {}",
        sanitize_file_component(&track.artist),
        sanitize_file_component(&track.title)
    );
    let path = downloads_dir().join(format!("{}.{}", name, extension_for_mime(&mime)));
    tokio::fs::write(&path, &bytes)
        .await
        .map_err(|e| format!("No se pudo guardar el archivo: {}", e))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_windows_reserved_characters() {
        assert_eq!(sanitize_file_component("AC/DC: Live?*"), "AC DC Live");
        assert_eq!(sanitize_file_component("  ...  "), "Pista");
        assert_eq!(sanitize_file_component("Song."), "Song");
    }

    #[test]
    fn maps_stream_mime_to_extension() {
        assert_eq!(extension_for_mime("audio/webm; codecs=\"opus\""), "webm");
        assert_eq!(extension_for_mime("audio/mp4; codecs=\"mp4a.40.2\""), "m4a");
        assert_eq!(extension_for_mime("audio/mpeg"), "mp3");
    }
}
