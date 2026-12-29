use crate::models::{
    AlbumPage, AlbumSummary, ArtistPage, ArtistSummary, LyricLine, LyricsResponse, TrackInfo,
    YtmComment, YtmDownloadEntry, YtmHomeSection, YtmMoodGroup, YtmMoodItem, YtmSearchResults,
};
use base64::Engine as _;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::process::Command;
use tokio::sync::{Mutex, Notify, Semaphore};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Clone)]
pub struct ResolvedStream {
    pub url: String,
    pub mime_type: String,
    pub user_agent: String,
    pub content_length: Option<u64>,
    pub codec_label: String,
    pub hls_manifest_url: Option<String>,
    pub audio_track_id: Option<String>,
    pub loudness_db: Option<f32>,
}

#[derive(Clone)]
struct CachedStream {
    stream: ResolvedStream,
    expires_at: Instant,
}

pub struct SpoolState {
    pub data: Vec<u8>,
    pub total_len: Option<u64>,
    pub mime_type: String,
    pub codec_label: String,
    pub resolved: Option<ResolvedStream>,
    pub ready: bool,
    pub done: bool,
    pub error: Option<String>,
    pub last_accessed: Instant,
}

pub struct SpooledTrack {
    pub state: std::sync::Mutex<SpoolState>,
    pub notify: Notify,
}

pub type SpoolHandle = Arc<SpooledTrack>;

static YTM_HTTP: OnceLock<Client> = OnceLock::new();
static YTM_STREAM_HTTP: OnceLock<Client> = OnceLock::new();
static STREAM_CACHE: OnceLock<Mutex<HashMap<String, CachedStream>>> = OnceLock::new();
static VISITOR_DATA_CACHE: OnceLock<Mutex<Option<(String, Instant)>>> = OnceLock::new();
static SPOOL_CACHE: OnceLock<std::sync::Mutex<HashMap<String, SpoolHandle>>> = OnceLock::new();
static PREFETCH_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();

pub fn ytm_client() -> &'static Client {
    YTM_HTTP.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(12))
            .pool_max_idle_per_host(8)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .tcp_nodelay(true)
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub fn ytm_stream_client() -> &'static Client {
    YTM_STREAM_HTTP.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(12)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .tcp_nodelay(true)
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn spool_cache() -> &'static std::sync::Mutex<HashMap<String, SpoolHandle>> {
    SPOOL_CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn prefetch_semaphore() -> &'static Arc<Semaphore> {
    PREFETCH_SEM.get_or_init(|| Arc::new(Semaphore::new(2)))
}

fn spawn_bg<F>(fut: F)
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(fut);
    } else {
        tauri::async_runtime::spawn(fut);
    }
}

/// Pre-warm YouTube InnerTube visitorData + TLS connection pool on startup.
pub fn prewarm() {
    spawn_bg(async {
        let _ = get_visitor_data().await;
    });
}

#[allow(dead_code)]
pub async fn invalidate_stream_cache(video_id: &str) {
    let vid = video_id.trim();
    {
        let mut cache = stream_cache().lock().await;
        cache.remove(vid);
    }
    if let Ok(mut spools) = spool_cache().lock() {
        spools.remove(vid);
    }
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

#[allow(dead_code)]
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
    get_track_radio_with_seed(video_id, None, None).await
}

pub async fn get_track_radio_with_seed(
    video_id: &str,
    artist_hint: Option<&str>,
    title_hint: Option<&str>,
) -> Result<Vec<TrackInfo>, String> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Ok(Vec::new());
    }

    let visitor_data = get_visitor_data().await;
    let mut seen = HashSet::new();
    seen.insert(vid.to_string());
    let mut tracks = Vec::new();

    for playlist_id in [format!("RDAMVM{}", vid), format!("RD{}", vid)] {
        let mut ctx = web_remix_context();
        if let Some(ref vd) = visitor_data {
            if let Some(c) = ctx.get_mut("client").and_then(|v| v.as_object_mut()) {
                c.insert("visitorData".to_string(), json!(vd));
            }
        }
        let body = json!({
            "context": ctx,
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

    // Resilient fallback: if InnerTube mix returned too few items, search similar tracks by artist/title
    if tracks.len() < 4 {
        let q = match (
            artist_hint.map(str::trim).filter(|s| !s.is_empty()),
            title_hint.map(str::trim).filter(|s| !s.is_empty()),
        ) {
            (Some(a), _) => format!("{} mix", a),
            (None, Some(t)) => t.to_string(),
            _ => String::new(),
        };
        if !q.is_empty() {
            if let Ok(res) = search(&q).await {
                for mut tr in res.tracks {
                    tr.source = "youtube".to_string();
                    if seen.insert(tr.id.clone()) {
                        tracks.push(tr);
                        if tracks.len() >= 20 {
                            break;
                        }
                    }
                }
            }
        }
    }

    Ok(tracks)
}

fn format_codec_label(mime: &str, bitrate: u64) -> String {
    let lower = mime.to_ascii_lowercase();
    let codec = if lower.contains("mp4a") || lower.contains("audio/mp4") {
        "AAC"
    } else if lower.contains("opus") {
        "Opus"
    } else if lower.contains("webm") {
        "WebM"
    } else {
        "Audio"
    };
    let kbps = (bitrate / 1000).max(0);
    if kbps > 0 {
        format!("{} {}k", codec, kbps)
    } else {
        codec.to_string()
    }
}

fn parse_content_range_total(header_val: Option<&str>) -> Option<u64> {
    let raw = header_val?;
    let slash = raw.rsplit('/').next()?.trim();
    if slash == "*" {
        return None;
    }
    slash.parse::<u64>().ok()
}

fn evict_spool_cache_if_needed(map: &mut HashMap<String, SpoolHandle>, keep_id: &str) {
    const MAX_TRACKS: usize = 8;
    const MAX_BYTES: usize = 48 * 1024 * 1024;

    loop {
        let total_bytes: usize = map
            .values()
            .map(|h| h.state.lock().map(|s| s.data.len()).unwrap_or(0))
            .sum();
        if map.len() <= MAX_TRACKS && total_bytes <= MAX_BYTES {
            break;
        }
        let victim = map
            .iter()
            .filter(|(k, _)| k.as_str() != keep_id)
            .min_by_key(|(_, h)| {
                h.state
                    .lock()
                    .map(|s| (!s.done, s.last_accessed))
                    .unwrap_or((true, Instant::now()))
            })
            .map(|(k, _)| k.clone());
        match victim {
            Some(k) => {
                map.remove(&k);
            }
            None => break,
        }
    }
}

pub fn get_spool_codec(video_id: &str) -> Option<String> {
    let vid = video_id.trim();
    let map = spool_cache().lock().ok()?;
    let handle = map.get(vid)?;
    let st = handle.state.lock().ok()?;
    if st.codec_label.is_empty() {
        None
    } else {
        Some(st.codec_label.clone())
    }
}

/// Returns an existing or newly spawned Sonora/Aeri progressive RAM spool for `video_id`.
/// Checks Aeri-style offline downloads first so saved songs play in 0ms without network.
pub fn get_or_start_spool(video_id: &str) -> SpoolHandle {
    let vid = video_id.trim().to_string();
    {
        if let Ok(mut map) = spool_cache().lock() {
            if let Some(existing) = map.get(&vid) {
                let is_healthy = existing
                    .state
                    .lock()
                    .map(|mut s| {
                        s.last_accessed = Instant::now();
                        s.error.is_none()
                    })
                    .unwrap_or(false);
                if is_healthy {
                    return Arc::clone(existing);
                }
                map.remove(&vid);
            }

            // Fast path: serve from local offline downloads folder if present on disk!
            if let Some(entry) = find_downloaded_entry(&vid) {
                if let Ok(bytes) = std::fs::read(&entry.file_path) {
                    if !bytes.is_empty() {
                        let len = bytes.len() as u64;
                        let handle = Arc::new(SpooledTrack {
                            state: std::sync::Mutex::new(SpoolState {
                                data: bytes,
                                total_len: Some(len),
                                mime_type: entry.mime_type,
                                codec_label: format!("{} (Offline)", entry.codec_label),
                                resolved: None,
                                ready: true,
                                done: true,
                                error: None,
                                last_accessed: Instant::now(),
                            }),
                            notify: Notify::new(),
                        });
                        map.insert(vid.clone(), Arc::clone(&handle));
                        evict_spool_cache_if_needed(&mut map, &vid);
                        return handle;
                    }
                }
            }

            let handle = Arc::new(SpooledTrack {
                state: std::sync::Mutex::new(SpoolState {
                    data: Vec::with_capacity(256 * 1024),
                    total_len: None,
                    mime_type: "audio/mp4".to_string(),
                    codec_label: "AAC".to_string(),
                    resolved: None,
                    ready: false,
                    done: false,
                    error: None,
                    last_accessed: Instant::now(),
                }),
                notify: Notify::new(),
            });

            map.insert(vid.clone(), Arc::clone(&handle));
            evict_spool_cache_if_needed(&mut map, &vid);

            let task_handle = Arc::clone(&handle);
            let task_vid = vid.clone();
            spawn_bg(async move {
                run_spool_download(task_vid, task_handle).await;
            });

            return handle;
        }
    }

    let fallback = Arc::new(SpooledTrack {
        state: std::sync::Mutex::new(SpoolState {
            data: Vec::new(),
            total_len: None,
            mime_type: "audio/mp4".to_string(),
            codec_label: "AAC".to_string(),
            resolved: None,
            ready: false,
            done: true,
            error: Some("Spool lock unavailable".to_string()),
            last_accessed: Instant::now(),
        }),
        notify: Notify::new(),
    });
    fallback
}

/// Prefetch up to 2 upcoming YouTube Music tracks into the RAM spooler in the background.
pub fn prefetch_tracks(video_ids: Vec<String>) {
    for vid in video_ids.into_iter().take(3) {
        let clean = vid.trim().to_string();
        if clean.is_empty() {
            continue;
        }
        let already_spooled = spool_cache()
            .lock()
            .ok()
            .and_then(|m| {
                m.get(&clean).map(|h| {
                    h.state
                        .lock()
                        .map(|s| s.error.is_none())
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false);
        if already_spooled {
            continue;
        }
        let sem = Arc::clone(prefetch_semaphore());
        spawn_bg(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                return;
            };
            let handle = get_or_start_spool(&clean);
            // Wait until initial metadata + first chunk or completion before releasing permit
            for _ in 0..40 {
                let done_or_ready = handle
                    .state
                    .lock()
                    .map(|s| s.done || s.error.is_some() || s.data.len() >= 256 * 1024)
                    .unwrap_or(true);
                if done_or_ready {
                    break;
                }
                let _ = tokio::time::timeout(
                    Duration::from_millis(500),
                    handle.notify.notified(),
                )
                .await;
            }
        });
    }
}

async fn run_spool_download(video_id: String, handle: SpoolHandle) {
    const FIRST_CHUNK_BYTES: u64 = 256 * 1024; // 256 KB for ultra-fast Time-To-First-Audio
    const NEXT_CHUNK_BYTES: u64 = 2 * 1024 * 1024; // 2 MB pipelined chunks bypass CDN throttling

    // 1. Gather candidate streams (cached stream first, then InnerTube clients, then yt-dlp)
    let mut candidates: Vec<ResolvedStream> = Vec::new();
    {
        let cache = stream_cache().lock().await;
        if let Some(entry) = cache.get(&video_id) {
            if entry.expires_at > Instant::now() {
                candidates.push(entry.stream.clone());
            }
        }
    }
    if candidates.is_empty() {
        candidates = resolve_innertube_candidates(&video_id).await;
    }
    if candidates.is_empty() {
        if let Ok(ytdlp) = resolve_via_ytdlp(&video_id).await {
            candidates.push(ytdlp);
        }
    }

    if candidates.is_empty() {
        if let Ok(mut st) = handle.state.lock() {
            st.error = Some("No se encontró flujo de audio disponible".to_string());
            st.ready = true;
            st.done = true;
        }
        handle.notify.notify_waiters();
        return;
    }

    // 2. Open first chunk (bytes=0-262143) directly — proves 200/206 AND loads initial audio in ONE round-trip!
    let mut active_stream: Option<ResolvedStream> = None;
    let mut first_resp: Option<reqwest::Response> = None;
    let mut hls_fallback_info: Option<(String, String, Option<String>)> = None;

    for cand in candidates {
        if hls_fallback_info.is_none() {
            if let Some(ref hls_url) = cand.hls_manifest_url {
                hls_fallback_info = Some((
                    hls_url.clone(),
                    cand.user_agent.clone(),
                    cand.audio_track_id.clone(),
                ));
            }
        }
        if cand.url.is_empty() {
            continue;
        }
        let range_end = cand
            .content_length
            .map(|len| (FIRST_CHUNK_BYTES - 1).min(len.saturating_sub(1)))
            .unwrap_or(FIRST_CHUNK_BYTES - 1);
        let range_hdr = format!("bytes=0-{}", range_end);
        let req = ytm_stream_client()
            .get(&cand.url)
            .header("User-Agent", &cand.user_agent)
            .header("Accept-Encoding", "identity")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header(reqwest::header::RANGE, &range_hdr);

        if let Ok(resp) = req.send().await {
            let code = resp.status().as_u16();
            if code == 206 || code == 200 {
                active_stream = Some(cand);
                first_resp = Some(resp);
                break;
            }
        }
    }

    // If cached candidate or first client failed (403/410), try remaining InnerTube clients & yt-dlp
    if active_stream.is_none() {
        {
            let mut cache = stream_cache().lock().await;
            cache.remove(&video_id);
        }
        let mut fallback_cands = resolve_innertube_candidates_from(&video_id, 1).await;
        if fallback_cands.is_empty() {
            fallback_cands = resolve_innertube_candidates_from(&video_id, 0).await;
        }
        if let Ok(ytdlp) = resolve_via_ytdlp(&video_id).await {
            fallback_cands.push(ytdlp);
        }
        for cand in fallback_cands {
            if hls_fallback_info.is_none() {
                if let Some(ref hls_url) = cand.hls_manifest_url {
                    hls_fallback_info = Some((
                        hls_url.clone(),
                        cand.user_agent.clone(),
                        cand.audio_track_id.clone(),
                    ));
                }
            }
            if cand.url.is_empty() {
                continue;
            }
            let range_end = cand
                .content_length
                .map(|len| (FIRST_CHUNK_BYTES - 1).min(len.saturating_sub(1)))
                .unwrap_or(FIRST_CHUNK_BYTES - 1);
            let range_hdr = format!("bytes=0-{}", range_end);
            let req = ytm_stream_client()
                .get(&cand.url)
                .header("User-Agent", &cand.user_agent)
                .header("Accept-Encoding", "identity")
                .header("Origin", "https://www.youtube.com")
                .header("Referer", "https://www.youtube.com/")
                .header(reqwest::header::RANGE, &range_hdr);
            if let Ok(resp) = req.send().await {
                let code = resp.status().as_u16();
                if code == 206 || code == 200 {
                    active_stream = Some(cand);
                    first_resp = Some(resp);
                    break;
                }
            }
        }
    }

    let (mut stream_info, mut resp) = match (active_stream, first_resp) {
        (Some(s), Some(r)) => (s, r),
        _ => {
            // Aeri visionOS HLS itag 234 fallback: works even when progressive URLs are blocked!
            if let Some((hls_url, ua, track_id)) = hls_fallback_info {
                if spool_hls_audio(&hls_url, &ua, track_id.as_deref(), &handle).await.is_ok() {
                    return;
                }
            }
            if let Ok(mut st) = handle.state.lock() {
                st.error = Some("YouTube CDN rechazó los flujos de audio".to_string());
                st.ready = true;
                st.done = true;
            }
            handle.notify.notify_waiters();
            return;
        }
    };

    let first_code = resp.status().as_u16();
    let total_len = parse_content_range_total(
        resp.headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok()),
    )
    .or(stream_info.content_length)
    .or_else(|| {
        if first_code == 200 {
            resp.content_length()
        } else {
            None
        }
    });
    stream_info.content_length = total_len;

    // Cache the proven working stream URL for instant scrubbing & replay
    {
        let mut cache = stream_cache().lock().await;
        if cache.len() > 64 {
            cache.clear();
        }
        cache.insert(
            video_id.clone(),
            CachedStream {
                stream: stream_info.clone(),
                expires_at: Instant::now() + Duration::from_secs(25 * 60),
            },
        );
    }

    {
        if let Ok(mut st) = handle.state.lock() {
            st.total_len = total_len;
            st.mime_type = stream_info.mime_type.clone();
            st.codec_label = stream_info.codec_label.clone();
            st.resolved = Some(stream_info.clone());
            if let Some(t) = total_len {
                let reserve = (t as usize).min(12 * 1024 * 1024);
                let cur_cap = st.data.capacity();
                if cur_cap < reserve {
                    st.data.reserve(reserve - cur_cap);
                }
            }
        }
    }

    // Stream chunk 0 packets immediately so audio starts as soon as the first packets arrive
    let mut offset: u64 = 0;
    while let Ok(Some(chunk)) = resp.chunk().await {
        if chunk.is_empty() {
            continue;
        }
        offset += chunk.len() as u64;
        if let Ok(mut st) = handle.state.lock() {
            st.data.extend_from_slice(&chunk);
            st.ready = true;
        }
        handle.notify.notify_waiters();
    }

    if let Ok(mut st) = handle.state.lock() {
        st.ready = true;
    }
    handle.notify.notify_waiters();

    // If server returned 200 OK (full body in chunk 0), we're already done!
    if first_code == 200 || total_len.map(|t| offset >= t).unwrap_or(false) {
        if let Ok(mut st) = handle.state.lock() {
            st.total_len = Some(offset);
            st.done = true;
        }
        handle.notify.notify_waiters();
        return;
    }

    // 3. Continue spooling the rest of the track in fast 2 MB chunks
    let mut retries = 0u8;
    let mut progressive_cutoff = false;
    loop {
        if let Some(t) = total_len {
            if offset >= t {
                break;
            }
        }

        let end = match total_len {
            Some(t) => (offset + NEXT_CHUNK_BYTES - 1).min(t - 1),
            None => offset + NEXT_CHUNK_BYTES - 1,
        };
        let range_hdr = format!("bytes={}-{}", offset, end);

        let next_resp = ytm_stream_client()
            .get(&stream_info.url)
            .header("User-Agent", &stream_info.user_agent)
            .header("Accept-Encoding", "identity")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header(reqwest::header::RANGE, &range_hdr)
            .send()
            .await;

        match next_resp {
            Ok(mut r) if r.status().as_u16() == 206 || r.status().as_u16() == 200 => {
                retries = 0;
                let mut got_bytes = 0u64;
                while let Ok(Some(chunk)) = r.chunk().await {
                    if chunk.is_empty() {
                        continue;
                    }
                    got_bytes += chunk.len() as u64;
                    offset += chunk.len() as u64;
                    if let Ok(mut st) = handle.state.lock() {
                        st.data.extend_from_slice(&chunk);
                    }
                    handle.notify.notify_waiters();
                }
                if got_bytes == 0 {
                    break;
                }
            }
            Ok(r) if r.status().as_u16() == 416 => {
                // Reached EOF
                break;
            }
            _ => {
                retries += 1;
                if retries > 2 {
                    progressive_cutoff = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(180)).await;
            }
        }
    }

    // Aeri anti-1MiB-cutoff recovery: if YouTube cut off the progressive URL mid-stream,
    // transparently switch to visionOS HLS itag 234 ADTS AAC segments!
    if progressive_cutoff {
        if let Some(ref hls_url) = stream_info.hls_manifest_url {
            if spool_hls_audio(
                hls_url,
                &stream_info.user_agent,
                stream_info.audio_track_id.as_deref(),
                &handle,
            )
            .await
            .is_ok()
            {
                return;
            }
        }
        if let Ok(mut st) = handle.state.lock() {
            st.error = Some("Interrupción descargando audio".to_string());
        }
    }

    if let Ok(mut st) = handle.state.lock() {
        if st.total_len.is_none() || st.error.is_none() {
            st.total_len = Some(st.data.len() as u64);
        }
        st.done = true;
    }
    handle.notify.notify_waiters();
}

/// Aeri's `xtags` check: URL-safe base64 protobuf containing `acont=original` so dubbed
/// audio tracks are skipped in favor of the original recording.
fn is_original_xtags(xtags: &str) -> bool {
    const PAIR: &[u8] = b"\x05acont\x12\x08original";
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(xtags.trim_end_matches('='))
        .is_ok_and(|b| b.windows(PAIR.len()).any(|w| w == PAIR))
}

/// Extracts the payload start offset after any leading ID3v2 tag (used by Apple HLS ADTS segments).
fn id3_payload_offset(data: &[u8]) -> usize {
    if data.len() < 10 || &data[..3] != b"ID3" {
        return 0;
    }
    let size = data[6..10]
        .iter()
        .fold(0usize, |n, &b| (n << 7) | (b & 0x7F) as usize);
    let footer = if data[5] & 0x10 != 0 { 10 } else { 0 };
    (10 + size + footer).min(data.len())
}

/// Picks the HLS audio rendition matching `group` (e.g. "234" AAC-LC) and optional `audioTrack.id`.
fn hls_audio_playlist(master: &str, group: &str, track_id: Option<&str>) -> Option<String> {
    let group_tag = format!("GROUP-ID=\"{group}\"");
    let renditions = || {
        master.lines().filter(|l| {
            l.starts_with("#EXT-X-MEDIA:")
                && l.contains("TYPE=AUDIO")
                && l.contains(&group_tag)
                && l.contains("URI=\"")
        })
    };
    let wanted = track_id.map(|t| format!("YT-EXT-AUDIO-CONTENT-ID=\"{t}\""));
    let line = wanted
        .and_then(|w| renditions().find(|l| l.contains(&w)))
        .or_else(|| renditions().next())?;
    let uri = &line[line.find("URI=\"")? + 5..];
    Some(uri[..uri.find('"')?].to_owned())
}

/// Extracts ordered segment URLs from an HLS media playlist.
fn hls_segment_urls(base_url: &str, media: &str) -> Vec<String> {
    let base = url::Url::parse(base_url).ok();
    let mut out = Vec::new();
    for line in media.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with("http://") || line.starts_with("https://") {
            out.push(line.to_string());
        } else if let Some(ref b) = base {
            if let Ok(joined) = b.join(line) {
                out.push(joined.to_string());
            }
        }
    }
    out
}

/// Downloads YouTube's visionOS HLS `itag 234` AAC-LC segments, strips Apple ID3 headers,
/// and concatenates clean ADTS AAC frames directly into the RAM spooler.
async fn spool_hls_audio(
    master_url: &str,
    user_agent: &str,
    track_id: Option<&str>,
    handle: &SpoolHandle,
) -> Result<(), String> {
    let master_resp = ytm_stream_client()
        .get(master_url)
        .header("User-Agent", user_agent)
        .send()
        .await
        .map_err(|e| format!("HLS master error: {e}"))?;
    if !master_resp.status().is_success() {
        return Err(format!("HLS master HTTP {}", master_resp.status()));
    }
    let master_text = master_resp
        .text()
        .await
        .map_err(|e| format!("HLS master text: {e}"))?;

    let media_url = hls_audio_playlist(&master_text, "234", track_id)
        .or_else(|| hls_audio_playlist(&master_text, "233", track_id))
        .ok_or_else(|| "Sin pista de audio AAC en manifiesto HLS".to_string())?;

    let media_resp = ytm_stream_client()
        .get(&media_url)
        .header("User-Agent", user_agent)
        .send()
        .await
        .map_err(|e| format!("HLS media error: {e}"))?;
    if !media_resp.status().is_success() {
        return Err(format!("HLS media HTTP {}", media_resp.status()));
    }
    let media_text = media_resp
        .text()
        .await
        .map_err(|e| format!("HLS media text: {e}"))?;
    let segments = hls_segment_urls(&media_url, &media_text);
    if segments.is_empty() {
        return Err("Manifiesto HLS sin segmentos".to_string());
    }

    // Reset spool buffer to clean ADTS AAC container
    if let Ok(mut st) = handle.state.lock() {
        st.data.clear();
        st.total_len = None;
        st.mime_type = "audio/aac".to_string();
        st.codec_label = "AAC HLS 128k".to_string();
        st.error = None;
    }

    let mut total_written = 0usize;
    for seg_url in segments {
        let Ok(resp) = ytm_stream_client()
            .get(&seg_url)
            .header("User-Agent", user_agent)
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        let start = id3_payload_offset(&bytes);
        if start >= bytes.len() {
            continue;
        }
        let adts_slice = &bytes[start..];
        total_written += adts_slice.len();
        if let Ok(mut st) = handle.state.lock() {
            st.data.extend_from_slice(adts_slice);
            if st.data.len() >= 64 * 1024 {
                st.ready = true;
            }
        }
        handle.notify.notify_waiters();
    }

    if total_written == 0 {
        return Err("Segmentos HLS vacíos".to_string());
    }

    if let Ok(mut st) = handle.state.lock() {
        st.total_len = Some(st.data.len() as u64);
        st.ready = true;
        st.done = true;
    }
    handle.notify.notify_waiters();
    Ok(())
}

async fn resolve_innertube_candidates(video_id: &str) -> Vec<ResolvedStream> {
    resolve_innertube_candidates_from(video_id, 0).await
}

async fn resolve_innertube_candidates_from(
    video_id: &str,
    skip_clients: usize,
) -> Vec<ResolvedStream> {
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

    let mut all_candidates: Vec<(u64, ResolvedStream)> = Vec::new();

    for (client_id, client_version, ua, mut client_ctx) in clients.into_iter().skip(skip_clients) {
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

        let hls_manifest_url = data
            .pointer("/streamingData/hlsManifestUrl")
            .and_then(|v| v.as_str())
            .map(str::to_string);
        let track_loudness_db = data
            .pointer("/playerConfig/audioConfig/trackAbsoluteLoudnessLkfs")
            .or_else(|| data.pointer("/playerConfig/audioConfig/perceptualLoudnessDb"))
            .and_then(|v| v.as_f64())
            .map(|track| {
                let target = data
                    .pointer("/playerConfig/audioConfig/loudnessTargetLkfs")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(-14.0);
                (track - target) as f32
            });

        let mut batch: Vec<(u64, ResolvedStream)> = Vec::new();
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
                    let bitrate = fmt
                        .get("averageBitrate")
                        .or_else(|| fmt.get("bitrate"))
                        .and_then(|b| b.as_u64())
                        .unwrap_or(0);
                    let Some(base_score) = score_audio_mime(mime, bitrate) else {
                        continue;
                    };
                    // Aeri original-track preference: boost original xtags (`acont=original`)
                    // or default audioTrack so dubbed multi-language tracks are never picked.
                    let lang_boost: u64 = if fmt
                        .get("xtags")
                        .and_then(|v| v.as_str())
                        .is_some_and(is_original_xtags)
                    {
                        10_000_000
                    } else if fmt.pointer("/audioTrack/audioIsDefault") == Some(&Value::Bool(true))
                        || fmt.get("audioTrack").is_none()
                    {
                        5_000_000
                    } else {
                        0
                    };
                    let score = base_score + lang_boost;
                    let content_length = fmt.get("contentLength").and_then(|v| {
                        v.as_u64()
                            .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
                    });
                    let clean_mime = mime
                        .split(';')
                        .next()
                        .unwrap_or("audio/mp4")
                        .trim()
                        .to_string();
                    let audio_track_id = fmt
                        .pointer("/audioTrack/id")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    let loudness_db = fmt
                        .get("loudnessDb")
                        .and_then(|v| v.as_f64())
                        .map(|v| v as f32)
                        .or(track_loudness_db);
                    batch.push((
                        score,
                        ResolvedStream {
                            url: url.to_string(),
                            mime_type: clean_mime,
                            user_agent: ua.to_string(),
                            content_length,
                            codec_label: format_codec_label(mime, bitrate),
                            hls_manifest_url: hls_manifest_url.clone(),
                            audio_track_id,
                            loudness_db,
                        },
                    ));
                }
            }
        }

        if batch.is_empty() {
            if let Some(hls_url) = hls_manifest_url {
                batch.push((
                    1,
                    ResolvedStream {
                        url: String::new(),
                        mime_type: "audio/aac".to_string(),
                        user_agent: ua.to_string(),
                        content_length: None,
                        codec_label: "AAC HLS 128k".to_string(),
                        hls_manifest_url: Some(hls_url),
                        audio_track_id: None,
                        loudness_db: track_loudness_db,
                    },
                ));
            }
        }

        if !batch.is_empty() {
            batch.sort_by(|a, b| b.0.cmp(&a.0));
            all_candidates.extend(batch.into_iter().take(3));
            // Stop at first client that yields valid direct audio URLs (avoids 2 extra POSTs!)
            break;
        }
    }

    all_candidates.into_iter().map(|(_, s)| s).collect()
}

#[allow(dead_code)]
async fn resolve_via_innertube_clients(video_id: &str) -> Option<ResolvedStream> {
    let candidates = resolve_innertube_candidates(video_id).await;
    for cand in candidates {
        let probe = ytm_stream_client()
            .get(&cand.url)
            .header("User-Agent", &cand.user_agent)
            .header("Accept-Encoding", "identity")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header(reqwest::header::RANGE, "bytes=0-0")
            .send()
            .await;
        if let Ok(r) = probe {
            let st = r.status().as_u16();
            if st == 206 || st == 200 {
                return Some(cand);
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
        codec_label: "AAC".to_string(),
        hls_manifest_url: None,
        audio_track_id: None,
        loudness_db: None,
    })
}

// ==================== AERI YTM EXPLORE, MOODS, CHARTS, SUGGESTIONS, COMMENTS, TIMED LYRICS & OFFLINE DOWNLOADS ====================

fn color_u32_to_hex(color: u64) -> Option<String> {
    if color == 0 {
        return None;
    }
    let rgb = (color & 0x00FF_FFFF) as u32;
    Some(format!("#{:06x}", rgb))
}

/// Fetches YouTube Music Moods & Genres (`FEmusic_moods_and_genres`).
pub async fn get_moods() -> Result<Vec<YtmMoodGroup>, String> {
    let body = json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_moods_and_genres"
    });
    let root = innertube_post("browse", body).await?;
    let mut groups = Vec::new();
    let sections = root
        .pointer("/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    for sec in sections {
        let Some(grid) = sec.get("gridRenderer") else {
            continue;
        };
        let title = grid
            .pointer("/header/gridHeaderRenderer/title")
            .map(runs_text)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Categorías".to_string());
        let moods: Vec<YtmMoodItem> = grid
            .get("items")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
            .filter_map(|item| {
                let btn = item.get("musicNavigationButtonRenderer")?;
                let params = btn
                    .pointer("/clickCommand/browseEndpoint/params")
                    .and_then(|v| v.as_str())?
                    .to_string();
                let label = btn.get("buttonText").map(runs_text)?;
                if label.is_empty() {
                    return None;
                }
                let color = btn
                    .pointer("/solid/leftStripeColor")
                    .and_then(|v| v.as_u64())
                    .and_then(color_u32_to_hex);
                Some(YtmMoodItem {
                    title: label,
                    params,
                    color,
                })
            })
            .collect();
        if !moods.is_empty() {
            groups.push(YtmMoodGroup { title, moods });
        }
    }
    Ok(groups)
}

/// Fetches shelves for a specific YouTube Music Mood or Genre category.
pub async fn get_mood_sections(params: &str) -> Result<Vec<YtmHomeSection>, String> {
    let body = json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_moods_and_genres_category",
        "params": params
    });
    let root = innertube_post("browse", body).await?;
    let mut sections = Vec::new();
    walk_collect_shelves(&root, &mut sections);
    Ok(sections)
}

/// Fetches YouTube Music Charts (`FEmusic_charts`) globally ("ZZ") or by country code.
pub async fn get_charts(country: Option<&str>) -> Result<Vec<YtmHomeSection>, String> {
    let code = country.unwrap_or("ZZ");
    let body = json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_charts",
        "params": "sgYPRkVtdXNpY19leHBsb3Jl",
        "formData": {
            "selectedValues": [code]
        }
    });
    let root = innertube_post("browse", body).await?;
    let mut sections = Vec::new();
    walk_collect_shelves(&root, &mut sections);
    Ok(sections)
}

/// Live search autocomplete suggestions from YouTube Music (`music/get_search_suggestions`).
pub async fn get_search_suggestions(input: &str) -> Result<Vec<String>, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let body = json!({
        "context": web_remix_context(),
        "input": trimmed
    });
    let root = innertube_post("music/get_search_suggestions", body).await?;
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    if let Some(sections) = root.get("contents").and_then(|v| v.as_array()) {
        for sec in sections {
            if let Some(items) = sec
                .pointer("/searchSuggestionsSectionRenderer/contents")
                .and_then(|v| v.as_array())
            {
                for item in items {
                    let query = item
                        .pointer("/searchSuggestionRenderer/navigationEndpoint/searchEndpoint/query")
                        .or_else(|| {
                            item.pointer("/historySuggestionRenderer/navigationEndpoint/searchEndpoint/query")
                        })
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                        .or_else(|| {
                            item.pointer("/searchSuggestionRenderer/suggestion")
                                .map(runs_text)
                                .filter(|s| !s.is_empty())
                        });
                    if let Some(q) = query {
                        if seen.insert(q.to_lowercase()) {
                            out.push(q);
                            if out.len() >= 8 {
                                return Ok(out);
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(out)
}

fn find_first_string(v: &Value, key: &str) -> Option<String> {
    match v {
        Value::Object(m) => m
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| m.values().find_map(|x| find_first_string(x, key))),
        Value::Array(a) => a.iter().find_map(|x| find_first_string(x, key)),
        _ => None,
    }
}

fn walk_collect_comments(val: &Value, out: &mut Vec<YtmComment>) {
    match val {
        Value::Object(map) => {
            if let Some(c) = map.get("commentEntityPayload") {
                let text = c
                    .pointer("/properties/content/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !text.is_empty() {
                    let author = c
                        .pointer("/author/displayName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Usuario")
                        .to_string();
                    let avatar_url = c
                        .pointer("/author/avatarThumbnailUrl")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    let likes = c
                        .pointer("/toolbar/likeCountNotliked")
                        .or_else(|| c.pointer("/toolbar/likeCountA11y"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let published = c
                        .pointer("/properties/publishedTime")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    out.push(YtmComment {
                        author,
                        avatar_url,
                        text,
                        likes,
                        published,
                    });
                }
            } else if let Some(c) = map.get("commentRenderer") {
                let text = c.get("contentText").map(runs_text).unwrap_or_default();
                if !text.trim().is_empty() {
                    let author = c
                        .get("authorText")
                        .map(runs_text)
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "Usuario".to_string());
                    let avatar_url = c
                        .pointer("/authorThumbnail/thumbnails/0/url")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    let likes = c
                        .get("voteCount")
                        .map(runs_text)
                        .unwrap_or_default();
                    let published = c
                        .get("publishedTimeText")
                        .map(runs_text)
                        .unwrap_or_default();
                    out.push(YtmComment {
                        author,
                        avatar_url,
                        text: text.trim().to_string(),
                        likes,
                        published,
                    });
                }
            }
            for v in map.values() {
                if out.len() >= 40 {
                    return;
                }
                walk_collect_comments(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                if out.len() >= 40 {
                    return;
                }
                walk_collect_comments(v, out);
            }
        }
        _ => {}
    }
}

/// Fetches comments from YouTube Music's watch Comments tab (Aeri `ytm::comments`).
pub async fn get_comments(video_id: &str) -> Result<Vec<YtmComment>, String> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Ok(Vec::new());
    }
    let watch = innertube_post(
        "next",
        json!({
            "context": web_remix_context(),
            "videoId": vid
        }),
    )
    .await?;

    let tabs = watch
        .pointer("/contents/singleColumnMusicWatchNextResultsRenderer/tabbedRenderer/watchNextTabbedResultsRenderer/tabs")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let comment_tab = tabs
        .iter()
        .find(|t| {
            let title = t
                .pointer("/tabRenderer/title")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            title.eq_ignore_ascii_case("Comments") || title.eq_ignore_ascii_case("Comentarios")
        })
        .or_else(|| {
            tabs.iter().find(|t| {
                t.pointer("/tabRenderer/content/sectionListRenderer")
                    .is_some()
            })
        });

    let Some(token) = comment_tab.and_then(|t| find_first_string(&t["tabRenderer"]["content"], "continuation")) else {
        return Ok(Vec::new());
    };

    let cont = innertube_post(
        "next",
        json!({
            "context": web_remix_context(),
            "continuation": token
        }),
    )
    .await?;

    let mut comments = Vec::new();
    walk_collect_comments(&cont, &mut comments);
    Ok(comments)
}

/// Resolves metadata (`TrackInfo`) for a single YouTube videoId (used by Universal Link Paste).
pub async fn get_track_info(video_id: &str) -> Result<TrackInfo, String> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Err("video_id vacío".to_string());
    }
    let watch = innertube_post(
        "next",
        json!({
            "context": web_remix_context(),
            "videoId": vid,
            "isAudioOnly": true,
            "enablePersistentPlaylistPanel": true
        }),
    )
    .await?;

    let mut raw = Vec::new();
    walk_collect_panel_tracks(&watch, &mut raw);
    if let Some(track) = raw.into_iter().find(|t| t.id == vid) {
        return Ok(track);
    }

    // Fallback via standard YouTube oEmbed so any valid videoId resolves cleanly
    let oembed_url = format!(
        "https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={vid}&format=json"
    );
    if let Ok(resp) = ytm_client().get(&oembed_url).send().await {
        if let Ok(val) = resp.json::<Value>().await {
            let title = val
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("YouTube Music")
                .to_string();
            let artist = val
                .get("author_name")
                .and_then(|v| v.as_str())
                .unwrap_or("YouTube")
                .to_string();
            let cover_url = val
                .get("thumbnail_url")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            return Ok(TrackInfo {
                id: vid.to_string(),
                uri: format!("ytm:track:{vid}"),
                title,
                artist,
                album: "YouTube Music".to_string(),
                duration_ms: 0,
                cover_url,
                source: "youtube".to_string(),
                local_path: None,
                explicit: false,
                artist_id: None,
                album_id: None,
            });
        }
    }

    Err(format!("No se encontró la pista {vid} en YouTube Music"))
}

/// Fetches YouTube Music's own synced/plain lyrics via `next` -> `MPLY…` + `ANDROID_MUSIC` `timedLyricsModel`.
/// Never uses Aeri's private lyrics proxy.
pub async fn get_timed_lyrics(
    video_id: &str,
    artist: &str,
    title: &str,
) -> Option<LyricsResponse> {
    let vid = video_id.trim();
    if vid.len() != 11 {
        return None;
    }
    let watch = innertube_post(
        "next",
        json!({
            "context": web_remix_context(),
            "videoId": vid
        }),
    )
    .await
    .ok()?;

    let tabs = watch
        .pointer("/contents/singleColumnMusicWatchNextResultsRenderer/tabbedRenderer/watchNextTabbedResultsRenderer/tabs")
        .and_then(|v| v.as_array())?;

    let browse_id = tabs
        .iter()
        .filter_map(|t| {
            t.pointer("/tabRenderer/endpoint/browseEndpoint/browseId")
                .and_then(|v| v.as_str())
        })
        .find(|id| id.starts_with("MPLY"))?;

    // 1. Try ANDROID_MUSIC timed lyrics first
    const AM_VER: &str = "9.50.51";
    const FIELDS: &str = "contents/elementRenderer/newElement/type/componentType/model/timedLyricsModel/lyricsData/timedLyricsData(lyricLine,cueRange)";
    let timed_body = json!({
        "context": {
            "client": {
                "clientName": "ANDROID_MUSIC",
                "clientVersion": AM_VER,
                "hl": "en",
                "gl": "US"
            }
        },
        "browseId": browse_id
    });

    if let Ok(resp) = ytm_client()
        .post("https://music.youtube.com/youtubei/v1/browse")
        .query(&[("prettyPrint", "false"), ("fields", FIELDS)])
        .header(
            "User-Agent",
            format!("com.google.android.apps.youtube.music/{AM_VER} (Linux; U; Android 14) gzip"),
        )
        .header("X-YouTube-Client-Name", "21")
        .header("X-YouTube-Client-Version", AM_VER)
        .json(&timed_body)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<Value>().await {
                if let Some(arr) = val
                    .pointer("/contents/elementRenderer/newElement/type/componentType/model/timedLyricsModel/lyricsData/timedLyricsData")
                    .and_then(|v| v.as_array())
                {
                    let mut lines = Vec::new();
                    for item in arr {
                        let start_ms = item
                            .pointer("/cueRange/startTimeMilliseconds")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.parse::<u64>().ok());
                        let end_ms = item
                            .pointer("/cueRange/endTimeMilliseconds")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.parse::<u64>().ok());
                        let text = item
                            .get("lyricLine")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if let Some(start) = start_ms {
                            if !text.is_empty() && text != "♪" {
                                lines.push(LyricLine {
                                    time_ms: start,
                                    end_ms,
                                    text,
                                    words: Vec::new(),
                                    romanized: None,
                                    background_text: None,
                                    is_background: false,
                                });
                            }
                        }
                    }
                    if !lines.is_empty() {
                        let plain = lines
                            .iter()
                            .map(|l| l.text.as_str())
                            .collect::<Vec<_>>()
                            .join("\n");
                        return Some(LyricsResponse {
                            track_name: title.to_string(),
                            artist_name: artist.to_string(),
                            synced: true,
                            word_synced: false,
                            instrumental: false,
                            lines,
                            plain_lyrics: Some(plain),
                            source: "YouTube Music (Timed)".to_string(),
                        });
                    }
                }
            }
        }
    }

    // 2. Fallback: web plain lyrics from the same MPLY browseId
    let web_page = innertube_post(
        "browse",
        json!({
            "context": web_remix_context(),
            "browseId": browse_id
        }),
    )
    .await
    .ok()?;

    let plain: String = web_page
        .pointer("/contents/sectionListRenderer/contents")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|s| s.pointer("/musicDescriptionShelfRenderer/description"))
        .map(runs_text)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();

    if plain.is_empty() {
        return None;
    }

    let lines = plain
        .lines()
        .map(|l| LyricLine {
            time_ms: 0,
            end_ms: None,
            text: l.to_string(),
            words: Vec::new(),
            romanized: None,
            background_text: None,
            is_background: false,
        })
        .collect();

    Some(LyricsResponse {
        track_name: title.to_string(),
        artist_name: artist.to_string(),
        synced: false,
        word_synced: false,
        instrumental: false,
        lines,
        plain_lyrics: Some(plain),
        source: "YouTube Music".to_string(),
    })
}

// ==================== AERI OFFLINE DOWNLOADS ====================

pub fn ytm_downloads_dir() -> PathBuf {
    let base = dirs::audio_dir()
        .or_else(dirs::download_dir)
        .unwrap_or_else(crate::config::app_data_dir);
    let dir = base.join("Rustify Downloads");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn ytm_downloads_index_path() -> PathBuf {
    crate::config::app_data_dir().join("ytm_downloads.json")
}

pub fn list_downloads() -> Vec<YtmDownloadEntry> {
    let path = ytm_downloads_index_path();
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let mut entries: Vec<YtmDownloadEntry> = serde_json::from_str(&raw).unwrap_or_default();
    entries.retain(|e| std::path::Path::new(&e.file_path).exists());
    entries
}

fn save_downloads_index(entries: &[YtmDownloadEntry]) -> Result<(), String> {
    let path = ytm_downloads_index_path();
    let data = serde_json::to_string_pretty(entries)
        .map_err(|e| format!("Error serializando descargas: {e}"))?;
    std::fs::write(&path, data).map_err(|e| format!("Error guardando índice de descargas: {e}"))
}

pub fn find_downloaded_entry(video_id: &str) -> Option<YtmDownloadEntry> {
    let vid = video_id.trim();
    list_downloads()
        .into_iter()
        .find(|e| e.video_id == vid && std::path::Path::new(&e.file_path).exists())
}

fn sanitize_download_filename(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    clean.trim().chars().take(90).collect()
}

/// Downloads a YouTube Music track to `Music/Rustify Downloads` for instant offline playback.
pub async fn download_track(track: TrackInfo) -> Result<YtmDownloadEntry, String> {
    let vid = track.id.trim().to_string();
    if vid.is_empty() {
        return Err("ID de pista vacío".to_string());
    }
    if let Some(existing) = find_downloaded_entry(&vid) {
        return Ok(existing);
    }

    let handle = get_or_start_spool(&vid);
    // Wait until full track finishes downloading into RAM spool
    for _ in 0..240 {
        let state_check = handle
            .state
            .lock()
            .map(|s| (s.done, s.error.clone()))
            .unwrap_or((true, Some("Lock error".to_string())));
        if let Some(err) = state_check.1 {
            return Err(err);
        }
        if state_check.0 {
            break;
        }
        let _ = tokio::time::timeout(Duration::from_millis(500), handle.notify.notified()).await;
    }

    let (bytes, mime_type, codec_label) = {
        let st = handle
            .state
            .lock()
            .map_err(|_| "No se pudo leer el buffer de audio".to_string())?;
        if let Some(ref err) = st.error {
            return Err(err.clone());
        }
        if st.data.is_empty() {
            return Err("No se recibieron bytes de audio".to_string());
        }
        (st.data.clone(), st.mime_type.clone(), st.codec_label.clone())
    };

    let ext = if mime_type.contains("webm") {
        "webm"
    } else if mime_type.contains("aac") {
        "aac"
    } else {
        "m4a"
    };
    let stem = sanitize_download_filename(&format!("{} - {} [{}]", track.artist, track.title, vid));
    let out_path = ytm_downloads_dir().join(format!("{stem}.{ext}"));
    std::fs::write(&out_path, &bytes)
        .map_err(|e| format!("Error escribiendo archivo descargado: {e}"))?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let entry = YtmDownloadEntry {
        video_id: vid.clone(),
        file_path: out_path.to_string_lossy().to_string(),
        mime_type,
        codec_label,
        size_bytes: bytes.len() as u64,
        downloaded_at_epoch: now,
        track,
    };

    let mut entries = list_downloads();
    entries.retain(|e| e.video_id != vid);
    entries.insert(0, entry.clone());
    save_downloads_index(&entries)?;
    Ok(entry)
}

pub fn delete_download(video_id: &str) -> Result<(), String> {
    let vid = video_id.trim();
    let mut entries = list_downloads();
    for entry in entries.iter().filter(|e| e.video_id == vid) {
        let _ = std::fs::remove_file(&entry.file_path);
    }
    entries.retain(|e| e.video_id != vid);
    save_downloads_index(&entries)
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

    #[test]
    fn aeri_xtags_and_hls_helpers_work() {
        let original = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(b"\x0a\x11\x0a\x05acont\x12\x08original");
        let dubbed = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(b"\x0a\x10\x0a\x05acont\x12\x06dubbed");
        assert!(is_original_xtags(&original));
        assert!(!is_original_xtags(&dubbed));

        // ID3v2 header of 10 bytes + 4-byte syncsafe size (5) => offset 15
        let mut pkt = b"ID3\x04\x00\x00\x00\x00\x00\x05hello".to_vec();
        pkt.extend_from_slice(&[0xFF, 0xF1, 0x50, 0x80]);
        assert_eq!(id3_payload_offset(&pkt), 15);
        assert_eq!(id3_payload_offset(&[0xFF, 0xF1, 0x50, 0x80]), 0);

        let master = concat!(
            "#EXTM3U\n",
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"234\",YT-EXT-AUDIO-CONTENT-ID=\"ar.1\",URI=\"https://cdn.example/ar.m3u8\"\n",
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"234\",YT-EXT-AUDIO-CONTENT-ID=\"en.4\",URI=\"https://cdn.example/en.m3u8\"\n"
        );
        assert_eq!(
            hls_audio_playlist(master, "234", Some("en.4")).as_deref(),
            Some("https://cdn.example/en.m3u8")
        );
        let segs = hls_segment_urls(
            "https://cdn.example/pl/index.m3u8",
            "#EXTM3U\n#EXTINF:5.0,\nseg0.aac\n#EXTINF:5.0,\nhttps://cdn.example/seg1.aac\n#EXT-X-ENDLIST\n",
        );
        assert_eq!(
            segs,
            vec![
                "https://cdn.example/pl/seg0.aac".to_string(),
                "https://cdn.example/seg1.aac".to_string()
            ]
        );
    }

    #[test]
    fn spool_helpers_parse_range_and_codec_labels() {
        assert_eq!(parse_content_range_total(Some("bytes 0-262143/4123456")), Some(4_123_456));
        assert_eq!(parse_content_range_total(Some("bytes 0-100/*")), None);
        assert_eq!(format_codec_label(r#"audio/mp4; codecs="mp4a.40.2""#, 129_500), "AAC 129k");
        assert_eq!(format_codec_label(r#"audio/webm; codecs="opus""#, 160_000), "Opus 160k");
    }

    #[test]
    fn spool_cache_evicts_oldest_entries_above_limit() {
        let mut map: HashMap<String, SpoolHandle> = HashMap::new();
        for i in 0..10 {
            let h = Arc::new(SpooledTrack {
                state: std::sync::Mutex::new(SpoolState {
                    data: vec![0u8; 1024],
                    total_len: Some(1024),
                    mime_type: "audio/mp4".to_string(),
                    codec_label: "AAC 128k".to_string(),
                    resolved: None,
                    ready: true,
                    done: true,
                    error: None,
                    last_accessed: Instant::now() - Duration::from_secs(100 - i as u64),
                }),
                notify: Notify::new(),
            });
            map.insert(format!("vid_{}", i), h);
        }
        evict_spool_cache_if_needed(&mut map, "vid_9");
        assert!(map.len() <= 8);
        assert!(map.contains_key("vid_9"));
        assert!(!map.contains_key("vid_0"));
    }

    #[tokio::test]
    #[ignore = "requires live network access to YouTube InnerTube"]
    async fn live_spool_ytm_stream_fast() {
        let t0 = Instant::now();
        let spool = get_or_start_spool("czj6Yp-Kfz4");
        // Wait for Time-To-First-Audio (ready)
        loop {
            let notified = spool.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let (ready, err, len, codec) = {
                let st = spool.state.lock().unwrap();
                (st.ready, st.error.clone(), st.data.len(), st.codec_label.clone())
            };
            if ready {
                assert!(err.is_none(), "spool error: {:?}", err);
                assert!(len > 0, "expected initial audio bytes");
                println!(
                    "[LIVE SPOOL] TTFA: {:?} | initial bytes: {} | codec: {}",
                    t0.elapsed(),
                    len,
                    codec
                );
                break;
            }
            tokio::time::timeout(Duration::from_secs(12), notified)
                .await
                .expect("timed out waiting for first audio bytes");
        }
        // Wait for full track spool completion
        loop {
            let notified = spool.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let (done, len, total) = {
                let st = spool.state.lock().unwrap();
                (st.done, st.data.len(), st.total_len)
            };
            if done {
                println!(
                    "[LIVE SPOOL] Full track spooled in {:?} | bytes: {} / {:?}",
                    t0.elapsed(),
                    len,
                    total
                );
                assert!(len > 500_000, "expected full audio file");
                break;
            }
            tokio::time::timeout(Duration::from_secs(20), notified)
                .await
                .expect("timed out waiting for full spool");
        }
        // Verify second access hits RAM cache in <1ms!
        let t_cached = Instant::now();
        let cached = get_or_start_spool("czj6Yp-Kfz4");
        let cached_len = cached.state.lock().unwrap().data.len();
        println!(
            "[LIVE SPOOL] Cached RAM hit in {:?} | {} bytes",
            t_cached.elapsed(),
            cached_len
        );
        assert!(t_cached.elapsed() < Duration::from_millis(5));
        assert!(cached_len > 500_000);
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
