//! Windows 11: paint the window's title bar in the toolbar color, so the
//! title bar, menu bar and formatting bar read as one surface. Older
//! Windows ignores the request and keeps its default title bar.

use tauri::{Runtime, Theme, WebviewWindow, WindowEvent};
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR};

/// Crepe "frame" theme surface colors, as 0x00BBGGRR.
const LIGHT: u32 = 0x00F7F7F7; // #f7f7f7
const DARK: u32 = 0x00121212; // #121212

fn apply<R: Runtime>(window: &WebviewWindow<R>, theme: Theme) {
    let Ok(hwnd) = window.hwnd() else { return };
    let color = if theme == Theme::Dark { DARK } else { LIGHT };
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_CAPTION_COLOR as _,
            &color as *const u32 as _,
            std::mem::size_of::<u32>() as u32,
        )
    };
    if hr != 0 {
        eprintln!("title bar color not applied (HRESULT {hr:#010x}); needs Windows 11");
    }
}

/// Color the title bar now and whenever the OS switches light/dark.
pub fn match_toolbar<R: Runtime>(window: &WebviewWindow<R>) {
    apply(window, window.theme().unwrap_or(Theme::Light));
    let w = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::ThemeChanged(theme) = event {
            apply(&w, *theme);
        }
    });
}
