import { plainSuggestion, reusableTarget, suggestionContext } from "./translation-safety.js";

/**
 * Owns concordance keyword selection, linked-TM search, safe result rendering,
 * target insertion intent, and overlay lifecycle. Repository, localization,
 * resource selection, target commands, and browser DOM primitives are injected.
 *
 * @param {{
 *   elements: { overlay: any, closeButton: any, meta: any, results: any, openButton?: any, queryInput?: any, scopeSelect?: any, resourceSelect?: any, searchButton?: any, pages?: any },
 *   session: { getProject: () => any, getSegment?: () => any, selection?: (segment: any) => {start: number, end: number} },
 *   navigation: { getView: () => string },
 *   tm: { listEntries: () => Promise<any[]>, getNames: () => string[], getLinks?: () => any[], search?: (options: object) => Promise<{items:any[], next?:object}> },
 *   resources: { summary: () => any },
 *   languages: { display: () => string },
 *   localization: { label: (key: string, values?: object) => string, source: (text: string) => string, sourceHtml: (text: string) => string },
 *   text: { normalizeCase: (text: string) => string, escapeHtml: (text: any) => string, escapeRegExp: (text: string) => string },
 *   safeHtml: { replace: (element: any, html: string) => unknown },
 *   target: { insert: (target: string, provenance: object) => unknown },
 *   status: { set: (message: string, mode?: string) => void },
 *   dom: { getSelection: () => any, getActiveElement: () => any, createElement: (tagName: string) => any, createFragment: () => any }
 * }} options
 */
export function createConcordanceController(options) {
  const elements = options?.elements;
  const session = options?.session;
  const navigation = options?.navigation;
  const tm = options?.tm;
  const resources = options?.resources;
  const languages = options?.languages;
  const localization = options?.localization;
  const text = options?.text;
  const safeHtml = options?.safeHtml;
  const target = options?.target;
  const status = options?.status;
  const dom = options?.dom;
  if (
    !elements?.overlay?.classList ||
    typeof elements.overlay.addEventListener !== "function" ||
    typeof elements.overlay.removeEventListener !== "function" ||
    typeof elements?.closeButton?.addEventListener !== "function" ||
    typeof elements.closeButton.removeEventListener !== "function" ||
    typeof elements?.results?.replaceChildren !== "function"
  ) {
    throw new TypeError("ConcordanceController requires overlay elements.");
  }
  if (
    typeof session?.getProject !== "function" ||
    typeof navigation?.getView !== "function" ||
    typeof tm?.listEntries !== "function" ||
    typeof tm?.getNames !== "function" ||
    typeof resources?.summary !== "function" ||
    typeof languages?.display !== "function"
  ) {
    throw new TypeError("ConcordanceController requires session, TM, resource, and language boundaries.");
  }
  if (
    typeof localization?.label !== "function" ||
    typeof localization?.source !== "function" ||
    typeof localization?.sourceHtml !== "function" ||
    typeof text?.normalizeCase !== "function" ||
    typeof text?.escapeHtml !== "function" ||
    typeof text?.escapeRegExp !== "function" ||
    typeof safeHtml?.replace !== "function" ||
    typeof target?.insert !== "function" ||
    typeof status?.set !== "function"
  ) {
    throw new TypeError("ConcordanceController requires presentation and target-insertion boundaries.");
  }
  if (
    typeof dom?.getSelection !== "function" ||
    typeof dom?.getActiveElement !== "function" ||
    typeof dom?.createElement !== "function" ||
    typeof dom?.createFragment !== "function"
  ) {
    throw new TypeError("ConcordanceController requires browser DOM boundaries.");
  }

  let mounted = false;
  let activeIndex = 0;
  let searchVersion = 0;
  let visibleButtons = [];
  let returnTarget = null;
  let activeRequest;
  let editorContext = "";
  let editorSelection = null;
  const context = () => {
    const segment = session.getSegment?.();
    return JSON.stringify([suggestionContext(session.getProject(), segment), segment?.target, segment?.status]);
  };
  const handleSearchClick = () => void search();

  function selectedKeyword() {
    const selection = dom.getSelection()?.toString().trim();
    if (selection) return selection.replace(/\s+/g, " ");
    const active = dom.getActiveElement();
    if (active?.matches?.(".target-editor") || active?.tagName === "TEXTAREA" || active?.tagName === "INPUT") {
      const value = active.value || "";
      const selected = value.slice(active.selectionStart || 0, active.selectionEnd || 0).trim();
      if (selected) return selected.replace(/\s+/g, " ");
    }
    return "";
  }

  function highlight(textValue, keyword) {
    const escaped = text.escapeHtml(textValue);
    const pattern = new RegExp(text.escapeRegExp(text.escapeHtml(keyword)), "gi");
    return escaped.replace(pattern, (match) => `<mark>${match}</mark>`);
  }

  function close() {
    searchVersion++;
    activeRequest?.abort();
    clearPages();
    elements.overlay.classList.add("hidden");
    if (elements.overlay.open) elements.overlay.close();
    elements.results.replaceChildren();
    visibleButtons = [];
    activeIndex = 0;
    returnTarget?.focus?.();
  }

  function clearPages() {
    if (!elements.pages) return;
    elements.pages.hidden = true;
    elements.pages.replaceChildren();
  }

  function renderPages(keyword, history, next, version) {
    if (!elements.pages || (!next && history.length === 1)) return;
    const makeButton = (label, enabled, nextHistory) => {
      const button = dom.createElement("button");
      button.type = "button";
      button.disabled = !enabled;
      button.textContent = label;
      button.addEventListener("click", () => {
        if (version === searchVersion) void search(keyword, nextHistory);
      });
      return button;
    };
    const page = dom.createElement("span");
    page.textContent = localization.source("Page") + " " + history.length;
    elements.pages.replaceChildren(
      makeButton(localization.source("Previous page"), history.length > 1, history.slice(0, -1)),
      page,
      makeButton(localization.source("Next page"), Boolean(next), [...history, next])
    );
    elements.pages.hidden = false;
  }

  function reveal() {
    elements.overlay.classList.remove("hidden");
    if (!elements.overlay.open) elements.overlay.showModal?.();
  }

  function syncActive(focus = true) {
    if (!visibleButtons.length) return;
    activeIndex = Math.max(0, Math.min(activeIndex, visibleButtons.length - 1));
    visibleButtons.forEach((button, index) => {
      const active = index === activeIndex;
      button.classList?.toggle?.("active", active);
      button.setAttribute?.("aria-current", String(active));
    });
    if (focus) visibleButtons[activeIndex]?.focus?.();
  }

  function selectedResourceEntries(entries) {
    const hasResourceLinks = typeof tm.getLinks === "function";
    const links = hasResourceLinks ? (tm.getLinks() || []).filter((link) => link.lookup !== false) : [];
    if (hasResourceLinks && !links.length) return [];
    const allowedNames = new Set(
      hasResourceLinks
        ? links
            .filter((link) => !link.resourceId)
            .map((link) => link.cachedName || link.name)
            .filter(Boolean)
        : tm.getNames()
    );
    const allowedIds = new Set(
      links
        .filter((link) => link.lookup !== false)
        .map((link) => link.resourceId)
        .filter(Boolean)
    );
    const selectedResourceId = elements.resourceSelect?.value || "";
    return entries.filter(
      (entry) =>
        (allowedIds.has(entry.resourceId) ||
          ((!entry.resourceId || !hasResourceLinks) && allowedNames.has(entry.tmName))) &&
        (!selectedResourceId || entry.resourceId === selectedResourceId)
    );
  }

  function renderResourceOptions() {
    if (!elements.resourceSelect?.replaceChildren) return;
    const current = elements.resourceSelect.value;
    const all = dom.createElement("option");
    all.value = "";
    all.textContent = localization.source("All linked TMs");
    const options = (typeof tm.getLinks === "function" ? tm.getLinks() : [])
      .filter((link) => link.lookup !== false)
      .map((link) => {
        const option = dom.createElement("option");
        option.value = link.resourceId || "";
        option.textContent = link.cachedName || link.name;
        return option;
      });
    elements.resourceSelect.replaceChildren(all, ...options);
    if (options.some((option) => option.value === current)) elements.resourceSelect.value = current;
  }

  async function search(keyword = elements.queryInput?.value || selectedKeyword(), history = [undefined]) {
    const project = session.getProject();
    if (!project) return;
    const version = ++searchVersion;
    activeRequest?.abort();
    const request = (activeRequest = new AbortController());
    clearPages();
    keyword = String(keyword || "")
      .trim()
      .replace(/\s+/g, " ");
    if (!keyword) {
      if (elements.queryInput) {
        visibleButtons = [];
        elements.results.replaceChildren();
        elements.results.removeAttribute?.("role");
        elements.meta.textContent = languages.display();
        elements.queryInput.value = "";
        reveal();
        elements.queryInput.focus();
        return;
      }
      status.set("Select source or target text, then press F4 or Ctrl/Cmd+Shift+K.", "dirty");
      return;
    }
    if (elements.queryInput) elements.queryInput.value = keyword;
    const query = text.normalizeCase(keyword);
    const scope = elements.scopeSelect?.value || "both";
    let results;
    if (tm.search) {
      visibleButtons = [];
      elements.results.replaceChildren();
      elements.meta.textContent = localization.source("Searching translation memories…");
      reveal();
      try {
        const page = await tm.search({
          query: keyword,
          sourceLang: project.sourceLang,
          targetLang: project.targetLang,
          side: scope,
          resourceId: elements.resourceSelect?.value,
          resourceLinks: tm.getLinks?.() || [],
          cursor: history.at(-1),
          signal: request.signal
        });
        if (version !== searchVersion || editorContext !== context()) return;
        results = page.items;
        renderPages(keyword, history, page.next, version);
      } catch (error) {
        if (version !== searchVersion) return;
        elements.meta.textContent = localization.source("Concordance search failed.");
        status.set(error.message, "dirty");
        return;
      }
    } else {
      const entries = await tm.listEntries();
      if (version !== searchVersion || session.getProject()?.id !== project.id) return;
      results = selectedResourceEntries(entries)
        .filter((entry) => entry.sourceLang === project.sourceLang && entry.targetLang === project.targetLang)
        .filter(
          (entry) =>
            (scope !== "target" && text.normalizeCase(entry.source).includes(query)) ||
            (scope !== "source" && text.normalizeCase(entry.target).includes(query))
        )
        .sort(
          (left, right) =>
            new Date(right.updatedAt || right.createdAt || 0).getTime() -
            new Date(left.updatedAt || left.createdAt || 0).getTime()
        );
    }
    elements.meta.textContent = localization.label("concordanceResultSummary", {
      keyword,
      resource: resources.summary().tmLabel,
      pair: languages.display(),
      count: results.length
    });
    if (!results.length) {
      visibleButtons = [];
      elements.results.removeAttribute?.("role");
      safeHtml.replace(
        elements.results,
        `<div class="muted">${localization.sourceHtml("No TM units contain this keyword.")}</div>`
      );
    } else {
      const fragment = dom.createFragment();
      visibleButtons = [];
      elements.results.setAttribute?.("role", "list");
      elements.results.setAttribute?.("aria-label", localization.source("Concordance"));
      results.forEach((entry) => {
        const card = dom.createElement("div");
        card.className = "concordance-card";
        card.setAttribute?.("role", "listitem");
        const provenance = [...new Set([entry.tmName, entry.projectName].filter(Boolean))].join(" · ");
        safeHtml.replace(
          card,
          `
        <p class="concordance-source" dir="auto">${highlight(entry.source, keyword)}</p>
        <p class="concordance-target" dir="auto">${highlight(entry.target, keyword)}</p>
        <footer><span>${text.escapeHtml(provenance)}</span></footer>
      `
        );
        card.querySelectorAll?.(".concordance-source, .concordance-target").forEach((line) => {
          line.dir = "auto";
        });
        const value = reusableTarget(entry);
        if (!value || !plainSuggestion(value)) {
          const warning = dom.createElement("span");
          warning.textContent = localization.source("Protected codes require manual review.");
          card.querySelector("footer").append(warning);
          fragment.append(card);
          return;
        }
        function insert(atCaret) {
          if (version !== searchVersion || context() !== editorContext || reusableTarget(entry) !== value) return;
          target.insert(value, {
            channel: "concordance",
            resourceId: entry.id || "",
            ...(atCaret && editorSelection ? { atCaret: true, selection: editorSelection } : {})
          });
          close();
        }
        const insertButton = dom.createElement("button");
        insertButton.type = "button";
        insertButton.textContent = localization.source("Insert target");
        insertButton.setAttribute?.("aria-label", `${localization.source("Insert target")} · ${entry.target}`);
        insertButton.addEventListener("focus", () => {
          activeIndex = visibleButtons.indexOf(insertButton);
          syncActive(false);
        });
        insertButton.addEventListener("click", () => insert(true));
        visibleButtons.push(insertButton);
        card.querySelector("footer").append(insertButton);
        if (editorSelection) {
          insertButton.textContent = localization.source("Insert at caret");
          insertButton.setAttribute("aria-label", insertButton.textContent + " · " + value);
          const replace = dom.createElement("button");
          replace.type = "button";
          replace.textContent = localization.source("Replace target");
          replace.setAttribute("aria-label", replace.textContent + " · " + value);
          replace.addEventListener("click", () => insert(false));
          card.querySelector("footer").append(replace);
        }
        fragment.append(card);
      });
      elements.results.replaceChildren(fragment);
      elements.results.scrollTop = 0;
    }
    reveal();
    activeIndex = 0;
    syncActive();
    if (!visibleButtons.length) elements.queryInput?.focus?.();
  }

  async function open() {
    if (navigation.getView() !== "editor" || !session.getProject()) return;
    const keyword = selectedKeyword();
    returnTarget = dom.getActiveElement();
    editorContext = context();
    const segment = session.getSegment?.();
    editorSelection = segment ? session.selection?.(segment) : null;
    renderResourceOptions();
    await search(keyword);
  }

  const handleClose = () => close();
  const handleOpen = () => void open();
  const invalidate = () => {
    searchVersion++;
    activeRequest?.abort();
    visibleButtons = [];
    clearPages();
    elements.results.replaceChildren();
    elements.meta.textContent = languages.display();
  };
  const handleOverlayClick = (event) => {
    if (event.target === elements.overlay) close();
  };
  const handleKeydown = (event) => {
    if (elements.overlay.classList.contains("hidden") || event.isComposing || event.getModifierState?.("AltGraph"))
      return;
    if (event.key === "Escape") {
      event.preventDefault?.();
      close();
      return;
    }
    if (!visibleButtons.length || (event.target !== elements.overlay && !visibleButtons.includes(event.target))) return;
    if (event.key === "ArrowDown") activeIndex = (activeIndex + 1) % visibleButtons.length;
    else if (event.key === "ArrowUp") activeIndex = (activeIndex - 1 + visibleButtons.length) % visibleButtons.length;
    else if (event.key === "Home") activeIndex = 0;
    else if (event.key === "End") activeIndex = visibleButtons.length - 1;
    else if (event.key === "Enter" && visibleButtons.length) {
      event.preventDefault?.();
      visibleButtons[activeIndex]?.click?.();
      return;
    } else return;
    if (!visibleButtons.length) return;
    event.preventDefault?.();
    syncActive();
  };

  function mount() {
    if (mounted) return false;
    elements.closeButton.addEventListener("click", handleClose);
    elements.openButton?.addEventListener("click", handleOpen);
    elements.overlay.addEventListener("click", handleOverlayClick);
    elements.overlay.addEventListener("keydown", handleKeydown);
    elements.searchButton?.addEventListener?.("click", handleSearchClick);
    elements.queryInput?.addEventListener?.("keydown", handleSearchKeydown);
    elements.queryInput?.addEventListener?.("input", invalidate);
    elements.scopeSelect?.addEventListener?.("change", handleSearchClick);
    elements.resourceSelect?.addEventListener?.("change", handleSearchClick);
    mounted = true;
    return true;
  }

  function unmount() {
    if (!mounted) return false;
    elements.closeButton.removeEventListener("click", handleClose);
    elements.openButton?.removeEventListener("click", handleOpen);
    elements.overlay.removeEventListener("click", handleOverlayClick);
    elements.overlay.removeEventListener("keydown", handleKeydown);
    elements.searchButton?.removeEventListener?.("click", handleSearchClick);
    elements.queryInput?.removeEventListener?.("keydown", handleSearchKeydown);
    elements.queryInput?.removeEventListener?.("input", invalidate);
    elements.scopeSelect?.removeEventListener?.("change", handleSearchClick);
    elements.resourceSelect?.removeEventListener?.("change", handleSearchClick);
    activeRequest?.abort();
    mounted = false;
    return true;
  }

  function handleSearchKeydown(event) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    void search();
  }

  return Object.freeze({ close, handleKeydown, highlight, mount, open, search, selectedKeyword, unmount });
}
