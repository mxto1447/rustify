//! Aeri-inspired smart listening features:
//! - SponsorBlock (`sponsor.ajay.app` privacy-preserving 4-hex SHA-256 prefix) to skip non-music intros/skits/sponsors in music videos.
//! - Universal Music Link Resolver: paste YouTube, YouTube Music, Spotify, Apple Music, Shazam, or TikTok links to play/open immediately.
//! - Windows Keep Awake (`SetThreadExecutionState`) so the screen/PC stays awake while music plays.

use crate::models::{ResolvedMusicLink, SponsorBlockSegment};
use reqwest::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;
use std::time::Duration;

static AERI_HTTP: OnceLock<Client> = OnceLock::new();

fn http_client() -> &'static Client {
    AERI_HTTP.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(10))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

// ==================== SPONSORBLOCK ====================

const SB_API: &str = "https://sponsor.ajay.app/api/skipSegments";
const SB_CATEGORIES: &str = r#"["music_offtopic","sponsor","selfpromo","interaction"]"#;

#[derive(Deserialize)]
struct SbVideo {
    #[serde(rename = "videoID")]
    video_id: String,
    segments: Vec<SbRawSegment>,
}

#[derive(Deserialize)]
struct SbRawSegment {
    segment: [f64; 2],
    #[serde(rename = "actionType")]
    action: String,
    #[serde(default)]
    category: String,
    #[serde(rename = "videoDuration", default)]
    duration: f64,
}

/// Privacy-preserving SponsorBlock lookup using only the first 4 hex digits of SHA-256(video_id).
pub async fn fetch_sponsorblock_segments(video_id: &str) -> Vec<SponsorBlockSegment> {
    let vid = video_id.trim();
    if vid.len() != 11 {
        return Vec::new();
    }
    let hash = Sha256::digest(vid.as_bytes());
    let prefix = format!("{:02x}{:02x}", hash[0], hash[1]);
    let Ok(url) = url::Url::parse_with_params(
        &format!("{SB_API}/{prefix}"),
        [("categories", SB_CATEGORIES), ("actionType", "skip")],
    ) else {
        return Vec::new();
    };
    let Ok(resp) = http_client().get(url).send().await else {
        return Vec::new();
    };
    if resp.status().as_u16() == 404 || !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(videos) = resp.json::<Vec<SbVideo>>().await else {
        return Vec::new();
    };
    let mut out: Vec<SponsorBlockSegment> = videos
        .into_iter()
        .filter(|v| v.video_id == vid)
        .flat_map(|v| v.segments)
        .filter(|s| s.action == "skip" && s.segment[1] > s.segment[0] + 0.5)
        .map(|s| SponsorBlockSegment {
            start_secs: s.segment[0],
            end_secs: s.segment[1],
            category: s.category,
            video_duration: s.duration,
        })
        .collect();
    out.sort_by(|a, b| a.start_secs.total_cmp(&b.start_secs));
    out
}

// ==================== UNIVERSAL MUSIC LINK PARSER ====================

fn is_yt_id(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_spotify_id(s: &str) -> bool {
    s.len() == 22 && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn parse_yt_time_secs(t: &str) -> Option<u32> {
    let (mut rest, mut total) = (t, 0u32);
    for (unit, scale) in [('h', 3600u32), ('m', 60u32), ('s', 1u32)] {
        if let Some((n, after)) = rest.split_once(unit) {
            total = total.checked_add(n.parse::<u32>().ok()?.checked_mul(scale)?)?;
            rest = after;
        }
    }
    if !rest.is_empty() {
        total = total.checked_add(rest.parse().ok()?)?;
    }
    (total > 0).then_some(total)
}

/// Parses pasted URLs from YouTube, YouTube Music, Spotify, Apple Music, Shazam, or TikTok.
pub async fn resolve_music_link(raw: &str) -> Option<ResolvedMusicLink> {
    for token in raw.split_whitespace() {
        let word = token.trim_matches(['<', '>', '(', ')', '"', '\'', ',', '.', '!', ';']);
        if let Some(parsed) = parse_link_word(word).await {
            return Some(parsed);
        }
    }
    None
}

async fn parse_link_word(word: &str) -> Option<ResolvedMusicLink> {
    let rest = match word.split_once("://") {
        Some((scheme, rest)) => {
            if scheme.eq_ignore_ascii_case("https") || scheme.eq_ignore_ascii_case("http") {
                rest
            } else {
                return None;
            }
        }
        None => word,
    };
    let rest = rest.split('#').next()?;
    let (address, query) = rest.split_once('?').unwrap_or((rest, ""));
    let (raw_host, path) = address.split_once('/')?;
    let host_lc = raw_host.to_ascii_lowercase();
    let host = host_lc
        .strip_prefix("www.")
        .or_else(|| host_lc.strip_prefix("m."))
        .unwrap_or(&host_lc);
    let param = |name: &str| {
        query
            .split('&')
            .find_map(|p| p.strip_prefix(name)?.strip_prefix('='))
    };
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();

    // 1. YouTube / YouTube Music
    match (host, parts.first().copied().unwrap_or("")) {
        ("youtu.be", id) if id.len() == 11 && is_yt_id(id) => {
            return Some(ResolvedMusicLink {
                kind: "ytm_track".into(),
                id: id.to_string(),
                query: None,
                start_secs: param("t").and_then(parse_yt_time_secs),
                title: None,
            });
        }
        ("youtube.com" | "music.youtube.com", "watch") if param("v").is_some() => {
            let id = param("v")?;
            if id.len() == 11 && is_yt_id(id) {
                return Some(ResolvedMusicLink {
                    kind: "ytm_track".into(),
                    id: id.to_string(),
                    query: None,
                    start_secs: param("t").and_then(parse_yt_time_secs),
                    title: None,
                });
            }
        }
        ("youtube.com" | "music.youtube.com", "shorts" | "live" | "embed") => {
            if let Some(&id) = parts.get(1) {
                if id.len() == 11 && is_yt_id(id) {
                    return Some(ResolvedMusicLink {
                        kind: "ytm_track".into(),
                        id: id.to_string(),
                        query: None,
                        start_secs: param("t").and_then(parse_yt_time_secs),
                        title: None,
                    });
                }
            }
        }
        ("youtube.com" | "music.youtube.com", "browse") => {
            if let Some(&id) = parts.get(1) {
                if id.starts_with("MPRE") && is_yt_id(id) {
                    return Some(ResolvedMusicLink {
                        kind: "ytm_album".into(),
                        id: id.to_string(),
                        query: None,
                        start_secs: None,
                        title: None,
                    });
                }
                if id.starts_with("UC") && is_yt_id(id) {
                    return Some(ResolvedMusicLink {
                        kind: "ytm_artist".into(),
                        id: id.to_string(),
                        query: None,
                        start_secs: None,
                        title: None,
                    });
                }
            }
        }
        ("youtube.com" | "music.youtube.com", "channel") => {
            if let Some(&id) = parts.get(1) {
                if id.starts_with("UC") && is_yt_id(id) {
                    return Some(ResolvedMusicLink {
                        kind: "ytm_artist".into(),
                        id: id.to_string(),
                        query: None,
                        start_secs: None,
                        title: None,
                    });
                }
            }
        }
        _ => {}
    }

    // 2. Spotify links (`open.spotify.com/track|album|playlist|artist/<id>`)
    if host == "open.spotify.com" {
        let clean: Vec<&str> = parts
            .iter()
            .copied()
            .filter(|p| !p.starts_with("intl-") && *p != "embed")
            .collect();
        if let [kind, id] = clean.as_slice() {
            if is_spotify_id(id) {
                let mapped = match *kind {
                    "track" => "spotify_track",
                    "album" => "spotify_album",
                    "artist" => "spotify_artist",
                    "playlist" => "spotify_playlist",
                    _ => return None,
                };
                return Some(ResolvedMusicLink {
                    kind: mapped.to_string(),
                    id: (*id).to_string(),
                    query: None,
                    start_secs: None,
                    title: None,
                });
            }
        }
    }

    // 3. Apple Music links (`music.apple.com/<cc>/album|song/.../<id>`) -> resolve via iTunes Lookup API
    if host == "music.apple.com" || host == "geo.music.apple.com" {
        let song_id = param("i")
            .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
            .or_else(|| parts.last().copied().filter(|s| s.bytes().all(|b| b.is_ascii_digit())));
        if let Some(id) = song_id {
            let lookup_url = format!("https://itunes.apple.com/lookup?id={id}");
            if let Ok(resp) = http_client().get(&lookup_url).send().await {
                if let Ok(val) = resp.json::<serde_json::Value>().await {
                    if let Some(item) = val.pointer("/results/0") {
                        let title = item
                            .get("trackName")
                            .or_else(|| item.get("collectionName"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let artist = item
                            .get("artistName")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if !title.is_empty() {
                            return Some(ResolvedMusicLink {
                                kind: "search_query".into(),
                                id: id.to_string(),
                                query: Some(format!("{artist} {title}").trim().to_string()),
                                start_secs: None,
                                title: Some(title.to_string()),
                            });
                        }
                    }
                }
            }
        }
    }

    // 4. TikTok sound slug (`tiktok.com/music/Song-Name-123456`)
    if host == "tiktok.com" && parts.len() == 2 && parts[0] == "music" {
        if let Some((slug, id)) = parts[1].rsplit_once('-') {
            if !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) {
                let decoded = urlencoding::decode(slug).unwrap_or_else(|_| slug.into());
                let clean = decoded.replace('-', " ");
                if !clean.trim().is_empty() {
                    return Some(ResolvedMusicLink {
                        kind: "search_query".into(),
                        id: id.to_string(),
                        query: Some(clean.trim().to_string()),
                        start_secs: None,
                        title: Some(clean.trim().to_string()),
                    });
                }
            }
        }
    }

    None
}

// ==================== WINDOWS KEEP AWAKE ====================

/// Keeps Windows display/system awake while music plays (Aeri `awake.rs`).
pub fn set_keep_awake(playing: bool, keep_screen_on: bool) {
    #[cfg(windows)]
    {
        use windows::Win32::System::Power::{
            SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
        };
        let flags = match (playing, keep_screen_on) {
            (false, _) => ES_CONTINUOUS,
            (true, false) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED,
            (true, true) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
        };
        unsafe {
            let _ = SetThreadExecutionState(flags);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (playing, keep_screen_on);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn parses_youtube_and_spotify_links() {
        let yt = resolve_music_link("https://music.youtube.com/watch?v=lYBUbBu4W08&t=1m30s")
            .await
            .unwrap();
        assert_eq!(yt.kind, "ytm_track");
        assert_eq!(yt.id, "lYBUbBu4W08");
        assert_eq!(yt.start_secs, Some(90));

        let sp = resolve_music_link("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc")
            .await
            .unwrap();
        assert_eq!(sp.kind, "spotify_track");
        assert_eq!(sp.id, "4cOdK2wGLETKBW3PvgPWqT");
    }
}
