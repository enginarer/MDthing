//! The macOS menu bar and the About window. (On Windows and Linux the menu
//! bar is drawn by the page itself, so it can match the editor's toolbar.)

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

#[cfg(target_os = "macos")]
pub use macos::{build, handle_event};

#[cfg(target_os = "macos")]
mod macos {
    use tauri::menu::{Menu, MenuEvent, MenuItemBuilder, SubmenuBuilder};
    use tauri::{AppHandle, Emitter, Manager, Runtime};

    /// Menu items the editor page handles; their ids are sent to it as-is.
    const PAGE_COMMANDS: &[&str] = &["new", "open", "openUrl", "save", "saveAs"];

    pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let item = |id: &str, text: &str, accel: &str| {
            MenuItemBuilder::new(text).id(id).accelerator(accel).build(app)
        };
        let about = MenuItemBuilder::new("About MDthing").id("about").build(app)?;
        let quit = item("exit", "Quit MDthing", "Cmd+Q")?;
        // The first menu is the app menu.
        let app_menu = SubmenuBuilder::new(app, "MDthing")
            .item(&about)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&quit)
            .build()?;
        let file = SubmenuBuilder::new(app, "File")
            .item(&item("new", "New", "Cmd+N")?)
            .item(&item("open", "Open…", "Cmd+O")?)
            .item(&item("openUrl", "Open URL…", "Cmd+Shift+O")?)
            .separator()
            .item(&item("save", "Save", "Cmd+S")?)
            .item(&item("saveAs", "Save As…", "Cmd+Shift+S")?)
            .build()?;
        // Without an Edit menu the clipboard shortcuts don't work on macOS.
        let edit = SubmenuBuilder::new(app, "Edit")
            .undo()
            .redo()
            .separator()
            .cut()
            .copy()
            .paste()
            .select_all()
            .build()?;
        let help_about = MenuItemBuilder::new("About MDthing").id("about").build(app)?;
        let help = SubmenuBuilder::new(app, "Help").item(&help_about).build()?;
        Menu::with_items(app, &[&app_menu, &file, &edit, &help])
    }

    pub fn handle_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
        let id = event.id().as_ref();
        match id {
            "about" => {
                let _ = super::show_about(app);
            }
            // Closing the window (rather than exiting) lets the page ask
            // about unsaved changes first.
            "exit" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.close();
                }
            }
            _ if PAGE_COMMANDS.contains(&id) => {
                let _ = app.emit_to("main", "menu", id);
            }
            _ => {}
        }
    }
}

/// Open the About window, or bring it forward if it's already open.
pub fn show_about<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if let Some(win) = app.get_webview_window("about") {
        let _ = win.unminimize();
        return win.set_focus();
    }
    let mut builder = WebviewWindowBuilder::new(app, "about", WebviewUrl::App("about.html".into()))
        .title("About MDthing")
        .inner_size(380.0, 330.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .center();
    if let Some(main) = app.get_webview_window("main") {
        // Owned by the editor window: stays above it and closes with it.
        builder = builder.parent(&main)?;
    }
    builder.build()?;
    Ok(())
}
