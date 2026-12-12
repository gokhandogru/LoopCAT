import { createUi } from "./ui.js";
import { candidate, groups, inconsistent, exception, evidence, findingKey, proposedFix } from "./consistency.js";
import { protectedRow } from "./batch.js";
import { getSegmentContext } from "../editor/segment-context.js";

export function createProductivityTools(host) {
  const { document, session, apply, saveProject, scopeRows, open, translate: t, status } = host;
  const ui = createUi(host);
  const { el, row, input, select, button, dialog, paged } = ui;
  const scopes = [
    ["file", "Current file"],
    ["project", "Entire project"],
    ["visible", "Filtered segments"],
    ["selection", "Selected segments"]
  ];
  const modes = [
    ["review", "Review before applying"],
    ["auto", "Automatically fill safe repetitions"],
    ["off", "Disabled"]
  ];
  const project = session.getProject;
  const segments = session.getSegments;
  function location(s) {
    const c = getSegmentContext(s);
    return [
      s.documentName || project().documents?.find((d) => d.id === s.documentId)?.name,
      c.location || s.documentIndex + 1,
      c.key,
      c.context,
      c.note
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function card(s, panel) {
    const item = el("article", "", "pt-item");
    const jump = button("Go to segment", () => {
      panel.close();
      return open(s.id);
    });
    item.append(
      row(el("small", location(s)), jump),
      el("strong", s.source),
      el("div", s.target || "—"),
      el("small", t(s.reviewState || s.status || "empty"))
    );
    return item;
  }
  function scopePicker(panel, initial, change) {
    const scope = select("Scope", scopes, initial);
    const count = el("small");
    const update = () => {
      const rows = scopeRows(scope.value);
      const visible = new Set(scopeRows("visible").map((s) => s.id));
      count.textContent =
        rows.length + " · " + t("Outside current view") + " " + rows.filter((s) => !visible.has(s.id)).length;
      return rows;
    };
    scope.onchange = () => change(update());
    panel.tools.append(scope, count);
    update();
    return { scope, update };
  }
  function review(seed) {
    const p = project();
    const panel = dialog("Repetitions and consistency");
    const mode = select("Automatic propagation", modes, p.repetitionMode || "review");
    const saveMode = button("Save setting", async () => {
      await saveProject({ ...project(), repetitionMode: mode.value });
      status(t("Saved"), "saved");
    });
    const picker = scopePicker(panel, seed ? "file" : "project", () => draw());
    panel.tools.append(mode, saveMode);
    const family = select("Repeated source", []);
    panel.tools.append(family);
    const only = input("Conflicts only", false, "checkbox");
    const label = el("label");
    label.append(only, t("Conflicts only"));
    panel.tools.append(label);
    only.onchange = () => draw();
    function draw() {
      const rows = picker.update();
      // Keep the confirmed source visible even after automatic navigation.
      const list = groups(rows)
        .filter((g) => !only.checked || inconsistent(g))
        .sort((a, b) => Number(inconsistent(b)) - Number(inconsistent(a)));
      family.replaceChildren();
      list.forEach((g, i) => {
        const opt = el("option", (inconsistent(g) ? "⚠ " : "") + g.length + " × " + g[0].source.slice(0, 100));
        opt.value = String(i);
        family.append(opt);
        if (seed && g.some((s) => s.id === seed.id)) family.value = String(i);
      });
      function show(group, chosen) {
        panel.body.replaceChildren();
        panel.actions.replaceChildren();
        if (!group) {
          panel.body.append(el("p", t("No repetitions in this scope.")));
          return;
        }
        const copies = structuredClone(group);
        const base =
          copies.find((s) => s.id === (chosen || seed?.id) && s.status === "confirmed") ||
          copies.find((s) => s.status === "confirmed" && s.target?.trim());
        const selected = new Set();
        const applyButton = button(
          "Apply as drafts",
          async () => {
            await apply({
              projectId: p.id,
              seed: base,
              signal: panel.signal,
              reason: "repetition",
              changes: copies
                .filter((s) => selected.has(s.id))
                .map((s) => ({ id: s.id, expected: s, target: base.target }))
            });
            panel.close();
            status(t("Repetitions applied") + " · " + selected.size, "saved");
          },
          true
        );
        const update = () => {
          applyButton.textContent = t("Apply as drafts") + " (" + selected.size + ")";
          applyButton.disabled = !selected.size;
        };
        if (base) {
          const from = select(
            "Confirmed translation",
            copies
              .filter((s) => s.status === "confirmed" && s.target?.trim())
              .map((s) => [s.id, s.target + " · " + location(s)]),
            base.id
          );
          from.onchange = () => show(group, from.value);
          panel.actions.append(from, applyButton);
          if (!inconsistent(copies) && !exception(base)) {
            for (const s of copies) if (!candidate(base, s, p)) selected.add(s.id);
          }
        } else panel.actions.append(el("span", t("Confirm a translation to reuse it.")));
        update();
        const neighbors = new Map();
        const all = segments();
        all.forEach((s, i) =>
          neighbors.set(
            s.id,
            [all[i - 1], all[i + 1]]
              .filter((x) => x?.documentId === s.documentId)
              .map((x) => x.source)
              .join(" … ")
          )
        );
        paged(panel, copies, (s) => {
          const item = card(s, panel);
          item.append(el("small", neighbors.get(s.id)));
          if (s.id === base?.id) item.append(el("strong", t("Confirmed translation")));
          else if (base) {
            const why = candidate(base, s, p);
            const box = input("Apply as drafts", selected.has(s.id), "checkbox");
            box.disabled = !!why && why !== "Different context";
            box.onchange = () => {
              if (box.checked) selected.add(s.id);
              else selected.delete(s.id);
              update();
            };
            item.append(row(box, el("span", t(why || "Apply as drafts"))));
          }
          if (s.target?.trim() && !protectedRow(s)) {
            const reason = input("Reason", s.consistencyException?.reason || "");
            item.append(
              row(
                reason,
                button(exception(s) ? "Reopen" : "Keep different in this context", async () => {
                  if (!exception(s) && !reason.value.trim()) throw Error("Enter a reason.");
                  await apply({
                    projectId: p.id,
                    reason: "consistency",
                    changes: [
                      {
                        id: s.id,
                        expected: s,
                        consistencyException: exception(s)
                          ? null
                          : { evidence: evidence(s), reason: reason.value.trim() }
                      }
                    ]
                  });
                  draw();
                })
              )
            );
          }
          return item;
        });
      }
      family.onchange = () => show(list[Number(family.value)]);
      family.onchange();
    }
    draw();
  }
  let notice;
  session.subscribe?.((next, previous) => {
    if (next.project?.id !== previous.project?.id) {
      notice?.remove();
      for (const d of document.querySelectorAll("dialog.pt-dialog[open]")) d.close();
    }
  });
  async function confirmed(p, segment) {
    notice?.remove();
    if (p.id !== project()?.id || p.repetitionMode === "off" || !segment.target?.trim()) return;
    const rows = segments().filter((s) => s.source === segment.source);
    const repeats = groups(rows).find((g) => g.some((r) => r.id === segment.id));
    if (!repeats) return;
    const seed = structuredClone(segment);
    const manual = () => review(seed);
    notice = button("Review repetitions", manual);
    notice.textContent += " · " + (repeats.length - 1);
    notice.className = "pt-repeats";
    notice.id = "reviewRepetitions";
    document.querySelector("#editorView .progress-wrap")?.after(notice);
    const currentNotice = notice;
    currentNotice.addEventListener("click", () => currentNotice.remove(), { once: true });
    const changes = repeats
      .filter((r) => r.documentId === seed.documentId && !candidate(seed, r, p))
      .map((s) => ({ id: s.id, expected: structuredClone(s), target: seed.target }));
    if (p.repetitionMode === "auto" && changes.length && !exception(seed) && !inconsistent(repeats)) {
      try {
        await apply({ projectId: p.id, seed, changes, reason: "repetition" });
        status(t("Repetitions applied") + " · " + changes.length + " · " + t("Undo"), "saved");
      } catch (e) {
        if (p.id === project()?.id) status(t(e.message), "dirty");
      }
    }
  }

  function quality() {
    const p = project();
    const panel = dialog("QA workspace");
    let ticket = 0;
    const group = select("Group by", [
      ["type", "Category"],
      ["document", "File"],
      ["severity", "Severity"],
      ["cause", "Repeated cause"]
    ]);
    const views = select("Saved views", [
      ["", "Saved views"],
      ...(p.savedViews || []).map((v, i) => [String(i), v.name])
    ]);
    const viewName = input("View name");
    const filter = select("Issue filter", [["", "All issues"]]);
    const picker = scopePicker(panel, "project", () => {
      ticket++;
      group.onchange = null;
      filter.onchange = null;
      panel.body.replaceChildren();
      panel.actions.replaceChildren();
    });
    panel.tools.append(
      group,
      filter,
      button("Run QA checks", run, true),
      views,
      viewName,
      button("Save view", async () => {
        const name = viewName.value.trim();
        if (!name) throw Error("Enter a name.");
        const view = {
          name,
          group: group.value,
          scope: picker.scope.value,
          issue: filter.value,
          filters: host.filters()
        };
        const next = [...(project().savedViews || []).filter((v) => v.name !== name), view];
        await saveProject({ ...project(), savedViews: next });
        panel.close();
        quality();
      }),
      button("Delete view", async () => {
        if (views.value === "") return;
        await saveProject({ ...project(), savedViews: p.savedViews.filter((_, i) => String(i) !== views.value) });
        panel.close();
        quality();
      })
    );
    views.onchange = async () => {
      const v = p.savedViews?.[views.value];
      if (!v) return;
      viewName.value = v.name;
      group.value = v.group;
      picker.scope.value = v.scope;
      host.applyFilters(v.filters);
      await run(null, v.issue);
    };
    async function run(_event, issue = "") {
      const id = ++ticket;
      const rows = structuredClone(picker.update());
      panel.body.replaceChildren(el("p", t("Checking…")));
      panel.actions.replaceChildren();
      if (!rows.length) {
        panel.body.replaceChildren(el("p", t("No segments in this scope.")));
        return;
      }
      const byId = new Map(rows.map((s) => [s.id, s]));
      const results = await host.qa({ rows });
      if (!panel.root.open || id !== ticket || project()?.id !== p.id) return;
      if (!results) {
        panel.body.replaceChildren(el("p", t("QA checks failed")));
        return;
      }
      const checks = results.filter((c) => byId.has(c.segmentId));
      function key(check) {
        if (group.value === "severity") return t(check.severity);
        if (group.value === "cause") return host.message(check);
        if (group.value === "document") return byId.get(check.segmentId).documentName || check.documentId;
        return t(check.type);
      }
      function render() {
        const match = checks.filter((c) => !filter.value || key(c) === filter.value);
        const fixes = new Map();
        for (const c of match) {
          const s = byId.get(c.segmentId);
          const target = proposedFix(c, s);
          if (target !== null) fixes.set(s.id, { id: s.id, expected: s, target });
        }
        panel.actions.replaceChildren(el("strong", String(match.length) + " / " + checks.length));
        if (fixes.size)
          panel.actions.append(
            button("Review punctuation fixes", () => {
              const preview = dialog("Review punctuation fixes");
              const selected = new Set(fixes.keys());
              paged(preview, [...fixes.values()], (c) => {
                const box = input("Apply as drafts", selected.has(c.id), "checkbox");
                box.onchange = () => (box.checked ? selected.add(c.id) : selected.delete(c.id));
                return row(box, el("span", c.expected.target + " → " + c.target));
              });
              preview.actions.append(
                button(
                  "Apply as drafts",
                  async () => {
                    await apply({
                      projectId: p.id,
                      changes: [...fixes.values()].filter((c) => selected.has(c.id)),
                      reason: "punctuation",
                      signal: preview.signal
                    });
                    preview.close();
                    await run();
                  },
                  true
                )
              );
            })
          );
        if (!match.length) {
          panel.body.replaceChildren(el("p", t("No QA issues found.")));
          return;
        }
        paged(panel, match, (c) => {
          const s = byId.get(c.segmentId);
          const item = card(s, panel);
          item.prepend(el("b", key(c) + " · " + host.message(c)));
          if (c.type === "consistency")
            item.append(
              button("Review repetitions", () => {
                panel.close();
                review(s);
              })
            );
          if (!protectedRow(s) && c.type !== "consistency" && c.severity !== "error" && !c.packId && !c.exchange) {
            const reason = input("Reason");
            item.append(
              row(
                reason,
                button("Acknowledge", async () => {
                  if (!reason.value.trim()) throw Error("Enter a reason.");
                  await apply({
                    projectId: p.id,
                    reason: "QA exception",
                    changes: [
                      {
                        id: s.id,
                        expected: s,
                        qaExceptions: [
                          ...(s.qaExceptions || []),
                          { key: findingKey(c, s), reason: reason.value.trim() }
                        ]
                      }
                    ]
                  });
                  await run(null, filter.value);
                })
              )
            );
          }
          return item;
        });
      }
      function regroup() {
        checks.sort((a, b) => String(key(a)).localeCompare(String(key(b))));
        const counts = new Map();
        checks.forEach((c) => counts.set(key(c), (counts.get(key(c)) || 0) + 1));
        filter.replaceChildren(
          ...select("Issue filter", [["", "All issues"], ...[...counts].map(([k, n]) => [k, k + " (" + n + ")"])])
            .children
        );
        if (counts.has(issue)) filter.value = issue;
        render();
      }
      group.onchange = regroup;
      filter.onchange = render;
      regroup();
    }
    panel.body.append(el("p", t("Choose a scope and run QA checks.")));
  }
  const qaButton = button("QA workspace", quality);
  qaButton.id = "productivityQA";
  const repeatButton = button("Repetitions and consistency", () => review());
  repeatButton.id = "productivityRepetitions";
  document.querySelector("#runQaBtn").after(repeatButton, qaButton);
  document.querySelector("#filterPresetSelect").after(button("Saved views", quality));
  return { confirmed, ui };
}
