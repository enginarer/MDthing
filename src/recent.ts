// File > Open Recent: the last few documents opened or saved, newest first.
// Entries are file paths, or web addresses for documents opened with Open URL.
// Kept in localStorage, which every MDthing window shares.

const KEY = "mdthing.recent";
export const MAX_RECENT = 5;

const isWindows = /Windows/i.test(navigator.userAgent);
export const isUrl = (entry: string) => /^https?:\/\//i.test(entry);

// Windows paths aren't case-sensitive; elsewhere they are.
export const sameEntry = (a: string, b: string) =>
  a === b || (isWindows && !isUrl(a) && a.toLowerCase() === b.toLowerCase());

const listeners = new Set<() => void>();

export function getRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list)
      ? list.filter((e): e is string => typeof e === "string" && e !== "").slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

function store(list: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    /* storage full or unavailable: the menu just won't remember */
  }
  listeners.forEach((fn) => fn());
}

/** Move (or add) an entry to the top of the list. */
export function addRecent(entry: string) {
  store([entry, ...getRecent().filter((e) => !sameEntry(e, entry))]);
}

export function removeRecent(entry: string) {
  store(getRecent().filter((e) => !sameEntry(e, entry)));
}

export function clearRecent() {
  store([]);
}

/** Called whenever the list changes, here or in another MDthing window. */
export function onRecentChanged(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", (e) => {
    if (e.key === KEY || e.key === null) fn();
  });
}

/** A short name for the menu, and where it lives (its folder or website). */
export function describe(entry: string): { name: string; where: string } {
  if (isUrl(entry)) {
    try {
      const url = new URL(entry);
      const parts = url.pathname.split("/").filter(Boolean);
      let name = parts.pop() ?? "";
      try {
        name = decodeURIComponent(name);
      } catch {
        /* keep as-is */
      }
      if (!name || name === "raw") name = url.hostname;
      return { name, where: url.hostname + (parts.length ? "/" + parts.join("/") : "") };
    } catch {
      return { name: entry, where: "" };
    }
  }
  const cut = Math.max(entry.lastIndexOf("/"), entry.lastIndexOf("\\"));
  return cut < 0 ? { name: entry, where: "" } : { name: entry.slice(cut + 1), where: entry.slice(0, cut) };
}

/**
 * Names for a menu or the tabs. Where names repeat, the end of the folder or
 * address is added, as much as it takes to tell them apart.
 */
export function labels(items: { name: string; where: string }[]): string[] {
  const tail = (where: string, n: number) => where.split(/[\\/]/).filter(Boolean).slice(-n).join("/");
  return items.map((item) => {
    const twins = items.filter((d) => d !== item && d.name === item.name && d.where !== item.where);
    if (!item.where || !twins.length) return item.name;
    let n = 1;
    while (n < 20 && twins.some((d) => tail(d.where, n) === tail(item.where, n))) n++;
    return `${item.name} — ${tail(item.where, n)}`;
  });
}
