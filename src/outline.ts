// The outline: the active document's headings as a tree beside it. Choosing
// one scrolls to it; the section being read is highlighted.
import type { Doc } from "./document";
import type { Heading } from "./headings";

const SHOWN_KEY = "mdthing.outline";
const WIDTH_KEY = "mdthing.outlineWidth";
const DEFAULT_WIDTH = 230;

interface Item extends Heading {
  /** Identifies it across edits, to remember what's folded. */
  key: string;
  parent: Item | null;
  row: HTMLElement;
  li: HTMLElement;
  hasChildren: boolean;
}

export class Outline {
  private doc: Doc | null = null;
  private items: Item[] = [];
  private mode: Doc["mode"] = "rich";
  private drawn = "";
  private readonly folded = new WeakMap<Doc, Set<string>>();
  /** The heading just chosen: highlighted even if it can't reach the top. */
  private chosen: number | null = null;
  private frame = 0;
  private readonly tree = document.createElement("ul");
  private readonly empty = document.createElement("p");

  constructor(private readonly el: HTMLElement, main: HTMLElement) {
    const title = document.createElement("h2");
    title.textContent = "Outline";
    this.tree.setAttribute("role", "tree");
    this.tree.setAttribute("aria-label", "Headings in this document");
    this.empty.textContent = "Headings in this document will show up here.";
    const body = document.createElement("div");
    body.className = "outline-body";
    body.append(this.tree, this.empty);
    el.append(title, body);
    el.hidden = localStorage.getItem(SHOWN_KEY) === "off";
    this.setupResizer();

    // Keep focus and the selection in the document until a heading is chosen.
    body.addEventListener("mousedown", (e) => e.preventDefault());
    this.tree.addEventListener("click", (e) => this.clicked(e.target as Element));
    this.tree.addEventListener("keydown", (e) => this.keyPressed(e));

    main.addEventListener("scroll", () => this.highlightSoon(), true);
    for (const type of ["wheel", "pointerdown", "touchmove", "keydown"]) {
      main.addEventListener(type, () => (this.chosen = null), { capture: true, passive: true });
    }
    new ResizeObserver(() => this.highlightSoon()).observe(main);
  }

  get shown() {
    return !this.el.hidden;
  }

  toggle() {
    this.el.hidden = !this.el.hidden;
    localStorage.setItem(SHOWN_KEY, this.shown ? "on" : "off");
    if (this.doc) this.update(this.doc);
  }

  /** Show a document's headings; redraws only if they changed. */
  update(doc: Doc) {
    const redraw = doc !== this.doc;
    if (redraw || doc.mode !== this.mode) this.chosen = null;
    this.doc = doc;
    this.mode = doc.mode;
    if (!this.shown) return;
    const headings = doc.headings();
    const drawn = JSON.stringify(headings.map((h) => [h.level, h.text]));
    if (redraw || drawn !== this.drawn) {
      this.drawn = drawn;
      this.draw(headings);
      this.highlight(); // now, so it doesn't flicker while typing in a heading
    } else this.highlightSoon();
  }

  // ---------- drawing ----------

  private draw(headings: Heading[]) {
    const hadFocus = this.tree.contains(document.activeElement);
    this.tree.replaceChildren();
    this.empty.hidden = headings.length > 0;
    this.items = [];
    const seen = new Map<string, number>();
    const path: Item[] = []; // the headings the next one is inside of
    for (const { level, text } of headings) {
      while (path.length && path[path.length - 1].level >= level) path.pop();
      const parent = path[path.length - 1] ?? null;
      const name = `${level} ${text}`;
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);

      const li = document.createElement("li");
      li.setAttribute("role", "treeitem");
      li.setAttribute("aria-level", String(path.length + 1));
      li.tabIndex = -1;
      const row = document.createElement("div");
      row.className = "outline-row";
      row.style.paddingLeft = `${4 + path.length * 14}px`;
      const fold = document.createElement("span");
      fold.className = "outline-fold";
      fold.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "outline-text";
      label.textContent = text || "(empty heading)";
      label.title = text;
      li.setAttribute("aria-label", label.textContent);
      row.append(fold, label);
      li.append(row);

      const item: Item = { level, text, key: `${name} ${count}`, parent, row, li, hasChildren: false };
      if (parent) {
        if (!parent.hasChildren) {
          parent.hasChildren = true;
          const group = document.createElement("ul");
          group.setAttribute("role", "group");
          parent.li.append(group);
        }
        parent.li.lastElementChild!.append(li);
      } else this.tree.append(li);
      this.items.push(item);
      path.push(item);
    }
    for (const item of this.items) if (item.hasChildren) this.setFolded(item, this.foldedKeys.has(item.key));
    if (this.items.length) {
      this.items[0].li.tabIndex = 0;
      if (hadFocus) this.items[0].li.focus();
    }
  }

  private get foldedKeys(): Set<string> {
    let keys = this.folded.get(this.doc!);
    if (!keys) this.folded.set(this.doc!, (keys = new Set()));
    return keys;
  }

  private setFolded(item: Item, folded: boolean) {
    item.li.setAttribute("aria-expanded", String(!folded));
    if (folded) this.foldedKeys.add(item.key);
    else this.foldedKeys.delete(item.key);
  }

  private isFolded(item: Item) {
    return item.li.getAttribute("aria-expanded") === "false";
  }

  /** The item itself, or the folded one it's hidden in. */
  private visible(item: Item): Item {
    let shown = item;
    for (let up = item.parent; up; up = up.parent) if (this.isFolded(up)) shown = up;
    return shown;
  }

  // ---------- the section being read ----------

  private highlightSoon() {
    if (!this.shown || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.highlight();
    });
  }

  private highlight() {
    if (!this.doc || !this.shown || !this.items.length) return;
    const at = Math.max(0, this.chosen ?? this.doc.currentHeading());
    if (!this.items[at]) return; // changing right now: update() follows
    const current = this.visible(this.items[at]);
    if (current.row.classList.contains("current")) return;
    for (const item of this.items) {
      item.row.classList.toggle("current", item === current);
      if (item === current) item.li.setAttribute("aria-current", "location");
      else item.li.removeAttribute("aria-current");
    }
    if (!this.tree.contains(document.activeElement)) this.setTabStop(current);
    current.row.scrollIntoView({ block: "nearest" });
  }

  // ---------- choosing ----------

  private clicked(target: Element) {
    const row = target.closest(".outline-row");
    const item = this.items.find((i) => i.row === row);
    if (!item) return;
    if (target.closest(".outline-fold") && item.hasChildren) {
      this.setFolded(item, !this.isFolded(item));
      this.highlightSoon();
    } else this.goTo(this.items.indexOf(item));
  }

  /** Go to one of the active document's headings (even if the outline is hidden). */
  goTo(index: number) {
    const doc = this.doc!;
    this.chosen = index;
    doc.goToHeading(index);
    this.highlightSoon();
    // Code and math blocks are drawn as they come near the screen, which can
    // move the heading: hold it in place briefly, unless the user moves on.
    const until = performance.now() + 700;
    const hold = () => {
      if (this.chosen !== index || this.doc !== doc || performance.now() > until) return;
      doc.scrollToHeading(index);
      requestAnimationFrame(hold);
    };
    requestAnimationFrame(hold);
  }

  private setTabStop(item: Item) {
    for (const i of this.items) i.li.tabIndex = i === item ? 0 : -1;
  }

  private keyPressed(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const item = this.items.find((i) => i.li === e.target);
    if (!item) return;
    const list = this.items.filter((i) => this.visible(i) === i);
    const at = list.indexOf(item);
    let to: Item | null | undefined;
    if (e.key === "ArrowDown") to = list[at + 1];
    else if (e.key === "ArrowUp") to = list[at - 1];
    else if (e.key === "Home") to = list[0];
    else if (e.key === "End") to = list[list.length - 1];
    else if (e.key === "ArrowRight") {
      if (item.hasChildren && this.isFolded(item)) this.setFolded(item, false);
      else if (item.hasChildren) to = list[at + 1];
    } else if (e.key === "ArrowLeft") {
      if (item.hasChildren && !this.isFolded(item)) this.setFolded(item, true);
      else to = item.parent;
    } else if (e.key === "Enter" || e.key === " ") this.goTo(this.items.indexOf(item));
    else return;
    e.preventDefault();
    if (!to) return;
    this.setTabStop(to);
    to.li.focus();
  }

  // ---------- width ----------

  private setupResizer() {
    const grip = document.createElement("div");
    grip.id = "outlineGrip";
    grip.tabIndex = 0;
    grip.title = "Drag to resize, double-click to reset";
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-label", "Resize the outline");
    this.el.append(grip);
    let width = 0;
    const set = (to: number) => {
      width = Math.round(Math.min(480, Math.max(140, to)));
      this.el.style.width = `${width}px`;
      grip.setAttribute("aria-valuenow", String(width));
    };
    const remember = () => localStorage.setItem(WIDTH_KEY, String(width));
    set(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH);
    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener("pointermove", (e) => {
      if (grip.hasPointerCapture(e.pointerId)) set(e.clientX - this.el.getBoundingClientRect().left);
    });
    grip.addEventListener("lostpointercapture", remember);
    grip.addEventListener("dblclick", () => {
      set(DEFAULT_WIDTH);
      remember();
    });
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      set(width + (e.key === "ArrowLeft" ? -20 : 20));
      remember();
    });
  }
}
