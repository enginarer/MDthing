//! Following links in a document: web addresses go to the browser, and files
//! to their usual app. Documents can come from anywhere, so a link never
//! starts a program, nor contacts a file server the document isn't on.

use serde::Serialize;
use std::path::{Component, Path, PathBuf, Prefix};
use tauri::Url;

/// What a link to a file led to.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// Markdown: the page opens it in a tab.
    Edit,
    /// Opened in its usual app (or a folder in the file manager).
    Opened,
    /// Not known to be harmless: shown in its folder instead.
    Shown,
    Missing,
}

#[derive(Serialize)]
pub struct Followed {
    path: String,
    action: Action,
}

const MARKDOWN: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx"];

/// Types that open in a viewer or editor. Everything else (programs, scripts,
/// shortcuts, Office files with macros…) is only shown in its folder.
const DOCUMENTS: &[&str] = &[
    "pdf", "txt", "log", "csv", "tsv", "json", "xml", "yaml", "yml", "toml", "rtf", "epub",
    "html", "htm", "docx", "xlsx", "pptx", "odt", "ods", "odp",
    "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "tif", "tiff", "heic", "svg",
    "mp3", "wav", "ogg", "flac", "m4a", "mp4", "m4v", "mov", "webm", "mkv", "avi",
    "zip",
];

fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

fn has_type(path: &Path, types: &[&str]) -> bool {
    types.contains(&extension(path).as_str())
}

/// The path without `.` and `..`, so the same file always has the same name.
fn tidy(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                if matches!(out.components().next_back(), Some(Component::Normal(_))) {
                    out.pop();
                }
            }
            _ => out.push(part),
        }
    }
    out
}

/// The file server (or device) a Windows path is on; None for plain drives.
fn server(path: &Path) -> Option<String> {
    match path.components().next() {
        Some(Component::Prefix(p)) if !matches!(p.kind(), Prefix::Disk(_)) => {
            Some(p.as_os_str().to_string_lossy().to_lowercase())
        }
        _ => None,
    }
}

/// Where a link points, seen from the document it's in.
fn resolve(document: Option<&Path>, link: &str) -> Result<PathBuf, String> {
    let target = if link.to_ascii_lowercase().starts_with("file:") {
        Url::parse(link)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or("The link's address isn't valid.")?
    } else {
        PathBuf::from(link)
    };
    // (Joining an absolute path replaces the folder, as it should.)
    let path = match document.and_then(Path::parent) {
        Some(folder) => folder.join(target),
        None => target,
    };
    if !path.is_absolute() {
        return Err("Save this document first: the link is relative to its folder.".into());
    }
    let path = tidy(&path);
    // Merely looking at a file on another computer sends it a sign-in.
    if server(&path).is_some() && server(&path) != document.and_then(server) {
        return Err(format!(
            "For your safety, MDthing doesn't follow links to other computers.\n\n{}",
            path.display()
        ));
    }
    Ok(path)
}

/// The file a link means, and what should happen with it.
fn plan(document: Option<&Path>, link: &str) -> Result<(PathBuf, Action), String> {
    let mut path = resolve(document, link)?;
    if !path.exists() && path.extension().is_none() {
        // Wiki-style links leave out the extension.
        let page = path.with_extension("md");
        if page.is_file() {
            path = page;
        }
    }
    // Judge what a symbolic link leads to, not its name.
    let real = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
    let action = if !path.exists() {
        Action::Missing
    } else if path.is_dir() {
        // On macOS, apps are folders.
        if path.extension().is_some() && cfg!(target_os = "macos") { Action::Shown } else { Action::Opened }
    } else if has_type(&path, MARKDOWN) {
        Action::Edit
    } else if has_type(&path, DOCUMENTS) && has_type(&real, DOCUMENTS) {
        Action::Opened
    } else {
        Action::Shown
    };
    Ok((path, action))
}

pub fn follow_file(document: Option<String>, link: String) -> Result<Followed, String> {
    let (path, action) = plan(document.as_deref().map(Path::new), &link)?;
    match action {
        Action::Opened => tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())?,
        Action::Shown => tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())?,
        Action::Edit | Action::Missing => {}
    }
    Ok(Followed { path: path.to_string_lossy().into_owned(), action })
}

/// Only addresses for the browser, mail and phone apps: others can start
/// programs.
fn web_address(address: &str) -> Result<Url, String> {
    let url = Url::parse(address).map_err(|_| "The link's address isn't valid.".to_string())?;
    match url.scheme() {
        "http" | "https" | "mailto" | "tel" => Ok(url),
        other => Err(format!("MDthing doesn't open \"{other}:\" links.")),
    }
}

pub fn follow_address(address: String) -> Result<(), String> {
    tauri_plugin_opener::open_url(web_address(&address)?.as_str(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        for ok in ["https://example.com/a?b=c#d", "http://localhost:80", "mailto:a@example.com", "tel:123"] {
            assert!(web_address(ok).is_ok(), "{ok}");
        }
        for bad in ["javascript:alert(1)", "file:///C:/Windows/notepad.exe", "ms-settings:x", "example.com", "C:\\x.exe"] {
            assert!(web_address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn files() {
        let dir = std::env::temp_dir().join(format!("mdthing-links-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("docs/sub")).unwrap();
        for f in ["a.md", "docs/b.md", "docs/my file.PDF", "docs/run.exe", "docs/run.bat", "docs/x.lnk", "docs/none"] {
            std::fs::write(dir.join(f), "x").unwrap();
        }
        let doc = dir.join("docs/b.md");
        let go = |link: &str| plan(Some(&doc), link).map(|(p, a)| (p, a)).unwrap();
        assert_eq!(go("../a.md"), (dir.join("a.md"), Action::Edit));
        assert_eq!(go("./../docs/b.md"), (doc.clone(), Action::Edit));
        assert_eq!(go("../a"), (dir.join("a.md"), Action::Edit));
        assert_eq!(go("my file.PDF").1, Action::Opened);
        assert_eq!(go("sub").1, Action::Opened);
        for risky in ["run.exe", "run.bat", "x.lnk", "none"] {
            assert_eq!(go(risky).1, Action::Shown, "{risky}");
        }
        assert_eq!(go("gone.md").1, Action::Missing);
        assert_eq!(go(Url::from_file_path(dir.join("a.md")).unwrap().as_str()), (dir.join("a.md"), Action::Edit));
        assert!(plan(None, "a.md").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn other_computers() {
        let local = Path::new(r"C:\docs\a.md");
        for link in [r"\\evil\share\a.md", "//evil/share/a.md", "file://evil/share/a.md", r"\\?\UNC\evil\share\a", r"\\.\pipe\x"] {
            assert!(resolve(Some(local), link).is_err(), "{link}");
        }
        let shared = Path::new(r"\\work\team\docs\a.md");
        assert_eq!(resolve(Some(shared), "../b.md").unwrap(), Path::new(r"\\work\team\b.md"));
        assert!(resolve(Some(shared), r"\\evil\share\a.md").is_err());
        assert_eq!(resolve(Some(local), "/x/b.md").unwrap(), Path::new(r"C:\x\b.md"));
    }
}
