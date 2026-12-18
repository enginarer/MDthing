//! File > Export as PDF on Windows: WebView2 prints the page (styled by the
//! page's print CSS) straight to a PDF file, without a print dialog.

use std::sync::mpsc;
use std::time::Duration;

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
use webview2_com::PrintToPdfCompletedHandler;
use windows::core::{Interface, HSTRING};

/// Paper sizes in inches.
const LETTER: (f64, f64) = (8.5, 11.0);
const A4: (f64, f64) = (8.27, 11.69);

pub async fn export(window: WebviewWindow, path: String, letter: bool) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let (width, height) = if letter { LETTER } else { A4 };

    let start_tx = tx.clone();
    window
        .with_webview(move |webview| {
            let started = unsafe { start(&webview, &path, width, height, tx) };
            if let Err(e) = started {
                let _ = start_tx.send(Err(e.message().to_string()));
            }
        })
        .map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(120))
            .unwrap_or_else(|_| Err("Creating the PDF took too long.".into()))
    })
    .await
    .map_err(|e| e.to_string())?
}

unsafe fn start(
    webview: &tauri::webview::PlatformWebview,
    path: &str,
    width: f64,
    height: f64,
    done: mpsc::Sender<Result<(), String>>,
) -> windows::core::Result<()> {
    let core = webview.controller().CoreWebView2()?;
    let core7: ICoreWebView2_7 = core.cast()?;
    let env6: ICoreWebView2Environment6 = webview.environment().cast()?;

    let settings = env6.CreatePrintSettings()?;
    settings.SetPageWidth(width)?;
    settings.SetPageHeight(height)?;
    // Margins come from the page's @page rule.
    settings.SetMarginTop(0.0)?;
    settings.SetMarginBottom(0.0)?;
    settings.SetMarginLeft(0.0)?;
    settings.SetMarginRight(0.0)?;
    settings.SetShouldPrintBackgrounds(true)?;
    settings.SetShouldPrintHeaderAndFooter(false)?;

    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
        let outcome = match result {
            Err(e) => Err(e.message().to_string()),
            Ok(()) if !ok => Err("The PDF couldn't be written. Is the file open in another program, or the folder read-only?".into()),
            Ok(()) => Ok(()),
        };
        let _ = done.send(outcome);
        Ok(())
    }));
    core7.PrintToPdf(&HSTRING::from(path), &settings, &handler)
}
