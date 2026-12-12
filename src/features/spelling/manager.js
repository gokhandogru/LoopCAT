import { isSpellingWithdrawn } from "./distribution.js";
import { spellingLabel } from "./labels.js";

export function createPackManager({ document, service, locale, showDialog, saveFile, confirm }) {
  const t = (key) => spellingLabel(key, locale());
  function node(tag, className = "", text = "") {
    const e = document.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  }
  function button(label, action, style = "") {
    const b = node("button", style, t(label));
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  }
  const dialog = node("dialog", "spelling-manager");
  dialog.id = "spellingManager";
  dialog.setAttribute("aria-labelledby", "spellingTitle");
  const heading = node("h2");
  heading.id = "spellingTitle";
  const header = node("header", "spell-line");
  const close = button("Close", () => dialog.close());
  header.append(heading, close);
  const target = node("section", "spell-target"),
    nav = node("nav", "spell-tabs"),
    toolbar = node("div", "spell-tools"),
    search = node("input"),
    list = node("div", "spell-list"),
    status = node("p", "spell-status");
  search.type = "search";
  search.spellcheck = false;
  search.id = "spellingSearch";
  status.setAttribute("role", "status");
  const file = node("input");
  file.type = "file";
  file.hidden = true;
  const filter = node("div", "spell-filter");
  filter.append(search);
  dialog.append(header, target, nav, toolbar, filter, list, status, file);
  document.body.append(dialog);
  let page = "Language packs",
    installedOnly = false,
    busy = false,
    limit = 40,
    projectId;
  const transfer = node("div", "spell-actions");
  header.insertBefore(transfer, close);
  function message(value = "", error = false) {
    status.classList.toggle("spell-error", error);
    status.textContent = value;
  }
  async function perform(task, cancellable = false) {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    message(t("Working…"));
    transfer.replaceChildren();
    const controller = new AbortController();
    const progress = node("progress");
    progress.setAttribute("aria-label", t("Download"));
    if (cancellable)
      transfer.append(
        progress,
        button("Cancel", () => controller.abort())
      );
    function onProgress(loaded, total) {
      if (total > 0) {
        progress.max = total;
        progress.value = loaded;
      }
    }
    try {
      const answer = await task({ signal: controller.signal, onProgress });
      message(answer || t("Ready"));
      transfer.replaceChildren();
    } catch (error) {
      message(
        controller.signal.aborted ? t("Cancelled") : error.message || t("Unable to save."),
        !controller.signal.aborted
      );
      transfer.replaceChildren();
      if (cancellable) transfer.append(button("Try again", () => perform(task, true)));
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
      render();
    }
  }
  function pick(catalog = false) {
    if (busy) return;
    file.accept = catalog ? ".json" : ".spellpack";
    file.value = "";
    file.click();
  }
  async function install(data, expected = null, signal = undefined) {
    const { persistent } = await service.install(data, expected, signal);
    return persistent
      ? t("Dictionary verified.")
      : t("Available for this session") + " · " + t("Keep the file to import it again.");
  }
  file.addEventListener("change", () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    void perform(async () => {
      if (file.accept === ".json") {
        await service.refresh(chosen);
        return t("Catalogue updated.");
      }
      return install(chosen);
    });
  });
  function installRelease(item) {
    return perform(async (options) => install(await service.download(item, options), item, options.signal), true);
  }
  function details(item, local) {
    const wrap = node("details", "spell-info");
    wrap.append(
      node("summary", "", t("Licence") + " · " + item.license),
      node("p", "", item.source),
      node("code", "", item.sha256)
    );
    if (local)
      wrap.addEventListener("toggle", () => {
        if (!wrap.open || wrap.querySelector("pre")) return;
        service
          .packFile(local)
          .then((pack) => wrap.append(node("pre", "", pack.notices)))
          .catch((error) => message(error.message, true));
      });
    return wrap;
  }
  function card(item, state) {
    const stored = state.installed.find((entry) => entry.id === item.id);
    const local = stored?.sha256 === item.sha256 ? stored : null;
    const disabled = isSpellingWithdrawn(item, state.catalog?.checkpoint);
    const active = state.selection?.active?.sha256 === item.sha256;
    const eligible = state.project && state.selection?.options.some((option) => option.id === item.id);
    const box = node("article", "spell-pack" + (active ? " spell-active" : ""));
    const copy = node("div", "spell-copy");
    const title = node("strong", "", item.title);
    title.dir = "auto";
    const version =
      "v" +
      item.version +
      " · " +
      new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(item.bytes / 1048576) +
      " MB";
    const badges = [
      disabled ? t("Withdrawn") : active ? t("Active") : local ? t("Installed") : "",
      stored && !local ? t("Installed") + " v" + stored.version : "",
      stored?.temporary ? t("Available for this session") : ""
    ].filter(Boolean);
    copy.append(
      title,
      node("div", "spell-meta", [item.locales.join(", "), item.id, version, ...badges].join(" · ")),
      details(item, disabled ? null : local)
    );
    const actions = node("div", "spell-actions");
    if (!disabled) {
      if (eligible && !active && state.selection?.selected?.id !== item.id)
        actions.append(button("Use for this project", () => perform(() => service.choose(item)), "primary"));
      if (state.source && !local)
        actions.append(button(stored ? "Update" : "Download and install", () => installRelease(item), "primary"));
      if (state.source || local)
        actions.append(
          button("Save pack file", () =>
            perform(async (options) => {
              const bytes = await service.download(item, options);
              options.signal.throwIfAborted();
              saveFile(item.id + "-" + item.version + ".spellpack", bytes, "application/octet-stream");
              return t("Saved");
            }, true)
          )
        );
    }
    if (stored)
      actions.append(
        button(
          "Remove",
          () => {
            if (confirm(t("Remove this dictionary?") + " " + stored.title))
              void perform(() => service.remove(stored.id));
          },
          "spell-remove"
        )
      );
    box.append(copy, actions);
    return box;
  }
  function renderList() {
    const state = service.view(),
      query = search.value.trim().toLocaleLowerCase(locale());
    const matches = (text) => text.toLocaleLowerCase(locale()).includes(query);
    list.replaceChildren();
    let rows;
    if (page === "Language packs") {
      const selected = new Set(state.selection?.options.map((item) => item.id));
      const entries = new Map(state.installed.map((item) => [item.id, item]));
      if (!installedOnly) for (const item of state.catalog?.releases || []) entries.set(item.id, item);
      const names = new Intl.DisplayNames(locale(), { type: "language" });
      rows = [...entries.values()]
        .filter(
          (item) =>
            !query ||
            matches([item.title, item.id, ...item.locales, ...item.locales.map((code) => names.of(code))].join(" "))
        )
        .sort(
          (a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)) || a.title.localeCompare(b.title, locale())
        );
      for (const row of rows.slice(0, limit)) list.append(card(row, state));
    } else {
      const personal = page === "Personal dictionary";
      rows = (personal ? state.personal : state.project?.spelling?.words || [])
        .filter(matches)
        .sort((a, b) => a.localeCompare(b, locale()));
      for (const word of rows.slice(0, limit)) {
        const line = node("div", "spell-line spell-word"),
          label = node("bdi", "", word);
        const remove = button(
          "Remove",
          () =>
            perform(async () => {
              await service.word(personal ? "personal" : "project", word, true);
            }),
          "spell-remove"
        );
        remove.setAttribute("aria-label", t("Remove word") + " " + word);
        line.append(label, remove);
        list.append(line);
      }
    }
    if (!rows.length)
      list.append(node("p", "spell-empty", t(page !== "Language packs" && !query ? "No words yet" : "No matches")));
    if (limit < rows.length)
      list.append(
        button("Next", () => {
          limit += 40;
          renderList();
        })
      );
  }
  function choosePage(key) {
    page = key;
    search.value = "";
    limit = 40;
    list.scrollTop = 0;
    message();
    render();
    search.focus();
  }
  function render() {
    if (!dialog.open) return;
    const state = service.view(),
      sel = state.selection;
    if (projectId !== state.project?.id) {
      page = "Language packs";
      projectId = state.project?.id;
      search.value = "";
    }
    heading.textContent = t("Spelling");
    close.textContent = t("Close");
    target.replaceChildren();
    if (state.project) {
      const summary = sel?.selected?.title || state.project.spelling?.locale || sel?.locale;
      const hint = {
        choose: "Select a dictionary for this project.",
        missing: "Dictionary missing",
        ready: "Active",
        unavailable: "No matching dictionary",
        failed: "Could not load the dictionary.",
        loading: "Working…"
      }[state.status];
      target.append(
        node("strong", "", state.project.name),
        node(
          "span",
          "spell-meta",
          [t("Project language") + " · " + (sel?.locale || state.project.targetLang), summary, t(hint || "Working…")]
            .filter(Boolean)
            .join("   /   ")
        )
      );
      if (sel?.active?.temporary)
        target.append(
          node("small", "", t("Available for this session") + " · " + t("Keep the file to import it again."))
        );
    } else target.append(node("strong", "", t("All languages")));
    nav.replaceChildren();
    toolbar.replaceChildren();
    for (const key of ["Language packs", "Project dictionary", "Personal dictionary"]) {
      const tab = button(key, () => choosePage(key));
      tab.setAttribute("aria-pressed", String(key === page));
      tab.disabled = key !== "Language packs" && !state.project;
      nav.append(tab);
    }
    if (page === "Language packs") {
      const only = button("Installed", () => {
        installedOnly = !installedOnly;
        limit = 40;
        render();
      });
      only.setAttribute("aria-pressed", String(installedOnly));
      toolbar.append(only);
      toolbar.append(button("Install from file", () => pick(), "primary"));
      if (state.source)
        toolbar.append(
          button("Refresh catalogue", () =>
            perform(async (options) => {
              await service.refresh(null, options);
              return t("Catalogue updated.");
            }, true)
          )
        );
      toolbar.append(button("Import catalogue", () => pick(true)));
      if (!state.source && !status.textContent) message(t("Use a downloaded pack file to install offline."));
    } else {
      const personal = page === "Personal dictionary",
        word = node("input"),
        form = node("form", "spell-add");
      word.maxLength = 256;
      word.placeholder = t("New word");
      word.setAttribute("aria-label", word.placeholder);
      word.dir = "auto";
      word.required = true;
      const add = node("button", "primary", t("Add word"));
      add.type = "submit";
      form.append(word, add);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void perform(async () => {
          const saved = await service.word(personal ? "personal" : "project", word.value);
          search.value = "";
          return t(saved ? "Saved" : "Available for this session");
        });
      });
      toolbar.append(
        node(
          "span",
          "spell-meta",
          t(personal ? "All projects in this language" : "This project only") + " · " + state.language
        ),
        form
      );
    }
    search.placeholder = t(page === "Language packs" ? "Search languages" : "Search words");
    search.setAttribute("aria-label", search.placeholder);
    renderList();
    if (state.error && !busy) message(state.error, true);
  }
  search.addEventListener("input", () => {
    limit = 40;
    list.scrollTop = 0;
    renderList();
  });
  function open() {
    if (!dialog.open) {
      showDialog(dialog, search);
      message();
      installedOnly = false;
      choosePage("Language packs");
    } else render();
  }
  return {
    open,
    render,
    pick: () => {
      open();
      pick();
    },
    installItem: (item) => {
      open();
      void installRelease(item);
    }
  };
}
