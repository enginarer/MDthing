//! File > Open URL: download a Markdown file over HTTP(S).
//!
//! Done here rather than in the page so any server works (the page's own
//! fetch would be limited to servers that allow cross-origin requests).

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use ureq::tls::TlsConfig;
use ureq::{Agent, Error, ResponseExt};

/// Refuse anything bigger: this is for documents, not downloads.
const MAX_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Serialize)]
pub struct Fetched {
    /// Where the file was found, after any redirects; relative image links
    /// in the document resolve against it.
    url: String,
    text: String,
}

pub fn fetch(url: &str) -> Result<Fetched, String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Only http:// and https:// addresses can be opened.".into());
    }

    let mut response = agent(Duration::from_secs(30))
        .get(url)
        .header("Accept", "text/markdown, text/plain;q=0.9, */*;q=0.5")
        .call()
        .map_err(describe)?;

    let final_url = response.get_uri().to_string();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if content_type.starts_with("text/html") || content_type.contains("xhtml") {
        return Err("That address returned a web page, not a Markdown file. \
                    If it's on a code hosting site, use the file's \"Raw\" link."
            .into());
    }

    let text = response
        .body_mut()
        .with_config()
        .limit(MAX_BYTES)
        .read_to_string()
        .map_err(describe)?;
    Ok(Fetched { url: final_url, text })
}

/// An HTTP client that gives up after `timeout`.
pub fn agent(timeout: Duration) -> Agent {
    // ring has no post-quantum key exchange (hence the deprecation), which is
    // fine for fetching public documents and keeps the build toolchain-free.
    #[allow(deprecated)]
    let tls = TlsConfig::builder()
        .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .build();
    Agent::config_builder()
        .timeout_global(Some(timeout))
        .user_agent(concat!("MDthing/", env!("CARGO_PKG_VERSION")))
        .tls_config(tls)
        .build()
        .into()
}

/// Turn a download error into a sentence for the user.
fn describe(e: Error) -> String {
    match e {
        Error::StatusCode(404) => "Nothing was found at that address (HTTP 404).".into(),
        Error::StatusCode(401 | 403) => {
            "The server refused access (it may need you to sign in).".into()
        }
        Error::StatusCode(code) => format!("The server answered with an error (HTTP {code})."),
        // DNS failures usually arrive as I/O errors ("No such host is known").
        Error::HostNotFound | Error::Io(_) => {
            "Couldn't reach that server. Check the address and your internet connection.".into()
        }
        Error::ConnectionFailed => "Couldn't connect to the server.".into(),
        Error::Timeout(_) => "The server took too long to respond.".into(),
        Error::BodyExceedsLimit(_) => "The file is too large to open (over 10 MB).".into(),
        Error::TooManyRedirects => "The address redirects too many times.".into(),
        other => format!("Couldn't download the file: {other}"),
    }
}
