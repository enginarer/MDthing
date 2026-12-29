// One open document: its editor (rich text and source view), where it came
// from, and whether it has unsaved changes. Each tab owns one.
import { Crepe } from "@milkdown/crepe";
import { editorViewCtx } from "@milkdown/kit/core";
import * as host from "./host";
import { type Heading, headingText, measureOffsets, sourceHeadings } from "./headings";
import { htmlTagPairs, htmlView } from "./htmlView";
import { describe } from "./recent";

export class Doc {
  /** The pane: a header (shown in split view), the editor and the source view. */
  readonly el = document.createElement("section");
  readonly head = document.createElement("header");
  private readonly editorEl = document.createElement("div");
  private readonly sourceEl = document.createElement("textarea");

  /** Where the document is saved on disk, if anywhere. */
  path: string | null = null;
  /** Where it was downloaded from (File > Open URL), until saved to disk. */
  url: string | null = null;
  mode: "rich" | "source" = "rich";
  dirty = false;
  /** Markdown as last loaded or saved, normalized by the editor. */
  private baseline = "";
  private crepe: Crepe | null = null;
  private switching = false;
  private scroll = 0;

  /** `untitled` tells unsaved documents apart: Untitled, Untitled 2, … */
  constructor(readonly untitled: number, private readonly onChange: (doc: Doc) => void) {
    this.el.className = "doc";
    this.head.className = "pane-head";
    this.editorEl.className = "editor";
    this.sourceEl.className = "source";
    this.sourceEl.spellcheck = false;
    this.sourceEl.hidden = true;
    this.el.append(this.head, this.editorEl, this.sourceEl);

    this.sourceEl.addEventListener("input", () => this.contentChanged());
    // Tab inserts indentation in source view instead of leaving the textarea.
    this.sourceEl.addEventListener("keydown", (e) => {
      if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      document.execCommand("insertText", false, "    ");
    });
  }

  // ---------- content ----------

  async load(markdown: string, path: string | null = null, url: string | null = null) {
    this.path = path;
    this.url = url;
    if (this.mode === "source") this.sourceEl.value = markdown;
    else await this.mount(markdown);
    // Normalize the baseline through the editor so an untouched doc isn't "dirty".
    this.baseline = this.markdown();
    this.dirty = false;
    this.onChange(this);
  }

  private async mount(markdown: string) {
    if (this.crepe) await this.crepe.destroy();
    this.editorEl.replaceChildren();
    const resolve = (url: string) => this.resolveImage(url);
    const crepe = new Crepe({
      root: this.editorEl,
      defaultValue: markdown,
      preserveSource: true,
      features: { [Crepe.Feature.TopBar]: true },
      featureConfigs: {
        [Crepe.Feature.ImageBlock]: { proxyDomURL: resolve },
        [Crepe.Feature.Placeholder]: { text: "Start writing…", mode: "doc" },
      },
    });
    crepe.editor.use(htmlView(resolve)).use(htmlTagPairs);
    crepe.on((api) => {
      api.markdownUpdated(() => {
        // Reported with a delay: ignore an editor that's since been replaced.
        if (this.crepe === crepe && this.mode === "rich" && !this.switching) this.contentChanged();
      });
    });
    await crepe.create();
    this.crepe = crepe;
  }

  /** The current Markdown, from whichever view is active. */
  markdown(): string {
    if (this.mode === "source") return this.sourceEl.value;
    return this.crepe ? this.crepe.getMarkdown() : "";
  }

  private contentChanged() {
    this.checkDirty();
    this.onChange(this);
  }

  /** Compare with the saved text now, without waiting for the editor's report. */
  checkDirty(): boolean {
    return (this.dirty = this.markdown() !== this.baseline);
  }

  saved(markdown: string, path: string) {
    this.path = path;
    this.url = null;
    this.baseline = markdown;
    this.contentChanged(); // typing may have gone on while it was being written
  }

  /** A new document nobody has touched: opening a file replaces it. */
  isBlank(): boolean {
    return !this.path && !this.url && !this.checkDirty() && !this.baseline.trim();
  }

  async destroy() {
    this.el.remove();
    await this.crepe?.destroy();
    this.crepe = null;
  }

  // ---------- names ----------

  get entry(): string | null {
    return this.path ?? this.url;
  }

  name(): string {
    if (this.path) return describe(this.path).name;
    if (this.url) {
      // Gist "raw" links and bare folders have no useful file name.
      const last = new URL(this.url).pathname.split("/").filter(Boolean).pop();
      return last && last !== "raw" ? describe(this.url).name : "Untitled.md";
    }
    return this.untitled > 1 ? `Untitled ${this.untitled}` : "Untitled";
  }

  /** Resolve a relative image path against the document's folder or URL. */
  private resolveImage(url: string): string {
    if (this.url && url) {
      try {
        return new URL(url, this.url).href;
      } catch {
        return url;
      }
    }
    if (!this.path || !url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) return url;
    if (/^(\/|[a-z]:[\\/]|\\\\)/i.test(url)) return host.fileUrl(url);
    const dir = this.path.replace(/[\\/][^\\/]*$/, "");
    const sep = this.path.includes("\\") ? "\\" : "/";
    let rel = url;
    try {
      rel = decodeURI(url);
    } catch {
      /* keep as-is */
    }
    return host.fileUrl(dir + sep + rel.replace(/^\.[\\/]/, "").replace(/[\\/]/g, sep));
  }

  // ---------- view ----------

  private get scroller(): HTMLElement {
    return this.mode === "source" ? this.sourceEl : this.editorEl;
  }

  /** Show or hide the pane, keeping its scroll position. */
  setVisible(visible: boolean) {
    if (this.el.hidden === !visible) return;
    if (!visible) this.scroll = this.scroller.scrollTop;
    this.el.hidden = !visible;
    if (visible) this.scroller.scrollTop = this.scroll;
  }

  focus() {
    if (this.mode === "source") this.sourceEl.focus({ preventScroll: true });
    else this.editorEl.querySelector<HTMLElement>(".ProseMirror")?.focus({ preventScroll: true });
  }

  // ---------- headings (for the outline) ----------

  private headingEls(): HTMLElement[] {
    return [...this.editorEl.querySelectorAll<HTMLElement>(".ProseMirror :is(h1, h2, h3, h4, h5, h6)")];
  }

  headings(): Heading[] {
    if (this.mode === "source") return sourceHeadings(this.sourceEl.value);
    return this.headingEls().map((el) => ({ level: Number(el.tagName[1]), text: headingText(el) }));
  }

  private measured = { text: "", width: 0, tops: [] as number[] };

  /** The scroll position that puts each heading at the top of the pane. */
  private headingTops(): number[] {
    if (this.mode === "source") {
      const { value: text, clientWidth: width } = this.sourceEl;
      if (text !== this.measured.text || width !== this.measured.width) {
        const offsets = sourceHeadings(text).map((h) => h.offset);
        this.measured = { text, width, tops: measureOffsets(this.sourceEl, offsets).map((top) => top - 16) };
      }
      return this.measured.tops;
    }
    // Below the formatting bar, which stays in place.
    const bar = this.editorEl.querySelector<HTMLElement>(".milkdown-top-bar")?.offsetHeight ?? 0;
    const origin = this.editorEl.getBoundingClientRect().top - this.editorEl.scrollTop + bar + 16;
    return this.headingEls().map((el) => el.getBoundingClientRect().top - origin);
  }

  /** The heading of the section at the top of the pane, or -1 above the first. */
  currentHeading(): number {
    const at = this.scroller.scrollTop + 24;
    return this.headingTops().filter((top) => top <= at).length - 1;
  }

  scrollToHeading(index: number) {
    const top = this.headingTops()[index];
    if (top !== undefined && Math.abs(this.scroller.scrollTop - top) > 1) this.scroller.scrollTop = top;
  }

  /**
   * The address of a link in the editor, as written. On the page itself the
   * editor blanks the ones a browser shouldn't follow, such as `C:\…`.
   */
  linkAddress(link: Element): string {
    const shown = link.getAttribute("href") ?? "";
    if (!this.crepe || link.closest(".md-html")) return shown;
    const view = this.crepe.editor.ctx.get(editorViewCtx);
    const node = view.state.doc.nodeAt(view.posAtDOM(link, 0));
    return (node?.marks.find((m) => m.type.name === "link")?.attrs.href as string | undefined) ?? shown;
  }

  /** Scroll to an HTML anchor (`<a name="…">` or `id="…"`), if there is one. */
  goToAnchor(name: string): boolean {
    if (this.mode === "source") return false;
    const id = CSS.escape(name);
    const html = [...this.editorEl.querySelectorAll<HTMLElement>(".md-html")];
    // A tag that shows nothing by itself is only there as text.
    const tag = (el: Element) => /\b(?:id|name)\s*=\s*["']?([^"'\s>]+)/i.exec(el.textContent!)?.[1];
    const el =
      html.map((h) => h.querySelector(`[id="${id}"], [name="${id}"]`)).find(Boolean) ??
      html.find((h) => h.classList.contains("md-html-tag") && tag(h) === name);
    if (!el) return false;
    // (A paired tag is hidden: go to the text around it.)
    const at = el.getClientRects().length ? el : el.closest("p, li, td, th") ?? el;
    const bar = this.editorEl.querySelector<HTMLElement>(".milkdown-top-bar")?.offsetHeight ?? 0;
    this.editorEl.scrollTop += at.getBoundingClientRect().top - this.editorEl.getBoundingClientRect().top - bar - 16;
    return true;
  }

  scrollToTop() {
    this.scroller.scrollTop = 0;
  }

  /** Scroll to a heading and put the cursor in it. */
  goToHeading(index: number) {
    this.focus();
    if (this.mode === "source") {
      const offset = sourceHeadings(this.sourceEl.value)[index]?.offset;
      if (offset !== undefined) this.sourceEl.setSelectionRange(offset, offset);
    } else {
      const el = this.headingEls()[index];
      if (el?.isContentEditable) getSelection()?.collapse(el, 0);
      // A heading in raw HTML can't hold the cursor. Leave the editor, so
      // typing doesn't jump back to where the cursor was.
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    this.scrollToHeading(index);
  }

  async toggleSource() {
    if (this.switching) return;
    this.switching = true;
    try {
      const md = this.markdown();
      const toSource = this.mode === "rich";
      this.editorEl.hidden = toSource;
      this.sourceEl.hidden = !toSource;
      this.el.classList.toggle("source-mode", toSource);
      if (toSource) this.sourceEl.value = md;
      else await this.mount(md);
      this.mode = toSource ? "source" : "rich";
    } finally {
      this.switching = false;
    }
    // Re-check dirtiness against the editor's normalized form.
    this.contentChanged();
  }

  /**
   * Crepe draws code and math blocks only when they're near the screen, and
   * shows plain placeholders for the rest. To print them all, shrink the
   * document until it fits the window, wait for the blocks to be drawn, and
   * put it back. (They're only undrawn 5 seconds after leaving the screen.)
   */
  async drawAllBlocks() {
    const pending = () => this.editorEl.querySelector(".milkdown-code-block-placeholder");
    const content = this.editorEl.querySelector<HTMLElement>(".milkdown");
    if (!content || !pending()) return;
    const scroll = this.editorEl.scrollTop;
    this.editorEl.scrollTop = 0;
    content.style.zoom = String(Math.min(1, this.editorEl.clientHeight / content.scrollHeight / 1.1));
    // A block that fails to draw stays a placeholder: don't wait forever.
    const until = performance.now() + 3000;
    while (pending() && performance.now() < until) await new Promise((r) => setTimeout(r, 50));
    content.style.zoom = "";
    this.editorEl.scrollTop = scroll;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  }
}
