mod fetch;
mod links;
mod menu;
#[cfg(windows)]
mod pdf;
#[cfg(windows)]
mod titlebar;
mod update;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[allow(unused_imports)]
use tauri::{Emitter, Manager};

/// Files the OS asked us to open (launch arguments, a second launch, or macOS
/// "Open With"), waiting for the page to take them.
struct PendingFiles(Mutex<Vec<String>>);

/// Queue files for the page. It takes them on load, or on this nudge.
fn open_in_page(app: &tauri::AppHandle, files: Vec<String>) {
    if !files.is_empty() {
        app.state::<PendingFiles>().0.lock().unwrap().extend(files);
        let _ = app.emit("file-pending", ());
    }
}

/// The existing files among launch arguments, relative to `cwd`.
fn files_in(args: impl Iterator<Item = PathBuf>, cwd: &Path) -> Vec<String> {
    args.skip(1)
        .filter(|p| !p.to_string_lossy().starts_with('-'))
        .map(|p| cwd.join(p))
        .filter(|p| p.is_file())
        .map(absolute)
        .collect()
}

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
fn take_pending_files(state: tauri::State<PendingFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

// Async, on a worker thread, so a slow server doesn't freeze the window.
#[tauri::command]
async fn fetch_url(url: String) -> Result<fetch::Fetched, String> {
    tauri::async_runtime::spawn_blocking(move || fetch::fetch(&url))
        .await
        .map_err(|e| e.to_string())?
}

/// A link to a file was followed in `document`: open it, unless it's for a tab.
#[tauri::command]
async fn follow_file(document: Option<String>, link: String) -> Result<links::Followed, String> {
    tauri::async_runtime::spawn_blocking(move || links::follow_file(document, link))
        .await
        .map_err(|e| e.to_string())?
}

/// A web, mail or phone link was followed.
#[tauri::command]
async fn follow_address(address: String) -> Result<(), String> {
    links::follow_address(address)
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
    let cwd = std::env::current_dir().unwrap_or_default();
    let initial = files_in(std::env::args_os().map(PathBuf::from), &cwd);

    tauri::Builder::default()
        // First, so a second launch stops before doing anything else: it
        // hands its files to this instance, which comes to the front.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            open_in_page(app, files_in(args.into_iter().map(PathBuf::from), Path::new(&cwd)));
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.unminimize();
                let _ = main.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        // The page handles link clicks itself (links.rs), not the plugin.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Found::default())
        .manage(PendingFiles(Mutex::new(initial)))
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
            take_pending_files,
            show_about,
            fetch_url,
            follow_file,
            follow_address,
            set_recent_menu,
            export_pdf,
            update::check_update,
            update::download_update,
            update::install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while running MDthing")
        .run(|_app, _event| {
            // macOS delivers "Open With" / double-clicked files as an event.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = _event {
                let files = urls.into_iter().filter_map(|u| u.to_file_path().ok()).map(absolute);
                open_in_page(_app, files.collect());
            }
        });
}
