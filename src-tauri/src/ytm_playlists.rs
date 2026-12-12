use crate::config;
use crate::models::{RecentPlaylistEntry, TrackInfo, YtmPlaylist};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_RECENT_PLAYLISTS: usize = 12;

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn next_playlist_id(existing: &[YtmPlaylist]) -> String {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut candidate = format!("ytmpl-{}-{}", ts, existing.len() + 1);
    let mut suffix = 1usize;
    while existing.iter().any(|p| p.id == candidate) {
        suffix += 1;
        candidate = format!("ytmpl-{}-{}", ts, existing.len() + suffix);
    }
    candidate
}

fn load_playlists_from(path: &Path) -> Vec<YtmPlaylist> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut items = serde_json::from_str::<Vec<YtmPlaylist>>(&raw).unwrap_or_default();
    items.sort_by(|a, b| b.updated_at_epoch.cmp(&a.updated_at_epoch));
    items
}

fn save_playlists_to(path: &Path, items: &[YtmPlaylist]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    config::write_atomic(path, json.as_bytes())
}

pub fn list_playlists() -> Vec<YtmPlaylist> {
    load_playlists_from(&config::ytm_playlists_path())
}

pub fn create_playlist_at(
    path: &Path,
    name: &str,
    description: &str,
    initial_tracks: Vec<TrackInfo>,
) -> Result<YtmPlaylist, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".to_string());
    }
    let mut items = load_playlists_from(path);
    let now = now_epoch();

    let mut deduped = Vec::new();
    for tr in initial_tracks {
        if !deduped.iter().any(|x: &TrackInfo| x.id == tr.id) {
            deduped.push(tr);
        }
    }
    let cover_url = deduped.iter().find_map(|t| t.cover_url.clone());

    let playlist = YtmPlaylist {
        id: next_playlist_id(&items),
        name: clean_name.to_string(),
        description: description.trim().to_string(),
        cover_url,
        created_at_epoch: now,
        updated_at_epoch: now,
        last_played_epoch: None,
        tracks: deduped,
    };

    items.insert(0, playlist.clone());
    save_playlists_to(path, &items)?;
    Ok(playlist)
}

pub fn create_playlist(
    name: &str,
    description: &str,
    initial_tracks: Vec<TrackInfo>,
) -> Result<YtmPlaylist, String> {
    create_playlist_at(&config::ytm_playlists_path(), name, description, initial_tracks)
}

pub fn rename_playlist_at(
    path: &Path,
    playlist_id: &str,
    name: &str,
    description: &str,
) -> Result<YtmPlaylist, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".to_string());
    }
    let mut items = load_playlists_from(path);
    let Some(pl) = items.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("No se encontró la playlist solicitada.".to_string());
    };
    pl.name = clean_name.to_string();
    pl.description = description.trim().to_string();
    pl.updated_at_epoch = now_epoch();
    let updated = pl.clone();
    save_playlists_to(path, &items)?;
    Ok(updated)
}

pub fn rename_playlist(
    playlist_id: &str,
    name: &str,
    description: &str,
) -> Result<YtmPlaylist, String> {
    rename_playlist_at(&config::ytm_playlists_path(), playlist_id, name, description)
}

pub fn delete_playlist_at(path: &Path, playlist_id: &str) -> Result<(), String> {
    let mut items = load_playlists_from(path);
    let prev_len = items.len();
    items.retain(|p| p.id != playlist_id);
    if items.len() == prev_len {
        return Err("No se encontró la playlist a eliminar.".to_string());
    }
    save_playlists_to(path, &items)
}

pub fn delete_playlist(playlist_id: &str) -> Result<(), String> {
    delete_playlist_at(&config::ytm_playlists_path(), playlist_id)
}

pub fn add_track_at(path: &Path, playlist_id: &str, track: TrackInfo) -> Result<YtmPlaylist, String> {
    let mut items = load_playlists_from(path);
    let Some(pl) = items.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("No se encontró la playlist.".to_string());
    };
    if !pl.tracks.iter().any(|t| t.id == track.id) {
        if pl.cover_url.is_none() {
            pl.cover_url = track.cover_url.clone();
        }
        pl.tracks.push(track);
        pl.updated_at_epoch = now_epoch();
        save_playlists_to(path, &items)?;
    }
    Ok(items
        .into_iter()
        .find(|p| p.id == playlist_id)
        .expect("playlist verified"))
}

pub fn add_track(playlist_id: &str, track: TrackInfo) -> Result<YtmPlaylist, String> {
    add_track_at(&config::ytm_playlists_path(), playlist_id, track)
}

pub fn remove_track_at(
    path: &Path,
    playlist_id: &str,
    track_id: &str,
) -> Result<YtmPlaylist, String> {
    let mut items = load_playlists_from(path);
    let Some(pl) = items.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("No se encontró la playlist.".to_string());
    };
    pl.tracks.retain(|t| t.id != track_id);
    pl.cover_url = pl.tracks.iter().find_map(|t| t.cover_url.clone());
    pl.updated_at_epoch = now_epoch();
    let updated = pl.clone();
    save_playlists_to(path, &items)?;
    Ok(updated)
}

pub fn remove_track(playlist_id: &str, track_id: &str) -> Result<YtmPlaylist, String> {
    remove_track_at(&config::ytm_playlists_path(), playlist_id, track_id)
}

pub fn reorder_track_at(
    path: &Path,
    playlist_id: &str,
    from_index: usize,
    to_index: usize,
) -> Result<YtmPlaylist, String> {
    let mut items = load_playlists_from(path);
    let Some(pl) = items.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("No se encontró la playlist.".to_string());
    };
    if from_index >= pl.tracks.len() || to_index >= pl.tracks.len() {
        return Err("Índice fuera de rango al reordenar pista.".to_string());
    }
    if from_index != to_index {
        let item = pl.tracks.remove(from_index);
        pl.tracks.insert(to_index, item);
        pl.cover_url = pl.tracks.iter().find_map(|t| t.cover_url.clone());
        pl.updated_at_epoch = now_epoch();
        save_playlists_to(path, &items)?;
    }
    Ok(items
        .into_iter()
        .find(|p| p.id == playlist_id)
        .expect("playlist verified"))
}

pub fn reorder_track(
    playlist_id: &str,
    from_index: usize,
    to_index: usize,
) -> Result<YtmPlaylist, String> {
    reorder_track_at(&config::ytm_playlists_path(), playlist_id, from_index, to_index)
}

pub fn mark_playlist_played_at(path: &Path, playlist_id: &str) -> Result<Option<YtmPlaylist>, String> {
    let mut items = load_playlists_from(path);
    let Some(pl) = items.iter_mut().find(|p| p.id == playlist_id) else {
        return Ok(None);
    };
    pl.last_played_epoch = Some(now_epoch());
    let updated = pl.clone();
    save_playlists_to(path, &items)?;
    Ok(Some(updated))
}

pub fn mark_playlist_played(playlist_id: &str) -> Result<Option<YtmPlaylist>, String> {
    mark_playlist_played_at(&config::ytm_playlists_path(), playlist_id)
}

pub fn list_recent_playlists_from(path: &Path) -> Vec<RecentPlaylistEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut entries = serde_json::from_str::<Vec<RecentPlaylistEntry>>(&raw).unwrap_or_default();
    entries.sort_by(|a, b| b.played_at_epoch.cmp(&a.played_at_epoch));
    entries.truncate(MAX_RECENT_PLAYLISTS);
    entries
}

pub fn list_recent_playlists() -> Vec<RecentPlaylistEntry> {
    list_recent_playlists_from(&config::recent_playlists_path())
}

pub fn record_recent_playlist_at(
    path: &Path,
    mut entry: RecentPlaylistEntry,
) -> Vec<RecentPlaylistEntry> {
    let mut entries = list_recent_playlists_from(path);
    if entry.played_at_epoch == 0 {
        entry.played_at_epoch = now_epoch();
    }
    entries.retain(|e| !(e.id == entry.id && e.source == entry.source));
    entries.insert(0, entry);
    if entries.len() > MAX_RECENT_PLAYLISTS {
        entries.truncate(MAX_RECENT_PLAYLISTS);
    }
    if let Ok(json) = serde_json::to_string_pretty(&entries) {
        let _ = config::write_atomic(path, json.as_bytes());
    }
    entries
}

pub fn record_recent_playlist(entry: RecentPlaylistEntry) -> Vec<RecentPlaylistEntry> {
    record_recent_playlist_at(&config::recent_playlists_path(), entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_track(id: &str, title: &str) -> TrackInfo {
        TrackInfo {
            id: id.to_string(),
            uri: format!("ytm:{}", id),
            title: title.to_string(),
            artist: "Artist".to_string(),
            album: "YouTube Music".to_string(),
            duration_ms: 180_000,
            cover_url: Some(format!("https://img.example/{}.jpg", id)),
            source: "youtube".to_string(),
            local_path: None,
            explicit: false,
            artist_id: None,
            album_id: None,
        }
    }

    #[test]
    fn ytm_playlist_crud_dedup_and_reorder() {
        let dir = std::env::temp_dir().join(format!("rustify-ytmpl-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("ytm_playlists.json");

        let pl = create_playlist_at(&path, "Mix Nocturno", "Synth", vec![sample_track("t1", "One")])
            .unwrap();
        assert_eq!(pl.name, "Mix Nocturno");
        assert_eq!(pl.tracks.len(), 1);

        // Duplicate ignored
        let pl = add_track_at(&path, &pl.id, sample_track("t1", "One")).unwrap();
        assert_eq!(pl.tracks.len(), 1);

        let pl = add_track_at(&path, &pl.id, sample_track("t2", "Two")).unwrap();
        assert_eq!(pl.tracks.len(), 2);

        let pl = reorder_track_at(&path, &pl.id, 0, 1).unwrap();
        assert_eq!(pl.tracks[0].id, "t2");
        assert_eq!(pl.tracks[1].id, "t1");

        let pl = rename_playlist_at(&path, &pl.id, "Night Drive", "Updated").unwrap();
        assert_eq!(pl.name, "Night Drive");

        let pl = remove_track_at(&path, &pl.id, "t2").unwrap();
        assert_eq!(pl.tracks.len(), 1);
        assert_eq!(pl.tracks[0].id, "t1");

        delete_playlist_at(&path, &pl.id).unwrap();
        assert!(load_playlists_from(&path).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recent_playlists_moves_existing_to_top_and_caps_list() {
        let dir = std::env::temp_dir().join(format!("rustify-recpl-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("recent_playlists.json");

        for i in 0..14 {
            record_recent_playlist_at(
                &path,
                RecentPlaylistEntry {
                    id: format!("pl-{}", i),
                    uri: format!("uri-{}", i),
                    name: format!("Playlist {}", i),
                    subtitle: "Spotify".to_string(),
                    cover_url: None,
                    track_count: 10,
                    source: "spotify_api".to_string(),
                    played_at_epoch: 100 + i as u64,
                },
            );
        }
        let list = list_recent_playlists_from(&path);
        assert_eq!(list.len(), MAX_RECENT_PLAYLISTS);

        // Re-record an older playlist with newer timestamp
        let updated = record_recent_playlist_at(
            &path,
            RecentPlaylistEntry {
                id: "pl-5".to_string(),
                uri: "uri-5".to_string(),
                name: "Playlist 5".to_string(),
                subtitle: "Spotify".to_string(),
                cover_url: None,
                track_count: 10,
                source: "spotify_api".to_string(),
                played_at_epoch: 9999,
            },
        );
        assert_eq!(updated[0].id, "pl-5");
        assert_eq!(updated.iter().filter(|e| e.id == "pl-5").count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
