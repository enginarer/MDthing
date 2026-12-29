//! Updates: look for a newer release on GitHub, download it and install it.
//!
//! The installers are signed when they're built, and only one signed with
//! the key in tauri.conf.json, for the version it claims to be, is installed.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::fetch;

/// The update that was found, and its installer once downloaded.
#[derive(Default)]
pub struct Found(Mutex<Option<(Update, Option<Arc<Vec<u8>>>)>>);

#[derive(Serialize)]
pub struct Available {
    version: String,
    current: String,
    notes: Vec<Notes>,
}

/// What one release says about itself, as Markdown.
#[derive(Debug, PartialEq, Serialize)]
pub struct Notes {
    version: String,
    text: String,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    done: u64,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// The newer release, if there is one.
#[tauri::command]
pub async fn check_update(app: AppHandle, found: State<'_, Found>) -> Result<Option<Available>, String> {
    let updater = app.updater_builder().timeout(Duration::from_secs(20)).build().map_err(describe)?;
    let Some(update) = updater.check().await.map_err(describe)? else {
        return Ok(None);
    };
    let (version, current) = (update.version.clone(), update.current_version.clone());
    let mut notes = {
        let (from, to) = (current.clone(), version.clone());
        tauri::async_runtime::spawn_blocking(move || release_notes(&from, &to)).await.unwrap_or_default()
    };
    if notes.is_empty() {
        // GitHub didn't answer: use what came with the update.
        let text = body_notes(update.body.as_deref().unwrap_or(""));
        if !text.is_empty() {
            notes.push(Notes { version: version.clone(), text });
        }
    }
    let mut slot = found.0.lock().unwrap();
    // Asked again: keep what's already downloaded.
    if !matches!(&*slot, Some((known, _)) if known.version == version) {
        *slot = Some((update, None));
    }
    Ok(Some(Available { version, current, notes }))
}

/// Download the update that was found, and check its signature.
#[tauri::command]
pub async fn download_update(found: State<'_, Found>, progress: Channel<Progress>) -> Result<(), String> {
    let (update, ready) = found.0.lock().unwrap().clone().ok_or("There's no update to download.")?;
    if ready.is_some() {
        return Ok(());
    }
    let mut done = 0;
    let bytes = update
        .download(
            |chunk, total| {
                done += chunk as u64;
                let _ = progress.send(Progress { done, total });
            },
            || {},
        )
        .await
        .map_err(describe)?;
    *found.0.lock().unwrap() = Some((update, Some(Arc::new(bytes))));
    Ok(())
}

/// Install what was downloaded and start the new version. On Windows this
/// ends the app at once; the installer starts it again.
#[tauri::command]
pub async fn install_update(app: AppHandle, found: State<'_, Found>) -> Result<(), String> {
    let Some((update, Some(bytes))) = found.0.lock().unwrap().clone() else {
        return Err("The update hasn't been downloaded.".into());
    };
    tauri::async_runtime::spawn_blocking(move || update.install(bytes.as_slice()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(describe)?;
    app.restart()
}

/// The notes of every release after `current`, up to `latest`, newest first.
/// Read from GitHub, where they're written (and corrected) by hand.
fn release_notes(current: &str, latest: &str) -> Vec<Notes> {
    let repository = env!("CARGO_PKG_REPOSITORY").trim_start_matches("https://github.com/");
    let url = format!("https://api.github.com/repos/{repository}/releases?per_page=30");
    let releases = fetch::agent(Duration::from_secs(10))
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .ok()
        .and_then(|mut r| r.body_mut().with_config().limit(5 * 1024 * 1024).read_to_string().ok())
        .and_then(|json| serde_json::from_str::<Vec<Release>>(&json).ok())
        .unwrap_or_default();
    pick_notes(releases, current, latest)
}

fn pick_notes(releases: Vec<Release>, current: &str, latest: &str) -> Vec<Notes> {
    let version = |tag: &str| Version::parse(tag.trim_start_matches('v')).ok();
    let (Some(current), Some(latest)) = (version(current), version(latest)) else {
        return Vec::new();
    };
    let mut notes: Vec<(Version, String)> = releases
        .into_iter()
        .filter(|r| !r.draft && !r.prerelease)
        .filter_map(|r| Some((version(&r.tag_name)?, body_notes(r.body.as_deref().unwrap_or("")))))
        .filter(|(v, text)| *v > current && *v <= latest && !text.is_empty())
        .collect();
    notes.sort_by(|a, b| b.0.cmp(&a.0));
    notes.into_iter().map(|(v, text)| Notes { version: v.to_string(), text }).collect()
}

/// A release's text without the download table and first launch help, which
/// are for people who don't have the app yet.
fn body_notes(body: &str) -> String {
    let mut skipping = false;
    let mut kept = Vec::new();
    for line in body.lines() {
        if let Some(heading) = line.strip_prefix("## ") {
            skipping = ["downloads", "first launch"].contains(&heading.trim().to_lowercase().as_str());
        }
        if !skipping {
            kept.push(line);
        }
    }
    kept.join("\n").trim().to_string()
}

/// Turn an updater error into a sentence for the user.
fn describe(e: tauri_plugin_updater::Error) -> String {
    use tauri_plugin_updater::Error;
    match e {
        Error::ReleaseNotFound => "Couldn't read the latest release from GitHub.".into(),
        Error::Reqwest(_) | Error::Network(_) => "Couldn't reach GitHub. Check your internet connection.".into(),
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) => {
            "The download is damaged or isn't signed by MDthing's author, so it wasn't installed.".into()
        }
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes() {
        let release = |tag: &str, body: &str, draft| Release {
            tag_name: tag.into(), body: Some(body.into()), draft, prerelease: false,
        };
        let releases = vec![
            release("v0.9.0", "## Added\r\n- Later", false),
            release("v0.6.0", "## Added\r\n- Links\r\n\r\n## Downloads\r\n\r\n| a |\r\n\r\n## First launch\r\n\r\nx\r\n## Fixed\r\n- Y", false),
            release("v0.10.0", "## Added\n- Ten", false),
            release("v0.8.0", "## Added\n- Hidden", true),
            release("v0.7.0", "## Downloads\n| a |", false),
            release("nightly", "text", false),
            release("v0.5.0", "- Old", false),
        ];
        let picked = pick_notes(releases, "0.5.0", "0.10.0");
        let versions: Vec<_> = picked.iter().map(|n| n.version.as_str()).collect();
        assert_eq!(versions, ["0.10.0", "0.9.0", "0.6.0"]);
        assert_eq!(picked[2].text, "## Added\n- Links\n\n## Fixed\n- Y");
    }
}
