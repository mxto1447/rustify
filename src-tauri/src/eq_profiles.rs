use crate::config;
use crate::models::EqProfile;
use std::fs;

fn sanitize_profile_filename(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "custom".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn list_profiles() -> Vec<EqProfile> {
    let dir = config::eq_profiles_dir();
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut profiles = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(profile) = serde_json::from_str::<EqProfile>(&raw) {
                profiles.push(profile);
            }
        }
    }
    profiles.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    profiles
}

pub fn save_profile(profile: EqProfile) -> Result<(), String> {
    let name = profile.name.trim();
    if name.is_empty() {
        return Err("El nombre del perfil no puede estar vacío.".to_string());
    }
    let normalized = EqProfile {
        name: name.to_string(),
        bands: profile.bands.into_iter().take(10).collect(),
    };
    let file = config::eq_profiles_dir().join(format!("{}.json", sanitize_profile_filename(name)));
    let json = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    fs::write(file, json).map_err(|e| e.to_string())
}

pub fn delete_profile(name: &str) -> Result<(), String> {
    let file = config::eq_profiles_dir().join(format!("{}.json", sanitize_profile_filename(name)));
    if file.exists() {
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}
