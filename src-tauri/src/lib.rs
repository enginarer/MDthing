mod fetch;
mod menu;
#[cfg(windows)]
mod pdf;
#[cfg(windows)]
mod titlebar;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[allow(unused_imports)]
use tauri::{Emitter, Manager};

/// A file the OS asked us to open (launch argument, or macOS "Open With"),
/// waiting for the page to take it.
struct PendingFile(Mutex<Option<String>>);

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    // Strip a UTF-8 BOM and tolerate stray invalid bytes rather than refusing.
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    Ok(String::from_utf8_lossy(bytes).into_owned())
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    // Write to a sibling temp file, then rename, so a failed save can't
    // truncate the original.
    let target = Path::new(&path);
    let tmp = target.with_extension(format!(
        "{}.mdthing-tmp",
        target.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    std::fs::write(&tmp, contents.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

#[tauri::command]
fn take_pending_file(state: tauri::State<PendingFile>) -> Option<String> {
    state.0.lock().unwrap().take()
}

// Async, on a worker thread, so a slow server doesn't freeze the window.
#[tauri::command]
async fn fetch_url(url: String) -> Result<fetch::Fetched, String> {
    tauri::async_runtime::spawn_blocking(move || fetch::fetch(&url))
        .await
        .map_err(|e| e.to_string())?
}

// Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn show_about(app: tauri::AppHandle) -> Result<(), String> {
    menu::show_about(&app).map_err(|e| e.to_string())
}

fn absolute(p: PathBuf) -> String {
    std::path::absolute(&p).unwrap_or(p).to_string_lossy().into_owned()
}

/// File > Export as PDF (Windows): write the page to `path` as a PDF, on
/// US Letter or A4 paper. Other systems use the print dialog instead.
#[tauri::command]
async fn export_pdf(window: tauri::WebviewWindow, path: String, letter: bool) -> Result<(), String> {
    #[cfg(windows)]
    return pdf::export(window, path, letter).await;
    #[cfg(not(windows))]
    {
        let _ = (window, path, letter);
        Err("Use the print dialog's Save as PDF.".into())
    }
}

/// File > Open Recent changed: rebuild it in the macOS menu bar. (Windows
/// and Linux draw the menu in the page.) Async, so menu changes aren't made
/// from inside a call the main thread is waiting on.
#[tauri::command]
async fn set_recent_menu(app: tauri::AppHandle, items: Vec<menu::RecentItem>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return menu::set_recent(&app, items).map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, items);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| !p.to_string_lossy().starts_with('-') && p.is_file())
        .map(absolute);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PendingFile(Mutex::new(initial)))
        .setup(|_app| {
            // macOS has a native, app-wide menu bar. Elsewhere the page
            // draws its own, to match the editor's toolbar.
            #[cfg(target_os = "macos")]
            {
                _app.set_menu(menu::build(_app.handle())?)?;
                _app.on_menu_event(menu::handle_event);
            }
            #[cfg(windows)]
            if let Some(main) = _app.get_webview_window("main") {
                titlebar::match_toolbar(&main);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            write_text_file,
            take_pending_file,
            show_about,
            fetch_url,
            set_recent_menu,
            export_pdf
        ])
        .build(tauri::generate_context!())
        .expect("error while running MDthing")
        .run(|_app, _event| {
            // macOS delivers "Open With" / double-clicked files as an event.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = _event {
                let path = urls
                    .into_iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .next()
                    .map(absolute);
                if let Some(path) = path {
                    // Queue it; the page picks it up on load or on this nudge.
                    *_app.state::<PendingFile>().0.lock().unwrap() = Some(path);
                    let _ = _app.emit("file-pending", ());
                }
            }
        });
}
