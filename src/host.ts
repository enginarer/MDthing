// Everything that touches the OS goes through here. Inside Tauri it uses the
// native APIs; in a plain browser (handy for `npm run dev`) it falls back to
// file inputs and downloads so the editor can still be tried out.
import { getVersion } from "@tauri-apps/api/app";
import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as dialog from "@tauri-apps/plugin-dialog";

const native = isTauri();
/** Running as the desktop app (not in a plain browser). */
export const isNative = native;
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** macOS gets the system menu bar; elsewhere the page draws its own. */
export const usesNativeMenu = native && isMac;
const mdFilters = [
  { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd", "mdx"] },
  { name: "Text", extensions: ["txt"] },
  { name: "All files", extensions: ["*"] },
];
const isMarkdown = (p: string) => /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(p);

export function readFile(path: string): Promise<string> {
  if (!native) return Promise.reject(new Error("Not available in the browser"));
  return invoke<string>("read_text_file", { path });
}

export async function writeFile(path: string, contents: string): Promise<void> {
  if (native) return invoke("write_text_file", { path, contents });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contents], { type: "text/markdown" }));
  a.download = path;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Download a document. Resolves to its text and final address (after redirects). */
export async function fetchUrl(url: string): Promise<{ url: string; text: string }> {
  if (native) return invoke("fetch_url", { url });
  // Browser preview: only works for servers that allow cross-origin requests.
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The server answered with an error (HTTP ${res.status}).`);
  return { url: res.url || url, text: await res.text() };
}

/** Open a web, mail or phone link in its usual app. */
export async function followAddress(address: string): Promise<void> {
  if (native) return invoke("follow_address", { address });
  window.open(address, "_blank", "noopener");
}

/**
 * Follow a link to a file, relative to the document it's in. Markdown is left
 * for us to open ("edit"); the rest has been opened, or shown in its folder.
 */
export async function followFile(
  document: string | null,
  link: string,
): Promise<{ path: string; action: "edit" | "opened" | "shown" | "missing" }> {
  if (!native) throw new Error("Links to files only work in the app.");
  return invoke("follow_file", { document, link });
}

export interface PickedFile {
  path: string;
  read: () => Promise<string>;
}

/** Ask for one or more files to open. */
export async function pickFiles(): Promise<PickedFile[]> {
  if (native) {
    const paths = await dialog.open({ multiple: true, directory: false, filters: mdFilters });
    return (paths ?? []).map((path) => ({ path, read: () => readFile(path) }));
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".md,.markdown,.mdown,.mkd,.mdx,.txt";
    input.onchange = () =>
      resolve([...(input.files ?? [])].map((f) => ({ path: f.name, read: () => f.text() })));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickSavePath(suggested: string): Promise<string | null> {
  if (native) return dialog.save({ defaultPath: suggested, filters: mdFilters });
  const name = window.prompt("Save as", suggested.split(/[\\/]/).pop());
  return name || null;
}

export function fileUrl(absPath: string): string {
  return native ? convertFileSrc(absPath) : absPath;
}

export async function confirm(message: string, title: string): Promise<boolean> {
  if (native) return dialog.ask(message, { title, kind: "warning", okLabel: "Discard", cancelLabel: "Cancel" });
  return window.confirm(message);
}

export async function alert(message: string): Promise<void> {
  if (native) await dialog.message(message, { title: "MDthing", kind: "error" });
  else window.alert(message);
}

export function setTitle(title: string) {
  if (native) getCurrentWindow().setTitle(title);
  else document.title = title;
}

/** Files the OS asked us to open (double-clicked .md, "Open With"), if any. */
export async function takePendingFiles(): Promise<string[]> {
  return native ? invoke<string[]>("take_pending_files") : [];
}

/**
 * Files opened while running: `pending` when the OS has some for us to take
 * (another launch, or macOS "Open With"), `dropped` for drag and drop.
 */
export async function onFilesOpened(pending: () => void, dropped: (paths: string[]) => void) {
  if (!native) return;
  await listen("file-pending", pending);
  await getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type === "drop") dropped(e.payload.paths.filter(isMarkdown));
  });
}

export interface AvailableUpdate {
  version: string;
  current: string;
  /** What each release since then says, newest first, as Markdown. */
  notes: { version: string; text: string }[];
}

export const appVersion = () => (native ? getVersion() : Promise.resolve("dev"));

export async function checkUpdate(): Promise<AvailableUpdate | null> {
  if (!native) throw new Error("Updates only work in the app.");
  return invoke("check_update");
}

export async function downloadUpdate(onProgress: (done: number, total: number | null) => void): Promise<void> {
  const progress = new Channel<{ done: number; total: number | null }>((p) => onProgress(p.done, p.total));
  await invoke("download_update", { progress });
}

/** Install the downloaded update. The app restarts, so this doesn't return. */
export async function installUpdate(): Promise<void> {
  await invoke("install_update");
}

export async function showAbout(): Promise<void> {
  if (native) return invoke("show_about");
  window.open("/about.html", "about", "width=380,height=330");
}

/** Close the editor window; unsaved changes are asked about first. */
export async function closeWindow(): Promise<void> {
  if (native) await getCurrentWindow().close();
}

/** Commands chosen from the native menu bar (File > Open, etc.). */
export function onMenuCommand(handler: (cmd: string) => void) {
  if (!native) return;
  listen<string>("menu", (e) => handler(e.payload));
}

/** `canClose` resolves false to keep the window open. */
export function onCloseRequested(canClose: () => Promise<boolean>) {
  if (!native) return;
  getCurrentWindow().onCloseRequested(async (e) => {
    if (!(await canClose())) e.preventDefault();
  });
}

/** Windows writes PDFs itself; elsewhere the system print dialog saves them. */
export const exportsPdfDirectly = native && /Windows/i.test(navigator.userAgent);

export async function pickPdfPath(suggested: string): Promise<string | null> {
  return dialog.save({ defaultPath: suggested, filters: [{ name: "PDF document", extensions: ["pdf"] }] });
}

/** Where US Letter paper is the norm; everywhere else gets A4. */
const LETTER_REGIONS = ["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PR"];

/**
 * Print the page as a PDF. On Windows it's written straight to `path`;
 * elsewhere the print dialog opens, where "Save as PDF" makes the file.
 */
export async function exportPdf(path: string | null): Promise<void> {
  if (exportsPdfDirectly && path) {
    const region = (navigator.language.split("-")[1] ?? "").toUpperCase();
    return invoke("export_pdf", { path, letter: LETTER_REGIONS.includes(region) });
  }
  window.print();
}

/** macOS: fill File > Open Recent in the system menu bar. */
export async function setRecentMenu(items: { id: string; label: string }[]): Promise<void> {
  if (usesNativeMenu) await invoke("set_recent_menu", { items });
}
