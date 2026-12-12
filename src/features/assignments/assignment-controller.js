/** Publish the workflow through the same host boundary as storage and archive integrations. */
export function installAssignmentWorkflowApi(host, service, ui) {
  host.CatHan.assignments = service;
  host.CatHan.assignmentUi = ui;
}

/** Assignment and return dialogs. All authoritative decisions are enforced by the service. @param {any} options */
export function createAssignmentController(options) {
  const { document: doc, service, session, translate: t } = options;
  let busy = false;
  let activePreviewId = "";
  const node = (tag, text = "", parent = null, literal = false) => {
    const element = doc.createElement(tag);
    element.textContent = literal ? String(text) : t(text);
    if (literal) {
      element.setAttribute("data-i18n-skip", "");
      element.dir = "auto";
    }
    parent?.append(element);
    return element;
  };
  const countLabel = (label, value) =>
    t(label) + ": " + Number(value || 0).toLocaleString(doc.documentElement.lang || undefined);
  const dialog = node("dialog");
  dialog.id = "assignmentDialog";
  dialog.className = "statistics-dialog assignment-dialog";
  const heading = node("header", "", dialog);
  heading.className = "statistics-heading";
  const title = node("h2", "Translation packages", heading);
  title.id = "assignmentDialogTitle";
  title.tabIndex = -1;
  dialog.setAttribute("aria-labelledby", title.id);
  const status = node("p", "", dialog);
  status.className = "assignment-status";
  status.setAttribute("role", "status");
  const body = node("section", "", dialog);
  body.className = "assignment-content";
  const footer = node("footer", "", dialog);
  footer.className = "statistics-controls";
  doc.body.append(dialog);
  const working = node("span", "Running…", heading);
  working.className = "assignment-meta";
  working.hidden = true;
  const cancelPackage = node("button", "Cancel", heading);
  cancelPackage.type = "button";
  cancelPackage.hidden = true;
  cancelPackage.addEventListener("click", () => options.cancelPackage?.());
  doc.defaultView?.addEventListener("loopcat-package-jobs", (event) => {
    cancelPackage.hidden = !event.detail.count;
  });
  const closeButton = node("button", "Close", heading);
  closeButton.type = "button";
  closeButton.id = "assignmentCloseBtn";
  closeButton.addEventListener("click", () => {
    if (!busy) dialog.close();
  });
  const fail = (error) => {
    status.setAttribute("role", "alert");
    status.textContent = t(error.message || String(error));
  };
  async function run(action) {
    if (busy) return;
    busy = true;
    status.setAttribute("role", "status");
    dialog.setAttribute("aria-busy", "true");
    const lockTimer = setTimeout(() => {
      if (!dialog.open) return;
      body.inert = footer.inert = true;
      closeButton.disabled = true;
      working.hidden = false;
      dialog.dataset.working = "true";
    }, 150);
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      clearTimeout(lockTimer);
      body.inert = footer.inert = false;
      closeButton.disabled = false;
      working.hidden = true;
      delete dialog.dataset.working;
      busy = false;
      dialog.removeAttribute("aria-busy");
      if (dialog.open && !dialog.contains(doc.activeElement)) title.focus({ preventScroll: true });
    }
  }
  const button = (label, parent, action, id = "") => {
    const element = node("button", label, parent);
    element.type = "button";
    if (id) element.id = id;
    element.addEventListener("click", () => void run(action));
    return element;
  };
  const releasePreview = () => {
    if (activePreviewId) service.discardPreview?.(activePreviewId);
    activePreviewId = "";
  };
  dialog.addEventListener("close", releasePreview);
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  function show(label) {
    releasePreview();
    dialog.dataset.assignmentView = label;
    title.textContent = t(label);
    body.replaceChildren();
    footer.replaceChildren();
    status.textContent = "";
    status.setAttribute("role", "status");
    if (!dialog.open) options.showDialog(dialog);
    else title.focus({ preventScroll: true });
    body.scrollTop = 0;
  }
  function input(label, parent, type = "text", value = "") {
    const wrapper = node("label", label, parent);
    wrapper.className = "assignment-field";
    const element = node(type === "textarea" ? "textarea" : "input", "", wrapper);
    if (type !== "textarea") element.type = type;
    element.value = value;
    return element;
  }
  function select(label, parent, values, literalOptions = false) {
    const wrapper = node("label", label, parent);
    wrapper.className = "assignment-field";
    const element = node("select", "", wrapper);
    for (const [value, text] of values) node("option", text, element, literalOptions).value = value;
    return element;
  }
  function checkbox(label, parent, checked = false) {
    const wrapper = node("label", "", parent);
    wrapper.className = "assignment-checkbox";
    const element = node("input", "", wrapper);
    element.type = "checkbox";
    element.checked = checked;
    node("span", label, wrapper, true);
    return element;
  }
  function statusLabel(value) {
    switch (value) {
      case "prepared":
        return t("Prepared");
      case "sent":
        return t("Sent");
      case "pending":
        return t("Pending");
      case "accepted":
        return t("Accepted");
      case "rejected":
        return t("Rejected");
      case "superseded":
        return t("Superseded");
      case "canceled":
        return t("Canceled");
      case "approved":
        return t("Approved");
      case "draft":
        return t("Draft");
      case "empty":
        return t("Empty");
      case "confirmed":
        return t("Confirmed");
      case "needs-review":
        return t("Needs review");
      case "reviewed":
        return t("Reviewed");
      case "blocked":
        return t("Blocked");
      case "":
      case undefined:
      case null:
        return t("No review state");
      default:
        return String(value);
    }
  }
  async function exportPackage(pkg, filename, acknowledge) {
    footer.querySelector("#assignmentAcknowledgeDownload")?.remove();
    status.textContent = t("Writing package…");
    const result = await options.writePackage(pkg, filename);
    if (result?.written || result?.verified) {
      await acknowledge();
      footer.querySelector("#cancelPreparedAssignmentBtn")?.remove();
    } else {
      footer.querySelector(".primary")?.classList.remove("primary");
      button(
        "Mark package saved",
        footer,
        async () => {
          await acknowledge();
          await open();
          status.textContent = t("Package marked saved. Share it through email or your shared folder.");
        },
        "assignmentAcknowledgeDownload"
      ).className = "primary";
    }
    await options.refresh(session.getProject()?.id || pkg.assignment?.projectId || pkg.origin?.projectId);
    status.textContent = result?.verified
      ? t("Package saved and verified. Share it through email or your shared folder.")
      : result?.written
        ? t("Package marked saved. Share it through email or your shared folder.")
        : t(
            "Package download requested. Check the downloaded file, then choose Mark package saved. The export remains unconfirmed until then."
          );
  }

  const packageSizes = new Map();
  function packageSummary(pkg, documentNames = null) {
    const list = node("dl", "", body);
    list.className = "assignment-summary file-comparison-counts";
    for (const [label, value] of [
      ["Files", pkg.files.length],
      ["Segments", pkg.files.reduce((sum, file) => sum + file.segments.length, 0)]
    ]) {
      const group = node("div", "", list);
      node("dt", label, group);
      node("dd", value.toLocaleString(doc.documentElement.lang || undefined), group, true);
    }
    const included = node("section", "", body);
    included.className = "assignment-section";
    node("h3", "Included files", included);
    const names = documentNames || new Map((pkg.project?.documents || []).map((file) => [file.id, file.name]));
    const fileList = node("ul", "", included);
    for (const file of pkg.files) {
      const row = node("li", "", fileList);
      row.dataset.documentId = file.documentId || file.fileId;
      node(
        "span",
        file.name || names.get(file.documentId || file.fileId) || file.documentId || file.fileId,
        row,
        true
      ).dir = "auto";
      node("span", " · " + countLabel("Segments", file.segments.length), row, true);
    }
    if (pkg.resources) {
      node("h3", "Included resources", included);
      if (pkg.project?.spelling)
        node("p", countLabel("Project dictionary words", pkg.project.spelling.words?.length), included, true);
      const counts = new Map();
      for (const rows of [pkg.resources.tmEntries || [], pkg.resources.terms || []])
        for (const row of rows) counts.set(row.resourceId, (counts.get(row.resourceId) || 0) + 1);
      const resources = node("ul", "", included);
      resources.className = "assignment-resource-list";
      const originals = (pkg.resources.resources || []).flatMap((resource) => resource.originalFiles || []);
      if (originals.length) {
        node(
          "p",
          "Includes complete original resource files, including unselected languages and hidden sheets.",
          included
        );
        node("p", countLabel("Original resource files", originals.length), included, true);
      }
      for (const resource of pkg.resources.resources || []) {
        const row = node("li", "", resources);
        node("span", resource.name, row, true).dir = "auto";
        node(
          "span",
          " · " +
            (resource.type === "tm" ? t("Translation memory") : t("Termbase")) +
            " · " +
            countLabel("Entries", counts.get(resource.id)),
          row,
          true
        );
        if (resource.originalFiles?.length) {
          const names = node("ul", "", row);
          for (const original of resource.originalFiles) node("li", original.fileName, names, true).dir = "auto";
        }
      }
      if (!(pkg.resources.resources || []).length && !pkg.project?.spelling?.words?.length)
        node("p", "No resources included.", included);
    } else if (pkg.files.some((file) => file.spellingAdditions?.length)) {
      const additions = new Set();
      for (const file of pkg.files) for (const word of file.spellingAdditions || []) additions.add(word);
      node("p", countLabel("New project words", additions.size), included, true);
    }
    const size = node("details", "", body);
    node("summary", "Package size", size);
    let measured = false;
    size.addEventListener("toggle", () => {
      if (!size.open || measured) return;
      measured = true;
      let bytes = packageSizes.get(pkg.id);
      if (bytes === undefined) {
        bytes = new Blob([JSON.stringify(pkg)]).size;
        packageSizes.set(pkg.id, bytes);
        if (packageSizes.size > 20) packageSizes.delete(packageSizes.keys().next().value);
      }
      node(
        "p",
        t("Estimated payload size") +
          ": " +
          (bytes / 1024 / 1024).toLocaleString(doc.documentElement.lang || undefined, { maximumFractionDigits: 2 }) +
          " MiB",
        size,
        true
      );
    });
  }
  function exportAssignment(owner) {
    show("Export translation package");
    const context = node("section", "", body);
    context.className = "assignment-section";
    node("h3", owner.assignment.assignee, context, true).dir = "auto";
    node(
      "p",
      owner.assignment.sourceLang +
        " → " +
        owner.assignment.targetLang +
        " · " +
        t("Revision") +
        " " +
        owner.assignment.revision,
      context,
      true
    );
    if (owner.assignment.instructions) node("p", owner.assignment.instructions, context, true).dir = "auto";
    node(
      "p",
      owner.assignment.reviewPolicy === "trusted" ? "Trust translator confirmation" : "Needs owner review (default)",
      context
    );
    const rawName = owner.assignment.assignee + ".loopcat-translation.zip";
    const filename = options.packageFilename?.(rawName) || rawName;
    const name = node("p", "", context);
    name.className = "assignment-filename";
    node("strong", "Filename", name);
    node("span", " " + filename, name, true).dir = "auto";
    packageSummary(owner.package);
    node("p", "Save the package, then send the file by email or through your shared folder.", body).className =
      "assignment-help";
    button(
      "Save translation package",
      footer,
      () =>
        exportPackage(owner.wirePackage || owner.package, filename, () => service.markTranslationExported(owner.id)),
      "saveTranslationPackageBtn"
    ).className = "primary";
    button("Back to assignments", footer, open);
    if (service.cancelPrepared && owner.files.every((file) => file.status === "prepared"))
      button(
        "Cancel prepared assignment",
        footer,
        async () => {
          await service.cancelPrepared(owner.id);
          await open();
        },
        "cancelPreparedAssignmentBtn"
      );
  }
  async function createAssignment() {
    await options.flush();
    const project = session.getProject();
    const [availableResources, existing] = await Promise.all([
      options.setupResources(project),
      service.list(project.id)
    ]);
    show("Assign files to a translator");
    node("p", project.name + " · " + project.sourceLang + " → " + project.targetLang, body, true).dir = "auto";
    const form = node("form", "", body);
    form.className = "assignment-setup";
    form.addEventListener("submit", (event) => event.preventDefault());
    node("h3", "Assignment details", form);
    const fields = node("div", "", form);
    fields.className = "assignment-form";
    const assignee = input("Translator name or email", fields);
    assignee.required = true;
    assignee.maxLength = 200;
    assignee.autocomplete = "off";
    const due = input("Due date (optional)", fields, "date");
    const instructions = input("Instructions", fields, "textarea");
    instructions.maxLength = 20000;
    const policy = select("Returned translations", fields, [
      ["needs-review", "Needs owner review (default)"],
      ["trusted", "Trust translator confirmation"]
    ]);
    const policyHelp = node(
      "p",
      "Both policies require a merge preview and conflict resolution. New term proposals always need separate approval.",
      form
    );
    policyHelp.id = "assignmentPolicyHelp";
    policyHelp.className = "assignment-help";
    policy.setAttribute("aria-describedby", policyHelp.id);
    const files = node("fieldset", "", form);
    node("legend", "Files", files);
    const activeByFile = new Map();
    for (const owner of existing.filter(
      (row) => row.kind === "owner" && row.assignment.targetLang === project.targetLang
    ))
      for (const file of owner.files)
        if (["prepared", "sent", "pending"].includes(file.status))
          activeByFile.set(file.documentId, { owner, status: file.status });
    const segmentsByFile = new Map();
    for (const segment of session.getSegments())
      segmentsByFile.set(segment.documentId, (segmentsByFile.get(segment.documentId) || 0) + 1);
    const selections = (project.documents || []).map((file) => {
      const row = node("div", "", files);
      row.className = "assignment-file-option";
      const control = checkbox(file.name, row);
      control.dataset.documentId = file.id;
      control.parentElement.dir = "auto";
      const activeAssignment = activeByFile.get(file.id);
      node(
        "p",
        activeAssignment
          ? t("Assigned to") +
              ": " +
              activeAssignment.owner.assignment.assignee +
              " · " +
              statusLabel(activeAssignment.status)
          : countLabel("Segments", segmentsByFile.get(file.id)),
        row,
        true
      ).className = "assignment-help";
      return { id: file.id, control, assigned: Boolean(activeAssignment) };
    });
    if (!selections.length) node("p", "Import source files into this project before creating an assignment.", files);
    const fileActions = node("div", "", files);
    fileActions.className = "assignment-toolbar";
    button("Select unassigned files", fileActions, () => {
      for (const item of selections) item.control.checked = !item.assigned;
      updateSelection();
    });
    button("Clear selection", fileActions, () => {
      selections.forEach((item) => {
        item.control.checked = false;
      });
      updateSelection();
    });
    const reassign = checkbox(t("Supersede existing assignments for selected files"), form);
    const reassignmentHelp = node(
      "p",
      "Reassignment creates a new revision. Earlier returns remain available for reference; other assigned files are unaffected.",
      form
    );
    reassignmentHelp.id = "assignmentReassignHelp";
    reassignmentHelp.className = "assignment-help";
    reassign.setAttribute("aria-describedby", reassignmentHelp.id);
    reassign.parentElement.hidden = reassignmentHelp.hidden = !activeByFile.size;
    const resources = node("fieldset", "", form);
    node("legend", "Resources to include", resources);
    node(
      "p",
      "Every assignment includes the full project dictionary, even when you select only some files.",
      resources
    );
    const legacyDefaults = (project.resourceLinks || []).some(
      (link) => ["tm", "termbase"].includes(link.type) && !link.resourceId
    );
    node(
      "p",
      legacyDefaults
        ? "This project uses older resource links. Its active resources will be included automatically."
        : "Active resources are selected. The main TM is always included; other linked resources are optional.",
      resources
    ).className = "assignment-help";
    const resourceChecks = [];
    const resourceMap = new Map(
      availableResources.filter((resource) => resource?.id).map((resource) => [resource.id, resource])
    );
    const legacyResources = new Map(
      availableResources
        .filter((resource) => resource?.legacyName)
        .map((resource) => [resource.type + ":" + resource.legacyName, resource])
    );
    for (const type of ["tm", "termbase"]) {
      const linked = (project.resourceLinks || []).filter(
        (link) =>
          link.type === type &&
          (link.resourceId
            ? resourceMap.has(link.resourceId)
            : legacyResources.has(link.type + ":" + (link.cachedName || link.name)))
      );
      if (!linked.length) continue;
      node("h4", type === "tm" ? "Translation memories" : "Termbases", resources);
      for (const link of linked) {
        const resource = link.resourceId
          ? resourceMap.get(link.resourceId)
          : legacyResources.get(link.type + ":" + (link.cachedName || link.name));
        const enabled =
          link.type === "tm"
            ? link.lookup !== false || link.role === "main"
            : link.lookup !== false || link.qa !== false || link.contribute;
        const purposes = [
          link.lookup !== false ? t("Lookup") : "",
          link.type === "termbase" && link.qa !== false ? t("QA") : "",
          link.role === "main" ? t("Main TM") : "",
          link.contribute ? t("Term proposals") : ""
        ]
          .filter(Boolean)
          .join(", ");
        const control = checkbox(
          resource.name + " · " + (purposes || t("Inactive")) + " · " + countLabel("Entries", resource.entryCount),
          resources,
          enabled
        );
        if (resource.id) control.dataset.resourceId = resource.id;
        if (legacyDefaults || link.role === "main") control.disabled = true;
        resourceChecks.push({ id: resource.id, control });
      }
    }
    if (!resourceChecks.length) node("p", "No resources are linked to this project.", resources);
    const selectionSummary = node("p", "", footer);
    selectionSummary.className = "assignment-selection-summary";
    selectionSummary.setAttribute("role", "status");
    const prepare = button(
      "Prepare package",
      footer,
      async () => {
        if (!assignee.value.trim()) {
          assignee.setCustomValidity(t("Enter the translator's name."));
          assignee.reportValidity();
          return;
        }
        if (!form.reportValidity()) return;
        const owner = await service.prepareAssignment({
          projectId: project.id,
          documentIds: selections.filter((item) => item.control.checked).map((item) => item.id),
          assignee: assignee.value,
          instructions: instructions.value,
          dueDate: due.value,
          reviewPolicy: policy.value,
          resourceIds: legacyDefaults
            ? undefined
            : resourceChecks.filter((item) => item.control.checked).map((item) => item.id),
          supersede: reassign.checked
        });
        await options.refresh(project.id);
        exportAssignment(owner);
      },
      "prepareAssignmentBtn"
    );
    prepare.className = "primary";
    function updateSelection() {
      assignee.setCustomValidity("");
      const selected = selections.filter((item) => item.control.checked);
      const overlap = selected.some((item) => item.assigned);
      prepare.disabled = !assignee.value.trim() || !selected.length || (overlap && !reassign.checked);
      selectionSummary.textContent =
        overlap && !reassign.checked
          ? t("Selected files already have an active assignment. Choose explicit reassignment to supersede them.")
          : countLabel("Files", selected.length);
    }
    assignee.addEventListener("input", updateSelection);
    reassign.addEventListener("change", updateSelection);
    selections.forEach((item) => item.control.addEventListener("change", updateSelection));
    updateSelection();
    button("Back", footer, open);
  }
  async function importData(pkg) {
    await options.flush();
    if (pkg.type === "translation-package" || pkg.format === "loopcat-translation-package") {
      const result = await service.openTranslation(pkg);
      await options.openProject(result.project.id);
      await open();
      if (result.warning) showIndexWarning(result.warning);
      return result;
    }
    if (pkg.type === "return-package" || pkg.format === "loopcat-return-package") {
      const owner = await service.stageReturn(pkg);
      await options.openProject(owner.projectId);
      await open();
      status.textContent = t(
        "Return staged. Review pending files before accepting them. Existing decisions were preserved."
      );
      return owner;
    }
    throw new Error("Choose a LoopCAT translation or return package.");
  }
  async function importFile(file) {
    if (!file) return;
    show("Opening assignment package");
    try {
      return await importData(await options.readPackage(file));
    } catch (error) {
      await open();
      fail(error);
      throw error;
    }
  }
  function importControl(parent) {
    const control = node("input", "", parent);
    control.type = "file";
    control.hidden = true;
    control.accept = ".zip,.loopcat-translation.zip,.loopcat-return.zip";
    control.id = "assignmentPackageImportInput";
    const opener = node("button", "Open translation or return package", parent);
    opener.type = "button";
    opener.id = "assignmentOpenPackageBtn";
    opener.addEventListener("click", () => {
      if (!busy) control.click();
    });
    control.addEventListener("change", () => {
      const file = control.files[0];
      control.value = "";
      void run(() => importFile(file));
    });
  }
  function showIndexWarning(warning) {
    status.textContent = warning + "\n" + t("Open Maintenance and choose Repair resource indexes.");
    const maintenance = doc.querySelector("#assignmentMaintenance");
    if (maintenance) maintenance.open = true;
  }
  function indexMaintenance(parent) {
    const maintenance = node("details", "", parent);
    maintenance.id = "assignmentMaintenance";
    node("summary", "Maintenance", maintenance);
    button(
      "Repair resource indexes",
      maintenance,
      async () => {
        const warning = await service.repairIndexes();
        if (warning) showIndexWarning(warning);
        else status.textContent = t("Resource indexes are ready.");
      },
      "assignmentRepairIndexesBtn"
    );
  }
  async function review(owner, dispatchIds, choices = {}) {
    await options.flush();
    const preview = await service.previewReturn(owner.id, dispatchIds, choices);
    show("Review returned files");
    activePreviewId = preview.id;
    const { project, segments } = preview.snapshot;
    const documents = new Map(project.documents.map((file) => [file.id, file]));
    const segmentById = new Map(segments.map((row) => [row.id, row]));
    const sourceText = (parent, value) => {
      const p = node("p", value || "", parent, true);
      p.lang = project.sourceLang;
      p.className = "assignment-source";
    };
    // Keep the paging controls mounted so keyboard focus survives a page turn.
    function paged(parent, items, size, render, lazy = false) {
      const list = node("div", "", parent);
      list.className = "assignment-review-list";
      let offset = 0;
      const draw = () => {
        list.replaceChildren();
        for (const item of items.slice(offset, offset + size)) render(item, list);
      };
      if (items.length > size) {
        const nav = node("div", "", parent);
        nav.className = "assignment-actions";
        const previous = button("Previous", nav, () => move(-size));
        const range = node("span", "", nav);
        range.setAttribute("aria-live", "polite");
        const next = button("Next", nav, () => move(size));
        const update = () => {
          previous.disabled = offset === 0;
          next.disabled = offset + size >= items.length;
          range.textContent = `${offset + 1}–${Math.min(offset + size, items.length)} / ${items.length}`;
        };
        function move(delta) {
          offset += delta;
          draw();
          update();
          const directionButton = delta > 0 ? next : previous;
          const otherButton = delta > 0 ? previous : next;
          (directionButton.disabled ? otherButton : directionButton).focus();
          list.scrollIntoView({ block: "start" });
        }
        update();
      }
      if (!lazy) draw();
      else
        parent.addEventListener("toggle", () => {
          if (parent.open && !list.childElementCount) draw();
        });
    }
    node("p", `${owner.assignment.assignee} · ${project.sourceLang} → ${project.targetLang}`, body, true).className =
      "assignment-context";
    node(
      "p",
      owner.assignment.reviewPolicy === "trusted"
        ? "Trusted policy: eligible confirmed translations enter the main TM when accepted."
        : "Default policy: returned changes need owner review before they enter the main TM.",
      body
    );
    if (
      owner.files?.some((file) => dispatchIds.includes(file.dispatchId) && file.returnedFile?.spellingAdditions?.length)
    )
      node("p", "Accepting a file adds its new words to the project dictionary automatically.", body).className =
        "assignment-help";
    for (const result of preview.results) {
      const section = node("section", "", body);
      section.className = "assignment-file-review";
      const file = documents.get(result.documentId);
      node("h3", file?.name || result.documentId, section, true);
      node(
        "p",
        result.blocked.length
          ? t("Blocked")
          : result.conflicts.length
            ? countLabel("Conflicts", result.conflicts.length)
            : countLabel("Changed", result.changes.length) +
              " · " +
              countLabel("Unchanged", result.unchangedIds.length),
        section,
        true
      );
      for (const warning of result.blocked) node("p", warning, section).className = "assignment-error";
      if (result.conflicts.length)
        paged(section, result.conflicts, 10, (conflict, parent) => {
          const box = node("fieldset", "", parent);
          box.className = "assignment-conflict";
          node("legend", "Conflicting change", box);
          const segment = segmentById.get(conflict.segmentId);
          sourceText(box, segment?.source);
          const versions = node("div", "", box);
          versions.className = "assignment-versions";
          for (const [label, value] of [
            ["Sent baseline", conflict.base],
            ["Current project", conflict.local],
            ["Returned work", conflict.returned]
          ]) {
            const column = node("div", "", versions);
            node("strong", label, column);
            const display = typeof value === "string" ? value : (value?.target ?? JSON.stringify(value, null, 2));
            const text = node("pre", display || "—", column, true);
            if (conflict.kind === "target") text.lang = project.targetLang;
            if (conflict.kind === "target" && value && typeof value === "object") {
              node("p", statusLabel(value.status || "empty"), column, true).className = "assignment-meta";
              if (value.tags?.length) node("p", `${t("Tags")}: ${JSON.stringify(value.tags)}`, column, true);
            }
          }
          const values = [
            ["", "Choose a resolution"],
            ["local", "Keep current project"],
            ["returned", "Use returned work"]
          ];
          if (conflict.kind === "target") values.push(["manual", "Edit the merged target"]);
          const resolution = select("Resolution", box, values);
          const manual =
            conflict.kind === "target"
              ? input("Merged target", box, "textarea", conflict.returned?.target || "")
              : null;
          const prior = choices[conflict.key];
          resolution.value = typeof prior === "object" ? "manual" : prior || "";
          if (manual) {
            manual.lang = project.targetLang;
            manual.dir = "auto";
            if (typeof prior === "object") manual.value = prior.target;
            manual.parentElement.hidden = resolution.value !== "manual";
          }
          const update = () => {
            if (manual) manual.parentElement.hidden = resolution.value !== "manual";
            if (!resolution.value) delete choices[conflict.key];
            else
              choices[conflict.key] =
                resolution.value === "manual"
                  ? { target: manual.value, tags: conflict.returned.tags || [] }
                  : resolution.value;
          };
          resolution.addEventListener("change", update);
          manual?.addEventListener("input", update);
        });
      if (result.changes.length) {
        const changes = node("details", "", section);
        node("summary", "Inspect merged changes", changes);
        paged(
          changes,
          result.changes,
          50,
          (row, page) => {
            const local = segmentById.get(row.id);
            const block = node("div", "", page);
            block.className = "assignment-target-comparison";
            sourceText(block, row.source);
            node("strong", "Current project", block);
            node("pre", local?.target || "—", block, true).lang = project.targetLang;
            node("strong", "Merged target", block);
            node("pre", row.target || "—", block, true).lang = project.targetLang;
            for (const [key, label] of [
              ["status", "Translation status"],
              ["reviewState", "Review state"],
              ["reviewNote", "Review note"],
              ["comment", "Comment"],
              ["comments", "Comments"],
              ["tags", "Tags"]
            ]) {
              if (JSON.stringify(local?.[key] ?? null) === JSON.stringify(row[key] ?? null)) continue;
              node("strong", label, block);
              const display = (value) =>
                ["status", "reviewState"].includes(key)
                  ? statusLabel(value)
                  : typeof value === "string"
                    ? value
                    : JSON.stringify(value ?? null);
              node("p", `${t("Current project")}: ${display(local?.[key])}`, block, true);
              node("p", `${t("Merged value")}: ${display(row[key])}`, block, true);
            }
          },
          true
        );
      }
    }
    if (!preview.ok)
      button("Refresh preview with resolutions", footer, () => review(owner, dispatchIds, choices)).className =
        "primary";
    const accept = button(
      "Accept selected files",
      footer,
      async () => {
        const result = await service.acceptReturn(preview.id);
        await options.refresh(owner.projectId);
        await open();
        status.textContent = result.warning || t("Returned files accepted. The receipt and undo are available below.");
      },
      "acceptReturnBtn"
    );
    accept.disabled = !preview.ok;
    if (preview.ok) accept.className = "primary";
    button("Back to assignments", footer, open);
  }

  function proposeTerm(recipient, project) {
    show("Propose a new term");
    const links = (project.resourceLinks || []).filter((link) => link.type === "termbase" && link.allowTermProposals);
    const files = recipient.files.filter((file) => !recipient.submissions[file.dispatchId]);
    if (!links.length || !files.length) {
      const empty = node("section", "", body);
      empty.className = "assignment-empty-state";
      node(
        "p",
        !links.length
          ? "No supplied termbase accepts new term proposals."
          : "All files have finalized returns. New proposals need a new assignment revision.",
        empty
      );
      button("Back", footer, open);
      return;
    }
    const form = node("form", "", body);
    form.className = "assignment-form";
    form.addEventListener("submit", (event) => event.preventDefault());
    const tb = select(
      "Termbase",
      form,
      links.map((link) => [link.originResourceId, link.cachedName || link.name]),
      true
    );
    const file = select(
      "Return with file",
      form,
      files.map((entry) => [
        entry.documentId,
        project.documents.find((item) => item.id === recipient.originMap.documents[entry.documentId])?.name ||
          entry.documentId
      ]),
      true
    );
    const source = input("Source term", form);
    const target = input("Target term", form);
    const note = input("Note (optional)", form, "textarea");
    source.required = target.required = true;
    source.lang = project.sourceLang;
    target.lang = project.targetLang;
    source.dir = target.dir = note.dir = "auto";
    node(
      "p",
      "The owner will approve this proposal separately. Supplied terminology stays unchanged.",
      body
    ).className = "assignment-help";
    const add = button("Add proposal", footer, async () => {
      if (!form.reportValidity() || !source.value.trim() || !target.value.trim()) return;
      await service.addTermProposal(project.id, {
        resourceId: tb.value,
        documentId: file.value,
        sourceTerm: source.value,
        targetTerm: target.value,
        note: note.value
      });
      await open();
    });
    add.className = "primary";
    const update = () => {
      add.disabled = !source.value.trim() || !target.value.trim();
    };
    source.addEventListener("input", update);
    target.addEventListener("input", update);
    update();
    button("Back", footer, open);
  }
  async function open() {
    show("Translation packages");
    const project = session.getProject();
    const context = node("section", "", body);
    context.className = "assignment-overview";
    if (!project) {
      node("h3", "Work with translation packages", context);
      node("p", "Open a project to assign files, or open a translation package to begin translating.", context);
      importControl(context);
      return;
    }
    node("h3", project.name, context, true).dir = "auto";
    node("p", project.sourceLang + " → " + project.targetLang, context, true);
    const all = await service.list(project.id);
    const number = (value) => Number(value || 0).toLocaleString(doc.documentElement.lang || undefined);
    const date = (value) => {
      if (!value) return t("No due date");
      const parsed = new Date(value.length === 10 ? value + "T12:00:00" : value);
      return Number.isFinite(parsed.getTime())
        ? parsed.toLocaleDateString(doc.documentElement.lang || undefined)
        : value;
    };
    const summaries = (values, parent = context) => {
      const list = node("dl", "", parent);
      list.className = "assignment-summary file-comparison-counts";
      for (const [label, value] of values) {
        const entry = node("div", "", list);
        node("dt", label, entry);
        node("dd", number(value), entry, true);
      }
    };
    const makeTable = (parent, labels) => {
      const wrap = node("div", "", parent);
      wrap.className = "assignment-table-wrap";
      const table = node("table", "", wrap);
      table.className = "assignment-table";
      const header = node("tr", "", node("thead", "", table));
      labels.forEach((label) => {
        node("th", label, header).scope = "col";
      });
      return node("tbody", "", table);
    };
    const recipient = all.find((row) => row.kind === "recipient");
    if (recipient) {
      node("p", recipient.assignment.assignee + " · " + date(recipient.assignment.dueDate), context, true).dir = "auto";
      if (recipient.assignment.instructions) node("p", recipient.assignment.instructions, context, true).dir = "auto";
      const byId = new Map(session.getSegments().map((segment) => [segment.id, segment]));
      const filesById = new Map(project.documents.map((file) => [file.id, file]));
      const rows = recipient.files.map((baseline) => {
        const localId = recipient.originMap.documents[baseline.documentId];
        const file = filesById.get(localId);
        const finalized = Boolean(recipient.submissions[baseline.dispatchId]);
        let required = 0,
          confirmed = 0,
          missing = !file;
        for (const base of baseline.segments) {
          const segment = byId.get(recipient.originMap.segments[base.id]);
          if (!segment) {
            missing = true;
            continue;
          }
          if (options.needsTranslation(segment)) {
            required++;
            if (segment.status === "confirmed" && segment.target?.trim()) confirmed++;
          }
        }
        return {
          baseline,
          localId,
          name: file?.name || baseline.documentId,
          finalized,
          required,
          confirmed,
          ready: finalized || (!missing && confirmed === required),
          missing
        };
      });
      summaries([
        ["Ready to return", rows.filter((row) => row.ready && !row.finalized).length],
        ["In progress", rows.filter((row) => !row.ready).length],
        ["Finalized return", rows.filter((row) => row.finalized).length]
      ]);
      const files = node("fieldset", "", body);
      node("legend", "Completed files to return", files);
      const table = makeTable(files, ["File", "Progress", "Status"]);
      const selections = rows.map((row) => {
        const tr = node("tr", "", table);
        tr.dataset.documentId = row.localId;
        const control = checkbox(row.name, node("td", "", tr));
        control.dataset.documentId = row.localId;
        control.disabled = !row.ready;
        control.parentElement.dir = "auto";
        node("td", row.finalized ? "—" : number(row.confirmed) + " / " + number(row.required), tr, true);
        node(
          "td",
          row.finalized
            ? "Finalized return"
            : row.missing
              ? "Assigned file is unavailable"
              : row.ready
                ? "Ready to return"
                : "Confirm remaining translations",
          tr
        );
        return { ...row, control };
      });
      const tools = node("div", "", files);
      tools.className = "assignment-toolbar";
      button("Select ready files", tools, () => {
        selections.forEach((row) => {
          row.control.checked = row.ready && !row.finalized;
        });
        updateSelection();
      });
      button("Clear selection", tools, () => {
        selections.forEach((row) => {
          row.control.checked = false;
        });
        updateSelection();
      });
      node(
        "p",
        "Finalize only completed files. Each file is frozen for this revision when its return is prepared; saved returns can be exported again.",
        body
      ).className = "assignment-help";

      if (recipient.wirePackage?.project?.spelling || recipient.spellingBaseline)
        node(
          "p",
          "New project words travel with each returned file. Personal words and ignored spellings stay on this device.",
          body
        ).className = "assignment-help";
      const summary = node("p", "", footer);
      summary.className = "assignment-selection-summary";
      summary.setAttribute("role", "status");
      const prepare = button(
        "Prepare return package",
        footer,
        async () => {
          await options.flush();
          const pkg = await service.prepareReturn(
            project.id,
            selections.filter((item) => item.control.checked).map((item) => item.localId)
          );
          show("Export return package");
          const rawName = recipient.assignment.assignee + ".loopcat-return.zip";
          const filename = options.packageFilename?.(rawName) || rawName;
          const name = node("p", "", body);
          name.className = "assignment-filename";
          node("strong", "Filename", name);
          node("span", " " + filename, name, true).dir = "auto";
          packageSummary(pkg, new Map(rows.map((row) => [row.baseline.documentId, row.name])));
          node("p", "Save the package, then send the file by email or through your shared folder.", body).className =
            "assignment-help";
          button(
            "Save return package",
            footer,
            () => exportPackage(pkg, filename, () => service.markReturnExported(project.id, pkg.id)),
            "saveReturnPackageBtn"
          ).className = "primary";
          button("Back", footer, open);
        },
        "prepareReturnBtn"
      );
      prepare.className = "primary";
      function updateSelection() {
        const count = selections.filter((row) => row.control.checked).length;
        prepare.disabled = !count;
        summary.textContent = countLabel("Files", count);
      }
      selections.forEach((row) => row.control.addEventListener("change", updateSelection));
      updateSelection();
      const actions = node("div", "", body);
      actions.className = "assignment-toolbar";
      if (recipient.lastReturn)
        button("Export last return again", actions, () =>
          exportPackage(
            recipient.lastWireReturn || recipient.lastReturn,
            options.packageFilename?.(recipient.assignment.assignee + ".loopcat-return.zip") ||
              recipient.assignment.assignee + ".loopcat-return.zip",
            () => service.markReturnExported(project.id, recipient.lastReturn.id)
          )
        );
      const termButton = button("Propose a new term", actions, () => proposeTerm(recipient, project));
      termButton.disabled =
        !rows.some((row) => !row.finalized) ||
        !(project.resourceLinks || []).some((link) => link.type === "termbase" && link.allowTermProposals);
      if (recipient.proposals.length) {
        const proposals = node("details", "", body);
        node("summary", "Term proposals", proposals);
        for (const proposal of recipient.proposals) {
          const line = node("p", proposal.sourceTerm + " → " + proposal.targetTerm, proposals, true);
          line.dir = "auto";
        }
      }
      const imports = node("details", "", body);
      node("summary", "Open another package", imports);
      importControl(imports);
      indexMaintenance(body);
      return;
    }
    const owners = all.filter((row) => row.kind === "owner");
    const recordsById = new Map(all.map((row) => [row.id, row]));
    const activeOwners = owners.filter((owner) =>
      owner.files.some((file) => ["prepared", "sent", "pending"].includes(file.status))
    );
    activeOwners.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const awaitingReview = new Set(
      activeOwners.filter((owner) => owner.files.some((file) => file.status === "pending"))
    );
    const firstPendingOwner = awaitingReview.values().next().value;
    const pendingProposals = all.filter((row) => row.kind === "term-proposal" && row.status === "pending");
    summaries([
      ["Active assignments", activeOwners.length],
      [
        "Pending returns",
        owners.reduce((sum, owner) => sum + owner.files.filter((file) => file.status === "pending").length, 0)
      ],
      ["Term proposals", pendingProposals.length]
    ]);
    const toolbar = node("div", "", context);
    toolbar.className = "assignment-toolbar";
    const createButton = button("Create translation assignment", toolbar, createAssignment, "createAssignmentBtn");
    if (!awaitingReview.size && !pendingProposals.length) createButton.className = "primary";
    importControl(toolbar);
    const currentNames = new Map((project.documents || []).map((file) => [file.id, file.name]));
    function renderOwner(owner, parent) {
      const section = node("section", "", parent);
      section.className = "assignment-file-review assignment-card";
      section.dataset.ownerId = owner.id;
      const header = node("header", "", section);
      header.className = "assignment-card-header";
      node(
        "h3",
        owner.assignment.assignee + " · " + t("Revision") + " " + owner.assignment.revision,
        header,
        true
      ).dir = "auto";
      node(
        "p",
        date(owner.assignment.dueDate) +
          " · " +
          (owner.assignment.reviewPolicy === "trusted"
            ? t("Trust translator confirmation")
            : t("Needs owner review (default)")),
        header,
        true
      ).className = "assignment-meta";
      const table = makeTable(section, ["File", "Status"]);
      const packageNames = new Map((owner.package?.project?.documents || []).map((file) => [file.id, file.name]));
      const checks = [...owner.files]
        .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"))
        .map((file) => {
          const name = currentNames.get(file.documentId) || packageNames.get(file.documentId) || file.documentId;
          const tr = node("tr", "", table);
          tr.dataset.dispatchId = file.dispatchId;
          const control = checkbox(name, node("td", "", tr));
          control.dataset.dispatchId = file.dispatchId;
          control.disabled = file.status !== "pending";
          control.parentElement.dir = "auto";
          node("td", statusLabel(file.status), tr, true);
          if (file.status === "superseded" && file.returnedFile) {
            const recovery = node("details", "", section);
            node("summary", "Late return retained for reference", recovery);
            let shown = false;
            recovery.addEventListener("toggle", () => {
              if (!recovery.open || shown) return;
              shown = true;
              const area = node("div", "", recovery);
              let offset = 0;
              const draw = () => {
                area.replaceChildren();
                for (const segment of file.returnedFile.segments.slice(offset, offset + 50))
                  node("pre", segment.target || "", area, true).dir = "auto";
                if (offset)
                  button("Previous changes", area, () => {
                    offset -= 50;
                    draw();
                  });
                if (offset + 50 < file.returnedFile.segments.length)
                  button("Next changes", area, () => {
                    offset += 50;
                    draw();
                  });
              };
              draw();
            });
          }
          return { id: file.dispatchId, name, control };
        });
      const selected = () => checks.filter((item) => item.control.checked);
      const actions = node("div", "", section);
      actions.className = "assignment-actions";
      const reviewButton = button("Review selected returns", actions, () =>
        review(
          owner,
          selected().map((item) => item.id)
        )
      );
      if (firstPendingOwner === owner) reviewButton.className = "primary";
      const rejectButton = button("Reject selected returns", actions, async () => {
        const chosen = selected();
        if (!chosen.length) return;
        if (
          !(await options.confirm(
            t("Reject selected returns") +
              " (" +
              number(chosen.length) +
              ")?\n\n" +
              chosen.map((item) => item.name).join("\n") +
              "\n\n" +
              t("Rejected files need a new assignment revision for corrections.")
          ))
        )
          return;
        await service.rejectReturn(
          owner.id,
          chosen.map((item) => item.id)
        );
        await options.refresh(project.id);
        await open();
      });
      const updateSelection = () => {
        reviewButton.disabled = rejectButton.disabled = !selected().length;
      };
      reviewButton.hidden = rejectButton.hidden = !awaitingReview.has(owner);
      checks.forEach((item) => item.control.addEventListener("change", updateSelection));
      updateSelection();
      if (!owner.canceledAt && owner.files.some((file) => !["canceled", "superseded"].includes(file.status)))
        button("Export assignment again", actions, () => exportAssignment(owner));
    }
    for (const owner of awaitingReview) renderOwner(owner, body);
    const writableResources = pendingProposals.length
      ? (await options.resources()).filter(
          (resource) => resource.type === "termbase" && !resource.readOnly && !resource.archived
        )
      : [];
    function renderProposal(proposal, parent) {
      const section = node("section", "", parent);
      section.className = "assignment-file-review assignment-card";
      section.dataset.proposalId = proposal.id;
      node("h3", "New term proposal", section);
      node(
        "p",
        proposal.proposal.sourceTerm + " → " + proposal.proposal.targetTerm + " · " + statusLabel(proposal.status),
        section,
        true
      ).dir = "auto";
      if (proposal.proposal.note) node("p", proposal.proposal.note, section, true).dir = "auto";
      if (proposal.status !== "pending") return;
      const resources = writableResources.filter((resource) => {
        const languages = new Set((resource.languages || [resource.sourceLang, resource.targetLang]).filter(Boolean));
        return languages.has(proposal.proposal.sourceLang) && languages.has(proposal.proposal.targetLang);
      });
      const target = select(
        "Destination termbase",
        section,
        resources.map((resource) => [resource.id, resource.name]),
        true
      );
      if (resources.some((resource) => resource.id === proposal.proposal.resourceId)) {
        target.value = proposal.proposal.resourceId;
      } else {
        const placeholder = node("option", "Choose a termbase");
        placeholder.value = "";
        target.prepend(placeholder);
        target.value = "";
      }
      if (!resources.length)
        node(
          "p",
          "No writable termbase matches this language pair. Link a compatible termbase before approving.",
          section
        );
      const actions = node("div", "", section);
      actions.className = "assignment-actions";
      const approve = button("Approve term proposal", actions, async () => {
        const result = await service.decideTerm(proposal.id, "approve", target.value);
        await options.refresh(project.id);
        await open();
        if (result.warning) status.textContent = result.warning;
      });
      if (!awaitingReview.size && proposal === pendingProposals[0]) approve.className = "primary";
      approve.disabled = !target.value;
      target.addEventListener("change", () => {
        approve.disabled = !target.value;
      });
      button("Reject term proposal", actions, async () => {
        await service.decideTerm(proposal.id, "reject");
        await open();
      });
    }
    if (pendingProposals.length) {
      const proposals = node("section", "", body);
      node("h3", "Term proposals", proposals);
      pendingProposals.forEach((proposal) => renderProposal(proposal, proposals));
    }
    for (const owner of activeOwners) if (!awaitingReview.has(owner)) renderOwner(owner, body);
    if (!activeOwners.length && !pendingProposals.length) {
      const empty = node("section", "", body);
      empty.className = "assignment-empty-state";
      node("h3", "No active assignments", empty);
      node("p", "Assign files to a translator, or open a return package to review completed work.", empty);
    }
    function renderReceipt(receipt, parent) {
      const section = node("section", "", parent);
      section.className = "assignment-card";
      section.dataset.receiptId = receipt.id;
      const owner = recordsById.get(receipt.ownerId);
      const proposal = recordsById.get(receipt.proposalId)?.proposal;
      if (owner) {
        const ids = new Set(receipt.dispatchIds || []);
        const files = owner.files.filter((item) => ids.has(item.dispatchId));
        node("strong", owner.assignment.assignee, section, true);
        node("p", files.map((item) => currentNames.get(item.documentId) || item.documentId).join(", "), section, true);
      } else if (proposal) {
        node("strong", proposal.sourceTerm + " → " + proposal.targetTerm, section, true);
      }
      node(
        "p",
        (receipt.kind === "term-receipt" ? t("Term decision") : t("Return decision")) +
          " · " +
          date(receipt.createdAt) +
          " · " +
          (receipt.undoneAt ? t("Undone") : statusLabel(receipt.status)),
        section,
        true
      );
      if (receipt.status === "accepted" && !receipt.undoneAt)
        button("Undo recorded changes", section, async () => {
          const result = await service.undo(receipt.id);
          await options.refresh(project.id);
          await open();
          if (result.warning) status.textContent = result.warning;
        });
    }
    const activeIds = new Set(activeOwners.map((owner) => owner.id));
    const history = all
      .filter(
        (row) =>
          (row.kind === "owner" && !activeIds.has(row.id)) ||
          (row.kind === "term-proposal" && row.status !== "pending") ||
          ["merge-receipt", "term-receipt"].includes(row.kind)
      )
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    if (history.length) {
      const details = node("details", "", body);
      details.className = "assignment-history";
      node("summary", t("Assignment history") + " · " + number(history.length), details, true);
      let shown = false;
      details.addEventListener("toggle", () => {
        if (!details.open || shown) return;
        shown = true;
        const page = node("div", "", details);
        let offset = 0;
        const draw = () => {
          page.replaceChildren();
          history.slice(offset, offset + 20).forEach((record) => {
            if (record.kind === "owner") renderOwner(record, page);
            else if (record.kind === "term-proposal") renderProposal(record, page);
            else renderReceipt(record, page);
          });
          const nav = node("div", "", page);
          nav.className = "assignment-toolbar";
          if (offset)
            button("Previous", nav, () => {
              offset -= 20;
              draw();
            });
          if (offset + 20 < history.length)
            button("Next", nav, () => {
              offset += 20;
              draw();
            });
        };
        draw();
      });
    }
    indexMaintenance(body);
  }
  const projectHost = doc.querySelector("#projectPackageExportBtn")?.parentElement;
  if (projectHost) button("Translation packages", projectHost, open, "assignmentPackagesBtn");
  const workspaceHost = doc.querySelector("#projectPackageImportInput")?.parentElement?.parentElement;
  if (workspaceHost) button("Translation and return packages", workspaceHost, open, "assignmentPackagesMenuBtn");
  const editorHost = doc.querySelector("#editorProjectMenu .menu-panel");
  if (editorHost) button("Translation packages", editorHost, open);
  return { open, importFile, importData };
}
