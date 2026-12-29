import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import darkTheme from "@milkdown/crepe/theme/frame-dark.css?inline";
import "./styles.css";
import type { Doc } from "./document";
import * as host from "./host";
import { setupMenubar } from "./menubar";
import { setupLinks } from "./links";
import { Outline } from "./outline";
import * as recent from "./recent";
import { setupUpdates } from "./update";
import { askForUrl } from "./urlDialog";
import { Workspace } from "./workspace";

// Dark theme: Crepe's dark palette, applied only when the OS asks for it,
// and never in print, so exported PDFs are always light.
const darkStyle = document.createElement("style");
darkStyle.textContent = `@media screen and (prefers-color-scheme: dark) { ${darkTheme} }`;
document.head.appendChild(darkStyle);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pathEl = $("path");
const statsEl = $("stats");
const modeBtn = $<HTMLButtonElement>("modeBtn");
const splitBtn = $<HTMLButtonElement>("splitBtn");
const outlineBtn = $<HTMLButtonElement>("outlineBtn");

let flashTimer = 0;

const outline = new Outline($("outline"), $("main"));
const ws = new Workspace({
  main: $("main"),
  tabs: $("tabs"),
  onUpdate: showActive,
  onCloseTab: closeTab,
});

/** Show the active document in the window title, status bar and buttons. */
function showActive(doc: Doc) {
  host.setTitle(`${doc.dirty ? "● " : ""}${doc.name()} — MDthing`);
  if (!flashTimer) showPath(doc);
  const md = doc.markdown();
  const words = md.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  statsEl.textContent = `${words.toLocaleString()} words · ${md.length.toLocaleString()} chars`;
  modeBtn.textContent = doc.mode === "source" ? "Rich text" : "Source";
  modeBtn.classList.toggle("active", doc.mode === "source");
  splitBtn.classList.toggle("active", ws.isSplit);
  splitBtn.setAttribute("aria-pressed", String(ws.isSplit));
  outlineBtn.classList.toggle("active", outline.shown);
  outlineBtn.setAttribute("aria-pressed", String(outline.shown));
  outline.update(doc);
}

function showPath(doc: Doc) {
  pathEl.textContent = doc.entry ?? "Not saved yet";
  pathEl.title = doc.url ? "Opened from the web. Save to keep a copy on this computer." : "";
}

/** Show a short message in the status bar. */
function flash(message: string) {
  pathEl.textContent = message;
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flashTimer = 0;
    showPath(ws.active);
  }, 6000);
}

// ---------- opening ----------

/** Put a document in a tab: the current one if it's new and untouched. */
async function place(text: string, path: string | null, url: string | null) {
  const doc = ws.active.isBlank() ? ws.active : await ws.add();
  await doc.load(text, path, url);
  recentlyOpened((path ?? url)!);
  ws.activate(doc);
}

/** Switch to the tab that has this file or address open, if there is one. */
function switchTo(entry: string): boolean {
  // (In a browser, "paths" are only file names, which don't identify a file.)
  const doc = host.isNative || recent.isUrl(entry) ? ws.find(entry) : undefined;
  if (!doc) return false;
  recentlyOpened(entry);
  ws.activate(doc);
  return true;
}

async function openEntry(entry: string, read = () => host.readFile(entry)) {
  if (switchTo(entry)) return;
  try {
    if (recent.isUrl(entry)) {
      const doc = await host.fetchUrl(entry);
      if (!switchTo(doc.url)) await place(doc.text, null, doc.url);
    } else {
      await place(await read(), entry, null);
    }
  } catch (e) {
    const { name } = recent.describe(entry);
    // A file that's gone (OS error 2 or 3: file or folder not found) leaves the list.
    if (recent.getRecent().includes(entry) && /os error [23]\b/i.test(String(e))) {
      recent.removeRecent(entry);
      await host.alert(
        `"${name}" can't be found. It may have been moved, renamed or deleted, so it was removed from Open Recent.\n\n${entry}`,
      );
    } else {
      await host.alert(`Couldn't open "${name}".\n\n${e}`);
    }
  }
}

// One at a time, in order: several files can arrive at once.
let opening: Promise<unknown> = Promise.resolve();
function openInTurn(entry: string, read?: () => Promise<string>) {
  return (opening = opening.then(() => openEntry(entry, read)));
}

async function pickDocuments() {
  for (const file of await host.pickFiles()) await openInTurn(file.path, file.read);
}

const openUrl = () =>
  askForUrl(async (url, signal) => {
    if (switchTo(url)) return;
    const doc = await host.fetchUrl(url);
    if (signal.aborted || switchTo(doc.url)) return;
    await place(doc.text, null, doc.url);
  });

// Links in documents: Ctrl+click, or a click on the address in the popup.
setupLinks({
  main: $("main"),
  docOf: (el) => ws.docs.find((d) => d.el.contains(el)),
  /** Open a Markdown file or address in a tab; false if that didn't work. */
  open: async (entry) => {
    await openInTurn(entry);
    return !!ws.active.entry && ws.active === ws.find(entry);
  },
  active: () => ws.active,
  goToHeading: (index) => outline.goTo(index),
  flash,
  hint: (text) => {
    if (flashTimer) return;
    if (text) pathEl.textContent = text;
    else showPath(ws.active);
  },
});

/** Add a document to Open Recent. */
function recentlyOpened(entry: string) {
  if (host.isNative || recent.isUrl(entry)) recent.addRecent(entry);
}

// ---------- saving and closing ----------

async function save(as = false): Promise<boolean> {
  const doc = ws.active;
  try {
    let path = doc.path;
    if (as || !path) {
      // A downloaded document is saved as a new local file.
      path = await host.pickSavePath(doc.path ?? (doc.url ? doc.name() : `${doc.name()}.md`));
      if (!path) return false;
      const other = ws.find(path);
      if (host.isNative && other && other !== doc) {
        await host.alert(`"${other.name()}" is open in another tab. Close that tab first, or choose another name.`);
        return false;
      }
    }
    const md = doc.markdown();
    await host.writeFile(path, md);
    recentlyOpened(path);
    doc.saved(md, path);
    return true;
  } catch (e) {
    await host.alert(`Couldn't save the file.\n\n${e}`);
    return false;
  }
}

async function closeTab(doc: Doc) {
  if (doc.checkDirty()) {
    ws.activate(doc); // show what's being asked about
    const discard = await host.confirm(`"${doc.name()}" has unsaved changes. Discard them?`, "Unsaved changes");
    if (!discard) return;
  }
  await ws.close(doc);
}

/** Closing the window: ask once about everything that isn't saved. */
async function canExit(): Promise<boolean> {
  const unsaved = ws.docs.filter((d) => d.checkDirty());
  if (!unsaved.length) return true;
  if (unsaved.length === 1) ws.activate(unsaved[0]);
  return host.confirm(
    unsaved.length === 1
      ? `"${unsaved[0].name()}" has unsaved changes. Discard them?`
      : `${unsaved.length} documents have unsaved changes. Discard them all?\n\n${unsaved.map((d) => d.name()).join("\n")}`,
    "Unsaved changes",
  );
}

// After an update the app opens the same files again.
const REOPEN_KEY = "mdthing.reopen";
const updates = setupUpdates({
  canExit,
  restarting(yes) {
    if (!yes) return localStorage.removeItem(REOPEN_KEY);
    const others = ws.docs.filter((d) => d !== ws.active);
    const entries = [...others, ws.active].map((d) => d.entry).filter(Boolean);
    localStorage.setItem(REOPEN_KEY, JSON.stringify(entries));
  },
});

function reopen() {
  const entries: string[] = JSON.parse(localStorage.getItem(REOPEN_KEY) ?? "[]");
  localStorage.removeItem(REOPEN_KEY);
  for (const entry of entries) openInTurn(entry);
}

/** File > Export as PDF: the document as it looks, without the app around it. */
async function exportPdf() {
  const doc = ws.active;
  if (doc.mode === "source") await doc.toggleSource();
  const base = doc.name().replace(/\.(md|markdown|mdown|mkd|mdx|txt)$/i, "") || "Untitled";
  let path: string | null = null;
  if (host.exportsPdfDirectly) {
    // Next to the document, with the same name, unless it hasn't been saved.
    const suggested = doc.path ? doc.path.replace(/\.[^.\\/]*$/, "") + ".pdf" : base + ".pdf";
    path = await host.pickPdfPath(suggested);
    if (!path) return;
  }
  ws.activate(doc); // only the active document prints
  const title = document.title;
  document.title = base; // the PDF's title, and the print dialog's file name
  (document.activeElement as HTMLElement | null)?.blur();
  const busy = Object.assign(document.createElement("div"), { id: "busy", textContent: "Preparing PDF…" });
  document.body.append(busy);
  try {
    await doc.drawAllBlocks();
    await host.exportPdf(path);
    if (path) flash(`Exported ${path}`);
  } catch (e) {
    await host.alert(`Couldn't export the PDF.\n\n${e}`);
  } finally {
    busy.remove();
    document.title = title;
  }
}

async function toggleSource() {
  const doc = ws.active;
  await doc.toggleSource();
  if (doc === ws.active) doc.focus();
}

// ---------- commands ----------

const commands: Record<string, () => unknown> = {
  new: async () => (await ws.add()).focus(),
  open: pickDocuments,
  openUrl,
  save: () => save(false),
  saveAs: () => save(true),
  exportPdf,
  closeTab: () => closeTab(ws.active),
  toggleSource,
  toggleSplit: () => ws.toggleSplit(),
  toggleOutline: () => {
    outline.toggle();
    showActive(ws.active);
  },
  nextTab: () => ws.step(1),
  prevTab: () => ws.step(-1),
  checkUpdates: updates.check,
  about: host.showAbout,
  exit: host.closeWindow,
  clearRecent: recent.clearRecent,
};

// On macOS a shortcut can arrive twice, from the native menu's accelerator
// and from the page's own key handler; the second one is dropped.
type Source = "page" | "native";
let lastRun = { cmd: "", from: "page" as Source, at: 0 };
function run(cmd: string, from: Source = "page") {
  // While a dialog is up, menus and shortcuts wait.
  if (document.querySelector("dialog[open], #busy")) return;
  const now = performance.now();
  if (cmd === lastRun.cmd && from !== lastRun.from && now - lastRun.at < 400) return;
  lastRun = { cmd, from, at: now };
  if (cmd.startsWith("recent:")) {
    const entry = recent.getRecent()[Number(cmd.slice(7))];
    if (entry) openInTurn(entry);
    return;
  }
  commands[cmd]?.();
}

// ---------- File > Open Recent ----------

const recentList = $("recentList");

function renderRecentMenu() {
  const list = recent.getRecent();
  // macOS: the system menu bar.
  const labels = recent.labels(list.map(recent.describe));
  host.setRecentMenu(list.map((_, i) => ({ id: `recent:${i}`, label: labels[i] }))).catch(() => {});
  // Windows and Linux: the page's own menu bar.
  recentList.replaceChildren();
  const button = (cmd: string, key: string) => {
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    b.tabIndex = -1;
    b.dataset.cmd = cmd;
    b.dataset.key = key;
    recentList.append(b);
    return b;
  };
  if (!list.length) {
    const none = button("", "");
    none.disabled = true;
    none.textContent = "No recent files";
    return;
  }
  list.forEach((entry, i) => {
    const { name, where } = recent.describe(entry);
    const b = button(`recent:${i}`, String(i + 1));
    b.title = entry;
    const label = document.createElement("span");
    label.className = "recent-name";
    const num = document.createElement("u");
    num.textContent = String(i + 1);
    label.append(num, " ", name);
    const place = document.createElement("span");
    place.className = "recent-where";
    place.textContent = where;
    b.append(label, place);
  });
  recentList.append(Object.assign(document.createElement("hr"), { role: "separator" }));
  const clear = button("clearRecent", "c");
  clear.innerHTML = "<span><u>C</u>lear Recently Opened</span>";
}

recent.onRecentChanged(renderRecentMenu);
renderRecentMenu();

for (const id of ["modeBtn", "splitBtn", "outlineBtn", "newTabBtn"]) {
  const button = $(id);
  // Keep focus in the document, so the buttons act on it.
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", () => run(button.dataset.cmd!));
}

const menubar = $("menubar");
if (host.usesNativeMenu) menubar.remove(); // macOS: the system menu bar
else setupMenubar(menubar, run, host.isMac);
host.onMenuCommand((cmd) => run(cmd, "native"));

window.addEventListener(
  "keydown",
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const cmd =
      key === "s" ? (e.shiftKey ? "saveAs" : "save")
      : key === "o" ? (e.shiftKey ? "openUrl" : "open")
      : key === "n" && !e.shiftKey ? "new"
      : key === "w" && !e.shiftKey ? "closeTab"
      : key === "e" && e.shiftKey ? "exportPdf"
      : key === "l" && e.shiftKey ? "toggleOutline"
      : key === "tab" && e.ctrlKey ? (e.shiftKey ? "prevTab" : "nextTab")
      : key === "/" ? "toggleSource"
      // By position too: many layouts have no plain backslash key.
      : key === "\\" || e.code === "Backslash" ? "toggleSplit"
      : null;
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    // Holding a shortcut down only repeats switching tabs.
    if (!e.repeat || key === "tab") run(cmd);
  },
  true,
);

// ---------- startup ----------

async function start() {
  await ws.add();
  host.onCloseRequested(canExit);
  const openPending = async () => {
    for (const path of await host.takePendingFiles()) openInTurn(path);
  };
  await host.onFilesOpened(openPending, (paths) => paths.forEach((p) => openInTurn(p)));
  reopen();
  await openPending();
  await opening;
  ws.active.focus();
}

start();
