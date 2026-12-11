use crate::models::{
    AlbumPage, AlbumSummary, ArtistPage, ArtistSummary, TrackInfo, YtmHomeSection, YtmSearchResults,
};
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::process::Command;
use tokio::sync::Mutex;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Clone)]
pub struct ResolvedStream {
    pub url: String,
    pub mime_type: String,
    pub user_agent: String,
    pub content_length: Option<u64>,
}

#[derive(Clone)]
struct CachedStream {
    stream: ResolvedStream,
    expires_at: Instant,
}

static YTM_HTTP: OnceLock<Client> = OnceLock::new();
static YTM_STREAM_HTTP: OnceLock<Client> = OnceLock::new();
static STREAM_CACHE: OnceLock<Mutex<HashMap<String, CachedStream>>> = OnceLock::new();

pub fn ytm_client() -> &'static Client {
    YTM_HTTP.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(12))
            .pool_max_idle_per_host(3)
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub fn ytm_stream_client() -> &'static Client {
    YTM_STREAM_HTTP.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .pool_max_idle_per_host(4)
            .pool_idle_timeout(Duration::from_secs(45))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub async fn invalidate_stream_cache(video_id: &str) {
    let mut cache = stream_cache().lock().await;
    cache.remove(video_id.trim());
}

fn stream_cache() -> &'static Mutex<HashMap<String, CachedStream>> {
    STREAM_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn web_remix_context() -> Value {
    json!({
        "client": {
            "clientName": "WEB_REMIX",
            "clientVersion": "1.20260101.01.00",
            "hl": "es",
            "gl": "ES"
        }
    })
}

async fn innertube_post(endpoint: &str, body: Value) -> Result<Value, String> {
    let url = format!(
        "https://music.youtube.com/youtubei/v1/{}?prettyPrint=false",
        endpoint
    );
    let resp = ytm_client()
        .post(&url)
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Error de red con YouTube Music: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("YouTube Music devolvió HTTP {}", resp.status()));
    }

    resp.json::<Value>()
        .await
        .map_err(|e| format!("JSON inválido de YouTube Music: {}", e))
}

fn runs_text(v: &Value) -> String {
    if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
        return s.to_string();
    }
    if let Some(arr) = v.get("runs").and_then(|x| x.as_array()) {
        return arr
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn best_thumbnail(v: &Value) -> Option<String> {
    let thumbs = v
        .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
        .or_else(|| v.pointer("/thumbnailRenderer/musicThumbnailRenderer/thumbnail/thumbnails"))
        .or_else(|| v.pointer("/thumbnails"))
        .and_then(|t| t.as_array())?;
    thumbs
        .last()
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
        .map(|url| {
            // Upgrade small Googleusercontent thumbnails when safe
            if url.contains("lh3.googleusercontent.com") && url.contains("=w") {
                if let Some(pos) = url.find("=w") {
                    return format!("{}=w544-h544-l90-rj", &url[..pos]);
                }
            }
            url.to_string()
        })
}

fn parse_duration_text_ms(text: &str) -> u64 {
    let parts: Vec<&str> = text.trim().split(':').collect();
    match parts.len() {
        2 => {
            let m: u64 = parts[0].trim().parse().unwrap_or(0);
            let s: u64 = parts[1].trim().parse().unwrap_or(0);
            (m * 60 + s) * 1000
        }
        3 => {
            let h: u64 = parts[0].trim().parse().unwrap_or(0);
            let m: u64 = parts[1].trim().parse().unwrap_or(0);
            let s: u64 = parts[2].trim().parse().unwrap_or(0);
            (h * 3600 + m * 60 + s) * 1000
        }
        _ => 0,
    }
}

fn extract_browse_id_and_kind(runs: &[Value]) -> (Option<String>, Option<String>, Option<String>, Option<String>) {
    let mut artist_name = None;
    let mut artist_id = None;
    let mut album_name = None;
    let mut album_id = None;

    for run in runs {
        let text = run.get("text").and_then(|t| t.as_str()).unwrap_or("").trim();
        if text.is_empty() || text == "•" || text == "·" || text == "," || text == "&" {
            continue;
        }
        let browse_id = run
            .pointer("/navigationEndpoint/browseEndpoint/browseId")
            .and_then(|v| v.as_str());
        if let Some(bid) = browse_id {
            if bid.starts_with("UC") && artist_id.is_none() {
                artist_id = Some(bid.to_string());
                artist_name = Some(text.to_string());
            } else if bid.starts_with("MPREb") && album_id.is_none() {
                album_id = Some(bid.to_string());
                album_name = Some(text.to_string());
            }
        }
    }

    (artist_name, artist_id, album_name, album_id)
}

fn parse_responsive_item(item: &Value) -> Option<YtmParsedItem> {
    let flex = item.get("flexColumns")?.as_array()?;
    let col0_runs = flex
        .first()
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
        .and_then(|r| r.as_array());
    let title = flex
        .first()
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text"))
        .map(runs_text)
        .unwrap_or_default();
    if title.trim().is_empty() {
        return None;
    }

    let col1_runs = flex
        .get(1)
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();
    let col1_text = flex
        .get(1)
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text"))
        .map(runs_text)
        .unwrap_or_default();

    let cover_url = best_thumbnail(item);

    // Track check: playlistItemData.videoId or col0 navigationEndpoint.watchEndpoint.videoId
    let video_id = item
        .pointer("/playlistItemData/videoId")
        .and_then(|v| v.as_str())
        .or_else(|| {
            col0_runs
                .and_then(|r| r.first())
                .and_then(|r| r.pointer("/navigationEndpoint/watchEndpoint/videoId"))
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            item.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId")
                .and_then(|v| v.as_str())
        });

    if let Some(vid) = video_id {
        let (parsed_artist, artist_id, parsed_album, album_id) =
            extract_browse_id_and_kind(&col1_runs);

        let segments: Vec<&str> = col1_text
            .split('•')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();

        let duration_ms = segments
            .iter()
            .rev()
            .find_map(|seg| {
                if seg.contains(':') && seg.chars().all(|c| c.is_ascii_digit() || c == ':') {
                    Some(parse_duration_text_ms(seg))
                } else {
                    None
                }
            })
            .or_else(|| {
                item.pointer("/fixedColumns/0/musicResponsiveListItemFixedColumnRenderer/text")
                    .map(runs_text)
                    .map(|t| parse_duration_text_ms(&t))
            })
            .unwrap_or(0);

        let artist = parsed_artist.unwrap_or_else(|| {
            segments
                .iter()
                .find(|s| {
                    !matches!(
                        s.to_lowercase().as_str(),
                        "song" | "canción" | "video" | "vídeo"
                    ) && !s.contains(':')
                })
                .copied()
                .unwrap_or("YouTube Music")
                .to_string()
        });
        let album = parsed_album.unwrap_or_else(|| "YouTube Music".to_string());

        return Some(YtmParsedItem::Track(TrackInfo {
            id: vid.to_string(),
            uri: format!("ytm:track:{}", vid),
            title,
            artist,
            album,
            duration_ms,
            cover_url,
            source: "youtube".to_string(),
            local_path: None,
            explicit: item.pointer("/badges/0/musicInlineBadgeRenderer").is_some(),
            artist_id,
            album_id,
        }));
    }

    // Browse item (artist or album)
    let browse_id = item
        .pointer("/navigationEndpoint/browseEndpoint/browseId")
        .and_then(|v| v.as_str())?;

    if browse_id.starts_with("UC") {
        return Some(YtmParsedItem::Artist(ArtistSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:artist:{}", browse_id),
            name: title,
            image_url: cover_url,
            followers: None,
            genres: Vec::new(),
            source: "youtube".to_string(),
        }));
    }

    if browse_id.starts_with("MPREb") {
        let (parsed_artist, artist_id, _, _) = extract_browse_id_and_kind(&col1_runs);
        let segments: Vec<&str> = col1_text.split('•').map(|s| s.trim()).collect();
        let artist = parsed_artist.unwrap_or_else(|| {
            segments
                .get(1)
                .copied()
                .unwrap_or("YouTube Music")
                .to_string()
        });
        let year = segments
            .iter()
            .find(|s| s.len() == 4 && s.chars().all(|c| c.is_ascii_digit()))
            .map(|s| s.to_string());

        return Some(YtmParsedItem::Album(AlbumSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:album:{}", browse_id),
            name: title,
            artist,
            artist_id,
            cover_url,
            release_date: year,
            album_type: segments
                .first()
                .copied()
                .unwrap_or("Album")
                .to_string(),
            total_tracks: 0,
            source: "youtube".to_string(),
        }));
    }

    None
}

fn parse_two_row_item(item: &Value) -> Option<YtmParsedItem> {
    let title = item.get("title").map(runs_text).unwrap_or_default();
    if title.trim().is_empty() {
        return None;
    }
    let cover_url = best_thumbnail(item);
    let sub_runs = item
        .pointer("/subtitle/runs")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let subtitle = item.get("subtitle").map(runs_text).unwrap_or_default();

    if let Some(vid) = item
        .pointer("/navigationEndpoint/watchEndpoint/videoId")
        .and_then(|v| v.as_str())
    {
        let (parsed_artist, artist_id, parsed_album, album_id) =
            extract_browse_id_and_kind(&sub_runs);
        return Some(YtmParsedItem::Track(TrackInfo {
            id: vid.to_string(),
            uri: format!("ytm:track:{}", vid),
            title,
            artist: parsed_artist.unwrap_or_else(|| {
                subtitle
                    .split('•')
                    .next()
                    .unwrap_or("YouTube Music")
                    .trim()
                    .to_string()
            }),
            album: parsed_album.unwrap_or_else(|| "YouTube Music".to_string()),
            duration_ms: 0,
            cover_url,
            source: "youtube".to_string(),
            local_path: None,
            explicit: false,
            artist_id,
            album_id,
        }));
    }

    let browse_id = item
        .pointer("/navigationEndpoint/browseEndpoint/browseId")
        .and_then(|v| v.as_str())?;
    if browse_id.starts_with("MPREb") {
        let (parsed_artist, artist_id, _, _) = extract_browse_id_and_kind(&sub_runs);
        let artist = parsed_artist.unwrap_or_else(|| {
            subtitle
                .split('•')
                .last()
                .unwrap_or("YouTube Music")
                .trim()
                .to_string()
        });
        return Some(YtmParsedItem::Album(AlbumSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:album:{}", browse_id),
            name: title,
            artist,
            artist_id,
            cover_url,
            release_date: None,
            album_type: "Album".to_string(),
            total_tracks: 0,
            source: "youtube".to_string(),
        }));
    }
    if browse_id.starts_with("UC") {
        return Some(YtmParsedItem::Artist(ArtistSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:artist:{}", browse_id),
            name: title,
            image_url: cover_url,
            followers: None,
            genres: Vec::new(),
            source: "youtube".to_string(),
        }));
    }

    None
}

enum YtmParsedItem {
    Track(TrackInfo),
    Artist(ArtistSummary),
    Album(AlbumSummary),
}

fn walk_collect_items(val: &Value, out: &mut Vec<YtmParsedItem>) {
    match val {
        Value::Object(map) => {
            if let Some(r) = map.get("musicResponsiveListItemRenderer") {
                if let Some(parsed) = parse_responsive_item(r) {
                    out.push(parsed);
                }
            }
            if let Some(r) = map.get("musicTwoRowItemRenderer") {
                if let Some(parsed) = parse_two_row_item(r) {
                    out.push(parsed);
                }
            }
            for v in map.values() {
                walk_collect_items(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                walk_collect_items(v, out);
            }
        }
        _ => {}
    }
}

pub async fn search(query: &str) -> Result<YtmSearchResults, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(YtmSearchResults {
            tracks: Vec::new(),
            artists: Vec::new(),
            albums: Vec::new(),
        });
    }

    let body = json!({
        "context": web_remix_context(),
        "query": q
    });
    let root = innertube_post("search", body).await?;

    let mut items = Vec::new();
    walk_collect_items(&root, &mut items);

    let mut seen_tracks = HashSet::new();
    let mut seen_artists = HashSet::new();
    let mut seen_albums = HashSet::new();
    let mut tracks = Vec::new();
    let mut artists = Vec::new();
    let mut albums = Vec::new();

    for item in items {
        match item {
            YtmParsedItem::Track(t) if seen_tracks.insert(t.id.clone()) && tracks.len() < 25 => {
                tracks.push(t);
            }
            YtmParsedItem::Artist(a) if seen_artists.insert(a.id.clone()) && artists.len() < 8 => {
                artists.push(a);
            }
            YtmParsedItem::Album(al) if seen_albums.insert(al.id.clone()) && albums.len() < 12 => {
                albums.push(al);
            }
            _ => {}
        }
    }

    Ok(YtmSearchResults {
        tracks,
        artists,
        albums,
    })
}

pub async fn get_home() -> Result<Vec<YtmHomeSection>, String> {
    let body = json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_explore"
    });
    let root = innertube_post("browse", body).await?;

    let mut sections = Vec::new();
    walk_collect_shelves(&root, &mut sections);

    if sections.is_empty() {
        let fallback_body = json!({
            "context": web_remix_context(),
            "browseId": "FEmusic_home"
        });
        if let Ok(fb_root) = innertube_post("browse", fallback_body).await {
            walk_collect_shelves(&fb_root, &mut sections);
        }
    }

    Ok(sections)
}

fn walk_collect_shelves(val: &Value, sections: &mut Vec<YtmHomeSection>) {
    match val {
        Value::Object(map) => {
            if let Some(shelf) = map.get("musicCarouselShelfRenderer") {
                let title = shelf
                    .pointer("/header/musicCarouselShelfBasicHeaderRenderer/title")
                    .map(runs_text)
                    .unwrap_or_else(|| "Explorar".to_string());
                let mut items = Vec::new();
                if let Some(contents) = shelf.get("contents") {
                    walk_collect_items(contents, &mut items);
                }
                let mut tracks = Vec::new();
                let mut albums = Vec::new();
                for it in items {
                    match it {
                        YtmParsedItem::Track(t) => tracks.push(t),
                        YtmParsedItem::Album(a) => albums.push(a),
                        _ => {}
                    }
                }
                if !tracks.is_empty() || !albums.is_empty() {
                    sections.push(YtmHomeSection {
                        title,
                        tracks,
                        albums,
                    });
                }
            }
            for v in map.values() {
                walk_collect_shelves(v, sections);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                walk_collect_shelves(v, sections);
            }
        }
        _ => {}
    }
}

pub async fn get_artist_page(browse_id: &str) -> Result<ArtistPage, String> {
    let body = json!({
        "context": web_remix_context(),
        "browseId": browse_id
    });
    let root = innertube_post("browse", body).await?;

    let header = root
        .pointer("/header/musicImmersiveHeaderRenderer")
        .or_else(|| root.pointer("/header/musicVisualHeaderRenderer"))
        .or_else(|| root.pointer("/header/musicResponsiveHeaderRenderer"));

    let name = header
        .and_then(|h| h.get("title"))
        .map(runs_text)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Artista".to_string());
    let image_url = header.and_then(best_thumbnail);

    let mut items = Vec::new();
    walk_collect_items(&root, &mut items);

    let mut seen_t = HashSet::new();
    let mut seen_al = HashSet::new();
    let mut top_tracks = Vec::new();
    let mut albums = Vec::new();
    let mut related_artists = Vec::new();

    for it in items {
        match it {
            YtmParsedItem::Track(mut t) if seen_t.insert(t.id.clone()) && top_tracks.len() < 15 => {
                if t.artist_id.is_none() {
                    t.artist_id = Some(browse_id.to_string());
                }
                top_tracks.push(t);
            }
            YtmParsedItem::Album(a) if seen_al.insert(a.id.clone()) && albums.len() < 20 => {
                albums.push(a);
            }
            YtmParsedItem::Artist(ar) if ar.id != browse_id && related_artists.len() < 8 => {
                related_artists.push(ar);
            }
            _ => {}
        }
    }

    Ok(ArtistPage {
        artist: ArtistSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:artist:{}", browse_id),
            name,
            image_url,
            followers: None,
            genres: Vec::new(),
            source: "youtube".to_string(),
        },
        top_tracks,
        albums,
        singles: Vec::new(),
        related_artists,
    })
}

pub async fn get_album_page(browse_id: &str) -> Result<AlbumPage, String> {
    let body = json!({
        "context": web_remix_context(),
        "browseId": browse_id
    });
    let root = innertube_post("browse", body).await?;

    let header = root
        .pointer("/contents/twoColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents/0/musicResponsiveHeaderRenderer")
        .or_else(|| root.pointer("/header/musicDetailHeaderRenderer"));

    let name = header
        .and_then(|h| h.get("title"))
        .map(runs_text)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Álbum".to_string());
    let cover_url = header.and_then(best_thumbnail);

    let sub_runs = header
        .and_then(|h| h.pointer("/straplineTextOne/runs").or_else(|| h.pointer("/subtitle/runs")))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let (parsed_artist, artist_id, _, _) = extract_browse_id_and_kind(&sub_runs);
    let artist = parsed_artist.unwrap_or_else(|| {
        header
            .and_then(|h| h.get("straplineTextOne").or_else(|| h.get("subtitle")))
            .map(runs_text)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "YouTube Music".to_string())
    });

    let mut items = Vec::new();
    walk_collect_items(&root, &mut items);

    let mut seen = HashSet::new();
    let mut tracks = Vec::new();
    for it in items {
        if let YtmParsedItem::Track(mut t) = it {
            if seen.insert(t.id.clone()) {
                if t.cover_url.is_none() {
                    t.cover_url = cover_url.clone();
                }
                if t.album == "YouTube Music" || t.album.is_empty() {
                    t.album = name.clone();
                }
                if t.album_id.is_none() {
                    t.album_id = Some(browse_id.to_string());
                }
                if t.artist == "YouTube Music" || t.artist.is_empty() {
                    t.artist = artist.clone();
                }
                if t.artist_id.is_none() {
                    t.artist_id = artist_id.clone();
                }
                tracks.push(t);
            }
        }
    }

    let total_tracks = tracks.len() as u32;
    Ok(AlbumPage {
        album: AlbumSummary {
            id: browse_id.to_string(),
            uri: format!("ytm:album:{}", browse_id),
            name,
            artist,
            artist_id,
            cover_url,
            release_date: None,
            album_type: "Album".to_string(),
            total_tracks,
            source: "youtube".to_string(),
        },
        label: Some("YouTube Music".to_string()),
        copyrights: Vec::new(),
        tracks,
    })
}

pub async fn resolve_audio_stream(video_id: &str) -> Result<ResolvedStream, String> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Err("video_id vacío".to_string());
    }

    {
        let cache = stream_cache().lock().await;
        if let Some(entry) = cache.get(vid) {
            if entry.expires_at > Instant::now() {
                return Ok(entry.stream.clone());
            }
        }
    }

    let resolved = match resolve_via_innertube_clients(vid).await {
        Some(s) => s,
        None => resolve_via_ytdlp(vid).await?,
    };

    {
        let mut cache = stream_cache().lock().await;
        if cache.len() > 64 {
            cache.clear();
        }
        cache.insert(
            vid.to_string(),
            CachedStream {
                stream: resolved.clone(),
                expires_at: Instant::now() + Duration::from_secs(25 * 60),
            },
        );
    }

    Ok(resolved)
}

async fn resolve_via_innertube_clients(video_id: &str) -> Option<ResolvedStream> {
    let clients = [
        (
            "ANDROID_VR",
            "1.60.19",
            "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 14; Quest 3 Build/UP1A.231005.007) gzip",
            json!({
                "clientName": "ANDROID_VR",
                "clientVersion": "1.60.19",
                "androidSdkVersion": 34,
                "deviceMake": "Oculus",
                "deviceModel": "Quest 3",
                "osName": "Android",
                "osVersion": "14",
                "hl": "en",
                "gl": "US"
            }),
        ),
        (
            "IOS",
            "19.45.4",
            "com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
            json!({
                "clientName": "IOS",
                "clientVersion": "19.45.4",
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2",
                "osName": "iPhone",
                "osVersion": "18.1.0.22B83",
                "hl": "en",
                "gl": "US"
            }),
        ),
    ];

    for (_, _, ua, client_ctx) in clients {
        let body = json!({
            "context": { "client": client_ctx },
            "videoId": video_id,
            "contentCheckOk": true,
            "racyCheckOk": true
        });

        let Ok(resp) = ytm_client()
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("User-Agent", ua)
            .json(&body)
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(data) = resp.json::<Value>().await else {
            continue;
        };

        let mut candidates: Vec<(u64, String, String, Option<u64>)> = Vec::new();
        for list_key in ["adaptiveFormats", "formats"] {
            if let Some(arr) = data
                .pointer(&format!("/streamingData/{}", list_key))
                .and_then(|v| v.as_array())
            {
                for fmt in arr {
                    let Some(url) = fmt.get("url").and_then(|u| u.as_str()) else {
                        continue;
                    };
                    let mime = fmt.get("mimeType").and_then(|m| m.as_str()).unwrap_or("");
                    if !mime.starts_with("audio/") {
                        continue;
                    }
                    let bitrate = fmt.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0);
                    let score = if mime.contains("audio/mp4") {
                        bitrate + 1_000_000
                    } else {
                        bitrate
                    };
                    let content_length = fmt
                        .get("contentLength")
                        .and_then(|v| {
                            v.as_u64()
                                .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
                        });
                    let clean_mime = mime
                        .split(';')
                        .next()
                        .unwrap_or("audio/mp4")
                        .trim()
                        .to_string();
                    candidates.push((score, url.to_string(), clean_mime, content_length));
                }
            }
        }

        candidates.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((_, url, mime_type, content_length)) = candidates.into_iter().next() {
            return Some(ResolvedStream {
                url,
                mime_type,
                user_agent: ua.to_string(),
                content_length,
            });
        }
    }

    None
}

async fn resolve_via_ytdlp(video_id: &str) -> Result<ResolvedStream, String> {
    let watch_url = format!("https://music.youtube.com/watch?v={}", video_id);
    let mut cmd = Command::new("yt-dlp");
    cmd.args([
        "-f",
        "bestaudio[ext=m4a]/bestaudio",
        "-g",
        "--no-warnings",
        "--no-playlist",
        &watch_url,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().await.map_err(|_| {
        "No se pudo resolver el audio de YouTube Music (ni InnerTube ni yt-dlp disponible)."
            .to_string()
    })?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("yt-dlp falló: {}", err.trim()));
    }

    let url = String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if url.is_empty() {
        return Err("yt-dlp no devolvió una URL de audio.".to_string());
    }

    Ok(ResolvedStream {
        url,
        mime_type: "audio/mp4".to_string(),
        user_agent: "Mozilla/5.0".to_string(),
        content_length: None,
    })
}
