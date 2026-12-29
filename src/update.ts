// Help > Check for Updates, and the quiet check once a day: tells about a new
// version with its release notes, then downloads and installs it.
import { Crepe } from "@milkdown/crepe";
import * as host from "./host";
import { htmlView } from "./htmlView";

const AUTO_KEY = "mdthing.autoUpdate";
const CHECKED_KEY = "mdthing.updateChecked";
const SKIP_KEY = "mdthing.skipVersion";
const DAY = 24 * 60 * 60 * 1000;

interface Options {
  /** Asks about unsaved changes; false to stay. */
  canExit: () => Promise<boolean>;
  /** The app is about to restart, or (false) didn't after all. */
  restarting: (yes: boolean) => void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function setupUpdates({ canExit, restarting }: Options) {
  const dialog = $<HTMLDialogElement>("updateDialog");
  const title = $("updateTitle");
  const text = $("updateText");
  const notes = $("updateNotes");
  const bar = $<HTMLProgressElement>("updateProgress");
  const error = $("updateError");
  const auto = $<HTMLInputElement>("updateAuto");
  const skip = $<HTMLButtonElement>("updateSkip");
  const later = $<HTMLButtonElement>("updateLater");
  const install = $<HTMLButtonElement>("updateInstall");

  let update: host.AvailableUpdate | null = null;
  let viewer: Crepe | null = null;
  let checking = false;
  /** Counts up when the dialog closes, so work in progress knows to stop. */
  let session = 0;
  let installing = false;

  function show(heading: string, message: string, offer = false) {
    title.textContent = heading;
    text.textContent = message;
    error.textContent = "";
    bar.hidden = true;
    notes.hidden = !offer || !update?.notes.length;
    skip.hidden = install.hidden = !offer;
    install.disabled = skip.disabled = false;
    later.disabled = false;
    later.textContent = offer ? "Later" : "Close";
    auto.checked = localStorage.getItem(AUTO_KEY) !== "off";
    if (!dialog.open) {
      dialog.showModal();
      // Not on a button: it may open while someone is typing.
      dialog.focus();
    }
  }

  async function showNotes(found: host.AvailableUpdate) {
    await viewer?.destroy();
    viewer = null;
    notes.replaceChildren();
    if (!found.notes.length) return;
    // With one release its version is in the title already.
    const markdown = found.notes
      .map((n) => (found.notes.length > 1 ? `# ${n.version}\n\n${n.text}` : n.text))
      .join("\n\n");
    const crepe = new Crepe({
      root: notes,
      defaultValue: markdown,
      features: {
        [Crepe.Feature.BlockEdit]: false,
        [Crepe.Feature.Toolbar]: false,
        [Crepe.Feature.LinkTooltip]: false,
        [Crepe.Feature.Placeholder]: false,
        [Crepe.Feature.Cursor]: false,
      },
    });
    crepe.editor.use(htmlView((url) => url));
    await crepe.create();
    crepe.setReadonly(true);
    viewer = crepe;
  }

  async function check(asked: boolean) {
    if (checking || dialog.open) return;
    checking = true;
    const mine = session;
    if (asked) show("Check for Updates", "Looking for a new version…");
    try {
      const found = await host.checkUpdate();
      localStorage.setItem(CHECKED_KEY, String(Date.now()));
      if (session !== mine) return;
      if (!found) {
        if (asked) show("You're up to date", `MDthing ${await host.appVersion()} is the latest version.`);
        return;
      }
      if (!asked) {
        if (localStorage.getItem(SKIP_KEY) === found.version) return;
        // Don't cover another dialog, or a document being exported.
        while (document.querySelector("dialog[open], #busy")) await new Promise((r) => setTimeout(r, 2000));
      }
      update = found;
      await showNotes(found);
      if (session !== mine) return;
      show(`MDthing ${found.version} is available`, `You have ${found.current}. MDthing will close, update and open again with your files.`, true);
      notes.scrollTop = 0;
    } catch (e) {
      // The daily check fails quietly: it's tried again later.
      if (asked && session === mine) show("Couldn't check for updates", String(e instanceof Error ? e.message : e));
    } finally {
      checking = false;
    }
  }

  async function runInstall() {
    const mine = session;
    if (!(await canExit()) || session !== mine) return;
    error.textContent = "";
    install.disabled = skip.disabled = true;
    bar.hidden = false;
    bar.removeAttribute("value");
    text.textContent = "Downloading…";
    try {
      await host.downloadUpdate((done, total) => {
        if (session !== mine || !total) return;
        bar.max = total;
        bar.value = done;
        text.textContent = `Downloading… ${(done / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`;
      });
      if (session !== mine) return; // cancelled; it's kept for next time
      text.textContent = "Installing…";
      later.disabled = installing = true;
      restarting(true);
      await host.installUpdate();
    } catch (e) {
      if (installing) restarting(false);
      installing = false;
      if (session !== mine) return;
      show(title.textContent!, "The update wasn't installed.", true);
      error.textContent = String(e instanceof Error ? e.message : e);
    }
  }

  later.addEventListener("click", () => dialog.close());
  skip.addEventListener("click", () => {
    if (update) localStorage.setItem(SKIP_KEY, update.version);
    dialog.close();
  });
  install.addEventListener("click", runInstall);
  auto.addEventListener("change", () => localStorage.setItem(AUTO_KEY, auto.checked ? "on" : "off"));
  dialog.addEventListener("cancel", (e) => {
    if (installing) e.preventDefault();
  });
  dialog.addEventListener("close", () => session++);
  notes.addEventListener("click", (e) => {
    const link = (e.target as Element).closest?.("a[href]");
    if (!link) return;
    e.preventDefault();
    host.followAddress(link.getAttribute("href")!).catch(() => {});
  }, true);

  // Shortly after starting, then hourly in case MDthing stays open for days.
  const daily = () => {
    if (localStorage.getItem(AUTO_KEY) === "off") return;
    if (Date.now() - Number(localStorage.getItem(CHECKED_KEY)) > DAY) check(false);
  };
  if (host.isNative && !import.meta.env.DEV) {
    setTimeout(daily, 5000);
    setInterval(daily, DAY / 24);
  }

  return { check: () => check(true) };
}
