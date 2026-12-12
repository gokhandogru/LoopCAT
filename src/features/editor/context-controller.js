import { runProjectOperation } from "./project-operation.js";
import { appendSubtitleText } from "./subtitle-model.js";
import { getSegmentContext, measureTarget, displayContent, metrics, fonts } from "./segment-context.js";
import { readingBlocks, structuredBlocks, appendHtmlFragment } from "./context-layout.js";
import { addReference, makeScreenshot, pin, safeReferenceUrl } from "./context-references.js";
import { createContextWindow } from "./context-window.js";

const labels = { characters: "Characters", bytes: "UTF-8 bytes", pixels: "Estimated pixels" };
const splitLines = (values) => values.filter(Boolean).join(" · ");

export function installSegmentContext({
  document: doc,
  session,
  application,
  filters,
  filterStore,
  host,
  translate: t,
  openInfo,
  select,
  save,
  readEntries,
  trust,
  dirty,
  changed
}) {
  const panel = doc.querySelector("#segmentContextRoot");
  const opener = doc.querySelector("#openSegmentContext");
  if (!panel || !opener) return;
  const inspector = panel.closest("#editorInspector");
  const localize = new Map();
  function node(parent, name, className = "", label = "") {
    const element = doc.createElement(name);
    if (className) element.className = className;
    if (label) {
      localize.set(element, label);
      element.textContent = t(label);
    }
    parent.append(element);
    return element;
  }
  function button(parent, label, action) {
    const element = node(parent, "button", "", label);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  function picker(parent, label, choices) {
    const wrap = node(parent, "label");
    node(wrap, "span", "sr-only", label);
    const select = node(wrap, "select");
    for (const [value, name] of choices) node(select, "option", "", name).value = value;
    return select;
  }
  const header = node(panel, "div", "context-head");
  node(header, "h2", "", "Document context");
  const meta = node(panel, "div", "context-meta");
  const screen = node(panel, "div", "context-controls");
  const mode = picker(screen, "Context view", [
    ["reading", "Reading view"],
    ["layout", "Layout preview"],
    ["images", "Screenshots"]
  ]);
  mode.id = "contextMode";
  const language = picker(screen, "Preview language", [
    ["target", "Target"],
    ["source", "Source"],
    ["both", "Source and target"]
  ]);
  language.id = "contextLanguage";
  const hint = node(panel, "p", "context-hint");
  const viewport = node(panel, "div", "context-viewport");
  viewport.id = "contextReadingView";
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "region");
  const images = node(panel, "div", "context-images");
  const upload = node(images, "input");
  upload.type = "file";
  upload.id = "contextScreenshotFile";
  upload.accept = "image/png,image/jpeg,image/webp";
  upload.hidden = true;
  const uploadButton = button(images, "Attach screenshot", () => upload.click());
  const imageList = node(images, "div", "context-image-list");
  const feedback = node(panel, "p", "context-feedback");
  feedback.setAttribute("role", "status");
  const counter = node(panel, "div", "context-counter");
  const settings = node(panel, "details", "context-settings");
  node(settings, "summary", "", "Length limits");
  const form = node(settings, "form", "context-form");
  const scope = picker(form, "Apply limits to", [
    ["segment", "This segment"],
    ["project", "Project defaults"]
  ]);
  scope.id = "contextLimitScope";
  const fields = {};
  for (const key of metrics) {
    const label = node(form, "label");
    node(label, "span", "", labels[key]);
    const input = node(label, "input");
    input.type = "number";
    input.min = "1";
    input.step = "1";
    input.max = "100000000";
    input.name = key;
    fields[key] = input;
  }
  const font = picker(form, "Preview font", [["", "Use default font"]]);
  for (const value of fonts) node(font, "option").textContent = value;
  node(
    form,
    "small",
    "",
    "Blank fields inherit defaults. File limits still apply. Width uses the longest line and is an estimate."
  );
  const apply = node(form, "button", "primary", "Save limits");
  apply.type = "submit";
  const sections = node(panel, "div", "context-notes");

  const active = () => session.getSegments()[application.getState().navigation.activeIndex];
  const references = (project) => (Array.isArray(project?.contextReferences) ? project.contextReferences : []);
  let previous,
    activeId,
    rows = [],
    indexes = new Map(),
    currentProjectId,
    documentId,
    record,
    currentMode;
  let generation = 0,
    pending = false,
    notice = "",
    frame = 0;
  const isAvailable = (row) => {
    const index = indexes.get(row.id);
    return (
      Number.isInteger(index) && session.getSegments()[index]?.id === row.id && filters.visiblePosition(index) >= 0
    );
  };
  const errorMessage = (message) => {
    feedback.textContent = message ? t(message) : "";
  };
  const report = (error) => errorMessage(error?.message || "Context could not be updated.");

  async function jump(row) {
    if (!isAvailable(row)) return;
    try {
      await select(indexes.get(row.id));
      schedule();
    } catch (error) {
      report(error);
    }
  }
  function cell(parent, row, selected, kind, side = language.value) {
    const control = node(parent, "button", "context-row");
    control.type = "button";
    control.dataset.contextRow = row.id;
    control.disabled = !isAvailable(row);
    if (control.disabled) control.title = t("Outside the current filter");
    if (row.id === selected) control.setAttribute("aria-current", "true");
    const number = (row.documentIndex ?? indexes.get(row.id) ?? 0) + 1;
    const prefix = node(control, "span", "context-number");
    prefix.textContent = "#" + number;
    const fill = (value, role) => {
      const area = node(control, "span", "context-" + role);
      area.dir = "auto";
      if (kind === "html" && row.structure?.kind === "element") {
        // The isolated fragment has no access to the document's URLs,
        // handlers, styling, scripting or custom elements.
        appendHtmlFragment(area.attachShadow({ mode: "closed" }), String(value || ""), row.structure.selector);
      } else if (kind === "subtitle") appendSubtitleText(area, value);
      else area.textContent = displayContent(row, value);
    };
    if (side !== "target") fill(row.source, "source");
    if (side !== "source") {
      if (row.target) fill(row.target, "target");
      else if (side === "target" && !row.targetCleared) fill(row.source, "fallback");
      else node(control, "span", "context-fallback").textContent = t("Empty target");
    }
    control.addEventListener("click", () => jump(row));
  }
  function renderBlock(block, selected) {
    const root = doc.createElement("div");
    root.className = "context-block context-" + block.kind;
    if (block.label && block.kind !== "html") node(root, "span", "context-block-label").textContent = block.label;
    if (block.kind === "table") {
      const line = node(root, "div", "context-table-line");
      for (const item of block.cells) {
        const col = node(line, "div", "context-cell");
        if (item.label) node(col, "bdi", "context-block-label").textContent = item.label;
        if (item.literal && !item.groups.length) node(col, "bdi").textContent = item.literal;
        for (const group of item.groups) {
          const groupNode = node(col, "div", "context-group");
          for (const row of group) cell(groupNode, row, selected, block.kind, item.side);
        }
      }
    } else if (block.kind === "slide") {
      const page = node(root, "div", "context-slide-page");
      page.style.aspectRatio = String(Math.max(0.25, Math.min(5, block.ratio)));
      for (const box of block.boxes) {
        const holder = node(page, "div", "context-box");
        Object.assign(holder.style, {
          left: box.x * 100 + "%",
          top: box.y * 100 + "%",
          width: box.w * 100 + "%",
          height: box.h * 100 + "%"
        });
        for (const row of box.rows) cell(holder, row, selected, block.kind);
      }
    } else {
      for (const row of block.rows) cell(root, row, selected, block.kind);
    }
    return root;
  }
  const reading = createContextWindow(viewport, renderBlock);

  function loadFields() {
    const limits = session.getProject()?.contextLimits;
    const values = scope.value === "project" ? limits?.defaults : limits?.bySegment?.[activeId];
    for (const key of metrics) fields[key].value = String(values?.[key] || "");
    font.value = fonts.includes(values?.font) ? values.font : "";
  }

  async function change(prepare) {
    const row = active();
    if (pending || !row || row.id !== activeId || !session.getProject()) return;
    pending = true;
    uploadButton.disabled = apply.disabled = true;
    errorMessage("");
    try {
      await runProjectOperation(session, async (operation) => {
        const update = await operation.wait(prepare(row));
        const project = session.getProject();
        if (active()?.id !== row.id || active()?.documentId !== row.documentId)
          throw Error("The active segment changed. Try again.");
        const patch = update(project);
        const updated = await operation.commit((options) => save({ ...project, ...patch }, options));
        dirty(project.id);
        if (!operation.isCurrent()) return;
        session.replaceProject(updated);
        session.replaceProjects(session.getProjects().map((entry) => (entry.id === updated.id ? updated : entry)));
        changed(!!patch.contextLimits);
        if (active()?.id === row.id) {
          loadFields();
          renderImages(updated, row);
          errorMessage("Saved");
        }
      });
    } catch (error) {
      report(error);
    } finally {
      pending = false;
      uploadButton.disabled = apply.disabled = false;
      schedule();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const next = {};
    for (const key of metrics) if (fields[key].value) next[key] = Number(fields[key].value);
    if (font.value) next.font = font.value;
    const defaults = scope.value === "project";
    void change((row) => (project) => {
      const limits = project.contextLimits || {};
      if (defaults) return { contextLimits: { ...limits, defaults: next } };
      const bySegment = { ...limits.bySegment };
      if (Object.keys(next).length) bySegment[row.id] = next;
      else delete bySegment[row.id];
      return { contextLimits: { ...limits, bySegment } };
    });
  });
  scope.addEventListener("change", loadFields);
  upload.addEventListener("change", () => {
    const file = upload.files[0];
    upload.value = "";
    if (!file) return;
    void change(async (row) => {
      const dataUrl = await makeScreenshot(file, doc);
      const next = {
        id: crypto.randomUUID(),
        documentId: row.documentId,
        segmentId: row.id,
        key: getSegmentContext(row).key,
        name: file.name.slice(0, 180),
        dataUrl,
        x: 50,
        y: 50,
        createdAt: new Date().toISOString()
      };
      return (project) => ({ contextReferences: addReference(references(project), next) });
    });
  });

  function renderImages(project, row) {
    imageList.replaceChildren();
    if (mode.value !== "images") return;
    const linked = references(project).filter((ref) => ref?.documentId === row.documentId);
    const current = linked.filter((ref) => ref.segmentId === row.id);
    if (!current.length) node(imageList, "p", "context-hint").textContent = t("No screenshot linked to this segment.");
    for (const ref of current) {
      const card = node(imageList, "div", "context-shot");
      node(card, "bdi").textContent = ref.name;
      const changed = (replace) =>
        change((current) => (project) => {
          const stored = references(project);
          const index = stored.findIndex(
            (entry) =>
              entry?.id === ref.id &&
              entry.segmentId === current.id &&
              entry.documentId === current.documentId &&
              entry.dataUrl === ref.dataUrl
          );
          if (index < 0) throw Error("The active segment changed. Try again.");
          const values = stored.slice();
          if (replace) values[index] = { ...stored[index], ...replace };
          else values.splice(index, 1);
          return { contextReferences: values };
        });
      if (safeReferenceUrl(ref.dataUrl)) {
        const picture = node(card, "button", "context-picture");
        picture.type = "button";
        picture.setAttribute("aria-label", t("Move the pin with the arrow keys or click the screenshot."));
        const image = node(picture, "img");
        image.alt = ref.name;
        image.src = ref.dataUrl;
        const marker = node(picture, "span", "context-pin");
        const actions = node(card, "div", "context-controls");
        const savePin = node(actions, "button");
        savePin.textContent = t("Save pin");
        savePin.type = "button";
        savePin.disabled = true;
        const value = node(actions, "output");
        let x = pin(ref.x),
          y = pin(ref.y);
        const place = () => {
          marker.style.left = x + "%";
          marker.style.top = y + "%";
          value.textContent = x + "% · " + y + "%";
          savePin.disabled = x === ref.x && y === ref.y;
        };
        place();
        savePin.addEventListener("click", () => void changed({ x, y }));
        picture.addEventListener("click", (event) => {
          const bounds = image.getBoundingClientRect();
          if (!event.detail || !bounds.width || !bounds.height) return;
          x = pin((100 * (event.clientX - bounds.left)) / bounds.width);
          y = pin((100 * (event.clientY - bounds.top)) / bounds.height);
          place();
        });
        picture.addEventListener("keydown", (event) => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          x = pin(x + Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft"));
          y = pin(y + Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp"));
          place();
        });
      }
      const remove = node(card, "button");
      remove.type = "button";
      remove.textContent = t("Remove screenshot");
      remove.addEventListener("click", () => {
        if (window.confirm(t("Remove this screenshot from the project?"))) void changed(null);
      });
    }
    for (const ref of linked) {
      const other = rows.find((entry) => entry.id === ref.segmentId);
      if (!other || row.id === other.id) continue;
      const target = node(imageList, "button", "context-link");
      target.type = "button";
      target.textContent = splitLines([ref.name, ref.key || other.source.slice(0, 80)]);
      target.disabled = !isAvailable(other);
      target.addEventListener("click", () => jump(other));
    }
  }

  async function setupLayout(project, token) {
    const layout = mode.value === "layout";
    let blocks = null;
    if (layout) {
      hint.textContent = t("Preparing layout…");
      try {
        blocks = await structuredBlocks(project, rows, { readEntries, trust });
      } catch {
        /* Missing or unsupported layout falls back to the full reading projection. */
      }
    }
    if (token !== generation) return;
    notice = layout
      ? blocks
        ? "Approximate layout. Unsupported items appear as text."
        : "Layout unavailable. Showing reading view."
      : "";
    hint.textContent = splitLines([
      notice && t(notice),
      language.value === "target" && t("Italic text shows untranslated source.")
    ]);
    reading.set(blocks || readingBlocks(rows), activeId);
  }
  function info(parent, title, value) {
    if (!value) return;
    const item = node(parent, "div", "context-detail");
    node(item, "strong").textContent = t(title);
    node(item, "bdi").textContent = value;
  }
  function refresh() {
    const project = session.getProject(),
      row = active();
    const available = !!project && !!row && application.getState().navigation.view === "editor";
    opener.hidden = panel.hidden = !available;
    const selected = available && inspector.dataset.inspectorTab === "info" && !inspector.classList.contains("hidden");
    if (!available || (currentProjectId && currentProjectId !== project.id)) {
      activeId = null;
      currentProjectId = null;
      previous = null;
      record = null;
      rows = [];
      indexes.clear();
      generation++;
      imageList.replaceChildren();
      sections.replaceChildren();
      meta.replaceChildren();
      counter.replaceChildren();
      errorMessage("");
      reading.set([], "");
      if (!available) return;
    }
    const measurement = measureTarget(row, project, selected);
    const { counts, limits, exceeded } = measurement;
    const warning = exceeded.length > 0;
    const quantities = metrics
      .filter((key) => limits[key])
      .map((key) => (counts[key] === null ? "" : counts[key] + "/" + limits[key]));
    opener.textContent = splitLines([t("Context"), ...quantities]);
    opener.dataset.over = String(warning);
    const descriptions = metrics
      .filter((key) => limits[key] && counts[key] !== null)
      .map((key) => t(labels[key]) + " " + counts[key] + "/" + limits[key]);
    opener.title = splitLines([t("Document context"), ...descriptions, warning && t("Length limit exceeded")]);
    opener.setAttribute("aria-label", opener.title);
    if (!selected) {
      currentMode = null;
      return;
    }
    const newSession =
      project.id !== currentProjectId ||
      previous !== session.getSegments() ||
      row.documentId !== documentId ||
      record !== (project.localizationStructures?.[row.documentId] || project.docxStructures?.[row.documentId]);
    const navigate = newSession || activeId !== row.id;
    const rebuild = newSession || currentMode !== mode.value;
    if (newSession) {
      currentProjectId = project.id;
      previous = session.getSegments();
      documentId = row.documentId;
      record = project.localizationStructures?.[documentId] || project.docxStructures?.[documentId];
      rows = [];
      indexes = new Map();
      previous.forEach((entry, index) => {
        if (entry.documentId === documentId) {
          rows.push(entry);
          indexes.set(entry.id, index);
        }
      });
    }
    currentMode = mode.value;
    activeId = row.id;
    if (navigate) {
      errorMessage("");
      loadFields();
    }
    const context = getSegmentContext(row);
    meta.replaceChildren();
    info(meta, "String key", context.key);
    info(meta, "Location", context.location);
    info(meta, "Context", context.context);
    sections.replaceChildren();
    info(sections, "Source notes", context.note);
    info(sections, "Notes and comments", context.reviewNotes);
    counter.replaceChildren();
    for (const key of metrics) {
      if (counts[key] === null) continue;
      const entry = node(counter, "div");
      entry.dataset.over = String(exceeded.includes(key));
      node(entry, "span").textContent = t(labels[key]);
      node(entry, "bdi").textContent = counts[key] + (limits[key] ? " / " + limits[key] : "");
    }
    if (Object.keys(limits.native).length) node(counter, "small").textContent = t("A file limit applies.");
    if (warning) node(counter, "strong").textContent = t("Length limit exceeded");
    const shots = currentMode === "images";
    viewport.hidden = shots;
    images.hidden = !shots;
    language.parentElement.hidden = shots;
    if (!shots && rebuild) imageList.replaceChildren();
    if (shots) {
      hint.textContent = t("Move the pin with the arrow keys or click the screenshot.");
      if (navigate || rebuild) renderImages(project, row);
    } else if (rebuild) {
      reading.set([], "");
      void setupLayout(project, ++generation).catch(report);
    } else reading.show(activeId, navigate);
  }
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      refresh();
    });
  }
  opener.addEventListener("click", () => {
    openInfo();
    refresh();
    mode.focus();
    panel.scrollIntoView({ block: "nearest" });
  });
  mode.addEventListener("change", () => {
    generation++;
    schedule();
  });
  language.addEventListener("change", () => {
    hint.textContent = splitLines([
      notice && t(notice),
      language.value === "target" && t("Italic text shows untranslated source.")
    ]);
    reading.refresh();
  });
  function relabel() {
    for (const [item, label] of localize) item.textContent = t(label);
    viewport.setAttribute("aria-label", t("Document context"));
    currentMode = null;
    schedule();
  }
  window.addEventListener("loopcat:localechange", relabel);
  host.addEventListener("input", schedule);
  session.subscribe(schedule);
  application.subscribe(schedule);
  filterStore.subscribe(schedule);
  new MutationObserver(schedule).observe(inspector, {
    attributes: true,
    attributeFilter: ["data-inspector-tab", "class"]
  });
  relabel();
  return { refresh, schedule };
}
