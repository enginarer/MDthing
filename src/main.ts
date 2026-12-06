import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import darkTheme from "@milkdown/crepe/theme/frame-dark.css?inline";
import "./styles.css";
import * as host from "./host";
import { htmlTagPairs, htmlView } from "./htmlView";
import { setupMenubar } from "./menubar";
import { askForUrl } from "./urlDialog";

// Dark theme: Crepe's dark palette, applied only when the OS asks for it.
const darkStyle = document.createElement("style");
darkStyle.textContent = `@media (prefers-color-scheme: dark) { ${darkTheme} }`;
document.head.appendChild(darkStyle);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const editorEl = $("editor");
const sourceEl = $<HTMLTextAreaElement>("source");
const docNameEl = $("docname");
const pathEl = $("path");
const statsEl = $("stats");
const modeBtn = $<HTMLButtonElement>("modeBtn");

const state = {
  /** Where the document is saved on disk, if anywhere. */
  path: null as string | null,
  /** Where it was downloaded from (File > Open URL), until saved to disk. */
  url: null as string | null,
  /** Markdown as last loaded or saved, normalized by the editor. */
  baseline: "",
  dirty: false,
  mode: "rich" as "rich" | "source",
};

let crepe: Crepe | null = null;

// ---------- editor ----------

async function mountEditor(markdown: string) {
  if (crepe) await crepe.destroy();
  editorEl.innerHTML = "";
  crepe = new Crepe({
    root: editorEl,
    defaultValue: markdown,
    preserveSource: true,
    features: { [Crepe.Feature.TopBar]: true },
    featureConfigs: {
      [Crepe.Feature.ImageBlock]: { proxyDomURL: resolveImage },
      [Crepe.Feature.Placeholder]: { text: "Start writing…", mode: "doc" },
    },
  });
  crepe.editor.use(htmlView(resolveImage)).use(htmlTagPairs);
  crepe.on((api) => {
    api.markdownUpdated((_ctx, md) => onContentChanged(md));
  });
  await crepe.create();
}

/** The current Markdown, from whichever view is active. */
function currentMarkdown(): string {
  if (state.mode === "source") return sourceEl.value;
  return crepe ? crepe.getMarkdown() : "";
}

function onContentChanged(md: string) {
  setDirty(md !== state.baseline);
  updateStats(md);
}

/** Resolve a relative image path against the document's folder or URL. */
function resolveImage(url: string): string {
  if (state.url && url) {
    try {
      return new URL(url, state.url).href;
    } catch {
      return url;
    }
  }
  if (!state.path || !url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) return url;
  if (/^(\/|[a-z]:[\\/]|\\\\)/i.test(url)) return host.fileUrl(url);
  const dir = state.path.replace(/[\\/][^\\/]*$/, "");
  const sep = state.path.includes("\\") ? "\\" : "/";
  let rel = url;
  try {
    rel = decodeURI(url);
  } catch {
    /* keep as-is */
  }
  return host.fileUrl(dir + sep + rel.replace(/^\.[\\/]/, "").replace(/[\\/]/g, sep));
}

// ---------- document state ----------

async function loadDocument(markdown: string, path: string | null, url: string | null = null) {
  state.path = path;
  state.url = url;
  state.mode === "source" ? (sourceEl.value = markdown) : await mountEditor(markdown);
  // Normalize the baseline through the editor so an untouched doc isn't "dirty".
  state.baseline = currentMarkdown();
  setDirty(false);
  updateStats(state.baseline);
  updateTitle();
  if (state.mode === "rich") focusEditor();
  else sourceEl.focus();
}

function setDirty(dirty: boolean) {
  if (state.dirty === dirty) return;
  state.dirty = dirty;
  updateTitle();
}

function fileName() {
  if (state.path) return state.path.split(/[\\/]/).pop()!;
  if (state.url) {
    const last = new URL(state.url).pathname.split("/").filter(Boolean).pop() ?? "";
    let name = last;
    try {
      name = decodeURIComponent(last);
    } catch {
      /* keep as-is */
    }
    // Gist "raw" links and bare folders have no useful file name.
    return name && name !== "raw" ? name : "Untitled.md";
  }
  return "Untitled";
}

function updateTitle() {
  const name = fileName();
  docNameEl.textContent = (state.dirty ? "● " : "") + name;
  pathEl.textContent = state.path ?? state.url ?? "Not saved yet";
  pathEl.title = state.url && !state.path ? "Opened from the web. Save to keep a copy on this computer." : "";
  host.setTitle(`${state.dirty ? "● " : ""}${name} — MDthing`);
}

function updateStats(md: string) {
  const words = md.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  statsEl.textContent = `${words.toLocaleString()} words · ${md.length.toLocaleString()} chars`;
}

function focusEditor() {
  (editorEl.querySelector(".ProseMirror") as HTMLElement | null)?.focus();
}

/** Ask before discarding unsaved changes. Returns true if it's OK to continue. */
async function confirmDiscard(): Promise<boolean> {
  if (!state.dirty) return true;
  return host.confirm(
    `"${fileName()}" has unsaved changes. Discard them?`,
    "Unsaved changes",
  );
}

// ---------- commands ----------

async function newDocument() {
  if (!(await confirmDiscard())) return;
  await loadDocument("", null);
}

async function openDocument(path?: string) {
  if (!(await confirmDiscard())) return;
  try {
    const file = path ? { path, text: await host.readFile(path) } : await host.pickAndRead();
    if (file) await loadDocument(file.text, file.path);
  } catch (e) {
    await host.alert(`Couldn't open the file.\n\n${e}`);
  }
}

async function openUrl() {
  if (!(await confirmDiscard())) return;
  await askForUrl(async (url, signal) => {
    const doc = await host.fetchUrl(url);
    if (signal.aborted) return;
    await loadDocument(doc.text, null, doc.url);
  });
}

async function save(as = false): Promise<boolean> {
  const md = currentMarkdown();
  try {
    let path = state.path;
    if (as || !path) {
      // A downloaded document is saved as a new local file.
      path = await host.pickSavePath(state.path ?? (state.url ? fileName() : "Untitled.md"));
      if (!path) return false;
    }
    await host.writeFile(path, md);
    state.path = path;
    state.url = null;
    state.baseline = md;
    state.dirty = false;
    updateTitle();
    return true;
  } catch (e) {
    await host.alert(`Couldn't save the file.\n\n${e}`);
    return false;
  }
}

async function toggleSource() {
  const md = currentMarkdown();
  if (state.mode === "rich") {
    state.mode = "source";
    sourceEl.value = md;
    editorEl.hidden = true;
    sourceEl.hidden = false;
    document.body.classList.add("source-mode");
    modeBtn.textContent = "Rich text";
    modeBtn.classList.add("active");
    sourceEl.focus();
  } else {
    state.mode = "rich";
    sourceEl.hidden = true;
    editorEl.hidden = false;
    document.body.classList.remove("source-mode");
    modeBtn.textContent = "Source";
    modeBtn.classList.remove("active");
    await mountEditor(md);
    // Re-check dirtiness against the editor's normalized form.
    onContentChanged(crepe!.getMarkdown());
    focusEditor();
  }
}

const commands: Record<string, () => unknown> = {
  new: newDocument,
  open: () => openDocument(),
  openUrl,
  save: () => save(false),
  saveAs: () => save(true),
  toggleSource,
  about: host.showAbout,
  exit: host.closeWindow,
};

// On macOS a shortcut can arrive twice, from the native menu's accelerator
// and from the page's own key handler; run each command once per keypress.
let lastRun = { cmd: "", at: 0 };
function run(cmd: string) {
  // While a dialog is up, menus and shortcuts wait.
  if (document.querySelector("dialog[open]")) return;
  const now = performance.now();
  if (cmd === lastRun.cmd && now - lastRun.at < 400) return;
  lastRun = { cmd, at: now };
  commands[cmd]?.();
}

modeBtn.addEventListener("click", () => run("toggleSource"));

const menubar = $("menubar");
if (host.usesNativeMenu) menubar.remove(); // macOS: the system menu bar
else setupMenubar(menubar, run, host.isMac);
host.onMenuCommand(run);

window.addEventListener(
  "keydown",
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const cmd =
      key === "s" ? (e.shiftKey ? "saveAs" : "save")
      : key === "o" ? (e.shiftKey ? "openUrl" : "open")
      : key === "n" && !e.shiftKey ? "new"
      : key === "/" ? "toggleSource"
      : null;
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    run(cmd);
  },
  true,
);

sourceEl.addEventListener("input", () => onContentChanged(sourceEl.value));

// Tab inserts indentation in source view instead of leaving the textarea.
sourceEl.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  document.execCommand("insertText", false, "    ");
});

// ---------- startup ----------

async function start() {
  host.onCloseRequested(confirmDiscard);
  host.onFileOpened((path) => openDocument(path));
  const initial = await host.takePendingFile();
  if (initial) await openDocument(initial);
  else await loadDocument("", null);
}

start();
