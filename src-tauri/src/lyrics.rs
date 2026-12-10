use crate::config;
use crate::models::{LyricLine, LyricsResponse};
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::sync::OnceLock;
use std::time::Duration;

static LYRICS_HTTP: OnceLock<Client> = OnceLock::new();

fn lyrics_client() -> &'static Client {
    LYRICS_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent("Rustify/1.0 (Spotify Rust Client)")
            .pool_max_idle_per_host(1)
            .pool_idle_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn cache_file_for(artist: &str, track: &str) -> std::path::PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(artist.to_lowercase().as_bytes());
    hasher.update(b"::");
    hasher.update(track.to_lowercase().as_bytes());
    let key = format!("{:x}", hasher.finalize());
    config::lyrics_cache_dir().join(format!("{}.json", &key[..24]))
}

pub fn parse_lrc(lrc: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw_line in lrc.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut rest = trimmed;
        let mut timestamps = Vec::new();
        while rest.starts_with('[') {
            if let Some(close) = rest.find(']') {
                let tag = &rest[1..close];
                if let Some(ms) = parse_timestamp_ms(tag) {
                    timestamps.push(ms);
                    rest = &rest[close + 1..];
                    continue;
                }
            }
            break;
        }
        let text = rest.trim().to_string();
        for ts in timestamps {
            lines.push(LyricLine {
                time_ms: ts,
                text: text.clone(),
            });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

fn parse_timestamp_ms(tag: &str) -> Option<u64> {
    let parts: Vec<&str> = tag.split(':').collect();
    if parts.len() != 2 {
        return None;
    }
    let mins: u64 = parts[0].trim().parse().ok()?;
    let sec_parts: Vec<&str> = parts[1].trim().split('.').collect();
    let secs: u64 = sec_parts[0].parse().ok()?;
    let frac_ms: u64 = if sec_parts.len() >= 2 {
        let f = sec_parts[1];
        match f.len() {
            1 => f.parse::<u64>().ok()? * 100,
            2 => f.parse::<u64>().ok()? * 10,
            _ => f[..3].parse::<u64>().ok()?,
        }
    } else {
        0
    };
    Some(mins * 60_000 + secs * 1_000 + frac_ms)
}

pub async fn fetch_lyrics(
    artist: &str,
    track: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<LyricsResponse, String> {
    let clean_artist = artist.trim();
    let clean_track = track.trim();
    if clean_track.is_empty() {
        return Err("No hay canción reproduciéndose.".to_string());
    }

    let cache_path = cache_file_for(clean_artist, clean_track);
    if let Ok(raw) = fs::read_to_string(&cache_path) {
        if let Ok(cached) = serde_json::from_str::<LyricsResponse>(&raw) {
            return Ok(cached);
        }
    }

    let client = lyrics_client();

    // 1. Exact match on LRCLIB
    let mut url = format!(
        "https://lrclib.net/api/get?artist_name={}&track_name={}",
        urlencoding::encode(clean_artist),
        urlencoding::encode(clean_track)
    );
    if let Some(alb) = album.filter(|a| !a.trim().is_empty()) {
        url.push_str(&format!("&album_name={}", urlencoding::encode(alb.trim())));
    }
    if let Some(dur) = duration_ms.filter(|&d| d > 0) {
        url.push_str(&format!("&duration={}", dur / 1000));
    }

    let mut payload: Option<Value> = None;
    if let Ok(resp) = client.get(&url).send().await {
        if resp.status().is_success() {
            payload = resp.json::<Value>().await.ok();
        }
    }

    // 2. Search fallback on LRCLIB (strips feat./remastered suffixes gracefully)
    if payload.is_none() {
        let simple_track = clean_track
            .split(['(', '-', '['])
            .next()
            .unwrap_or(clean_track)
            .trim();
        let search_url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(&format!("{} {}", clean_artist, simple_track))
        );
        if let Ok(resp) = client.get(&search_url).send().await {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<Value>>().await {
                    payload = arr
                        .iter()
                        .find(|v| v.get("syncedLyrics").and_then(|s| s.as_str()).is_some())
                        .or_else(|| arr.first())
                        .cloned();
                }
            }
        }
    }

    let Some(data) = payload else {
        return Ok(LyricsResponse {
            track_name: clean_track.to_string(),
            artist_name: clean_artist.to_string(),
            synced: false,
            instrumental: false,
            lines: Vec::new(),
            plain_lyrics: None,
            source: "lrclib".to_string(),
        });
    };

    let instrumental = data
        .get("instrumental")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let synced_str = data.get("syncedLyrics").and_then(|v| v.as_str());
    let plain_str = data
        .get("plainLyrics")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let lines = synced_str.map(parse_lrc).unwrap_or_default();
    let result = LyricsResponse {
        track_name: data
            .get("trackName")
            .and_then(|v| v.as_str())
            .unwrap_or(clean_track)
            .to_string(),
        artist_name: data
            .get("artistName")
            .and_then(|v| v.as_str())
            .unwrap_or(clean_artist)
            .to_string(),
        synced: !lines.is_empty(),
        instrumental,
        lines,
        plain_lyrics: plain_str,
        source: "lrclib".to_string(),
    };

    if result.synced || result.plain_lyrics.is_some() || result.instrumental {
        if let Ok(json) = serde_json::to_string(&result) {
            let _ = fs::write(&cache_path, json);
        }
    }

    Ok(result)
}
