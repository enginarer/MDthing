// The in-window menu bar (Windows/Linux). Behaves like a native one:
// click or Alt+letter to open, hover to switch menus, arrow keys to move,
// a letter to pick, Esc to close, and Alt alone to focus the bar.
// A menu item can open a submenu (File > Open Recent), whose items may change
// while the app runs, so item events are handled on the bar as a whole.

type RunCommand = (cmd: string) => void;

const ITEM = ".menu-list [role=menuitem]";

export function setupMenubar(bar: HTMLElement, run: RunCommand, isMac: boolean) {
  const menus = [...bar.querySelectorAll<HTMLElement>(":scope > .menu")];
  const titleOf = (m: HTMLElement) => m.querySelector<HTMLButtonElement>(":scope > .menu-title")!;
  const listOf = (m: HTMLElement) => m.querySelector<HTMLElement>(":scope > .menu-list")!;
  /** The items of one menu list (not of its submenus) that can be chosen. */
  const itemsIn = (list: HTMLElement) =>
    [
      ...list.querySelectorAll<HTMLButtonElement>(
        ":scope > [role=menuitem], :scope > .submenu > [role=menuitem]",
      ),
    ].filter((b) => !b.disabled);
  const keyOf = (el: HTMLElement) => el.dataset.key ?? "";
  const triggerOf = (sub: HTMLElement) => sub.querySelector<HTMLButtonElement>(":scope > [role=menuitem]")!;

  let open: HTMLElement | null = null;
  /** The open submenu (a `.submenu` element), if any. */
  let openSub: HTMLElement | null = null;
  /** Where focus was before the keyboard took it into the menu bar. */
  let returnFocus: HTMLElement | null = null;

  bar.querySelectorAll<HTMLElement>("kbd[data-keys]").forEach((kbd) => {
    const keys = kbd.dataset.keys!;
    kbd.textContent = isMac
      ? keys.replace("Ctrl+", "⌘").replace("Shift+", "⇧").replace(/^(⌘)(⇧)/, "$2$1")
      : keys;
  });
  bar.querySelectorAll<HTMLButtonElement>(ITEM).forEach((item) => (item.tabIndex = -1));

  const showMnemonics = (on: boolean) => document.body.classList.toggle("show-mnemonics", on);

  function rememberFocus() {
    if (!returnFocus && !bar.contains(document.activeElement)) {
      returnFocus = document.activeElement as HTMLElement | null;
    }
  }

  function openSubmenu(sub: HTMLElement, focusFirst: boolean) {
    if (openSub !== sub) closeSubmenu();
    openSub = sub;
    sub.classList.add("open");
    triggerOf(sub).setAttribute("aria-expanded", "true");
    if (focusFirst) (itemsIn(listOf(sub))[0] ?? triggerOf(sub)).focus();
  }

  function closeSubmenu(focusTrigger = false) {
    if (!openSub) return;
    const trigger = triggerOf(openSub);
    openSub.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    openSub = null;
    if (focusTrigger) trigger.focus();
  }

  function collapse() {
    closeSubmenu();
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
    if (focus === "first") itemsIn(listOf(menu))[0]?.focus();
    else if (focus === "title") titleOf(menu).focus();
  }

  function closeMenu(restoreFocus = true) {
    collapse();
    showMnemonics(false);
    if (restoreFocus && returnFocus) returnFocus.focus();
    if (restoreFocus || !bar.contains(document.activeElement)) returnFocus = null;
  }

  function choose(item: HTMLButtonElement, byKeyboard: boolean) {
    if (item.disabled) return;
    if (item.dataset.sub) {
      openSubmenu(item.parentElement!, byKeyboard);
      return;
    }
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
  }

  const itemAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLButtonElement>(ITEM) : null;

  bar.addEventListener("click", (e) => {
    const item = itemAt(e.target);
    if (item) choose(item, false);
  });

  bar.addEventListener("mouseover", (e) => {
    const item = itemAt(e.target);
    if (!item) return;
    // Pointing at a submenu's item opens it; pointing elsewhere in the
    // parent menu closes it.
    const sub = item.closest<HTMLElement>(".submenu");
    if (item.dataset.sub) openSubmenu(sub!, false);
    else if (!sub) closeSubmenu();
    if (bar.contains(document.activeElement) && !item.disabled) item.focus();
  });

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
      if (!inBar) rememberFocus();
      const menu = inBar ? menus.find((m) => m.contains(focused))! : open!;
      const menuIdx = menus.indexOf(menu);
      const inSub = !!openSub && listOf(openSub).contains(focused);
      const items = itemsIn(inSub ? listOf(openSub!) : listOf(menu));
      const onTitle = focused === titleOf(menu);
      const onTrigger = !inSub && !!focused.dataset?.sub;
      const sibling = (step: number) => menus[(menuIdx + step + menus.length) % menus.length];
      const moveItem = (step: number) => {
        const i = items.indexOf(focused);
        const next = i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length;
        items[next]?.focus();
      };

      let handled = true;
      switch (e.key) {
        case "Escape":
          if (inSub) closeSubmenu(true);
          else closeMenu(true);
          break;
        case "Tab":
          closeMenu(true);
          break;
        case "ArrowLeft":
          if (inSub) closeSubmenu(true);
          else if (open) openMenu(sibling(-1), "first");
          else titleOf(sibling(-1)).focus();
          break;
        case "ArrowRight":
          if (onTrigger) openSubmenu(focused.parentElement!, true);
          else if (open) openMenu(sibling(1), "first");
          else titleOf(sibling(1)).focus();
          break;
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
          else choose(focused, true);
          break;
        default: {
          const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
          if (open) {
            const item = letter ? items.find((it) => keyOf(it) === letter) : undefined;
            if (item) choose(item, true);
            else handled = false;
          } else {
            const target = letter ? menus.find((m) => keyOf(titleOf(m)) === letter) : undefined;
            if (target) openMenu(target, "first");
            else handled = false;
          }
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
