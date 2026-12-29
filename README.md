# MDthing

A lightweight, cross-platform Markdown editor that edits `.md` files like a rich-text document.

MDthing is built on [Tauri 2](https://tauri.app), which uses the operating system's own web view instead of bundling a browser, so the Windows installer is about 3.5 MB. The editor is [Milkdown Crepe](https://milkdown.dev), which reads and writes plain Markdown. The file on disk stays the source of truth.

## Features

- **WYSIWYG editing** with a formatting toolbar, a slash menu (`/`), tables, task lists, code blocks with syntax highlighting, math (LaTeX) and images. Markdown shortcuts work as you type (`# `, `**bold**`, `- `, `> `…).
- **Tabs:** every file opens in the same window, in its own tab, including files you double-click while MDthing is running. A dot marks unsaved changes; opening a file that's already open switches to its tab.
- **Split view** (`Ctrl+\`) shows two documents side by side. Click a side, then a tab, to choose what it shows; drag the divider to resize.
- **Outline** (`Ctrl+Shift+L`): the document's headings as a tree on the left. Click one to go to it; the section you're reading is highlighted, and sections can be folded. In split view it follows the side you're working in.
- **Source view** (`Ctrl+/`) to edit the raw Markdown. Switching back and forth leaves untouched Markdown exactly as it was.
- **Links** open with `Ctrl+click`, or with a click on the address in the popup over the link. Web and mail links go to your browser and mail app, Markdown files open in a tab, `#section` links scroll there, and other documents and images open in their usual app. Programs and unknown file types are only shown in their folder, and links to other computers aren't followed, so a document from the web can't do harm.
- **HTML in Markdown renders** like it does on GitHub: centered logos and badges, `<img width>`, `<picture>`, `<details>`, and inline tags such as `<kbd>`, `<sub>`, `<sup>` and `<b>`. It's sanitized, so documents from the web can't run scripts. Double-click any HTML to edit its source; it's saved exactly as written.
- **Opens `.md` files** from the file manager (double-click or "Open with"), by drag and drop onto the window, or with `Ctrl+O`.
- **Open URL** (`Ctrl+Shift+O`) for Markdown hosted online. Links to a file's page on GitHub, GitLab, Bitbucket or Gist open the raw file automatically, and relative images load from the same site. **Save** keeps a local copy.
- **Open Recent** lists the last five documents you opened or saved, files and web addresses alike, so you can get back to them in one click.
- **Export as PDF** (`Ctrl+Shift+E`) saves the document as it looks in the editor: headings, lists, tables, highlighted code, math, images and HTML, without the toolbars, always on a white page. Long code lines wrap instead of being cut off. On Windows it writes the PDF directly (A4, or US Letter where that's the norm); on macOS and Linux it opens the print dialog, where you choose Save as PDF.
- **Images** with relative paths display from the document's folder (or website).
- **Menus:** File (New, Open, Open URL, Open Recent, Save, Save As, Export as PDF, Close Tab, Exit), View (Outline, Split View, Markdown Source, Next and Previous Tab) and Help (Check for Updates, About MDthing). On Windows and Linux the menu bar is drawn in the app's own colors and works like a native one (`Alt+F`, `Alt+V`, `Alt+H`, arrow keys, `Esc`); on macOS it's the system menu bar.
- **One seamless top bar:** the title row and formatting toolbar share one surface, and on Windows 11 the window's title bar is colored to match, in light and dark mode.
- **Updates itself:** once a day MDthing asks GitHub whether there's a new version, shows its release notes, and downloads and installs it if you say so. Then it opens again with the same files. You can skip a version, turn the daily check off in that window, or look yourself with **Help → Check for Updates**. Nothing about you or your documents is sent.
- **Safe saving:** files are written to a temporary file and then swapped in, so a failed save can't damage the original. MDthing asks before discarding unsaved changes.
- **Light and dark** themes that follow the OS.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New | `Ctrl+N` |
| Open | `Ctrl+O` |
| Open URL | `Ctrl+Shift+O` |
| Save | `Ctrl+S` |
| Save As | `Ctrl+Shift+S` |
| Export as PDF | `Ctrl+Shift+E` |
| Close tab | `Ctrl+W` (or middle-click it) |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Outline | `Ctrl+Shift+L` |
| Split view | `Ctrl+\` |
| Follow a link | `Ctrl+click` |
| Toggle rich text / source | `Ctrl+/` |
| Open the File / View / Help menu | `Alt+F` / `Alt+V` / `Alt+H` (Windows, Linux) |
| Apply / cancel an HTML edit | `Ctrl+Enter` / `Esc` |

Use `Cmd` instead of `Ctrl` on macOS (except `Ctrl+Tab`).

## Install

Download the installer for your system from the [Releases page](https://github.com/enginarer/MDthing/releases), or build it as described below. From version 0.7.0 on, MDthing keeps itself up to date. On Windows the installer sets MDthing up for the current user, with no admin prompt, and registers it for `.md`, `.markdown`, `.mdown` and `.mkd` files.

To make MDthing the **default** app for Markdown files:

- **Windows:** right-click a `.md` file → Open with → Choose another app → MDthing → Always.
- **macOS:** Get Info on a `.md` file → Open with → MDthing → Change All.
- **Linux:** choose MDthing for Markdown in your desktop's Default Applications settings, or with `xdg-mime default`.

## Build from source

### Prerequisites

- [Node.js](https://nodejs.org) 20 or later
- [Rust](https://rustup.rs) (stable)
- Platform build tools, per the [Tauri prerequisites](https://tauri.app/start/prerequisites/):
  - **Windows:** Visual Studio C++ Build Tools and WebView2 (preinstalled on Windows 10 and 11)
  - **macOS:** Xcode Command Line Tools
  - **Linux:** `webkit2gtk-4.1` and its companions listed by Tauri

### Develop

```sh
npm install
npm run tauri dev      # the desktop app, reloading as you edit
npm run dev            # the editor alone in a browser at http://localhost:1420
```

On Windows PowerShell, use `npm.cmd` if scripts are blocked by the execution policy.

### Build installers

```sh
npm run tauri build
```

Installers are written to `src-tauri/target/release/bundle/`: `.msi` and `.exe` on Windows, `.dmg` and `.app` on macOS, `.deb`, `.rpm` and `.AppImage` on Linux.

### Releasing

Pushing a tag such as `v1.2.3` builds the installers for every system and attaches them to a draft release (see [`.github/workflows/release.yml`](.github/workflows/release.yml)). Before publishing it, write what's new above the "Downloads" heading: installed copies show that text when they offer the update. They find the update once the release is published.

Updates are signed. The public key is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`; the private key and its password are the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a backup of both: without them, installed copies can't be updated any more. A fork needs its own key (`npm run tauri signer generate -- -w mdthing.key`) and its own `endpoints` address.

## Security

- HTML inside Markdown is sanitized with [DOMPurify](https://github.com/cure53/DOMPurify), following GitHub's rules: scripts, event handlers, styles, forms and embedded frames are removed, and links inside HTML don't navigate the app window.
- Open URL downloads in the Rust backend over HTTPS (rustls), accepts only `http://` and `https://` addresses, refuses web pages that aren't Markdown, and stops at 10 MB or 30 seconds.
- Updates come from this repository's releases over HTTPS, and are only installed if they're signed with the author's key for the version they claim to be.
- Each window only gets the Tauri permissions it needs (see [`src-tauri/capabilities/`](src-tauri/capabilities)).

## Project layout

```
index.html              app shell: menu bar, tabs, status bar, Open URL dialog
about.html              the About window
src/main.ts             commands, menus and shortcuts
src/workspace.ts        tabs and split view
src/outline.ts          the outline pane
src/headings.ts         finds the headings in rich text and in source
src/document.ts         one open document: its editor, source view and saved state
src/host.ts             OS integration (files, dialogs, window, downloads), with browser fallbacks
src/menubar.ts          the in-window menu bar (Windows and Linux)
src/urlDialog.ts        the Open URL dialog and raw-link conversion
src/recent.ts           the Open Recent list
src/links.ts            following links
src/update.ts           the update check and its window
src/htmlView.ts         rendering, sanitizing and editing HTML inside Markdown
src/styles.css          app styling
src/appInfo.ts          author and repository link for the About window
src/about.ts            About window logic
src/about.css           About window styling
src-tauri/src/lib.rs    backend entry: file reading and writing, launch arguments, commands
src-tauri/src/menu.rs   the macOS menu bar and the About window
src-tauri/src/links.rs  where links lead, and what is safe to open
src-tauri/src/fetch.rs  downloads for Open URL
src-tauri/src/update.rs  finding, downloading and installing updates
src-tauri/src/pdf.rs    Export as PDF on Windows
src-tauri/src/titlebar.rs  Windows 11 title bar color
src-tauri/tauri.conf.json  app settings, window, file associations, installer
src-tauri/capabilities/    per-window permissions
assets/icon.svg         source for the app icon
LICENSE                 GNU General Public License v3
```

## License

Copyright © 2026 Engin Arer

MDthing is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License, version 3, as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
