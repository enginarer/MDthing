// Following links in documents. A plain click places the cursor, for editing;
// Ctrl+click (Cmd+click on macOS) follows, as does a click on the address in
// the popup that appears over a link.
import type { Doc } from "./document";
import { findSection } from "./headings";
import * as host from "./host";
import { describe } from "./recent";

interface Options {
  main: HTMLElement;
  docOf: (el: Element) => Doc | undefined;
  open: (entry: string) => Promise<boolean>;
  active: () => Doc;
  /** Go to a heading of the active document. */
  goToHeading: (index: number) => void;
  flash: (message: string) => void;
  /** Show something in the status bar while pointing at a link. */
  hint: (text: string) => void;
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function setupLinks(opts: Options) {
  const modifier = host.isMac ? "metaKey" : "ctrlKey";
  const LINK = ".ProseMirror a[href]";
  const linkAt = (e: Event, selector: string) => (e.target as Element).closest?.<HTMLAnchorElement>(selector) ?? null;

  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // Before the editor sees it: there, Ctrl+click selects.
  opts.main.addEventListener(
    "mousedown",
    (e) => {
      if (e.button === 0 && e[modifier] && linkAt(e, LINK)) stop(e);
    },
    true,
  );
  opts.main.addEventListener(
    "click",
    (e) => {
      const popup = linkAt(e, "a.link-display");
      const link = popup ?? (e[modifier] ? linkAt(e, LINK) : null);
      if (!link) return;
      stop(e);
      const doc = opts.docOf(link);
      if (!doc) return;
      // (The popup shows the address as written.)
      const href = popup ? popup.textContent! : doc.linkAddress(link);
      follow(doc, href.trim()).catch((error) => host.alert(`Couldn't open the link.\n\n${error}`));
    },
    true,
  );

  // Say how, in the status bar, as browsers do with a link's address.
  let hinted: Element | null = null;
  opts.main.addEventListener("mouseover", (e) => {
    const link = linkAt(e, LINK);
    if (link === hinted) return;
    hinted = link;
    const address = link && opts.docOf(link)?.linkAddress(link);
    opts.hint(address ? `${host.isMac ? "Cmd" : "Ctrl"}+click to open ${decode(address)}` : "");
  });
  opts.main.addEventListener("mouseleave", () => {
    if (hinted) opts.hint("");
    hinted = null;
  });
  const held = (e: MouseEvent | KeyboardEvent) => document.body.classList.toggle("follow-links", e[modifier]);
  window.addEventListener("keydown", held, true);
  window.addEventListener("keyup", held, true);
  opts.main.addEventListener("mousemove", held, { passive: true });
  window.addEventListener("blur", () => document.body.classList.remove("follow-links"));

  async function follow(doc: Doc, href: string) {
    if (!href) return;
    if (href.startsWith("#")) return goToSection(href.slice(1));

    // A web, mail or other address. (`C:\…` is a file, not a "c:" address.)
    if (/^[a-z][a-z0-9+.-]+:/i.test(href) && !/^file:/i.test(href)) return host.followAddress(href);
    if (href.startsWith("//")) return host.followAddress(`https:${href}`);

    if (doc.url) {
      // A page from the web can't point at this computer's files.
      if (/^(file:|[a-z]:|\\)/i.test(href)) {
        throw "This document is from the web, and the link is to a file on a computer.";
      }
      const url = new URL(href, doc.url);
      const section = url.hash.slice(1);
      url.hash = "";
      if (!/\.(md|markdown|mdown|mkd|mdx)$/i.test(url.pathname)) {
        return host.followAddress(new URL(href, doc.url).href);
      }
      if ((await opts.open(url.href)) && section) goToSection(section);
      return;
    }

    const [, file, section] = /^([^#]*)(?:#(.*))?$/s.exec(href)!;
    // (A file: address is decoded with the rest of it.)
    const link = /^file:/i.test(file) ? file : decode(file.replace(/\?.*$/s, ""));
    const { path, action } = await host.followFile(doc.path, link);
    const { name } = describe(path);
    if (action === "missing") {
      await host.alert(`"${name}" can't be found. The link may be out of date.\n\n${path}`);
    } else if (action === "shown") {
      opts.flash(`${name} isn't a document MDthing knows to be safe, so it's shown in its folder instead`);
    } else if (action === "edit" && (await opts.open(path)) && section) goToSection(section);
  }

  /** Go to a `#section` of the active document. */
  function goToSection(encoded: string) {
    const doc = opts.active();
    const name = decode(encoded);
    const index = findSection(doc.headings(), name);
    if (index >= 0) opts.goToHeading(index);
    else if (doc.goToAnchor(name)) return;
    else if (!name || name.toLowerCase() === "top") doc.scrollToTop();
    else opts.flash(`There's no section "${name}" in this document`);
  }
}
