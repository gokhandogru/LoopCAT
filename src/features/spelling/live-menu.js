/** A transient keyboard menu. Never put menu markup inside a target editor. */
export function createSpellingMenu(document, translate) {
  const win = document.defaultView;
  let current = null;

  function close(restoreFocus = false) {
    if (!current) return;
    const { editor, menu, controller } = current;
    current = null;
    controller.abort();
    menu.remove();
    if (restoreFocus && editor.isConnected) editor.focus({ preventScroll: true });
  }

  function open({ editor, word, anchor, suggestions, choose }) {
    close();
    const menu = document.createElement("div");
    const controller = new win.AbortController();
    const signal = controller.signal;
    current = { editor, menu, controller };
    menu.className = "spelling-live-menu";
    menu.setAttribute("role", "menu");
    const title = translate("Spelling suggestions");
    menu.setAttribute("aria-label", title + " " + word);
    const heading = document.createElement("div");
    heading.className = "spelling-live-heading";
    heading.textContent = suggestions.length ? title : translate("No spelling suggestions");
    const label = document.createElement("bdi");
    label.textContent = word;
    label.lang = editor.lang;
    heading.append(" · ", label);
    menu.append(heading);
    const items = [];
    function button(text, action, replacement = "") {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.dataset.action = action;
      if (replacement) {
        item.lang = editor.lang;
        item.dir = "auto";
      }
      item.textContent = text;
      item.addEventListener(
        "click",
        () => {
          close(true);
          choose(action, replacement);
        },
        { signal }
      );
      items.push(item);
      menu.append(item);
    }
    for (const suggestion of suggestions) button(suggestion, "replace", suggestion);
    button(translate("Ignore once"), "ignore");
    button(translate("Add to project dictionary"), "project");
    button(translate("Add to personal dictionary"), "personal");
    button(translate("Copy"), "copy");
    button(translate("Paste"), "paste");
    (editor.closest("dialog[open]") || document.body).append(menu);
    const left = win.getComputedStyle(editor).direction === "rtl" ? anchor.right - menu.offsetWidth : anchor.left;
    const top =
      anchor.bottom + menu.offsetHeight > win.innerHeight - 8 ? anchor.top - menu.offsetHeight : anchor.bottom;
    menu.style.left = Math.max(8, Math.min(left, win.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(top, win.innerHeight - menu.offsetHeight - 8)) + "px";
    const outside = (event) => {
      if (!menu.contains(event.target)) close();
    };
    for (const type of ["pointerdown", "focusin", "scroll"])
      document.addEventListener(type, outside, { capture: true, signal });
    win.addEventListener("resize", () => close(), { signal });
    win.addEventListener("blur", () => close(), { signal });
    menu.addEventListener(
      "keydown",
      (event) => {
        event.stopPropagation();
        if (event.key === "Escape" || event.key === "Tab") {
          if (event.key === "Escape") event.preventDefault();
          close(true);
        } else if (["Home", "End", "ArrowDown", "ArrowUp"].includes(event.key)) {
          event.preventDefault();
          const index = items.indexOf(document.activeElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[next].focus();
        }
      },
      { signal }
    );
    items[0].focus({ preventScroll: true });
  }
  return { open, close, owns: (editor) => current?.editor === editor };
}
