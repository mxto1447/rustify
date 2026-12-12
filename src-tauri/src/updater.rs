use crate::models::{ChangelogEntry, UpdateProgressEvent, UpdateStatusInfo};
use crate::soloist::SoloistManager;
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::Emitter;
use tokio::io::AsyncWriteExt;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const BUNDLED_CHANGELOG: &str = include_str!("../../CHANGELOG.md");
const GITHUB_RELEASES_API: &str =
    "https://api.github.com/repos/mxto1447/rustify/releases?per_page=20";

static UPDATE_HTTP: OnceLock<Client> = OnceLock::new();

fn update_client() -> &'static Client {
    UPDATE_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent(format!("Rustify/{} (Windows-x64-Updater)", CURRENT_VERSION))
            .pool_max_idle_per_host(1)
            .pool_idle_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let parts: Vec<&str> = clean.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    if parts.iter().any(|p| p.is_empty() || (p.len() > 1 && p.starts_with('0'))) {
        return None;
    }
    let major = parts[0].parse::<u64>().ok()?;
    let minor = parts[1].parse::<u64>().ok()?;
    let patch = parts[2].parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn compare_semver(a: &str, b: &str) -> Option<Ordering> {
    Some(parse_semver(a)?.cmp(&parse_semver(b)?))
}

pub fn parse_bundled_changelog(markdown: &str) -> Vec<ChangelogEntry> {
    let mut entries = Vec::new();
    let mut current_ver: Option<String> = None;
    let mut current_lines: Vec<&str> = Vec::new();

    let flush = |ver: Option<String>, lines: &mut Vec<&str>, out: &mut Vec<ChangelogEntry>| {
        if let Some(version) = ver {
            let body = lines.join("\n").trim().to_string();
            out.push(ChangelogEntry {
                tag: format!("v{}", version),
                title: format!("Rustify v{}", version),
                published_at: None,
                body,
                html_url: Some(format!(
                    "https://github.com/mxto1447/rustify/releases/tag/v{}",
                    version
                )),
                is_current: version == CURRENT_VERSION,
                version,
            });
        }
        lines.clear();
    };

    for line in markdown.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            flush(current_ver.take(), &mut current_lines, &mut entries);
            let candidate = rest
                .trim()
                .strip_prefix('[')
                .and_then(|s| s.split(']').next())
                .unwrap_or(rest.trim())
                .trim();
            if parse_semver(candidate).is_some() {
                current_ver = Some(candidate.to_string());
            }
        } else if current_ver.is_some() {
            current_lines.push(line);
        }
    }
    flush(current_ver.take(), &mut current_lines, &mut entries);

    entries.sort_by(|a, b| {
        compare_semver(&b.version, &a.version).unwrap_or(Ordering::Equal)
    });
    entries
}

pub fn bundled_status_info() -> UpdateStatusInfo {
    let changelog = parse_bundled_changelog(BUNDLED_CHANGELOG);
    let latest = changelog.first();
    UpdateStatusInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest.map(|e| e.version.clone()),
        update_available: false,
        release_title: latest.map(|e| e.title.clone()),
        release_notes: latest.map(|e| e.body.clone()),
        published_at: None,
        html_url: latest.and_then(|e| e.html_url.clone()),
        asset_name: None,
        asset_size_bytes: 0,
        changelog,
    }
}

struct RemoteUpdateCandidate {
    status: UpdateStatusInfo,
    portable_exe_url: Option<(String, u64, String)>,
    installer_exe_url: Option<(String, u64, String)>,
    sha256sums_url: Option<String>,
}

fn is_trusted_release_asset_url(url: &str) -> bool {
    url.starts_with("https://github.com/mxto1447/rustify/releases/download/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
}

async fn fetch_remote_releases() -> Result<RemoteUpdateCandidate, String> {
    let resp = update_client()
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar GitHub Releases: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub Releases respondió con estado {}.",
            resp.status()
        ));
    }

    let items: Vec<Value> = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de GitHub Releases: {}", e))?;

    let mut by_version: HashMap<String, ChangelogEntry> = HashMap::new();
    for local in parse_bundled_changelog(BUNDLED_CHANGELOG) {
        by_version.insert(local.version.clone(), local);
    }

    let mut newest_release_json: Option<(String, Value)> = None;

    for rel in items {
        if rel["draft"].as_bool().unwrap_or(false) || rel["prerelease"].as_bool().unwrap_or(false) {
            continue;
        }
        let Some(tag) = rel["tag_name"].as_str() else {
            continue;
        };
        let Some(ver_tuple) = parse_semver(tag) else {
            continue;
        };
        let version = format!("{}.{}.{}", ver_tuple.0, ver_tuple.1, ver_tuple.2);
        let title = rel["name"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Rustify v{}", version));
        let published_at = rel["published_at"].as_str().map(str::to_string);
        let html_url = rel["html_url"].as_str().map(str::to_string);
        let raw_body = rel["body"].as_str().unwrap_or("").trim();
        // Strip redundant leading "## [X.Y.Z]" heading if present in release notes
        let clean_body = raw_body
            .strip_prefix(&format!("## [{}]", version))
            .map(str::trim)
            .unwrap_or(raw_body)
            .to_string();

        let fallback_body = by_version
            .get(&version)
            .map(|e| e.body.clone())
            .unwrap_or_default();

        by_version.insert(
            version.clone(),
            ChangelogEntry {
                version: version.clone(),
                tag: tag.to_string(),
                title,
                published_at,
                body: if clean_body.is_empty() {
                    fallback_body
                } else {
                    clean_body
                },
                html_url,
                is_current: version == CURRENT_VERSION,
            },
        );

        let replace_newest = match newest_release_json {
            None => true,
            Some((ref best_ver, _)) => {
                compare_semver(&version, best_ver) == Some(Ordering::Greater)
            }
        };
        if replace_newest {
            newest_release_json = Some((version, rel));
        }
    }

    let mut changelog: Vec<ChangelogEntry> = by_version.into_values().collect();
    changelog.sort_by(|a, b| {
        compare_semver(&b.version, &a.version).unwrap_or(Ordering::Equal)
    });

    let mut portable_exe_url: Option<(String, u64, String)> = None;
    let mut installer_exe_url: Option<(String, u64, String)> = None;
    let mut sha256sums_url: Option<String> = None;
    let mut asset_name: Option<String> = None;
    let mut asset_size_bytes: u64 = 0;
    let mut latest_version: Option<String> = None;
    let mut release_title: Option<String> = None;
    let mut release_notes: Option<String> = None;
    let mut published_at: Option<String> = None;
    let mut html_url: Option<String> = None;
    let mut update_available = false;

    if let Some((best_ver, rel)) = newest_release_json {
        update_available = compare_semver(&best_ver, CURRENT_VERSION) == Some(Ordering::Greater);
        if let Some(entry) = changelog.iter().find(|e| e.version == best_ver) {
            release_title = Some(entry.title.clone());
            release_notes = Some(entry.body.clone());
            published_at = entry.published_at.clone();
            html_url = entry.html_url.clone();
        }
        latest_version = Some(best_ver);

        if let Some(assets) = rel["assets"].as_array() {
            for asset in assets {
                let name = asset["name"].as_str().unwrap_or("");
                let dl = asset["browser_download_url"].as_str().unwrap_or("");
                let size = asset["size"].as_u64().unwrap_or(0);
                if !is_trusted_release_asset_url(dl) {
                    continue;
                }
                let lower = name.to_lowercase();
                if lower == "rustify.exe" {
                    portable_exe_url = Some((dl.to_string(), size, name.to_string()));
                } else if lower.ends_with("-setup.exe") {
                    installer_exe_url = Some((dl.to_string(), size, name.to_string()));
                } else if lower == "sha256sums.txt" {
                    sha256sums_url = Some(dl.to_string());
                }
            }
        }

        if let Some((_, size, ref name)) = portable_exe_url {
            asset_name = Some(name.clone());
            asset_size_bytes = size;
        } else if let Some((_, size, ref name)) = installer_exe_url {
            asset_name = Some(name.clone());
            asset_size_bytes = size;
        }
    } else if let Some(first) = changelog.first() {
        latest_version = Some(first.version.clone());
        release_title = Some(first.title.clone());
        release_notes = Some(first.body.clone());
        html_url = first.html_url.clone();
    }

    Ok(RemoteUpdateCandidate {
        status: UpdateStatusInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version,
            update_available,
            release_title,
            release_notes,
            published_at,
            html_url,
            asset_name,
            asset_size_bytes,
            changelog,
        },
        portable_exe_url,
        installer_exe_url,
        sha256sums_url,
    })
}

pub async fn check_updates(allow_offline_fallback: bool) -> Result<UpdateStatusInfo, String> {
    match fetch_remote_releases().await {
        Ok(cand) => Ok(cand.status),
        Err(_e) if allow_offline_fallback => Ok(bundled_status_info()),
        Err(e) => Err(e),
    }
}

fn emit_progress(app: &tauri::AppHandle, stage: &str, percent: u8, message: impl Into<String>) {
    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            percent,
            message: message.into(),
        },
    );
}

pub fn parse_sha256sums(content: &str, filename: &str) -> Option<String> {
    let target = filename.trim().to_ascii_lowercase();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(name_raw) = parts.next() else {
            continue;
        };
        let clean_name = name_raw
            .trim_start_matches('*')
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(name_raw)
            .to_ascii_lowercase();
        if clean_name == target && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

async fn fetch_expected_sha256(sums_url: Option<&str>, asset_name: &str) -> Result<Option<String>, String> {
    let Some(url) = sums_url else {
        return Ok(None);
    };
    if !is_trusted_release_asset_url(url) {
        return Err("URL de SHA256SUMS.txt no confiable.".to_string());
    }
    let resp = update_client()
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Error descargando SHA256SUMS.txt: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("SHA256SUMS.txt respondió con {}.", resp.status()));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("No se pudo leer SHA256SUMS.txt: {}", e))?;
    Ok(parse_sha256sums(&text, asset_name))
}

async fn download_verified_pe(
    app: &tauri::AppHandle,
    url: &str,
    expected_size: u64,
    expected_sha256: Option<&str>,
    dest: &Path,
) -> Result<(), String> {
    let mut resp = update_client()
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Error descargando actualización: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "El servidor de descargas respondió con {}.",
            resp.status()
        ));
    }

    let total = resp.content_length().unwrap_or(expected_size);
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("No se pudo crear archivo temporal: {}", e))?;

    let mut downloaded: u64 = 0;
    let mut header = [0u8; 2];
    let mut header_len = 0usize;
    let mut last_pct: u8 = 0;
    let mut hasher = Sha256::new();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Descarga interrumpida: {}", e))?
    {
        if header_len < 2 {
            for &b in chunk.iter() {
                if header_len < 2 {
                    header[header_len] = b;
                    header_len += 1;
                } else {
                    break;
                }
            }
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Error escribiendo actualización en disco: {}", e))?;
        downloaded += chunk.len() as u64;

        if total > 0 {
            let pct = ((downloaded.saturating_mul(92)) / total).min(92) as u8;
            if pct >= last_pct + 2 {
                last_pct = pct;
                emit_progress(
                    app,
                    "downloading",
                    pct,
                    format!(
                        "Descargando actualización ({:.1} / {:.1} MB)…",
                        downloaded as f64 / (1024.0 * 1024.0),
                        total as f64 / (1024.0 * 1024.0)
                    ),
                );
            }
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Error cerrando archivo descargado: {}", e))?;
    drop(file);

    if downloaded < 512 * 1024 || header != *b"MZ" {
        let _ = tokio::fs::remove_file(dest).await;
        return Err("El ejecutable descargado no es un binario Windows válido.".to_string());
    }
    if expected_size > 0 && downloaded != expected_size {
        let _ = tokio::fs::remove_file(dest).await;
        return Err("El tamaño del archivo descargado no coincide con el publicado.".to_string());
    }
    if let Some(expected_hash) = expected_sha256 {
        let actual_hash = format!("{:x}", hasher.finalize());
        if actual_hash != expected_hash.to_ascii_lowercase() {
            let _ = tokio::fs::remove_file(dest).await;
            return Err("La verificación SHA-256 de la actualización falló.".to_string());
        }
    }

    Ok(())
}

pub fn cleanup_old_update_files() {
    if let Ok(exe) = std::env::current_exe() {
        let old = PathBuf::from(format!("{}.old", exe.to_string_lossy()));
        let new = PathBuf::from(format!("{}.update", exe.to_string_lossy()));
        let _ = std::fs::remove_file(old);
        let _ = std::fs::remove_file(new);
    }
}

pub async fn install_latest_update(
    app: tauri::AppHandle,
    soloist: Arc<SoloistManager>,
) -> Result<(), String> {
    emit_progress(&app, "checking", 2, "Verificando última versión en GitHub Releases…");
    let candidate = fetch_remote_releases().await?;
    if !candidate.status.update_available {
        return Err(format!(
            "Ya tienes instalada la última versión disponible (v{}).",
            CURRENT_VERSION
        ));
    }

    let target_ver = candidate
        .status
        .latest_version
        .clone()
        .unwrap_or_else(|| "nueva".to_string());

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("No se pudo determinar la ruta del ejecutable actual: {}", e))?;

    // Strategy 1: Zero-installer atomic NTFS hot-swap of rustify.exe in place
    if let Some((ref exe_url, exe_size, ref exe_name)) = candidate.portable_exe_url {
        let staged_path = PathBuf::from(format!("{}.update", current_exe.to_string_lossy()));
        let backup_path = PathBuf::from(format!("{}.old", current_exe.to_string_lossy()));
        let _ = tokio::fs::remove_file(&staged_path).await;
        let _ = tokio::fs::remove_file(&backup_path).await;

        let expected_sha = fetch_expected_sha256(candidate.sha256sums_url.as_deref(), exe_name).await?;

        if download_verified_pe(&app, exe_url, exe_size, expected_sha.as_deref(), &staged_path)
            .await
            .is_ok()
        {
            emit_progress(
                &app,
                "installing",
                95,
                format!("Aplicando Rustify v{} sin reinstalar…", target_ver),
            );

            if std::fs::rename(&current_exe, &backup_path).is_ok() {
                if let Err(e) = std::fs::rename(&staged_path, &current_exe) {
                    // Roll back cleanly if placing the new binary failed
                    let _ = std::fs::rename(&backup_path, &current_exe);
                    return Err(format!("No se pudo activar el nuevo ejecutable: {}", e));
                }

                emit_progress(&app, "restarting", 100, "Reiniciando Rustify actualizado…");
                soloist.shutdown_for_restart().await;
                let _ = std::process::Command::new(&current_exe).spawn();
                app.exit(0);
                return Ok(());
            } else {
                let _ = tokio::fs::remove_file(&staged_path).await;
            }
        }
    }

    // Strategy 2: Silent NSIS update fallback when installed in a UAC-protected folder (e.g. Program Files)
    if let Some((ref setup_url, setup_size, ref setup_name)) = candidate.installer_exe_url {
        let temp_setup = std::env::temp_dir().join(format!("rustify-update-{}.exe", target_ver));
        let _ = tokio::fs::remove_file(&temp_setup).await;
        let expected_sha =
            fetch_expected_sha256(candidate.sha256sums_url.as_deref(), setup_name).await?;
        download_verified_pe(
            &app,
            setup_url,
            setup_size,
            expected_sha.as_deref(),
            &temp_setup,
        )
        .await?;

        emit_progress(
            &app,
            "installing",
            97,
            format!("Ejecutando actualizador automático a v{}…", target_ver),
        );
        soloist.shutdown_for_restart().await;
        std::process::Command::new(&temp_setup)
            .arg("/S")
            .spawn()
            .map_err(|e| format!("No se pudo lanzar el actualizador: {}", e))?;
        app.exit(0);
        return Ok(());
    }

    Err("El release disponible aún no incluye binarios descargables para Windows x64.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_strict_semantic_versions() {
        assert_eq!(compare_semver("v1.1.0", "1.0.0"), Some(Ordering::Greater));
        assert_eq!(compare_semver("1.0.0", "1.0.0"), Some(Ordering::Equal));
        assert_eq!(compare_semver("1.0.9", "1.1.0"), Some(Ordering::Less));
        assert_eq!(compare_semver("dev", "1.0.0"), None);
    }

    #[test]
    fn parses_bundled_changelog_entries() {
        let entries = parse_bundled_changelog(BUNDLED_CHANGELOG);
        assert!(!entries.is_empty());
        assert_eq!(entries[0].version, env!("CARGO_PKG_VERSION"));
        assert!(entries.iter().any(|e| e.version == "1.0.0"));
    }

    #[test]
    fn parses_sha256sums_lines() {
        let sample = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  rustify.exe\nfedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210 *Rustify_1.4.0_x64-setup.exe\n";
        assert_eq!(
            parse_sha256sums(sample, "rustify.exe").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert_eq!(
            parse_sha256sums(sample, "Rustify_1.4.0_x64-setup.exe").as_deref(),
            Some("fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210")
        );
        assert_eq!(parse_sha256sums(sample, "other.exe"), None);
    }
}
