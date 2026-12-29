use crate::models::RgbColor;

pub fn extract_accent_color(img_bytes: &[u8]) -> RgbColor {
    let Ok(img) = image::load_from_memory(img_bytes) else {
        return RgbColor::default();
    };
    let small = img.thumbnail(48, 48).to_rgb8();

    let mut best_score = 0.0f32;
    let mut best_rgb = (59u8, 228u8, 119u8);
    let mut sum_r = 0u64;
    let mut sum_g = 0u64;
    let mut sum_b = 0u64;
    let mut count = 0u64;

    for px in small.pixels() {
        let [r, g, b] = px.0;
        let rf = r as f32 / 255.0;
        let gf = g as f32 / 255.0;
        let bf = b as f32 / 255.0;
        let max_c = rf.max(gf).max(bf);
        let min_c = rf.min(gf).min(bf);
        let delta = max_c - min_c;
        let sat = if max_c > 0.001 { delta / max_c } else { 0.0 };
        let lum = 0.299 * rf + 0.587 * gf + 0.114 * bf;

        if lum > 0.12 && lum < 0.88 {
            sum_r += r as u64;
            sum_g += g as u64;
            sum_b += b as u64;
            count += 1;
            let score = sat * sat * (1.0 - (lum - 0.55).abs() * 1.4).max(0.1);
            if score > best_score {
                best_score = score;
                best_rgb = (r, g, b);
            }
        }
    }

    if best_score > 0.08 {
        RgbColor {
            r: best_rgb.0.max(40),
            g: best_rgb.1.max(40),
            b: best_rgb.2.max(40),
        }
    } else if count > 0 {
        RgbColor {
            r: ((sum_r / count) as u8).max(50),
            g: ((sum_g / count) as u8).max(50),
            b: ((sum_b / count) as u8).max(50),
        }
    } else {
        RgbColor::default()
    }
}

#[cfg(windows)]
mod win_smtc {
    use super::extract_accent_color;
    use crate::models::{NowPlayingState, RgbColor, TrackInfo};
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    use std::sync::Mutex;
    use windows::Foundation::TimeSpan;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::{Buffer, InputStreamOptions};

    #[derive(Default)]
    struct ArtCache {
        key: String,
        data_url: Option<String>,
        accent: RgbColor,
    }

    static ART_CACHE: Mutex<Option<ArtCache>> = Mutex::new(None);

    fn pick_session(
        manager: &GlobalSystemMediaTransportControlsSessionManager,
    ) -> Option<GlobalSystemMediaTransportControlsSession> {
        if let Ok(sessions) = manager.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for i in 0..count {
                if let Ok(sess) = sessions.GetAt(i) {
                    if let Ok(app_id) = sess.SourceAppUserModelId() {
                        if app_id.to_string().to_lowercase().contains("spotify") {
                            return Some(sess);
                        }
                    }
                }
            }
        }
        manager.GetCurrentSession().ok()
    }

    fn read_thumbnail(
        props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    ) -> Option<(String, RgbColor)> {
        let thumb_ref = props.Thumbnail().ok()?;
        let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > 10 * 1024 * 1024 {
            return None;
        }
        let content_type = stream
            .ContentType()
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "image/jpeg".to_string());

        let buf = Buffer::Create(size).ok()?;
        let read_buf = stream
            .ReadAsync(&buf, size, InputStreamOptions::ReadAhead)
            .ok()?
            .get()
            .ok()?;

        let len = read_buf.Length().ok()? as usize;
        if len == 0 {
            return None;
        }
        let reader = windows::Storage::Streams::DataReader::FromBuffer(&read_buf).ok()?;
        let mut bytes = vec![0u8; len];
        reader.ReadBytes(&mut bytes).ok()?;

        let accent = extract_accent_color(&bytes);
        let data_url = format!("data:{};base64,{}", content_type, B64.encode(&bytes));
        Some((data_url, accent))
    }

    pub fn read_smtc_state() -> Option<NowPlayingState> {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .get()
            .ok()?;
        let session = pick_session(&manager)?;

        let app_name = session
            .SourceAppUserModelId()
            .ok()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "Media".to_string());

        let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let title = props.Title().ok().map(|s| s.to_string()).unwrap_or_default();
        let artist = props.Artist().ok().map(|s| s.to_string()).unwrap_or_default();
        let album = props
            .AlbumTitle()
            .ok()
            .map(|s| s.to_string())
            .unwrap_or_default();

        if title.trim().is_empty() && artist.trim().is_empty() {
            return None;
        }

        let playback = session.GetPlaybackInfo().ok();
        let is_playing = playback
            .as_ref()
            .and_then(|p| p.PlaybackStatus().ok())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);

        let shuffle = playback
            .as_ref()
            .and_then(|p| p.IsShuffleActive().ok())
            .and_then(|r| r.Value().ok())
            .unwrap_or(false);

        let mut duration_ms = 0u64;
        let mut progress_ms = 0u64;
        if let Ok(tl) = session.GetTimelineProperties() {
            if let Ok(end) = tl.EndTime() {
                if end.Duration > 0 {
                    duration_ms = (end.Duration / 10_000) as u64;
                }
            }
            if let Ok(pos) = tl.Position() {
                if pos.Duration > 0 {
                    progress_ms = (pos.Duration / 10_000) as u64;
                }
            }
            if duration_ms > 0 && progress_ms > duration_ms {
                progress_ms = duration_ms;
            }
        }

        let cache_key = format!("{}|{}|{}", title, artist, album);
        let (cover_url, accent) = {
            let mut guard = ART_CACHE.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(ref c) = *guard {
                if c.key == cache_key {
                    (c.data_url.clone(), c.accent.clone())
                } else {
                    let fetched = read_thumbnail(&props);
                    let (url, col) = fetched
                        .map(|(u, a)| (Some(u), a))
                        .unwrap_or((None, RgbColor::default()));
                    *guard = Some(ArtCache {
                        key: cache_key.clone(),
                        data_url: url.clone(),
                        accent: col.clone(),
                    });
                    (url, col)
                }
            } else {
                let fetched = read_thumbnail(&props);
                let (url, col) = fetched
                    .map(|(u, a)| (Some(u), a))
                    .unwrap_or((None, RgbColor::default()));
                *guard = Some(ArtCache {
                    key: cache_key.clone(),
                    data_url: url.clone(),
                    accent: col.clone(),
                });
                (url, col)
            }
        };

        let friendly_app = if app_name.to_lowercase().contains("spotify") {
            "Spotify Desktop".to_string()
        } else {
            app_name
        };

        Some(NowPlayingState {
            is_playing,
            source: "smtc".to_string(),
            track: Some(TrackInfo {
                id: format!("smtc:{}", cache_key),
                uri: String::new(),
                title,
                artist,
                album,
                duration_ms,
                cover_url,
                source: "smtc".to_string(),
                local_path: None,
                explicit: false,
                artist_id: None,
                album_id: None,
            }),
            progress_ms,
            duration_ms,
            volume_percent: 100,
            shuffle,
            repeat_mode: "off".to_string(),
            is_liked: false,
            device_name: Some(friendly_app.clone()),
            accent_color: accent,
            smtc_app_name: Some(friendly_app),
            ..Default::default()
        })
    }

    pub fn smtc_control(action: &str, position_ms: Option<u64>) -> Result<(), String> {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;
        let session = pick_session(&manager)
            .ok_or_else(|| "No hay ninguna sesión activa de Spotify en Windows.".to_string())?;

        match action {
            "toggle" => {
                let _ = session
                    .TryTogglePlayPauseAsync()
                    .map_err(|e| e.to_string())?
                    .get();
            }
            "play" => {
                let _ = session.TryPlayAsync().map_err(|e| e.to_string())?.get();
            }
            "pause" => {
                let _ = session.TryPauseAsync().map_err(|e| e.to_string())?.get();
            }
            "next" => {
                let _ = session
                    .TrySkipNextAsync()
                    .map_err(|e| e.to_string())?
                    .get();
            }
            "previous" => {
                let _ = session
                    .TrySkipPreviousAsync()
                    .map_err(|e| e.to_string())?
                    .get();
            }
            "seek" => {
                if let Some(ms) = position_ms {
                    let ticks = (ms as i64) * 10_000;
                    let _ = session
                        .TryChangePlaybackPositionAsync(ticks)
                        .map_err(|e| e.to_string())?
                        .get();
                }
            }
            _ => {
                let _ = TimeSpan { Duration: 0 };
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
pub use win_smtc::{read_smtc_state, smtc_control};

#[cfg(not(windows))]
pub fn read_smtc_state() -> Option<NowPlayingState> {
    None
}

#[cfg(not(windows))]
pub fn smtc_control(_action: &str, _position_ms: Option<u64>) -> Result<(), String> {
    Err("SMTC solo está disponible en Windows.".to_string())
}
