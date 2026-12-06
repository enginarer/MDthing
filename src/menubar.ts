// The in-window menu bar (Windows/Linux). Behaves like a native one:
// click or Alt+letter to open, hover to switch menus, arrow keys to move,
// a letter to pick, Esc to close, and Alt alone to focus the bar.

type RunCommand = (cmd: string) => void;

export function setupMenubar(bar: HTMLElement, run: RunCommand, isMac: boolean) {
  const menus = [...bar.querySelectorAll<HTMLElement>(".menu")];
  const titleOf = (m: HTMLElement) => m.querySelector<HTMLButtonElement>(".menu-title")!;
  const itemsOf = (m: HTMLElement) =>
    [...m.querySelectorAll<HTMLButtonElement>(".menu-list [role=menuitem]")];
  const keyOf = (el: HTMLElement) => el.dataset.key ?? "";

  let open: HTMLElement | null = null;
  /** Where focus was before the keyboard took it into the menu bar. */
  let returnFocus: HTMLElement | null = null;

  bar.querySelectorAll<HTMLElement>("kbd[data-keys]").forEach((kbd) => {
    const keys = kbd.dataset.keys!;
    kbd.textContent = isMac
      ? keys.replace("Ctrl+", "⌘").replace("Shift+", "⇧").replace(/^(⌘)(⇧)/, "$2$1")
      : keys;
  });

  const showMnemonics = (on: boolean) => document.body.classList.toggle("show-mnemonics", on);

  function rememberFocus() {
    if (!returnFocus && !bar.contains(document.activeElement)) {
      returnFocus = document.activeElement as HTMLElement | null;
    }
  }

  function collapse() {
    if (!open) return;
    open.classList.remove("open");
    titleOf(open).setAttribute("aria-expanded", "false");
    open = null;
  }

  function openMenu(menu: HTMLElement, focus: "none" | "first" | "title" = "none") {
    if (open !== menu) collapse();
    open = menu;
    menu.classList.add("open");
    titleOf(menu).setAttribute("aria-expanded", "true");
    if (focus === "first") itemsOf(menu)[0]?.focus();
    else if (focus === "title") titleOf(menu).focus();
  }

  function closeMenu(restoreFocus = true) {
    collapse();
    showMnemonics(false);
    if (restoreFocus && returnFocus) returnFocus.focus();
    if (restoreFocus || !bar.contains(document.activeElement)) returnFocus = null;
  }

  function choose(item: HTMLButtonElement) {
    closeMenu(true);
    run(item.dataset.cmd!);
  }

  // Mouse use shouldn't steal focus (and the text selection) from the editor.
  bar.addEventListener("mousedown", (e) => e.preventDefault());

  for (const menu of menus) {
    const title = titleOf(menu);
    title.addEventListener("click", () => (open === menu ? closeMenu() : openMenu(menu)));
    title.addEventListener("mouseenter", () => {
      if (open && open !== menu) openMenu(menu);
    });
    for (const item of itemsOf(menu)) {
      item.tabIndex = -1;
      item.addEventListener("click", () => choose(item));
      item.addEventListener("mouseenter", () => {
        if (bar.contains(document.activeElement)) item.focus();
      });
    }
  }

  document.addEventListener("mousedown", (e) => {
    if (!bar.contains(e.target as Node)) closeMenu(false);
  });
  window.addEventListener("blur", () => closeMenu(false));

  // ---------- keyboard ----------

  let altAlone = false;

  window.addEventListener(
    "keydown",
    (e) => {
      altAlone = e.key === "Alt" && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      if (isMac) return; // macOS has the native menu; Alt there types characters.

      // Alt+F, Alt+H: open that menu.
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code.startsWith("Key")) {
        const menu = menus.find((m) => keyOf(titleOf(m)) === e.code.slice(3).toLowerCase());
        if (menu) {
          e.preventDefault();
          rememberFocus();
          showMnemonics(true);
          openMenu(menu, "first");
        }
        return;
      }

      // Keys drive the bar while it has focus, or while a menu opened with
      // the mouse is showing.
      const focused = document.activeElement as HTMLButtonElement;
      const inBar = bar.contains(focused);
      if (!inBar && !open) return;
      const menu = inBar ? menus.find((m) => m.contains(focused))! : open!;
      const menuIdx = menus.indexOf(menu);
      const items = itemsOf(menu);
      const onTitle = focused === titleOf(menu);
      const sibling = (step: number) => menus[(menuIdx + step + menus.length) % menus.length];
      const moveItem = (step: number) => {
        const i = items.indexOf(focused);
        const next = i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length;
        items[next]?.focus();
      };

      let handled = true;
      switch (e.key) {
        case "Escape":
          closeMenu(true);
          break;
        case "Tab":
          closeMenu(true);
          break;
        case "ArrowLeft":
        case "ArrowRight": {
          const next = sibling(e.key === "ArrowLeft" ? -1 : 1);
          if (open) openMenu(next, "first");
          else titleOf(next).focus();
          break;
        }
        case "ArrowDown":
          if (!open) openMenu(menu);
          if (onTitle) items[0]?.focus();
          else moveItem(1);
          break;
        case "ArrowUp":
          if (!open) openMenu(menu);
          if (onTitle) items[items.length - 1]?.focus();
          else moveItem(-1);
          break;
        case "Home":
          items[0]?.focus();
          break;
        case "End":
          items[items.length - 1]?.focus();
          break;
        case "Enter":
        case " ":
          if (onTitle) openMenu(menu, "first");
          else choose(focused);
          break;
        default: {
          const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
          const target = open
            ? items.find((it) => keyOf(it) === letter)
            : menus.find((m) => keyOf(titleOf(m)) === letter);
          if (target instanceof HTMLButtonElement && open) choose(target);
          else if (target) openMenu(target as HTMLElement, "first");
          else handled = false;
        }
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

  // Alt pressed and released on its own: focus the menu bar (or leave it).
  window.addEventListener(
    "keyup",
    (e) => {
      if (e.key !== "Alt" || !altAlone || isMac) return;
      altAlone = false;
      e.preventDefault();
      if (bar.contains(document.activeElement)) {
        closeMenu(true);
      } else {
        rememberFocus();
        showMnemonics(true);
        titleOf(menus[0]).focus();
      }
    },
    true,
  );
}
