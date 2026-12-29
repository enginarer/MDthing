// Finding a document's headings, in the rich text editor and in Markdown source.

export interface Heading {
  level: number;
  text: string;
}

export interface SourceHeading extends Heading {
  /** Where its line starts in the text. */
  offset: number;
}

/** What a heading in the editor says, without helper elements. */
export function headingText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  // KaTeX writes each formula twice: as MathML and as the visible HTML.
  copy.querySelectorAll(".katex-mathml, .md-html-tag, .md-html-paired, style, script").forEach((e) => e.remove());
  const text = copy.textContent!.replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
  return text || (copy.querySelector("img")?.alt ?? "").trim();
}

/** The heading a `#section` link means, by GitHub's rules, or -1. */
export function findSection(headings: Heading[], name: string): number {
  const used = new Map<string, number>();
  const slugs = headings.map(({ text }) => {
    const slug = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-");
    const n = used.get(slug) ?? 0;
    used.set(slug, n + 1);
    return n ? `${slug}-${n}` : slug;
  });
  return slugs.indexOf(name.toLowerCase());
}

/** The headings in Markdown source: `# …`, underlined ones and `<h1>…</h1>`. */
export function sourceHeadings(md: string): SourceHeading[] {
  const found: SourceHeading[] = [];
  let fence = "";
  let previous = { text: "", offset: 0 };
  let offset = 0;
  for (const raw of md.split("\n")) {
    const line = raw.replace(/^(?: {0,3}> ?)+/, "").trimEnd();
    const at = offset;
    offset += raw.length + 1;
    const before = previous;
    previous = { text: "", offset: at };

    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = "";
      continue;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      fence = mark[1];
      continue;
    }
    if (/^(\t| {4})/.test(line) && !before.text) continue; // indented code

    const hash = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?$/.exec(line);
    const html = /<h([1-6])\b[^>]*>(.*?)<\/h\1>/i.exec(line);
    const underline = /^ {0,3}(=+|-+)$/.exec(line);
    if (hash) found.push({ level: hash[1].length, text: plain(hash[2] ?? ""), offset: at });
    else if (html) found.push({ level: Number(html[1]), text: plain(html[2]), offset: at });
    else if (underline && before.text) {
      found.push({ level: underline[1][0] === "=" ? 1 : 2, text: plain(before.text), offset: before.offset });
    } else if (!/^\s*([-*+]|\d+[.)])\s|^\s*[|<]/.test(line)) previous = { text: line.trim(), offset: at };
  }
  return found;
}

/** Heading text without its inline Markdown. */
function plain(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/(`+)(.+?)\1/g, "$2")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[^\w\\])([*_])(.+?)\2(?!\w)/g, "$1$3")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .trim();
}

/**
 * How far down each offset is in a textarea. Long lines wrap, so this lays
 * the same text out in a hidden copy and measures that.
 */
export function measureOffsets(area: HTMLTextAreaElement, offsets: number[]): number[] {
  const style = getComputedStyle(area);
  const copy = document.createElement("div");
  for (const p of ["font", "letterSpacing", "tabSize", "paddingTop", "paddingLeft", "paddingRight"] as const) {
    copy.style[p] = style[p];
  }
  Object.assign(copy.style, {
    position: "absolute",
    visibility: "hidden",
    boxSizing: "border-box",
    width: `${area.clientWidth}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  let from = 0;
  const marks = offsets.map((offset) => {
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    copy.append(area.value.slice(from, offset), mark);
    from = offset;
    return mark;
  });
  copy.append(area.value.slice(from));
  area.parentElement!.append(copy);
  const tops = marks.map((m) => m.offsetTop);
  copy.remove();
  return tops;
}
