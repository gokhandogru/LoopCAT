import { createSpellingService } from "./service.js";
import { createPackManager } from "./manager.js";
import { installLiveSpelling } from "./live-editor.js";
import { liveLabel } from "./live-labels.js";
import { spellingLabel } from "./labels.js";
import { protectedRanges } from "./rules.js";

export function installSpelling(options) {
  const { document, session, locale, targetTags, application } = options;
  const t = (key) => spellingLabel(key, locale());
  function node(tag, className = "", text = "") {
    const e = document.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  }
  function button(label, fn, style = "") {
    const el = node("button", style, t(label));
    el.type = "button";
    el.addEventListener("click", fn);
    return el;
  }
  const segmentAt = (i) => session.getSegments()[i];
  const service = createSpellingService({ ...options, notify });
  const manager = createPackManager({ ...options, service });
  const live = installLiveSpelling({
    document,
    check: service.check,
    suggest: service.suggest,
    ignoreOnce: service.ignoreOnce,
    addWord: async ({ scope, word }) => {
      if (!(await service.word(scope, word))) options.status(t("Available for this session"));
    },
    protectedRanges: ({ index, text }) => protectedRanges(text, segmentAt(index), targetTags),
    canEdit: ({ index }) => {
      const s = segmentAt(index);
      return Boolean(s && !s.locked && s.structure?.editable !== false);
    },
    getContext: () => service.epoch,
    translate: (text) => liveLabel(text, locale()),
    clipboardAction: options.clipboardAction,
    onError: (e) => {
      if (e.name !== "AbortError") options.status(e.message);
    }
  });
  const entries = [];
  for (const [id, before] of [
    ["spellingPacksBtn", "aboutBtn"],
    ["segmentSpellingBtn", "runQaBtn"]
  ]) {
    const anchor = document.getElementById(before);
    if (!anchor) continue;
    const item = button("Spelling", () => {
      const menu = item.closest("details");
      if (menu) menu.open = false;
      manager.open();
    });
    item.id = id;
    item.setAttribute("aria-haspopup", "dialog");
    anchor.before(item);
    entries.push(item);
  }
  const prompt = node("aside", "spell-prompt");
  prompt.id = "spellingPrompt";
  prompt.hidden = true;
  prompt.setAttribute("aria-live", "polite");
  document.body.append(prompt);
  const panel = node("section", "spell-qa"),
    bar = node("div", "spell-qa-actions"),
    caption = node("p", "spell-meta");
  panel.id = "spellingQa";
  caption.setAttribute("role", "status");
  const findings = node("div", "spell-findings"),
    pager = node("div", "spell-line"),
    progress = node("progress");
  let page = 0;
  const start = button("Check project spelling", () => {
    const state = service.view();
    if (state.scan.status === "running") service.cancel();
    else if (state.status !== "ready") manager.open();
    else {
      page = 0;
      void service.scan().catch((e) => options.status(e.message));
    }
  });
  start.id = "scanProjectSpelling";
  const manage = button("Language packs", manager.open);
  manage.setAttribute("aria-haspopup", "dialog");
  bar.append(start, manage);
  panel.append(bar, caption, progress, findings, pager);
  document.getElementById("qaResults")?.before(panel);
  const dismissed = new Set();
  function showPrompt() {
    const state = service.view(),
      { project, selection, status } = state;
    const key = [project?.id, selection?.locale, selection?.selected?.id, status].join("/");
    const visible = project && ["editor", "project"].includes(application.getState().navigation.view);
    prompt.hidden = !visible || dismissed.has(key) || !["choose", "missing", "failed", "unavailable"].includes(status);
    if (prompt.hidden || (prompt.dataset.key === key && prompt.lang === locale())) return;
    prompt.dataset.key = key;
    prompt.lang = locale();
    const item = selection?.selected;
    const label = {
      choose: "Choose a dictionary",
      missing: "Dictionary missing",
      failed: "Could not load the dictionary.",
      unavailable: "No matching dictionary"
    }[status];
    const title = node(
      "strong",
      "",
      t(label) + " · " + (item?.title || project.spelling?.locale || selection?.locale || project.targetLang)
    );
    const actions = node("div", "spell-actions");
    if (item && state.source) actions.append(button("Download", () => manager.installItem(item), "primary"));
    else
      actions.append(button(status === "choose" ? "Choose a dictionary" : "Language packs", manager.open, "primary"));
    actions.append(
      button("Install from file", manager.pick),
      button("Later", () => {
        dismissed.add(key);
        prompt.hidden = true;
      })
    );
    prompt.replaceChildren(title, node("div", "spell-meta", t("Spelling not checked")), actions);
  }
  async function jump(issue) {
    if (service.view().scan.status !== "complete") return;
    await options.jump(issue);
    const segment = segmentAt(issue.index);
    if (segment?.id !== issue.segmentId || segment.target !== issue.text) {
      service.change(issue.index);
      return;
    }
    const field = document.querySelector(
      '#segmentBody tr[data-index="' + issue.index + '"] .target-cell :is(.target-editor, textarea)'
    );
    if (!field || field.value !== issue.text || field.readOnly || field.disabled) return;
    field.focus();
    field.setSelectionRange(issue.start, issue.end);
    await live.menuFor(field, issue.start);
  }
  function renderScan() {
    const { scan, project, status } = service.view();
    const running = scan.status === "running";
    start.disabled = !project || status === "loading";
    start.textContent = t(running ? "Cancel" : "Check project spelling");
    manage.textContent = t("Language packs");
    panel.setAttribute("aria-label", t("Spelling"));
    progress.hidden = !running;
    progress.max = scan.total || 1;
    progress.value = scan.done;
    progress.setAttribute("aria-label", t("Checking spelling"));
    if (!running && scan.status !== "complete") page = 0;
    const total = scan.findings.length;
    const text = running
      ? t("Checking spelling") + " · " + scan.done + " / " + scan.total
      : scan.status === "complete"
        ? total
          ? t("Spelling warnings") + " · " + total
          : t("No spelling warnings")
        : scan.status === "cancelled"
          ? t("Scan cancelled")
          : scan.status === "changed"
            ? t("Text changed. Run again.")
            : t("Spelling not checked");
    caption.textContent = text;
    pager.replaceChildren();
    findings.replaceChildren();
    if (!total) return;
    page = Math.min(page, Math.ceil(total / 20) - 1);
    scan.findings.slice(page * 20, page * 20 + 20).forEach((issue) => {
      const row = button("Go to segment", () => {
        void jump(issue).catch((e) => options.status(e.message));
      });
      row.replaceChildren(
        node("bdi", "", issue.word),
        node(
          "span",
          "spell-meta",
          [issue.documentName, t("Segment") + " " + (issue.index + 1)].filter(Boolean).join(" · ")
        )
      );
      findings.append(row);
    });
    if (total > 20) {
      const move = (count) => {
        page += count;
        renderScan();
        findings.scrollTop = 0;
        findings.firstElementChild?.focus();
      };
      const prev = button("Previous", () => move(-1)),
        next = button("Next", () => move(1));
      prev.disabled = !page;
      next.disabled = (page + 1) * 20 >= total;
      pager.append(prev, node("span", "", page + 1 + " / " + Math.ceil(total / 20)), next);
    }
  }
  function notify(full = true) {
    if (full) {
      live.refresh();
      manager.render();
      showPrompt();
    }
    renderScan();
  }
  function language() {
    for (const entry of entries) entry.textContent = t("Spelling");
    notify();
  }
  document.addEventListener(
    "input",
    (event) => {
      if (event.target.matches?.(".target-editor, #segmentBody .target-cell textarea"))
        service.change(Number(event.target.closest("tr[data-index]")?.dataset.index));
    },
    true
  );
  session.subscribe((next, previous, patch) => {
    if ("project" in patch) void service.sync();
    if ("segments" in patch && next.segments !== previous.segments) service.change(-1);
  });
  application.subscribe((next, previous) => {
    if (next.navigation.view !== previous.navigation.view) showPrompt();
  });
  document.defaultView.addEventListener("loopcat:localechange", language);
  language();
  return { scan: service.scan, open: manager.open };
}
