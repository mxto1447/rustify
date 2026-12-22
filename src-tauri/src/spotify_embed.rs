use crate::models::TrackInfo;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
pub struct PublicPlaylist {
    pub name: String,
    pub cover_url: Option<String>,
    pub tracks: Vec<TrackInfo>,
}

/// Accepts `open.spotify.com/{playlist|album}/ID` links (with or without `intl-xx/` and query) and
/// `spotify:{playlist|album}:ID` URIs. Returns `(kind, id)`.
pub fn parse_spotify_link(input: &str) -> Option<(String, String)> {
    let s = input.trim();
    if let Some(rest) = s.strip_prefix("spotify:") {
        let mut parts = rest.split(':');
        let kind = parts.next()?;
        let id = parts.next()?;
        return valid_kind_and_id(kind, id);
    }
    let without_query = s.split(['?', '#']).next()?;
    let segments: Vec<&str> = without_query
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    let host_idx = segments.iter().position(|p| p.contains("open.spotify.com"))?;
    let mut rest = segments[host_idx + 1..].iter().copied().filter(|p| {
        !p.starts_with("intl-") && *p != "embed"
    });
    let kind = rest.next()?;
    let id = rest.next()?;
    valid_kind_and_id(kind, id)
}

fn valid_kind_and_id(kind: &str, id: &str) -> Option<(String, String)> {
    let kind_ok = matches!(kind, "playlist" | "album");
    let id_ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric());
    if kind_ok && id_ok {
        Some((kind.to_string(), id.to_string()))
    } else {
        None
    }
}

fn find_entity(value: &Value, depth: usize) -> Option<&Value> {
    if depth > 12 {
        return None;
    }
    match value {
        Value::Object(map) => {
            if map.get("trackList").map(|t| t.is_array()).unwrap_or(false) {
                return Some(value);
            }
            map.values().find_map(|v| find_entity(v, depth + 1))
        }
        Value::Array(items) => items.iter().find_map(|v| find_entity(v, depth + 1)),
        _ => None,
    }
}

fn clean_text(s: &str) -> String {
    s.replace('\u{a0}', " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Extracts the public track list Spotify ships inside the embed page (`__NEXT_DATA__`).
pub fn parse_embed_html(html: &str) -> Result<PublicPlaylist, String> {
    let marker = html
        .find("id=\"__NEXT_DATA__\"")
        .ok_or_else(|| "La página pública de Spotify no contiene datos de la playlist.".to_string())?;
    let start = html[marker..]
        .find('>')
        .map(|i| marker + i + 1)
        .ok_or_else(|| "Formato de página de Spotify no reconocido.".to_string())?;
    let end = html[start..]
        .find("</script>")
        .map(|i| start + i)
        .ok_or_else(|| "Formato de página de Spotify no reconocido.".to_string())?;
    let root: Value = serde_json::from_str(&html[start..end])
        .map_err(|e| format!("No se pudieron leer los datos públicos: {}", e))?;
    let entity = find_entity(&root, 0)
        .ok_or_else(|| "La playlist es privada o no tiene canciones públicas.".to_string())?;

    let name = entity["name"]
        .as_str()
        .or_else(|| entity["title"].as_str())
        .map(clean_text)
        .unwrap_or_else(|| "Playlist de Spotify".to_string());
    let cover_url = entity
        .pointer("/visualIdentity/image")
        .and_then(|v| v.as_array())
        .and_then(|imgs| imgs.iter().filter_map(|i| i["url"].as_str()).last())
        .or_else(|| entity.pointer("/coverArt/sources/0/url").and_then(|v| v.as_str()))
        .map(|s| s.to_string());

    let tracks = entity["trackList"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let title = clean_text(item["title"].as_str()?);
                    if title.is_empty() {
                        return None;
                    }
                    let uri = item["uri"].as_str().unwrap_or_default().to_string();
                    let id = uri.rsplit(':').next().unwrap_or_default().to_string();
                    Some(TrackInfo {
                        id: if id.is_empty() { title.clone() } else { id },
                        uri,
                        title,
                        artist: clean_text(item["subtitle"].as_str().unwrap_or_default()),
                        album: String::new(),
                        duration_ms: item["duration"].as_u64().unwrap_or(0),
                        cover_url: None,
                        source: "spotify_api".to_string(),
                        local_path: None,
                        explicit: item["isExplicit"].as_bool().unwrap_or(false),
                        artist_id: None,
                        album_id: None,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if tracks.is_empty() {
        return Err("La playlist no tiene canciones públicas.".to_string());
    }
    Ok(PublicPlaylist {
        name,
        cover_url,
        tracks,
    })
}

/// Reads a public Spotify playlist/album without login or API keys (Sonora-style import).
pub async fn fetch_public_playlist(link: &str) -> Result<PublicPlaylist, String> {
    let (kind, id) = parse_spotify_link(link)
        .ok_or_else(|| "Pega un enlace válido de playlist o álbum de Spotify.".to_string())?;
    let url = format!("https://open.spotify.com/embed/{}/{}", kind, id);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("No se pudo contactar con Spotify: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Spotify respondió {} para este enlace.", resp.status()));
    }
    let html = resp.text().await.map_err(|e| e.to_string())?;
    parse_embed_html(&html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_playlist_links_and_uris() {
        assert_eq!(
            parse_spotify_link("https://open.spotify.com/intl-es/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"),
            Some(("playlist".to_string(), "37i9dQZF1DXcBWIGoYBM5M".to_string()))
        );
        assert_eq!(
            parse_spotify_link("spotify:album:4aawyAB9vmqN3uQ7FjRGTy"),
            Some(("album".to_string(), "4aawyAB9vmqN3uQ7FjRGTy".to_string()))
        );
        assert_eq!(parse_spotify_link("https://open.spotify.com/track/abc"), None);
        assert_eq!(parse_spotify_link("https://evil.com/playlist/../x"), None);
    }

    #[test]
    fn extracts_track_list_from_embed_next_data() {
        let html = r#"<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"name":"Today's Top Hits","trackList":[{"uri":"spotify:track:1","title":"Song A","subtitle":"Artist\u00a0One, Two","duration":200000},{"uri":"spotify:track:2","title":"","subtitle":"X","duration":1}]}}}}}}</script></html>"#;
        let pl = parse_embed_html(html).expect("parsed");
        assert_eq!(pl.name, "Today's Top Hits");
        assert_eq!(pl.tracks.len(), 1);
        assert_eq!(pl.tracks[0].id, "1");
        assert_eq!(pl.tracks[0].artist, "Artist One, Two");
        assert_eq!(pl.tracks[0].duration_ms, 200000);
    }
}
