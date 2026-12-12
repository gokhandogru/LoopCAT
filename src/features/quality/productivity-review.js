import { createUi } from "../productivity/ui.js";
import { protectedRow } from "../productivity/batch.js";
import {
  createReviewBaseline,
  planWordReview,
  proposedTarget,
  reviewChanges,
  compareRevisions,
  check,
  UNSAFE_TARGET,
  INVALID_REVIEW
} from "./review-decisions.js";

const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** UI lives on the same batched edit/Undo boundary as the editor. @param {any} options */
export function installProductivityReview(options) {
  const { document, session, apply, tags, status, active, reason, date } = options;
  const { el, t, button, input, select, row, dialog, paged } = createUi(options);
  const review = (title) => {
    const panel = dialog(title);
    panel.root.classList.add("productivity-review");
    panel.root.setAttribute("data-i18n-skip", "");
    return panel;
  };
  function bind(id, action) {
    document.getElementById(id)?.addEventListener("click", (event) => {
      event.currentTarget.closest("details.menu")?.removeAttribute("open");
      try {
        check(session.getProject(), "Open a project first.");
        action();
      } catch (e) {
        status(t(e.message), "dirty");
      }
    });
  }
  function literal(value, cls = "") {
    const p = el("p", value || t("Empty target"), cls);
    p.dir = "auto";
    return p;
  }
  function field(text, control) {
    const label = el("label", "", "review-field");
    if (control.type === "checkbox") label.append(control, el("span", t(text)));
    else label.append(el("span", t(text)), control);
    return label;
  }
  function checkbox(parent, label, checked, change) {
    const box = input(label, checked, "checkbox");
    parent.append(field(label, box));
    box.addEventListener("change", () => change(box.checked));
    return box;
  }
  function compareText(a, b) {
    const text = el("p", "", "review-diff");
    text.dir = "auto";
    for (const part of compareRevisions(a, b)) text.append(el(part.kind === "text" ? "span" : part.kind, part.text));
    return text;
  }
  function pair(parent, label, value) {
    const group = el("div", "", "review-copy");
    group.append(el("strong", t(label)), literal(value));
    parent.append(group);
  }
  function unsafe(segment, target) {
    if (!target) return false;
    const candidate = { ...segment, target };
    if (tags.missing(candidate).length) return true;
    const source = tags.sourceTags(candidate).map((tag) => tag.text);
    for (const tag of tags.targetTags(candidate)) {
      const index = source.indexOf(tag.text);
      if (index < 0) return true;
      source.splice(index, 1);
    }
    return false;
  }
  const assertProject = (project) => check(session.getProject()?.id === project.id, "Project changed.");
  async function commit(panel, project, changes, operation) {
    check(changes.length, "Select a change first.");
    assertProject(project);
    await apply({ projectId: project.id, changes, reason: operation, signal: panel.signal });
    panel.close();
    status(t("Changes saved. Undo is available."), "saved");
  }

  function exportReview() {
    const project = session.getProject();
    const panel = review("Export for Word review");
    const scope = select(
      "Scope",
      [
        ["current", "Current file or project"],
        ["selected", "Selected segments"],
        ["filtered", "Filtered segments"],
        ["project", "Entire project"]
      ],
      "current"
    );
    const selected = new Set(options.selected());
    const all = session.getSegments();
    const groups = {
      current: options.current(),
      selected: all.filter((s) => selected.has(s.id)),
      filtered: options.filtered(),
      project: all
    };
    const count = el("strong");
    const update = () => {
      count.textContent = t("Segments") + " · " + groups[scope.value].length;
    };
    scope.addEventListener("change", update);
    update();
    const comments = input("Include open comments and author names", "", "checkbox");
    panel.body.append(
      el("p", t("Edit the right column in Word. Keep the table and return the DOCX to this project.")),
      row(field("Scope", scope), count),
      field("Include open comments and author names", comments),
      el("p", t("A copy of the exported text stays with this project for comparison."), "muted")
    );
    panel.actions.append(
      button(
        "Export for Word review",
        async () => {
          assertProject(project);
          const segments = groups[scope.value];
          check(segments.length, "No segments to review.");
          const filename = "LoopCAT-review-" + new Date().toISOString().slice(0, 10) + ".docx";
          const destination = await options.choose(filename, mime, { verification: "bytes" });
          let written = false;
          try {
            await options.flush(project.id);
            const api = await import("./word-review-docx.js");
            assertProject(project);
            panel.signal.throwIfAborted();
            const current = session.getProject();
            const byId = new Map(session.getSegments().map((s) => [s.id, s]));
            check(
              segments.every((s) => byId.has(s.id)),
              "Project changed."
            );
            const snapshot = structuredClone(segments.map((s) => byId.get(s.id)));
            const baseline = await createReviewBaseline(current, snapshot, comments.checked);
            const blob = await api.writeWordReview(baseline);
            // Verify both the generated identifiers and all visible text before
            // committing a reference that the next return will depend on.
            const reopened = await api.readWordReview(blob, options.trusted);
            const checkRows = await planWordReview({ ...current, wordReviews: [baseline] }, snapshot, reopened);
            check(!checkRows.length, INVALID_REVIEW);
            panel.signal.throwIfAborted();
            assertProject(project);
            await options.saveBaseline(current, baseline);
            if (destination) {
              const bytes = new Uint8Array(await blob.arrayBuffer());
              const checksum = await crypto.subtle.digest("SHA-256", bytes);
              const hex = Array.from(new Uint8Array(checksum), (v) => v.toString(16).padStart(2, "0")).join("");
              await blob.stream().pipeTo(destination.writable);
              written = true;
              await destination.verify(hex);
            } else await options.download(filename, blob, mime);
            panel.close();
            status(t(destination ? "Word review saved." : "Word review download requested."), "saved");
          } catch (error) {
            if (!written) await destination?.abort?.().catch(() => {});
            throw error;
          }
        },
        true
      )
    );
  }

  function importReview() {
    const project = session.getProject();
    const panel = review("Import Word review");
    const file = input("Returned Word review", "", "file");
    file.accept = ".docx";
    panel.body.append(
      field("Returned Word review", file),
      el("p", t("Choose the DOCX created with Export for Word review."))
    );
    panel.actions.append(
      button(
        "Compare changes",
        async () => {
          check(file.files?.length, "Select a DOCX file.");
          assertProject(project);
          await options.flush(project.id);
          const api = await import("./word-review-docx.js");
          const returned = await api.readWordReview(file.files[0], options.trusted);
          assertProject(project);
          const rows = await planWordReview(
            session.getProject(),
            structuredClone(session.getSegments()),
            returned,
            protectedRow
          );
          panel.signal.throwIfAborted();
          assertProject(project);
          if (!rows.length) {
            panel.error.textContent = t("No new edits or comments.");
            return;
          }
          panel.actions.replaceChildren();
          const note = input("Revision note");
          panel.tools.append(
            el("span", t("Checked edits will be accepted. Unchecked edits stay out of the translation."))
          );
          panel.actions.append(
            field("Revision note", note),
            button(
              "Apply selected changes",
              async () => {
                await commit(panel, project, reviewChanges(rows, unsafe, note.value.trim()), "Word review");
              },
              true
            )
          );
          paged(panel, rows, (change) => wordCard(change));
        },
        true
      )
    );
  }

  function wordCard(change) {
    const card = el("article", "", "review-word-card");
    card.append(el("h3", t("Segment") + " " + (change.index + 1) + " · " + (change.expected.documentName || "")));
    pair(card, "Source", change.base.source);
    const columns = el("div", "", "review-columns");
    pair(columns, "Exported target", change.base.target);
    pair(columns, "Current target", change.expected.target);
    pair(columns, "Returned target", change.final);
    card.append(columns);
    const output = el("div", "", "review-proposal");
    const editList = el("div", "", "review-edits");
    const needsChoice = change.conflict || change.untracked;
    const update = () => {
      for (const box of editList.querySelectorAll("input"))
        box.disabled = change.locked || (needsChoice && !change.useWord);
      const next = proposedTarget(change);
      output.replaceChildren(el("strong", t("Proposed target")), literal(next));
      if (next !== change.expected.target && unsafe(change.expected, next))
        output.append(el("strong", t(UNSAFE_TARGET), "pt-error"));
    };
    if (change.locked) card.append(el("strong", t("Locked segment")));
    if ((change.tracked || change.untracked) && needsChoice) {
      if (change.conflict) card.append(el("p", t("The local translation changed after export."), "review-warning"));
      if (change.untracked) card.append(el("p", t("Word includes edits outside tracked changes."), "review-warning"));
      checkbox(card, "Replace the local target with the Word text and selected edits", change.useWord, (value) => {
        change.useWord = value;
        update();
      }).disabled = change.locked;
      card.append(compareText(change.expected.target || "", change.final));
    }
    if (change.tracked) {
      card.append(editList);
      for (const part of change.parts) {
        if (part.kind === "text") continue;
        const item = el("div", "", "review-change");
        checkbox(item, part.kind === "ins" ? "Accept insertion" : "Accept deletion", part.accept, (value) => {
          part.accept = value;
          update();
        });
        item.append(el(part.kind, part.text), el("small", [part.author, part.date].filter(Boolean).join(" · ")));
        editList.append(item);
      }
    }
    if (change.tracked || change.untracked) card.append(output);
    for (const comment of change.comments) {
      const item = el("div", "", "review-change");
      checkbox(
        item,
        comment.resolveId ? "Resolve original comment" : comment.resolved ? "Add resolved comment" : "Add comment",
        comment.accept,
        (flag) => {
          comment.accept = flag;
        }
      ).disabled = change.locked;
      item.append(literal(comment.body), el("small", [comment.author, comment.date].filter(Boolean).join(" · ")));
      card.append(item);
    }
    update();
    return card;
  }

  function history() {
    const project = session.getProject();
    const segment = structuredClone(active());
    check(segment, "No active segment.");
    const entries = segment.targetHistory || [];
    const panel = review("Compare and restore");
    pair(panel.body, "Source", segment.source);
    const versions = entries.map((entry, i) => ({
      label: i + 1 + " · " + reason(entry.reason) + " · " + date(entry.updatedAt || entry.createdAt),
      text: entry.toTarget || "",
      entry
    }));
    if (entries.length)
      versions.unshift({ label: t("Earliest saved target"), text: entries[0].fromTarget || "", entry: null });
    versions.push({ label: t("Current target"), text: segment.target || "", entry: null });
    const selector = (label, index) => {
      const menu = el("select");
      menu.setAttribute("aria-label", t(label));
      versions.forEach((v, i) => {
        const option = el("option", v.label);
        option.value = String(i);
        menu.append(option);
      });
      menu.value = String(index);
      return menu;
    };
    const from = selector("Earlier revision", Math.max(0, versions.length - 3));
    const to = selector("Compare with", versions.length - 1);
    const comparison = el("div");
    const annotations = el("div");
    const locked = protectedRow(segment);
    const note = input("Revision note");
    const save = (change, operation) =>
      commit(panel, project, [{ id: segment.id, expected: segment, ...change }], operation);
    const restore = button(
      "Restore as draft",
      async () => {
        const target = versions[Number(from.value)].text;
        check(!unsafe(segment, target), UNSAFE_TARGET);
        await save({ target, reason: "restore-revision", revisionNote: note.value.trim() }, "Restore revision");
      },
      true
    );
    function draw() {
      const earlier = versions[Number(from.value)],
        later = versions[Number(to.value)];
      comparison.replaceChildren();
      const columns = el("div", "", "review-columns");
      pair(columns, "Earlier revision", earlier.text);
      pair(columns, "Compare with", later.text);
      comparison.append(columns, compareText(earlier.text, later.text));
      restore.disabled = locked || earlier.text === (segment.target || "");
      annotations.replaceChildren();
      if (earlier.entry?.id) {
        const annotation = input("Revision note", earlier.entry.revisionNote || "");
        const saveNote = button("Save revision note", () =>
          save({ historyNotes: { [earlier.entry.id]: annotation.value.trim() } }, "Revision note")
        );
        saveNote.disabled = locked;
        annotations.append(row(field("Revision note", annotation), saveNote));
      }
      if (later.entry?.revisionNote) annotations.append(literal(later.entry.revisionNote, "muted"));
    }
    if (entries.length) {
      from.addEventListener("change", draw);
      to.addEventListener("change", draw);
      panel.body.append(row(field("Earlier revision", from), field("Compare with", to)), comparison, annotations);
      panel.actions.append(field("Note for restored revision", note), restore);
      draw();
    } else panel.body.append(el("p", t("No target revisions yet.")));
    if (locked) panel.body.append(el("strong", t("Locked segment")));
    for (const [index, c] of (segment.comments || []).entries()) {
      if (!c.body) continue;
      const resolved = c.state === "resolved";
      const action = button(resolved ? "Reopen comment" : "Resolve comment", async () => {
        const comments = structuredClone(segment.comments);
        Object.assign(comments[index], { state: resolved ? "open" : "resolved", updatedAt: new Date().toISOString() });
        await save({ comments }, "Review comment");
      });
      action.disabled = locked;
      panel.body.append(row(action, literal(c.body), el("small", c.author || c.createdByName || "")));
    }
  }
  bind("wordReviewExport", exportReview);
  bind("wordReviewImport", importReview);
  bind("compareRevisions", history);
}
