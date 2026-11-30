(function publishLoopCatFocusController() {
  window.CatHan = window.CatHan || {};

  const FOCUSABLE_SELECTOR = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "details > summary:first-of-type",
    "[tabindex]:not([tabindex='-1'])"
  ].join(",");

  function isExposedByDetails(element) {
    for (
      let parent = element.parentElement?.closest("details:not([open])");
      parent;
      parent = parent.parentElement?.closest("details:not([open])")
    ) {
      if (!parent.querySelector(":scope > summary:first-of-type")?.contains(element)) return false;
    }
    return true;
  }

  function visibleFocusableElements(container) {
    if (!container?.querySelectorAll) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.hidden &&
        element.getAttribute("aria-hidden") !== "true" &&
        !element.closest?.("[inert]") &&
        isExposedByDetails(element) &&
        element.getClientRects().length > 0
    );
  }

  function createFocusController() {
    const returnTargets = new WeakMap();
    const keydownHandlers = new WeakMap();

    function open(surface, options = {}) {
      if (!surface) return;
      const active = options.returnTarget || document.activeElement;
      if (active && active !== document.body && typeof active.focus === "function") {
        returnTargets.set(surface, active);
      }
      const handler = (event) => {
        if (event.key !== "Tab") return;
        const focusable = visibleFocusableElements(surface);
        if (!focusable.length) {
          event.preventDefault();
          surface.focus?.();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || !surface.contains(document.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };
      surface.addEventListener("keydown", handler);
      keydownHandlers.set(surface, handler);
      queueMicrotask(() => {
        const requested = typeof options.initialFocus === "function" ? options.initialFocus() : options.initialFocus;
        const target = requested || visibleFocusableElements(surface)[0] || surface;
        if (target === surface && !surface.hasAttribute("tabindex")) surface.setAttribute("tabindex", "-1");
        target?.focus?.({ preventScroll: true });
      });
    }

    function close(surface, options = {}) {
      if (!surface) return;
      const handler = keydownHandlers.get(surface);
      if (handler) surface.removeEventListener("keydown", handler);
      keydownHandlers.delete(surface);
      const returnTarget = returnTargets.get(surface);
      returnTargets.delete(surface);
      if (options.restore === false) return;
      if (returnTarget?.isConnected && typeof returnTarget.focus === "function") {
        const restore = () => {
          if (!returnTarget.isConnected) return;
          returnTarget.focus({ preventScroll: true });
          if (document.activeElement === returnTarget) return;
          // Responsive overflow menus can hide the original dialog opener.
          // Return to its nearest visible menu trigger without reopening menus.
          for (let menu = returnTarget.closest?.("details"); menu; menu = menu.parentElement?.closest("details")) {
            const trigger = menu.querySelector(":scope > summary");
            trigger?.focus({ preventScroll: true });
            if (document.activeElement === trigger) return;
          }
        };
        restore();
        queueMicrotask(restore);
      }
    }

    function showModal(dialog, options = {}) {
      if (!dialog || dialog.open || typeof dialog.showModal !== "function") return false;
      dialog.showModal();
      open(dialog, options);
      dialog.addEventListener("close", () => close(dialog), { once: true });
      return true;
    }

    return Object.freeze({ open, close, showModal, visibleFocusableElements });
  }

  window.CatHan.focusController = Object.freeze({ createFocusController, visibleFocusableElements });
})();
