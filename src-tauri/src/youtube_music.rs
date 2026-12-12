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
static VISITOR_DATA_CACHE: OnceLock<Mutex<Option<(String, Instant)>>> = OnceLock::new();

pub fn ytm_client() -> &'static Client {
    YTM_HTTP.get_or_init(|| {
        Client::builder()
            .http1_only()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(8))
            .tcp_keepalive(Duration::from_secs(15))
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
    drop(cache);
    *visitor_data_cache().lock().await = None;
}

fn stream_cache() -> &'static Mutex<HashMap<String, CachedStream>> {
    STREAM_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn visitor_data_cache() -> &'static Mutex<Option<(String, Instant)>> {
    VISITOR_DATA_CACHE.get_or_init(|| Mutex::new(None))
}

async fn get_visitor_data() -> Option<String> {
    {
        let cache = visitor_data_cache().lock().await;
        if let Some((ref vd, expires_at)) = *cache {
            if expires_at > Instant::now() {
                return Some(vd.clone());
            }
        }
    }

    let body = json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20250101.00.00"
            }
        }
    });

    let resp = ytm_client()
        .post("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false")
        .json(&body)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }

    let data: Value = resp.json().await.ok()?;
    let vd = data
        .pointer("/responseContext/visitorData")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;

    *visitor_data_cache().lock().await =
        Some((vd.clone(), Instant::now() + Duration::from_secs(30 * 60)));

    Some(vd)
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

    let mut last_err = String::new();
    for attempt in 0..3 {
        let client = if attempt == 0 {
            ytm_client().clone()
        } else {
            tokio::time::sleep(Duration::from_millis(250)).await;
            Client::builder()
                .http1_only()
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(15))
                .pool_max_idle_per_host(0)
                .build()
                .unwrap_or_else(|_| ytm_client().clone())
        };

        let mut req = client
            .post(&url)
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            );
        if attempt > 0 {
            req = req.header("Connection", "close");
        }

        match req.json(&body).send().await {
            Ok(resp) => {
                if !resp.status().is_success() {
                    return Err(format!("YouTube Music devolvió HTTP {}", resp.status()));
                }
                return resp
                    .json::<Value>()
                    .await
                    .map_err(|e| format!("JSON inválido de YouTube Music: {}", e));
                }
            Err(e) => {
                last_err = format!("Error de red con YouTube Music: {}", e);
            }
        }
    }

    Err(last_err)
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

fn score_audio_mime(mime: &str, bitrate: u64) -> Option<u64> {
    let lower = mime.to_ascii_lowercase();
    if !lower.starts_with("audio/") {
        return None;
    }
    if ["ac-3", "ec-3", "dtsc", "dtse", "dtsh"]
        .iter()
        .any(|codec| lower.contains(codec))
    {
        return None;
    }
    if lower.contains("audio/mp4") && lower.contains("mp4a") {
        Some(bitrate + 2_000_000)
    } else if lower.contains("audio/webm") && lower.contains("opus") {
        Some(bitrate + 1_000_000)
    } else {
        Some(bitrate)
    }
}

fn random_cpn() -> String {
    use rand::Rng as _;
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut rng = rand::thread_rng();
    (0..16)
        .map(|_| ALPHABET[rng.gen_range(0..ALPHABET.len())] as char)
        .collect()
}

fn parse_panel_track(item: &Value) -> Option<TrackInfo> {
    let vid = item.get("videoId").and_then(|v| v.as_str())?;
    let title = item.get("title").map(runs_text).unwrap_or_default();
    if title.trim().is_empty() {
        return None;
    }

    let byline_runs = item
        .pointer("/longBylineText/runs")
        .or_else(|| item.pointer("/shortBylineText/runs"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let (parsed_artist, artist_id, parsed_album, album_id) =
        extract_browse_id_and_kind(&byline_runs);

    let artist = parsed_artist.unwrap_or_else(|| {
        item.get("shortBylineText")
            .or_else(|| item.get("longBylineText"))
            .map(runs_text)
            .map(|s| s.split('•').next().unwrap_or("YouTube Music").trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "YouTube Music".to_string())
    });

    let duration_ms = item
        .get("lengthText")
        .map(runs_text)
        .map(|t| parse_duration_text_ms(&t))
        .unwrap_or(0);

    Some(TrackInfo {
        id: vid.to_string(),
        uri: format!("ytm:track:{}", vid),
        title,
        artist,
        album: parsed_album.unwrap_or_else(|| "YouTube Music".to_string()),
        duration_ms,
        cover_url: best_thumbnail(item),
        source: "youtube".to_string(),
        local_path: None,
        explicit: item.pointer("/badges/0/musicInlineBadgeRenderer").is_some(),
        artist_id,
        album_id,
    })
}

fn walk_collect_panel_tracks(val: &Value, out: &mut Vec<TrackInfo>) {
    match val {
        Value::Object(map) => {
            if let Some(r) = map.get("playlistPanelVideoRenderer") {
                if let Some(tr) = parse_panel_track(r) {
                    out.push(tr);
                }
            }
            for v in map.values() {
                walk_collect_panel_tracks(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                walk_collect_panel_tracks(v, out);
            }
        }
        _ => {}
    }
}

pub async fn get_track_radio(video_id: &str) -> Result<Vec<TrackInfo>, String> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Ok(Vec::new());
    }

    let mut seen = HashSet::new();
    seen.insert(vid.to_string());
    let mut tracks = Vec::new();

    for playlist_id in [format!("RDAMVM{}", vid), format!("RD{}", vid)] {
        let body = json!({
            "context": web_remix_context(),
            "videoId": vid,
            "playlistId": playlist_id,
            "enablePersistentPlaylistPanel": true,
            "tunerSettingValue": "AUTOMIX_SETTING_NORMAL"
        });
        if let Ok(root) = innertube_post("next", body).await {
            let mut raw = Vec::new();
            walk_collect_panel_tracks(&root, &mut raw);
            for mut tr in raw {
                if tr.title.trim().is_empty() {
                    continue;
                }
                tr.source = "youtube".to_string();
                if seen.insert(tr.id.clone()) {
                    tracks.push(tr);
                    if tracks.len() >= 25 {
                        return Ok(tracks);
                    }
                }
            }
        }
        if tracks.len() >= 6 {
            break;
        }
    }
    Ok(tracks)
}

async fn resolve_via_innertube_clients(video_id: &str) -> Option<ResolvedStream> {
    let visitor_data = get_visitor_data().await;
    let clients = [
        (
            "101",
            "1.02",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
            json!({
                "hl": "en",
                "gl": "US",
                "clientName": "VISIONOS",
                "clientVersion": "1.02",
                "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
                "utcOffsetMinutes": 0,
                "deviceMake": "Apple",
                "deviceModel": "RealityDevice17,1",
                "osName": "visionOS",
                "osVersion": "26.5.23O471"
            }),
        ),
        (
            "92",
            "0.147.945",
            "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            json!({
                "hl": "en",
                "gl": "US",
                "clientName": "IOS_PRODUCER",
                "clientVersion": "0.147.945",
                "userAgent": "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
                "utcOffsetMinutes": 0,
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2",
                "osName": "iPhone",
                "osVersion": "18.3.2.22D82"
            }),
        ),
        (
            "28",
            "1.65.10",
            "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            json!({
                "hl": "en",
                "gl": "US",
                "clientName": "ANDROID_VR",
                "clientVersion": "1.65.10",
                "androidSdkVersion": 32,
                "deviceMake": "Oculus",
                "deviceModel": "Quest 3",
                "osName": "Android",
                "osVersion": "12L"
            }),
        ),
    ];

    for (client_id, client_version, ua, mut client_ctx) in clients {
        if let Some(ref vd) = visitor_data {
            if let Some(obj) = client_ctx.as_object_mut() {
                obj.insert("visitorData".to_string(), json!(vd));
            }
        }

        let body = json!({
            "context": {
                "client": client_ctx,
                "user": { "enableSafetyMode": false, "lockedSafetyMode": false },
                "request": { "useSsl": true, "internalExperimentFlags": [] }
            },
            "videoId": video_id,
            "racyCheckOk": true,
            "contentCheckOk": true,
            "cpn": random_cpn(),
            "playbackContext": {
                "contentPlaybackContext": {
                    "vis": 0,
                    "splay": false,
                    "lactMilliseconds": "-1"
                }
            }
        });

        let mut req = ytm_client()
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("User-Agent", ua)
            .header("X-YouTube-Client-Name", client_id)
            .header("X-YouTube-Client-Version", client_version);

        if let Some(ref vd) = visitor_data {
            req = req.header("X-Goog-Visitor-Id", vd);
        }

        let Ok(resp) = req.json(&body).send().await else {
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
                    let bitrate = fmt.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0);
                    let Some(score) = score_audio_mime(mime, bitrate) else {
                        continue;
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
        for (_, url, mime_type, content_length) in candidates {
            // Probe-before-commit like Sonora ytmusic-rs: verify the CDN accepts byte-range reads
            let probe = ytm_stream_client()
                .get(&url)
                .header("User-Agent", ua)
                .header("Accept-Encoding", "identity")
                .header("Origin", "https://www.youtube.com")
                .header("Referer", "https://www.youtube.com/")
                .header(reqwest::header::RANGE, "bytes=0-0")
                .send()
                .await;
            if let Ok(r) = probe {
                let st = r.status().as_u16();
                if st == 206 || st == 200 {
                    return Some(ResolvedStream {
                        url,
                        mime_type,
                        user_agent: ua.to_string(),
                        content_length,
                    });
                }
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_audio_mime_prefers_aac_and_skips_surround() {
        let aac = score_audio_mime(r#"audio/mp4; codecs="mp4a.40.2""#, 130_000).unwrap();
        let opus = score_audio_mime(r#"audio/webm; codecs="opus""#, 160_000).unwrap();
        let other = score_audio_mime("audio/ogg", 160_000).unwrap();
        assert!(aac > opus);
        assert!(opus > other);

        assert!(score_audio_mime(r#"audio/mp4; codecs="ec-3""#, 256_000).is_none());
        assert!(score_audio_mime(r#"audio/mp4; codecs="ac-3""#, 256_000).is_none());
        assert!(score_audio_mime(r#"video/mp4; codecs="avc1""#, 500_000).is_none());
    }

    #[tokio::test]
    #[ignore = "requires live network access to YouTube InnerTube"]
    async fn live_resolve_ytm_stream() {
        let resolved = resolve_audio_stream("czj6Yp-Kfz4")
            .await
            .expect("resolve_audio_stream should succeed");
        assert_eq!(resolved.mime_type, "audio/mp4");

        let resp1 = ytm_stream_client()
            .get(&resolved.url)
            .header("User-Agent", &resolved.user_agent)
            .header("Accept-Encoding", "identity")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header(reqwest::header::RANGE, "bytes=0-1048575")
            .send()
            .await
            .expect("chunk 1 GET should succeed");
        assert_eq!(resp1.status().as_u16(), 206);
        let b1 = resp1.bytes().await.expect("chunk 1 bytes");
        assert_eq!(b1.len(), 1_048_576);

        let resp2 = ytm_stream_client()
            .get(&resolved.url)
            .header("User-Agent", &resolved.user_agent)
            .header("Accept-Encoding", "identity")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header(reqwest::header::RANGE, "bytes=1048576-2097151")
            .send()
            .await
            .expect("chunk 2 GET should succeed");
        assert_eq!(resp2.status().as_u16(), 206);
        let b2 = resp2.bytes().await.expect("chunk 2 bytes");
        assert_eq!(b2.len(), 1_048_576);

        let radio = get_track_radio("czj6Yp-Kfz4")
            .await
            .expect("get_track_radio should succeed");
        assert!(radio.len() >= 3, "expected >= 3 radio tracks, got {}", radio.len());
    }
}
