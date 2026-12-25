// The open documents: a tab for each, one or two of them on screen (split
// view), and one active, which the menus and shortcuts act on.
import { Doc } from "./document";
import { describe, labels, sameEntry } from "./recent";

const RATIO_KEY = "mdthing.splitRatio";

interface Options {
  main: HTMLElement;
  tabs: HTMLElement;
  /** The active document, or something about it, changed. */
  onUpdate: (active: Doc) => void;
  /** A tab's close button was used. */
  onCloseTab: (doc: Doc) => void;
}

export class Workspace {
  docs: Doc[] = [];
  /** The document on screen, or the left one in split view. */
  private left!: Doc;
  private right: Doc | null = null;
  active!: Doc;
  /** Most recently active first. */
  private history: Doc[] = [];
  private readonly tabEls = new Map<Doc, HTMLElement>();
  private readonly splitter = document.createElement("div");

  constructor(private readonly opts: Options) {
    this.setupSplitter();
    opts.main.append(this.splitter);
    // Tabs that don't fit scroll sideways with the wheel.
    opts.tabs.addEventListener(
      "wheel",
      (e) => {
        if (!e.deltaX) opts.tabs.scrollLeft += e.deltaY;
      },
      { passive: true },
    );
  }

  get isSplit() {
    return this.right !== null;
  }

  isVisible(doc: Doc) {
    return doc === this.left || doc === this.right;
  }

  /** The tab that already has this file or address open, if any. */
  find(entry: string): Doc | undefined {
    return this.docs.find((d) => d.entry !== null && sameEntry(d.entry, entry));
  }

  /** Add an empty document in a new tab, and show it. */
  async add(): Promise<Doc> {
    const used = new Set(this.docs.filter((d) => !d.entry).map((d) => d.untitled));
    let n = 1;
    while (used.has(n)) n++;
    const doc = new Doc(n, () => this.refresh());
    doc.el.hidden = true;
    // Working in a pane makes it the active one.
    const activate = () => {
      if (doc !== this.active && this.isVisible(doc)) this.activate(doc, false);
    };
    doc.el.addEventListener("pointerdown", activate, true);
    doc.el.addEventListener("focusin", activate);

    this.docs.splice(this.docs.indexOf(this.active) + 1, 0, doc);
    this.tabEls.set(doc, this.createTab(doc));
    this.opts.main.append(doc.el);
    if (!this.left) this.left = doc;
    this.activate(doc, false);
    await doc.load("");
    return doc;
  }

  /** Make a document active, showing it in the active pane if it's hidden. */
  activate(doc: Doc, focus = true) {
    if (!this.isVisible(doc)) {
      if (this.right && this.active === this.right) this.right = doc;
      else this.left = doc;
    }
    this.active = doc;
    this.history = [doc, ...this.history.filter((d) => d !== doc)];
    this.layout();
    this.tabEls.get(doc)!.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focus) doc.focus();
  }

  /** Close a tab. (Unsaved changes have been dealt with.) */
  async close(doc: Doc) {
    if (!this.docs.includes(doc)) return;
    const wasActive = doc === this.active;
    if (this.docs.length === 1) await this.add(); // there's always one open
    this.docs = this.docs.filter((d) => d !== doc);
    this.history = this.history.filter((d) => d !== doc);
    this.tabEls.get(doc)!.remove();
    this.tabEls.delete(doc);
    if (this.isVisible(doc)) {
      // Fill its pane with the last used hidden document, or end the split.
      const next = this.history.find((d) => !this.isVisible(d));
      if (next) {
        if (doc === this.left) this.left = next;
        else this.right = next;
        if (wasActive) this.active = next;
      } else {
        this.left = doc === this.left ? this.right! : this.left;
        this.right = null;
        this.active = this.left;
      }
    }
    this.activate(this.active);
    await doc.destroy();
  }

  /** Move to the next or previous tab, skipping the one in the other pane. */
  step(by: 1 | -1) {
    const n = this.docs.length;
    const at = this.docs.indexOf(this.active);
    const order = Array.from({ length: n - 1 }, (_, i) => this.docs[(at + by * (i + 1) + n * 2) % n]);
    const next = order.find((d) => !this.isVisible(d)) ?? order[0];
    if (next) this.activate(next);
  }

  /** Split the window, or go back to one pane, keeping `keep` on screen. */
  async toggleSplit(keep = this.active) {
    if (this.right) {
      this.left = keep;
      this.right = null;
      this.activate(keep);
      return;
    }
    // The current document stays on the left. The other pane gets the last
    // used other tab, and is active, so choosing a tab or file fills it.
    const other = this.history.find((d) => d !== this.left);
    if (other) {
      this.right = other;
      this.activate(other);
    } else {
      const left = this.left;
      const doc = await this.add();
      this.left = left;
      this.right = doc;
      this.activate(doc);
    }
  }

  // ---------- drawing ----------

  private layout() {
    // Hide, set the widths, then show: a scroll position is only right at the
    // width it was saved at.
    for (const doc of this.docs) if (!this.isVisible(doc)) doc.setVisible(false);
    for (const doc of this.docs) {
      doc.el.style.order = doc === this.right ? "3" : "1";
      doc.el.classList.toggle("active", doc === this.active);
    }
    this.splitter.hidden = !this.right;
    this.opts.main.classList.toggle("split", this.isSplit);
    this.applyRatio();
    for (const doc of this.docs) if (this.isVisible(doc)) doc.setVisible(true);
    this.refresh();
  }

  /** Update the tabs, pane headers and whatever shows the active document. */
  refresh() {
    const names = labels(
      this.docs.map((d) => ({ name: d.name(), where: d.entry ? describe(d.entry).where : "" })),
    );
    this.docs.forEach((doc, i) => {
      const tab = this.tabEls.get(doc)!;
      if (this.opts.tabs.children[i] !== tab) {
        this.opts.tabs.insertBefore(tab, this.opts.tabs.children[i] ?? null);
      }
      tab.querySelector(".tab-name")!.textContent = names[i];
      tab.title = doc.entry ?? "Not saved yet";
      tab.classList.toggle("active", doc === this.active);
      tab.classList.toggle("shown", this.isVisible(doc));
      tab.classList.toggle("dirty", doc.dirty);
      tab.setAttribute("aria-selected", String(doc === this.active));
      tab.setAttribute("aria-label", doc.dirty ? `${names[i]}, unsaved changes` : names[i]);
      if (this.isSplit && this.isVisible(doc)) this.drawHead(doc, names[i]);
    });
    this.opts.onUpdate(this.active);
  }

  private createTab(doc: Doc): HTMLElement {
    const tab = document.createElement("div");
    tab.className = "tab";
    tab.setAttribute("role", "tab");
    const name = document.createElement("span");
    name.className = "tab-name";
    const close = document.createElement("button");
    close.className = "tab-close";
    close.tabIndex = -1;
    close.title = "Close tab";
    close.setAttribute("aria-label", "Close tab");
    tab.append(name, close);
    // Keep focus (and the selection) in the editor until the tab changes.
    tab.addEventListener("mousedown", (e) => e.preventDefault());
    tab.addEventListener("click", () => this.activate(doc));
    tab.addEventListener("auxclick", (e) => {
      if (e.button === 1) this.opts.onCloseTab(doc);
    });
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      this.opts.onCloseTab(doc);
    });
    return tab;
  }

  private drawHead(doc: Doc, label: string) {
    if (!doc.head.firstChild) {
      const name = document.createElement("span");
      const close = document.createElement("button");
      close.title = "Close this side (the tab stays open)";
      close.setAttribute("aria-label", "Close this side");
      close.textContent = "×";
      close.addEventListener("click", () => {
        const other = doc === this.left ? this.right : this.left;
        if (this.right) this.toggleSplit(other!);
      });
      doc.head.append(name, close);
    }
    doc.head.firstChild!.textContent = (doc.dirty ? "● " : "") + label;
  }

  // ---------- the divider ----------

  private ratio = 0.5;

  private setRatio(ratio: number) {
    this.ratio = Math.min(0.8, Math.max(0.2, ratio));
    this.applyRatio();
  }

  private applyRatio() {
    for (const doc of this.docs) {
      const share = !this.right ? 1 : doc === this.right ? 1 - this.ratio : this.ratio;
      doc.el.style.flex = `${share} 1 0`;
    }
    this.splitter.setAttribute("aria-valuenow", String(Math.round(this.ratio * 100)));
  }

  private setupSplitter() {
    const s = this.splitter;
    s.id = "splitter";
    s.hidden = true;
    s.tabIndex = 0;
    s.title = "Drag to resize, double-click to even out";
    s.setAttribute("role", "separator");
    s.setAttribute("aria-orientation", "vertical");
    s.setAttribute("aria-label", "Resize the two sides");
    this.ratio = Number(localStorage.getItem(RATIO_KEY)) || 0.5;
    const remember = () => localStorage.setItem(RATIO_KEY, String(this.ratio));
    s.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      s.setPointerCapture(e.pointerId);
    });
    s.addEventListener("pointermove", (e) => {
      if (!s.hasPointerCapture(e.pointerId)) return;
      const box = this.opts.main.getBoundingClientRect();
      this.setRatio((e.clientX - box.left) / box.width);
    });
    s.addEventListener("lostpointercapture", remember);
    s.addEventListener("dblclick", () => {
      this.setRatio(0.5);
      remember();
    });
    s.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      this.setRatio(this.ratio + (e.key === "ArrowLeft" ? -0.05 : 0.05));
      remember();
    });
  }
}
