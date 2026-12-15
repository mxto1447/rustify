use crate::models::{AlbumSummary, PlaylistSummary, RadioStation, TrackInfo};
use reqwest::Client;
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

static PROVIDERS_HTTP: OnceLock<Client> = OnceLock::new();

pub fn provider_http() -> &'static Client {
    PROVIDERS_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent(format!("Rustify/{} (Sonora-Providers)", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(7))
            .timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(8)
            .pool_idle_timeout(Duration::from_secs(60))
            .tcp_nodelay(true)
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn clean_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Ingresa la URL del servidor.".to_string());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("La URL debe empezar con http:// o https://".to_string());
    }
    Ok(trimmed.to_string())
}

// =============================================================================
// 1. SUBSONIC / OPENSUBSONIC / NAVIDROME
// =============================================================================

pub fn build_subsonic_auth_query(user: &str, password: &str) -> String {
    use rand::Rng as _;
    const HEX: &[u8] = b"0123456789abcdef";
    let mut rng = rand::thread_rng();
    let salt: String = (0..12)
        .map(|_| HEX[rng.gen_range(0..HEX.len())] as char)
        .collect();
    let token = crate::scrobble::md5_hex(format!("{}{}", password, salt).as_bytes());
    format!(
        "u={}&t={}&s={}&v=1.16.1&c=Rustify&f=json",
        urlencoding::encode(user.trim()),
        token,
        salt
    )
}

pub fn subsonic_stream_url(base_url: &str, user: &str, password: &str, song_id: &str) -> Result<String, String> {
    let base = clean_base_url(base_url)?;
    let auth = build_subsonic_auth_query(user, password);
    Ok(format!(
        "{}/rest/stream.view?id={}&{}",
        base,
        urlencoding::encode(song_id.trim()),
        auth
    ))
}

fn subsonic_cover_url(base: &str, auth: &str, cover_id: Option<&str>) -> Option<String> {
    let id = cover_id?.trim();
    if id.is_empty() {
        return None;
    }
    Some(format!(
        "{}/rest/getCoverArt.view?id={}&size=512&{}",
        base,
        urlencoding::encode(id),
        auth
    ))
}

fn parse_subsonic_song(item: &Value, base: &str, auth: &str) -> Option<TrackInfo> {
    let id = item.get("id")?.as_str()?.to_string();
    let title = item
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Sin título")
        .to_string();
    let artist = item
        .get("artist")
        .and_then(|v| v.as_str())
        .unwrap_or("Artista desconocido")
        .to_string();
    let album = item
        .get("album")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0) * 1000;
    let cover_id = item.get("coverArt").and_then(|v| v.as_str());
    let cover_url = subsonic_cover_url(base, auth, cover_id);

    Some(TrackInfo {
        id: id.clone(),
        uri: format!("subsonic:track:{}", id),
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        source: "subsonic".to_string(),
        local_path: None,
        explicit: false,
        artist_id: item.get("artistId").and_then(|v| v.as_str()).map(|s| s.to_string()),
        album_id: item.get("albumId").and_then(|v| v.as_str()).map(|s| s.to_string()),
    })
}

async fn subsonic_get(
    base_url: &str,
    user: &str,
    password: &str,
    endpoint: &str,
    extra_query: &str,
) -> Result<(String, String, Value), String> {
    let base = clean_base_url(base_url)?;
    let auth = build_subsonic_auth_query(user, password);
    let url = if extra_query.is_empty() {
        format!("{}/rest/{}.view?{}", base, endpoint, auth)
    } else {
        format!("{}/rest/{}.view?{}&{}", base, endpoint, extra_query, auth)
    };
    let resp = provider_http()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar a Subsonic/Navidrome: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Subsonic respondió HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let sub = body
        .get("subsonic-response")
        .cloned()
        .ok_or("Respuesta Subsonic inválida.")?;
    if sub.get("status").and_then(|v| v.as_str()) != Some("ok") {
        let msg = sub
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("Error de autenticación Subsonic");
        return Err(msg.to_string());
    }
    Ok((base, auth, sub))
}

pub async fn subsonic_ping(base_url: &str, user: &str, password: &str) -> Result<String, String> {
    let (_, _, sub) = subsonic_get(base_url, user, password, "ping", "").await?;
    let version = sub.get("version").and_then(|v| v.as_str()).unwrap_or("1.16.1");
    let server_type = sub.get("type").and_then(|v| v.as_str()).unwrap_or("Subsonic");
    Ok(format!("{} v{}", server_type, version))
}

pub async fn subsonic_search(
    base_url: &str,
    user: &str,
    password: &str,
    query: &str,
) -> Result<Vec<TrackInfo>, String> {
    let q = format!(
        "query={}&songCount=35&albumCount=0&artistCount=0",
        urlencoding::encode(query.trim())
    );
    let (base, auth, sub) = subsonic_get(base_url, user, password, "search3", &q).await?;
    let songs = sub
        .pointer("/searchResult3/song")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| parse_subsonic_song(s, &base, &auth))
                .collect()
        })
        .unwrap_or_default();
    Ok(songs)
}

pub async fn subsonic_get_albums(
    base_url: &str,
    user: &str,
    password: &str,
    list_type: &str,
) -> Result<Vec<AlbumSummary>, String> {
    let kind = match list_type {
        "frequent" | "recent" | "random" | "starred" | "newest" => list_type,
        _ => "newest",
    };
    let (base, auth, sub) = subsonic_get(
        base_url,
        user,
        password,
        "getAlbumList2",
        &format!("type={}&size=24", kind),
    )
    .await?;
    let albums = sub
        .pointer("/albumList2/album")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let id = a.get("id")?.as_str()?.to_string();
                    Some(AlbumSummary {
                        id: id.clone(),
                        uri: format!("subsonic:album:{}", id),
                        name: a.get("name").and_then(|v| v.as_str()).unwrap_or("Álbum").to_string(),
                        artist: a.get("artist").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        artist_id: a.get("artistId").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        cover_url: subsonic_cover_url(
                            &base,
                            &auth,
                            a.get("coverArt").and_then(|v| v.as_str()),
                        ),
                        release_date: a.get("year").and_then(|v| v.as_u64()).map(|y| y.to_string()),
                        total_tracks: a.get("songCount").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        album_type: "album".to_string(),
                        source: "subsonic".to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(albums)
}

pub async fn subsonic_get_album_tracks(
    base_url: &str,
    user: &str,
    password: &str,
    album_id: &str,
) -> Result<Vec<TrackInfo>, String> {
    let (base, auth, sub) = subsonic_get(
        base_url,
        user,
        password,
        "getAlbum",
        &format!("id={}", urlencoding::encode(album_id.trim())),
    )
    .await?;
    let songs = sub
        .pointer("/album/song")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| parse_subsonic_song(s, &base, &auth))
                .collect()
        })
        .unwrap_or_default();
    Ok(songs)
}

pub async fn subsonic_get_playlists(
    base_url: &str,
    user: &str,
    password: &str,
) -> Result<Vec<PlaylistSummary>, String> {
    let (base, auth, sub) = subsonic_get(base_url, user, password, "getPlaylists", "").await?;
    let list = sub
        .pointer("/playlists/playlist")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|p| {
                    let id = p.get("id")?.as_str()?.to_string();
                    Some(PlaylistSummary {
                        id: id.clone(),
                        uri: format!("subsonic:playlist:{}", id),
                        name: p.get("name").and_then(|v| v.as_str()).unwrap_or("Playlist").to_string(),
                        description: p.get("comment").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        cover_url: subsonic_cover_url(
                            &base,
                            &auth,
                            p.get("coverArt").and_then(|v| v.as_str()),
                        ),
                        track_count: p.get("songCount").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        owner: p.get("owner").and_then(|v| v.as_str()).unwrap_or("Subsonic").to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(list)
}

pub async fn subsonic_get_playlist_tracks(
    base_url: &str,
    user: &str,
    password: &str,
    playlist_id: &str,
) -> Result<Vec<TrackInfo>, String> {
    let (base, auth, sub) = subsonic_get(
        base_url,
        user,
        password,
        "getPlaylist",
        &format!("id={}", urlencoding::encode(playlist_id.trim())),
    )
    .await?;
    let songs = sub
        .pointer("/playlist/entry")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| parse_subsonic_song(s, &base, &auth))
                .collect()
        })
        .unwrap_or_default();
    Ok(songs)
}

// =============================================================================
// 2. JELLYFIN MUSIC SERVER
// =============================================================================

pub async fn jellyfin_authenticate(
    base_url: &str,
    username: &str,
    password: &str,
) -> Result<(String, String, String), String> {
    let base = clean_base_url(base_url)?;
    let url = format!("{}/Users/AuthenticateByName", base);
    let auth_header = "MediaBrowser Client=\"Rustify\", Device=\"Desktop\", DeviceId=\"rustify-desktop-v2\", Version=\"2.0.0\"";
    let resp = provider_http()
        .post(&url)
        .header("X-Emby-Authorization", auth_header)
        .json(&json!({
            "Username": username.trim(),
            "Pw": password
        }))
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar a Jellyfin: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Jellyfin rechazó las credenciales ({})", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let token = body["AccessToken"]
        .as_str()
        .ok_or("Jellyfin no devolvió AccessToken")?
        .to_string();
    let user_id = body
        .pointer("/User/Id")
        .and_then(|v| v.as_str())
        .ok_or("Jellyfin no devolvió User.Id")?
        .to_string();
    let server_name = body
        .pointer("/User/Name")
        .and_then(|v| v.as_str())
        .unwrap_or(username)
        .to_string();
    Ok((token, user_id, server_name))
}

pub async fn jellyfin_ping(base_url: &str, api_key: &str) -> Result<String, String> {
    let base = clean_base_url(base_url)?;
    let resp = provider_http()
        .get(format!("{}/System/Info", base))
        .header("X-Emby-Token", api_key.trim())
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar a Jellyfin: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Jellyfin respondió HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let name = body["ServerName"].as_str().unwrap_or("Jellyfin");
    let version = body["Version"].as_str().unwrap_or("");
    Ok(format!("{} {}", name, version).trim().to_string())
}

pub fn jellyfin_stream_url(base_url: &str, api_key: &str, item_id: &str) -> Result<String, String> {
    let base = clean_base_url(base_url)?;
    Ok(format!(
        "{}/Audio/{}/universal?static=true&api_key={}",
        base,
        urlencoding::encode(item_id.trim()),
        urlencoding::encode(api_key.trim())
    ))
}

fn parse_jellyfin_track(item: &Value, base: &str, api_key: &str) -> Option<TrackInfo> {
    let id = item.get("Id")?.as_str()?.to_string();
    let title = item.get("Name").and_then(|v| v.as_str()).unwrap_or("Pista").to_string();
    let artist = item
        .get("Artists")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
        .or_else(|| item.get("AlbumArtist").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .unwrap_or_else(|| "Jellyfin".to_string());
    let album = item.get("Album").and_then(|v| v.as_str()).unwrap_or("").to_string();
    // Jellyfin RunTimeTicks is in 100-nanosecond units -> divide by 10_000 for ms
    let duration_ms = item.get("RunTimeTicks").and_then(|v| v.as_u64()).unwrap_or(0) / 10_000;
    let img_id = item
        .get("AlbumId")
        .and_then(|v| v.as_str())
        .unwrap_or(&id);
    let cover_url = Some(format!(
        "{}/Items/{}/Images/Primary?maxWidth=512&api_key={}",
        base,
        urlencoding::encode(img_id),
        urlencoding::encode(api_key)
    ));

    Some(TrackInfo {
        id: id.clone(),
        uri: format!("jellyfin:track:{}", id),
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        source: "jellyfin".to_string(),
        local_path: None,
        explicit: false,
        artist_id: None,
        album_id: item.get("AlbumId").and_then(|v| v.as_str()).map(|s| s.to_string()),
    })
}

pub async fn jellyfin_search(
    base_url: &str,
    api_key: &str,
    user_id: &str,
    query: &str,
) -> Result<Vec<TrackInfo>, String> {
    let base = clean_base_url(base_url)?;
    let url = format!(
        "{}/Users/{}/Items?IncludeItemTypes=Audio&Recursive=true&Limit=35&SearchTerm={}",
        base,
        urlencoding::encode(user_id.trim()),
        urlencoding::encode(query.trim())
    );
    let resp = provider_http()
        .get(&url)
        .header("X-Emby-Token", api_key.trim())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Jellyfin búsqueda falló ({})", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = body
        .get("Items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|it| parse_jellyfin_track(it, &base, api_key.trim()))
                .collect()
        })
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn jellyfin_get_albums(
    base_url: &str,
    api_key: &str,
    user_id: &str,
) -> Result<Vec<AlbumSummary>, String> {
    let base = clean_base_url(base_url)?;
    let url = format!(
        "{}/Users/{}/Items?IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=DateCreated&SortOrder=Descending&Limit=24",
        base,
        urlencoding::encode(user_id.trim())
    );
    let resp = provider_http()
        .get(&url)
        .header("X-Emby-Token", api_key.trim())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Jellyfin álbumes falló ({})", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let albums = body
        .get("Items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let id = a.get("Id")?.as_str()?.to_string();
                    Some(AlbumSummary {
                        id: id.clone(),
                        uri: format!("jellyfin:album:{}", id),
                        name: a.get("Name").and_then(|v| v.as_str()).unwrap_or("Álbum").to_string(),
                        artist: a.get("AlbumArtist").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        artist_id: None,
                        cover_url: Some(format!(
                            "{}/Items/{}/Images/Primary?maxWidth=512&api_key={}",
                            base,
                            urlencoding::encode(&id),
                            urlencoding::encode(api_key.trim())
                        )),
                        release_date: a.get("ProductionYear").and_then(|v| v.as_u64()).map(|y| y.to_string()),
                        total_tracks: a.get("ChildCount").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        album_type: "album".to_string(),
                        source: "jellyfin".to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(albums)
}

pub async fn jellyfin_get_album_tracks(
    base_url: &str,
    api_key: &str,
    user_id: &str,
    album_id: &str,
) -> Result<Vec<TrackInfo>, String> {
    let base = clean_base_url(base_url)?;
    let url = format!(
        "{}/Users/{}/Items?ParentId={}&IncludeItemTypes=Audio&SortBy=IndexNumber&SortOrder=Ascending",
        base,
        urlencoding::encode(user_id.trim()),
        urlencoding::encode(album_id.trim())
    );
    let resp = provider_http()
        .get(&url)
        .header("X-Emby-Token", api_key.trim())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Jellyfin pistas falló ({})", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = body
        .get("Items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|it| parse_jellyfin_track(it, &base, api_key.trim()))
                .collect()
        })
        .unwrap_or_default();
    Ok(tracks)
}

// =============================================================================
// 3. DEEZER CATALOG & CHARTS (Zero-login instant search + full Smart Bridge playback)
// =============================================================================

fn parse_deezer_track(item: &Value) -> Option<TrackInfo> {
    let id = item
        .get("id")
        .and_then(|v| v.as_u64().map(|n| n.to_string()).or_else(|| v.as_str().map(|s| s.to_string())))?;
    let title = item.get("title").and_then(|v| v.as_str())?.to_string();
    let artist = item
        .pointer("/artist/name")
        .and_then(|v| v.as_str())
        .unwrap_or("Deezer")
        .to_string();
    let album = item
        .pointer("/album/title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0) * 1000;
    let cover_url = item
        .pointer("/album/cover_xl")
        .or_else(|| item.pointer("/album/cover_big"))
        .or_else(|| item.pointer("/album/cover_medium"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let explicit = item
        .get("explicit_lyrics")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    Some(TrackInfo {
        id: id.clone(),
        uri: format!("deezer:track:{}", id),
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        source: "deezer".to_string(),
        local_path: None,
        explicit,
        artist_id: item.pointer("/artist/id").and_then(|v| v.as_u64()).map(|n| n.to_string()),
        album_id: item.pointer("/album/id").and_then(|v| v.as_u64()).map(|n| n.to_string()),
    })
}

pub async fn deezer_charts() -> Result<Vec<TrackInfo>, String> {
    let resp = provider_http()
        .get("https://api.deezer.com/chart/0/tracks?limit=25")
        .send()
        .await
        .map_err(|e| format!("Deezer charts error: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Deezer devolvió {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = body
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_deezer_track).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn deezer_search(query: &str) -> Result<Vec<TrackInfo>, String> {
    let q = query.trim();
    if q.is_empty() {
        return deezer_charts().await;
    }
    let url = format!(
        "https://api.deezer.com/search?q={}&limit=25",
        urlencoding::encode(q)
    );
    let resp = provider_http()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Deezer búsqueda error: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Deezer devolvió {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = body
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_deezer_track).collect())
        .unwrap_or_default();
    Ok(tracks)
}

// =============================================================================
// 4. LIVE INTERNET RADIO (Radio Browser API — 30,000+ live stations worldwide)
// =============================================================================

fn parse_radio_station(item: &Value) -> Option<RadioStation> {
    let id = item.get("stationuuid")?.as_str()?.to_string();
    let name = item.get("name")?.as_str()?.trim().to_string();
    if name.is_empty() {
        return None;
    }
    if item.get("hls").and_then(|v| v.as_u64()) == Some(1) {
        return None;
    }
    if item.get("lastcheckok").and_then(|v| v.as_u64()) == Some(0) {
        return None;
    }
    let stream_url = item
        .get("url_resolved")
        .or_else(|| item.get("url"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| {
            (s.starts_with("http://") || s.starts_with("https://"))
                && !s.to_ascii_lowercase().contains(".m3u8")
        })?;

    Some(RadioStation {
        id,
        name,
        stream_url,
        favicon: item
            .get("favicon")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("http://") || s.starts_with("https://")),
        country: item
            .get("country")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        tags: item
            .get("tags")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        codec: item
            .get("codec")
            .and_then(|v| v.as_str())
            .unwrap_or("MP3")
            .to_string(),
        bitrate: item.get("bitrate").and_then(|v| v.as_u64()).unwrap_or(128) as u32,
        votes: item.get("votes").and_then(|v| v.as_u64()).unwrap_or(0),
    })
}

pub async fn radio_search(query: &str, tag: Option<&str>) -> Result<Vec<RadioStation>, String> {
    let hosts = [
        "https://de1.api.radio-browser.info",
        "https://nl1.api.radio-browser.info",
        "https://at1.api.radio-browser.info",
    ];
    let q = query.trim();
    let path = if !q.is_empty() {
        format!(
            "/json/stations/search?name={}&limit=30&hidebroken=true&order=clickcount&reverse=true",
            urlencoding::encode(q)
        )
    } else if let Some(t) = tag.map(str::trim).filter(|s| !s.is_empty()) {
        format!(
            "/json/stations/bytag/{}?limit=30&hidebroken=true&order=clickcount&reverse=true",
            urlencoding::encode(t)
        )
    } else {
        "/json/stations/topclick/30?hidebroken=true".to_string()
    };

    for host in hosts {
        let url = format!("{}{}", host, path);
        if let Ok(resp) = provider_http().get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<Value>>().await {
                    let stations: Vec<RadioStation> =
                        arr.iter().filter_map(parse_radio_station).collect();
                    if !stations.is_empty() {
                        return Ok(stations);
                    }
                }
            }
        }
    }
    Err("No se pudo conectar al directorio de Radio en vivo.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subsonic_auth_query_contains_md5_token_and_client() {
        let q = build_subsonic_auth_query("alice", "secret123");
        assert!(q.contains("u=alice"));
        assert!(q.contains("t="));
        assert!(q.contains("s="));
        assert!(q.contains("c=Rustify"));
        assert!(q.contains("f=json"));
    }

    #[test]
    fn parses_deezer_and_jellyfin_tracks() {
        let dz = json!({
            "id": 123456,
            "title": "Midnight City",
            "duration": 243,
            "explicit_lyrics": false,
            "artist": { "id": 77, "name": "M83" },
            "album": { "id": 88, "title": "Hurry Up", "cover_xl": "https://cdn.example/cover.jpg" }
        });
        let tr = parse_deezer_track(&dz).expect("parse deezer");
        assert_eq!(tr.title, "Midnight City");
        assert_eq!(tr.artist, "M83");
        assert_eq!(tr.duration_ms, 243_000);
        assert_eq!(tr.source, "deezer");

        let jf = json!({
            "Id": "abc-1",
            "Name": "Track One",
            "Artists": ["Artist A"],
            "Album": "Album A",
            "AlbumId": "alb-1",
            "RunTimeTicks": 1_800_000_000u64
        });
        let jtr = parse_jellyfin_track(&jf, "http://127.0.0.1:8096", "tok").expect("parse jf");
        assert_eq!(jtr.duration_ms, 180_000);
        assert_eq!(jtr.source, "jellyfin");
    }
}
