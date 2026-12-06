// Renders raw HTML in Markdown (e.g. `<p align="center"><img …></p>` in a
// README) instead of showing it as text. The document keeps the original
// HTML untouched, so saving writes it back exactly; double-click to edit it.
//
// Rendering follows GitHub's rules: sanitized, no scripts, styles, forms or
// embedded frames, because documents may come from anywhere (Open URL).

import DOMPurify, { type Config } from "dompurify";
import { htmlSchema } from "@milkdown/kit/preset/commonmark";
import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "@milkdown/kit/prose/view";
import { $prose, $view } from "@milkdown/kit/utils";

type ResolveUrl = (url: string) => string;

const SANITIZE: Config & { RETURN_DOM_FRAGMENT: true } = {
  RETURN_DOM_FRAGMENT: true,
  FORBID_TAGS: ["style", "link", "meta", "base", "form", "input", "button", "textarea", "select", "iframe", "object", "embed"],
  FORBID_ATTR: ["style"],
};

/** Elements that mean the HTML shows something even without any text. */
const VISIBLE = "img, picture, video, audio, svg, hr, br, table";
/** Elements that should lay out as a block, not inline in the line. */
const BLOCK =
  "address, article, aside, blockquote, center, details, div, dl, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, ol, p, pre, section, table, ul";

function resolveSrcset(srcset: string, resolve: ResolveUrl): string {
  return srcset
    .split(",")
    .map((candidate) => {
      const [url, ...descriptor] = candidate.trim().split(/\s+/);
      return [resolve(url), ...descriptor].join(" ");
    })
    .join(", ");
}

class HtmlView implements NodeView {
  dom: HTMLElement;
  private editing = false;

  constructor(
    private node: Node,
    private view: EditorView,
    private getPos: () => number | undefined,
    private resolve: ResolveUrl,
  ) {
    this.dom = document.createElement("span");
    this.dom.className = "md-html";
    this.dom.contentEditable = "false";
    this.dom.title = "HTML · double-click to edit";
    this.dom.addEventListener("dblclick", (e) => {
      e.preventDefault();
      this.startEditing();
    });
    // Links inside rendered HTML must not navigate the app's window.
    this.dom.addEventListener("click", (e) => {
      if ((e.target as Element).closest?.("a")) e.preventDefault();
    });
    this.render();
  }

  private render() {
    const html = this.node.attrs.value as string;
    const fragment = DOMPurify.sanitize(html, SANITIZE) ?? document.createDocumentFragment();

    fragment.querySelectorAll<HTMLImageElement>("img[src]").forEach((img) => {
      img.src = this.resolve(img.getAttribute("src")!);
      img.draggable = false;
    });
    fragment.querySelectorAll("img[srcset], source[srcset]").forEach((el) => {
      el.setAttribute("srcset", resolveSrcset(el.getAttribute("srcset")!, this.resolve));
    });

    const visible = fragment.textContent!.trim() !== "" || fragment.querySelector(VISIBLE) !== null;
    this.dom.classList.toggle("md-html-tag", !visible);
    this.dom.classList.toggle(
      "md-html-block",
      visible && [...fragment.children].some((el) => el.matches(BLOCK)),
    );
    if (visible) {
      this.dom.replaceChildren(fragment);
    } else {
      // A lone `</p>`, an empty wrapper or a comment: show the tag itself,
      // faintly, so it can still be seen and deleted.
      this.dom.textContent = html.trim();
    }
  }

  private startEditing() {
    if (this.editing) return;
    this.editing = true;
    this.dom.classList.add("md-html-editing");
    this.dom.classList.remove("md-html-tag", "md-html-block");

    const area = document.createElement("textarea");
    area.className = "md-html-source";
    area.spellcheck = false;
    area.value = this.node.attrs.value;
    area.rows = Math.min(12, Math.max(1, area.value.split("\n").length));
    this.dom.replaceChildren(area);
    area.focus();

    const finish = (commit: boolean) => {
      if (!this.editing) return;
      this.editing = false;
      this.dom.classList.remove("md-html-editing");
      const value = area.value;
      const pos = this.getPos();
      if (commit && pos !== undefined && value !== this.node.attrs.value) {
        const tr = value.trim()
          ? this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, value })
          : this.view.state.tr.delete(pos, pos + this.node.nodeSize);
        this.view.dispatch(tr);
      } else {
        this.render();
      }
      this.view.focus();
    };
    area.addEventListener("blur", () => finish(true));
    area.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        finish(true);
      }
    });
  }

  update(node: Node) {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs.value !== this.node.attrs.value;
    this.node = node;
    if (changed && !this.editing) this.render();
    return true;
  }

  /** While editing, the textarea gets every event; ProseMirror stays out. */
  stopEvent() {
    return this.editing;
  }

  /** Our own DOM changes are rendering, not edits to the document. */
  ignoreMutation() {
    return true;
  }
}

/** The plugin; `resolve` turns relative image addresses into loadable ones. */
export const htmlView = (resolve: ResolveUrl) =>
  $view(htmlSchema.node, () => (node, view, getPos) => new HtmlView(node, view, getPos, resolve));

// ---------- inline tag pairs ----------
//
// Markdown splits `Press <kbd>Ctrl</kbd>` into an opening tag, the text, and
// a closing tag. This pairs them up within a paragraph and formats the text
// between with the real element, so it reads as intended. The tags
// themselves only show (as faint chips) while the cursor is in that
// paragraph, so they can still be edited or removed.

/** Inline elements that are safe to recreate around text (no attributes kept). */
const INLINE_TAGS = new Set([
  "abbr", "b", "big", "cite", "code", "del", "dfn", "em", "i", "ins", "kbd", "mark",
  "q", "s", "samp", "small", "span", "strike", "strong", "sub", "sup", "tt", "u", "var",
]);
const OPEN_TAG = /^<([a-z][a-z0-9]*)(\s[^<>]*)?>$/i;
const CLOSE_TAG = /^<\/([a-z][a-z0-9]*)\s*>$/i;

function pairDecorations(doc: Node, activeBlock: number): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true;
    const open: { tag: string; pos: number }[] = [];
    block.forEach((child, offset) => {
      if (child.type.name !== "html") return;
      const pos = blockPos + 1 + offset;
      const value = (child.attrs.value as string).trim();
      const opening = OPEN_TAG.exec(value);
      const closing = CLOSE_TAG.exec(value);
      if (opening && INLINE_TAGS.has(opening[1].toLowerCase()) && !value.endsWith("/>")) {
        open.push({ tag: opening[1].toLowerCase(), pos });
      } else if (closing) {
        const tag = closing[1].toLowerCase();
        const i = open.map((o) => o.tag).lastIndexOf(tag);
        if (i < 0) return;
        const start = open[i];
        open.length = i;
        if (pos > start.pos + 1) {
          decorations.push(Decoration.inline(start.pos + 1, pos, { nodeName: tag, class: "md-html-pair" }));
        }
        const chip = blockPos === activeBlock ? "md-html-paired-active" : "md-html-paired";
        decorations.push(Decoration.node(start.pos, start.pos + 1, { class: chip }));
        decorations.push(Decoration.node(pos, pos + 1, { class: chip }));
      }
    });
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const htmlTagPairs = $prose(
  () =>
    new Plugin({
      key: new PluginKey("mdthing-html-pairs"),
      props: {
        decorations(state) {
          const { $head } = state.selection;
          const activeBlock = $head.parent.isTextblock ? $head.before() : -1;
          return pairDecorations(state.doc, activeBlock);
        },
      },
    }),
);
