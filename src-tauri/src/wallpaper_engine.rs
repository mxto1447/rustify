use crate::models::{MonitorWallpaper, WallpaperEngineStatus, WallpaperItem};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::SystemTime;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn candidate_steam_roots() -> Vec<PathBuf> {
    let mut roots = vec![
        PathBuf::from(r"C:\Program Files (x86)\Steam"),
        PathBuf::from(r"C:\Program Files\Steam"),
        PathBuf::from(r"D:\Steam"),
        PathBuf::from(r"E:\Steam"),
        PathBuf::from(r"D:\SteamLibrary"),
        PathBuf::from(r"E:\SteamLibrary"),
    ];

    // Parse Steam's libraryfolders.vdf to discover custom library drives
    for base in [
        PathBuf::from(r"C:\Program Files (x86)\Steam\steamapps\libraryfolders.vdf"),
        PathBuf::from(r"C:\Program Files\Steam\steamapps\libraryfolders.vdf"),
    ] {
        if let Ok(content) = fs::read_to_string(&base) {
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("\"path\"") {
                    let parts: Vec<&str> = trimmed.split('"').collect();
                    if parts.len() >= 4 {
                        let raw_path = parts[3].replace("\\\\", "\\");
                        let p = PathBuf::from(raw_path);
                        if !roots.contains(&p) {
                            roots.push(p);
                        }
                    }
                }
            }
        }
    }

    roots
}

pub fn find_wallpaper_engine_dir() -> Option<PathBuf> {
    for root in candidate_steam_roots() {
        let candidate = root.join("steamapps").join("common").join("wallpaper_engine");
        if candidate.join("config.json").exists()
            || candidate.join("wallpaper64.exe").exists()
            || candidate.join("wallpaper32.exe").exists()
        {
            return Some(candidate);
        }
    }
    None
}

pub fn find_workshop_dir(we_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = we_dir {
        if let Some(steamapps) = dir.parent().and_then(|p| p.parent()) {
            let ws = steamapps.join("workshop").join("content").join("431960");
            if ws.exists() {
                return Some(ws);
            }
        }
    }
    for root in candidate_steam_roots() {
        let ws = root
            .join("steamapps")
            .join("workshop")
            .join("content")
            .join("431960");
        if ws.exists() {
            return Some(ws);
        }
    }
    None
}

pub fn find_wallpaper_engine_exe(we_dir: &Path) -> Option<PathBuf> {
    let exe64 = we_dir.join("wallpaper64.exe");
    if exe64.exists() {
        return Some(exe64);
    }
    let exe32 = we_dir.join("wallpaper32.exe");
    if exe32.exists() {
        return Some(exe32);
    }
    None
}

pub fn is_wallpaper_engine_running() -> bool {
    #[cfg(windows)]
    {
        let output = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq wallpaper64.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(out) = output {
            let s = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if s.contains("wallpaper64.exe") {
                return true;
            }
        }
        let output32 = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq wallpaper32.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(out) = output32 {
            let s = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if s.contains("wallpaper32.exe") {
                return true;
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn config_modified_time() -> Option<SystemTime> {
    let we_dir = find_wallpaper_engine_dir()?;
    let meta = fs::metadata(we_dir.join("config.json")).ok()?;
    meta.modified().ok()
}

fn parse_scheme_color(raw: Option<&str>) -> Option<String> {
    let parts: Vec<f32> = raw?
        .split_whitespace()
        .filter_map(|s| s.parse::<f32>().ok())
        .collect();
    if parts.len() == 3 {
        let r = (parts[0].clamp(0.0, 1.0) * 255.0).round() as u8;
        let g = (parts[1].clamp(0.0, 1.0) * 255.0).round() as u8;
        let b = (parts[2].clamp(0.0, 1.0) * 255.0).round() as u8;
        return Some(format!("#{:02X}{:02X}{:02X}", r, g, b));
    }
    None
}

fn normalize_path_key(p: &Path) -> String {
    p.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

pub fn parse_wallpaper_folder(folder: &Path, is_workshop: bool) -> Option<WallpaperItem> {
    let project_path = folder.join("project.json");
    if !project_path.exists() {
        return None;
    }

    let raw = fs::read_to_string(&project_path).ok()?;
    let cleaned = raw.trim_start_matches('\u{feff}');
    let json: Value = serde_json::from_str(cleaned).ok()?;

    let id = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());

    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| id.clone());

    let mut wallpaper_type = json
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("scene")
        .trim()
        .to_lowercase();

    let file_rel = json
        .get("file")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    let mut resolved_file = if !file_rel.is_empty() {
        folder.join(file_rel)
    } else {
        folder.to_path_buf()
    };

    // Infer type if blank in project.json
    if wallpaper_type.is_empty() {
        let ext = resolved_file
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        wallpaper_type = match ext.as_str() {
            "mp4" | "webm" | "mov" | "avi" | "mkv" => "video".to_string(),
            "html" | "htm" => "web".to_string(),
            "pkg" | "json" => "scene".to_string(),
            _ => {
                if folder.join("scene.pkg").exists() {
                    "scene".to_string()
                } else {
                    "other".to_string()
                }
            }
        };
    }

    // For scene wallpapers, config.json often points to scene.pkg while project.json says scene.json
    if wallpaper_type == "scene" && !resolved_file.exists() && folder.join("scene.pkg").exists() {
        resolved_file = folder.join("scene.pkg");
    }

    // Preview image / animated gif
    let preview_rel = json.get("preview").and_then(|v| v.as_str()).unwrap_or("");
    let mut preview_path = None;
    let mut animated_preview_path = None;

    if !preview_rel.is_empty() {
        let p = folder.join(preview_rel);
        if p.exists() {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if ext == "gif" {
                animated_preview_path = Some(p.to_string_lossy().to_string());
            }
            preview_path = Some(p.to_string_lossy().to_string());
        }
    }

    if preview_path.is_none() {
        for cand in ["preview.jpg", "preview.png", "preview.webp", "preview.gif"] {
            let p = folder.join(cand);
            if p.exists() {
                preview_path = Some(p.to_string_lossy().to_string());
                if cand == "preview.gif" {
                    animated_preview_path = preview_path.clone();
                }
                break;
            }
        }
    }

    if animated_preview_path.is_none() {
        let gif = folder.join("preview.gif");
        if gif.exists() {
            animated_preview_path = Some(gif.to_string_lossy().to_string());
        }
    }

    let tags = json
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let description = json
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let scheme_color = parse_scheme_color(
        json.pointer("/general/properties/schemecolor/value")
            .and_then(|v| v.as_str()),
    );

    Some(WallpaperItem {
        id,
        title,
        wallpaper_type,
        folder_path: folder.to_string_lossy().to_string(),
        file_path: resolved_file.to_string_lossy().to_string(),
        preview_path,
        animated_preview_path,
        tags,
        description,
        scheme_color,
        is_workshop,
        is_active: false,
    })
}

fn read_active_monitors_from_config(
    we_dir: &Path,
) -> (Option<String>, Vec<(String, String)>) {
    let config_path = we_dir.join("config.json");
    let Ok(raw) = fs::read_to_string(&config_path) else {
        return (None, Vec::new());
    };
    let cleaned = raw.trim_start_matches('\u{feff}');
    let Ok(json) = serde_json::from_str::<Value>(cleaned) else {
        return (None, Vec::new());
    };
    let Some(obj) = json.as_object() else {
        return (None, Vec::new());
    };

    let current_user = std::env::var("USERNAME").unwrap_or_default();

    // Order of profile preference: current Windows user -> exact case-insensitive match -> any profile with selectedwallpapers
    let mut chosen_profile: Option<(&String, &Value)> = None;
    if let Some(val) = obj.get(&current_user) {
        if val
            .pointer("/general/wallpaperconfig/selectedwallpapers")
            .and_then(|v| v.as_object())
            .map(|m| !m.is_empty())
            .unwrap_or(false)
        {
            chosen_profile = obj.get_key_value(&current_user);
        }
    }

    if chosen_profile.is_none() {
        for (k, v) in obj {
            if k.eq_ignore_ascii_case(&current_user)
                && v.pointer("/general/wallpaperconfig/selectedwallpapers")
                    .and_then(|m| m.as_object())
                    .map(|m| !m.is_empty())
                    .unwrap_or(false)
            {
                chosen_profile = Some((k, v));
                break;
            }
        }
    }

    if chosen_profile.is_none() {
        for (k, v) in obj {
            if k.starts_with('?') {
                continue;
            }
            if v.pointer("/general/wallpaperconfig/selectedwallpapers")
                .and_then(|m| m.as_object())
                .map(|m| !m.is_empty())
                .unwrap_or(false)
            {
                chosen_profile = Some((k, v));
                break;
            }
        }
    }

    let Some((profile_name, profile_val)) = chosen_profile else {
        return (None, Vec::new());
    };

    let mut monitors = Vec::new();
    if let Some(sel) = profile_val
        .pointer("/general/wallpaperconfig/selectedwallpapers")
        .and_then(|v| v.as_object())
    {
        let mut keys: Vec<&String> = sel.keys().collect();
        keys.sort();
        for mon_key in keys {
            if let Some(file_str) = sel[mon_key].get("file").and_then(|v| v.as_str()) {
                if !file_str.trim().is_empty() {
                    monitors.push((mon_key.clone(), file_str.to_string()));
                }
            }
        }
    }

    (Some(profile_name.clone()), monitors)
}

pub fn scan_all_wallpapers() -> (WallpaperEngineStatus, Vec<WallpaperItem>) {
    let we_dir = find_wallpaper_engine_dir();
    let ws_dir = find_workshop_dir(we_dir.as_deref());
    let running = is_wallpaper_engine_running();
    let exe_path = we_dir
        .as_deref()
        .and_then(find_wallpaper_engine_exe)
        .map(|p| p.to_string_lossy().to_string());

    let (active_profile, raw_monitors) = we_dir
        .as_deref()
        .map(read_active_monitors_from_config)
        .unwrap_or((None, Vec::new()));

    let mut items: Vec<WallpaperItem> = Vec::new();
    let mut by_folder: HashMap<String, usize> = HashMap::new();

    // 1. Scan Workshop wallpapers
    if let Some(ref ws) = ws_dir {
        if let Ok(entries) = fs::read_dir(ws) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Some(item) = parse_wallpaper_folder(&path, true) {
                        let key = normalize_path_key(&path);
                        by_folder.insert(key, items.len());
                        items.push(item);
                    }
                }
            }
        }
    }

    // 2. Scan built-in & user Wallpaper Engine projects
    if let Some(ref dir) = we_dir {
        for sub in ["projects\\myprojects", "projects\\defaultprojects"] {
            let pdir = dir.join(sub);
            if let Ok(entries) = fs::read_dir(&pdir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        if let Some(item) = parse_wallpaper_folder(&path, false) {
                            let key = normalize_path_key(&path);
                            if !by_folder.contains_key(&key) {
                                by_folder.insert(key, items.len());
                                items.push(item);
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Match active monitors
    let mut active_monitors: Vec<MonitorWallpaper> = Vec::new();
    let mut primary_active: Option<WallpaperItem> = None;

    for (mon_id, file_str) in raw_monitors {
        let p = PathBuf::from(&file_str);
        let parent = p.parent().map(Path::to_path_buf);
        let mut matched: Option<WallpaperItem> = None;

        if let Some(ref folder) = parent {
            let key = normalize_path_key(folder);
            if let Some(&idx) = by_folder.get(&key) {
                items[idx].is_active = true;
                matched = Some(items[idx].clone());
            } else if let Some(mut item) = parse_wallpaper_folder(folder, true) {
                item.is_active = true;
                matched = Some(item.clone());
                by_folder.insert(key, items.len());
                items.push(item);
            }
        }

        if primary_active.is_none() && matched.is_some() {
            primary_active = matched.clone();
        }

        active_monitors.push(MonitorWallpaper {
            monitor_id: mon_id,
            file_path: file_str,
            wallpaper: matched,
        });
    }

    // Sort: Active first, then Video (instant native playback), then Web, then Scene, then alphabetical
    items.sort_by(|a, b| {
        b.is_active
            .cmp(&a.is_active)
            .then_with(|| {
                let rank = |t: &str| match t {
                    "video" => 0,
                    "web" => 1,
                    "scene" => 2,
                    _ => 3,
                };
                rank(&a.wallpaper_type).cmp(&rank(&b.wallpaper_type))
            })
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });

    let live_capture_available = running && crate::live_capture::find_wallpaper_hwnd().is_some();

    let status = WallpaperEngineStatus {
        installed: we_dir.is_some(),
        running,
        install_dir: we_dir.map(|p| p.to_string_lossy().to_string()),
        exe_path,
        active_profile,
        active_wallpaper: primary_active,
        active_monitors,
        total_wallpapers: items.len(),
        live_capture_available,
    };

    (status, items)
}

pub fn apply_wallpaper_to_desktop(file_path: &str, monitor_index: Option<usize>) -> Result<(), String> {
    let we_dir = find_wallpaper_engine_dir()
        .ok_or_else(|| "Wallpaper Engine no está instalado en este equipo.".to_string())?;
    let exe = find_wallpaper_engine_exe(&we_dir)
        .ok_or_else(|| "No se encontró wallpaper64.exe ni wallpaper32.exe.".to_string())?;

    let mut target_path = PathBuf::from(file_path);
    // Wallpaper Engine CLI prefers project.json or the scene/video file
    if target_path.is_dir() && target_path.join("project.json").exists() {
        target_path = target_path.join("project.json");
    } else if let Some(parent) = target_path.parent() {
        let pj = parent.join("project.json");
        if pj.exists() {
            target_path = pj;
        }
    }

    let mut cmd = Command::new(&exe);
    cmd.args([
        "-control",
        "openWallpaper",
        "-file",
        &target_path.to_string_lossy(),
    ]);
    if let Some(mon) = monitor_index {
        cmd.args(["-monitor", &mon.to_string()]);
    }
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn()
        .map_err(|e| format!("No se pudo ejecutar Wallpaper Engine CLI: {}", e))?;

    Ok(())
}
