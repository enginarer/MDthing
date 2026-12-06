# MDthing

A lightweight, cross-platform Markdown editor that edits `.md` files like a rich-text document.

MDthing is built on [Tauri 2](https://tauri.app), which uses the operating system's own web view instead of bundling a browser, so the Windows installer is about 3.5 MB. The editor is [Milkdown Crepe](https://milkdown.dev), which reads and writes plain Markdown. The file on disk stays the source of truth.

## Features

- **WYSIWYG editing** with a formatting toolbar, a slash menu (`/`), tables, task lists, code blocks with syntax highlighting, math (LaTeX) and images. Markdown shortcuts work as you type (`# `, `**bold**`, `- `, `> `…).
- **Source view** (`Ctrl+/`) to edit the raw Markdown. Switching back and forth leaves untouched Markdown exactly as it was.
- **HTML in Markdown renders** like it does on GitHub: centered logos and badges, `<img width>`, `<picture>`, `<details>`, and inline tags such as `<kbd>`, `<sub>`, `<sup>` and `<b>`. It's sanitized, so documents from the web can't run scripts. Double-click any HTML to edit its source; it's saved exactly as written.
- **Opens `.md` files** from the file manager (double-click or "Open with"), by drag and drop onto the window, or with `Ctrl+O`.
- **Open URL** (`Ctrl+Shift+O`) for Markdown hosted online. Links to a file's page on GitHub, GitLab, Bitbucket or Gist open the raw file automatically, and relative images load from the same site. **Save** keeps a local copy.
- **Images** with relative paths display from the document's folder (or website).
- **Menus:** File (New, Open, Open URL, Save, Save As, Exit) and Help (About MDthing). On Windows and Linux the menu bar is drawn in the app's own colors and works like a native one (`Alt+F`, `Alt+H`, arrow keys, `Esc`); on macOS it's the system menu bar.
- **One seamless top bar:** the title row and formatting toolbar share one surface, and on Windows 11 the window's title bar is colored to match, in light and dark mode.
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
| Toggle rich text / source | `Ctrl+/` |
| Open the File / Help menu | `Alt+F` / `Alt+H` (Windows, Linux) |
| Apply / cancel an HTML edit | `Ctrl+Enter` / `Esc` |

Use `Cmd` instead of `Ctrl` on macOS.

## Install

Build the installer for your platform as described below (prebuilt installers will be published on the [Releases page](https://github.com/enginarer/MDthing/releases)). On Windows the installer sets MDthing up for the current user, with no admin prompt, and registers it for `.md`, `.markdown`, `.mdown` and `.mkd` files.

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

## Configuration

- **About window:** the author name and repository link shown in Help → About MDthing are in [`src/appInfo.ts`](src/appInfo.ts). The version comes from [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json). The About window may only open `https://github.com/` links; change that in [`src-tauri/capabilities/about.json`](src-tauri/capabilities/about.json) if the repository moves.
- **App icon:** edit [`assets/icon.svg`](assets/icon.svg), then regenerate the platform icons with `npx tauri icon assets/icon.svg -o src-tauri/icons`.
- **Toolbar colors:** the app chrome uses the palette of Crepe's "frame" theme ([`src/styles.css`](src/styles.css)). The Windows title bar color in [`src-tauri/src/titlebar.rs`](src-tauri/src/titlebar.rs) must match it.

## Security

- HTML inside Markdown is sanitized with [DOMPurify](https://github.com/cure53/DOMPurify), following GitHub's rules: scripts, event handlers, styles, forms and embedded frames are removed, and links inside HTML don't navigate the app window.
- Open URL downloads in the Rust backend over HTTPS (rustls), accepts only `http://` and `https://` addresses, refuses web pages that aren't Markdown, and stops at 10 MB or 30 seconds.
- Each window only gets the Tauri permissions it needs (see [`src-tauri/capabilities/`](src-tauri/capabilities)).

## Project layout

```
index.html              app shell: menu bar, title row, editor, status bar, Open URL dialog
about.html              the About window
src/main.ts             editor, document state and commands
src/host.ts             OS integration (files, dialogs, window, downloads), with browser fallbacks
src/menubar.ts          the in-window menu bar (Windows and Linux)
src/urlDialog.ts        the Open URL dialog and raw-link conversion
src/htmlView.ts         rendering, sanitizing and editing HTML inside Markdown
src/styles.css          app styling
src/appInfo.ts          author and repository link for the About window
src/about.ts            About window logic
src/about.css           About window styling
src-tauri/src/lib.rs    backend entry: file reading and writing, launch arguments, commands
src-tauri/src/menu.rs   the macOS menu bar and the About window
src-tauri/src/fetch.rs  downloads for Open URL
src-tauri/src/titlebar.rs  Windows 11 title bar color
src-tauri/tauri.conf.json  app settings, window, file associations, installer
src-tauri/capabilities/    per-window permissions
assets/icon.svg         source for the app icon
LICENSE                 GNU General Public License v3
```

## Author

Engin Arer

## License

Copyright © 2026 Engin Arer

MDthing is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License, version 3, as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
