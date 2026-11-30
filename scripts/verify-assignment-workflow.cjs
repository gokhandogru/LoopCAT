/* Real renderer package handoff across isolated owner and translator profiles.
 * Run after build:renderer. Uses native archive workers and real format parsers. */
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  const result = spawnSync(require("electron"), [__filename, ...process.argv.slice(2)], {
    cwd: root,
    stdio: "inherit",
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
const characterizationOnly = process.argv.includes("--characterize-only");
const largeResourceIndex = process.argv.includes("--large-resource-index");
const output = path.join(root, "output/assignment-verification", characterizationOnly ? "baseline" : "");
const ux = { states: [], keyboard: [], failures: [] };
const resourceLookupEvidence = [];
app.setPath("userData", path.join(root, "tmp", `assignment-profile-${process.pid}`));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
setTimeout(
  () => {
    console.error("Assignment qualification timed out");
    app.exit(1);
  },
  largeResourceIndex ? 600000 : 300000
).unref();
app.on("window-all-closed", () => {});
let server;
const windows = [];
const evaluate = (win, source) => win.webContents.executeJavaScript(source, true);
const run = async (win, fn, ...args) => {
  const result = await evaluate(
    win,
    `(async()=>{try{return {ok:true,value:await (${fn.toString()})(...${JSON.stringify(args)})}}catch(error){return {ok:false,error:error.stack||error.message||String(error)}}})()`
  );
  if (!result.ok) throw Error(result.error);
  return result.value;
};
async function wait(win, expression, label, timeoutMs = 30000) {
  console.log("Checking:", label);
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await evaluate(win, expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error("Timed out: " + label);
}
async function clickText(win, text) {
  await run(
    win,
    (label) => {
      const button = [...document.querySelectorAll("#assignmentDialog button")].find(
        (item) => item.textContent === label
      );
      if (!button) throw Error("Missing button: " + label);
      button.click();
    },
    text
  );
}
async function settle(win) {
  await evaluate(win, "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
}
async function viewport(win, width = 1360, height = 900) {
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await settle(win);
}
function uiCheck(ok, message) {
  if (!ok) ux.failures.push(message);
}
async function characterize(win, name, { width = 1360, height = 900, accessibility = true } = {}) {
  await viewport(win, width, height);
  const state = await run(win, () => {
    const dialog = document.querySelector("#assignmentDialog");
    if (!dialog?.open) throw Error("Characterization requires the open assignment dialog");
    const content = dialog.querySelector(".assignment-content");
    const bounds = (element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
    };
    const visible = (element) =>
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      element.getBoundingClientRect().width > 1 &&
      element.getBoundingClientRect().height > 1;
    const identify = (element) =>
      element.id ||
      element.getAttribute("data-action") ||
      `${element.tagName.toLowerCase()}:${(element.textContent || element.getAttribute("aria-label") || "").trim().slice(0, 90)}`;
    const controls = [...dialog.querySelectorAll("button,input,select,textarea,summary")].filter(visible);
    const checkboxes = [...dialog.querySelectorAll("input[type=checkbox]")]
      .filter((element) => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      .map((element) => ({ element: identify(element), ...bounds(element) }));
    const outer = bounds(dialog),
      body = bounds(content);
    const outside = controls
      .filter((element) => {
        const rect = bounds(element);
        return (
          rect.x < outer.x - 1 ||
          rect.right > outer.right + 1 ||
          (element.closest("#assignmentDialog > header,#assignmentDialog > footer") &&
            (rect.y < outer.y - 1 || rect.bottom > outer.bottom + 1))
        );
      })
      .map((element) => ({ element: identify(element), ...bounds(element) }));
    const clippedText = [...dialog.querySelectorAll("button,summary,h2,h3,legend,label,p")]
      .filter(visible)
      .filter((element) => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 2)
      .map((element) => ({ element: identify(element), width: element.clientWidth, scrollWidth: element.scrollWidth }));
    return {
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      theme: document.documentElement.dataset.theme,
      width: innerWidth,
      height: innerHeight,
      title: dialog.querySelector("h2")?.textContent,
      dialog: outer,
      content: body,
      contentWidth: content.clientWidth,
      contentScrollWidth: content.scrollWidth,
      contentHeight: content.clientHeight,
      contentScrollHeight: content.scrollHeight,
      elementCount: dialog.querySelectorAll("*").length,
      controlCount: controls.length,
      checkboxes,
      outside,
      clippedText,
      active: identify(document.activeElement),
      focusInDialog: dialog.contains(document.activeElement),
      status: dialog.querySelector("[role=status],[role=alert]")?.textContent,
      busy: dialog.getAttribute("aria-busy"),
      footer: [...dialog.querySelectorAll(":scope > footer button")]
        .filter(visible)
        .map((element) => ({ element: identify(element), disabled: element.disabled, ...bounds(element) }))
    };
  });
  if (accessibility) {
    if (!(await evaluate(win, "Boolean(window.axe)"))) await evaluate(win, require("axe-core").source);
    state.violations = await evaluate(
      win,
      "axe.run(document.querySelector('#assignmentDialog'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}).then(result=>result.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)})))"
    );
  }
  const suffix = `${name}-${state.lang || "en"}-${width}-${state.theme || "default"}`;
  state.name = suffix;
  ux.states.push(state);
  fs.writeFileSync(path.join(output, `${suffix}.png`), (await win.webContents.capturePage()).toPNG());
  fs.writeFileSync(path.join(output, "ux-report.json"), JSON.stringify(ux, null, 2));
  uiCheck(state.dialog.x >= -1 && state.dialog.right <= state.width + 1, `${suffix}: dialog exceeds viewport`);
  uiCheck(state.contentScrollWidth <= state.contentWidth + 2, `${suffix}: content overflows horizontally`);
  uiCheck(
    !state.outside.length,
    `${suffix}: controls outside dialog: ${state.outside.map((row) => row.element).join(", ")}`
  );
  uiCheck(
    !state.clippedText.length,
    `${suffix}: clipped text: ${state.clippedText.map((row) => row.element).join(", ")}`
  );
  uiCheck(
    !state.violations?.length,
    `${suffix}: accessibility: ${(state.violations || []).map((row) => row.id).join(", ")}`
  );
  uiCheck(
    state.checkboxes.every((checkbox) => checkbox.width >= 12 && checkbox.height >= 12),
    `${suffix}: checkbox dimensions below 12 CSS pixels`
  );
  if (!state.busy) uiCheck(state.focusInDialog, `${suffix}: focus left the dialog after navigation`);
  await viewport(win);
  return state;
}
async function press(win, keyCode, modifiers = []) {
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  const code = { Enter: 13, Tab: 9, Escape: 27 }[keyCode];
  const modifierMask = modifiers.includes("shift") ? 8 : 0;
  await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: keyCode,
    code: keyCode,
    windowsVirtualKeyCode: code,
    nativeVirtualKeyCode: code,
    ...(keyCode === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}),
    modifiers: modifierMask
  });
  await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: keyCode,
    code: keyCode,
    windowsVirtualKeyCode: code,
    nativeVirtualKeyCode: code,
    modifiers: modifierMask
  });
  await settle(win);
}
async function keyboardDialog(win, openerId) {
  await run(
    win,
    (id) => {
      document.querySelector("#assignmentDialog")?.close();
      const opener = document.getElementById(id);
      for (let parent = opener.parentElement; parent; parent = parent.parentElement)
        if (parent.tagName === "DETAILS") parent.open = true;
      opener.focus();
    },
    openerId
  );
  const openerReady = await run(
    win,
    (id) => ({
      focused: document.activeElement === document.getElementById(id),
      visible: document.getElementById(id).checkVisibility({ checkVisibilityCSS: true })
    }),
    openerId
  );
  assert.deepEqual(openerReady, { focused: true, visible: true }, `Opener cannot receive keyboard focus: ${openerId}`);
  await press(win, "Enter");
  await wait(win, "document.querySelector('#assignmentDialog')?.open", "keyboard opens " + openerId);
  await wait(win, "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')", "keyboard dialog ready");
  await settle(win);
  const entry = await evaluate(win, "document.querySelector('#assignmentDialog').contains(document.activeElement)");
  const focusables =
    "window.CatHan.focusController.visibleFocusableElements(document.querySelector('#assignmentDialog'))";
  await evaluate(win, `${focusables}.at(-1).focus(); true`);
  await press(win, "Tab");
  const forward = await evaluate(win, `document.activeElement === ${focusables}[0]`);
  await press(win, "Tab", ["shift"]);
  const backward = await evaluate(win, `document.activeElement === ${focusables}.at(-1)`);
  const tabTargets = await evaluate(
    win,
    `(() => { const list=${focusables}; const name=el=>el?.id||el?.outerHTML?.slice(0,180); return {active:name(document.activeElement),first:name(list[0]),last:name(list.at(-1))}; })()`
  );
  await press(win, "Escape");
  await wait(win, "!document.querySelector('#assignmentDialog').open", "Escape closes idle dialog");
  const restored = await run(
    win,
    (id) => {
      const opener = document.getElementById(id),
        active = document.activeElement;
      const alternatives = [];
      for (let parent = opener.parentElement; parent; parent = parent.parentElement)
        if (parent.tagName === "DETAILS") alternatives.push(parent.querySelector(":scope > summary"));
      return {
        returned: active === opener || alternatives.includes(active),
        target: active.id || active.outerHTML.slice(0, 180)
      };
    },
    openerId
  );
  const returned = restored.returned;
  ux.keyboard.push({ openerId, entry, forward, backward, returned, returnTarget: restored.target, tabTargets });
  uiCheck(entry && forward && backward && returned, `Keyboard dialog lifecycle failed: ${openerId}`);
}
async function locale(win, value) {
  await run(
    win,
    (next) => {
      const input = document.querySelector("#uiLocaleSelect");
      input.value = next;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    value
  );
  await wait(win, `document.documentElement.lang === ${JSON.stringify(value)}`, "locale " + value);
  await evaluate(win, "window.CatHan.assignmentUi.open()");
  await settle(win);
}
async function theme(win, value) {
  await run(
    win,
    (next) => {
      const input = document.querySelector("#themeSelect");
      input.value = next;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    value
  );
  await wait(win, `document.documentElement.dataset.theme === ${JSON.stringify(value)}`, "theme " + value);
  await settle(win);
}
async function boundedReviewUi(win) {
  // Isolated controller fixture: real DOM/controller and mock read-only preview data.
  // The production service workflow above remains the persistence qualification.
  await run(win, async () => {
    window.__originalAssignmentDialog = document.querySelector("#assignmentDialog");
    window.__originalAssignmentDialog.close();
    window.__originalAssignmentDialog.remove();
    const { createAssignmentController } = await import("/src/features/assignments/assignment-controller.js");
    const documents = [
      { id: "paged-conflicts", name: "Conflicting translations.json" },
      { id: "paged-changes", name: "Merged translations.json" }
    ];
    const project = {
      id: "qualification-ui",
      name: "Bounded review qualification",
      sourceLang: "en",
      targetLang: "tr",
      documents,
      resourceLinks: []
    };
    const segments = Array.from({ length: 77 }, (_, index) => ({
      id: `ui-segment-${index}`,
      documentId: index < 16 ? documents[0].id : documents[1].id,
      projectId: project.id,
      source: `Qualification source ${index + 1}`,
      target: `Current translation ${index + 1}`,
      status: "confirmed",
      tags: []
    }));
    const owner = {
      id: "ui-owner",
      kind: "owner",
      projectId: project.id,
      assignment: {
        id: "ui-assignment",
        revision: 1,
        assignee: "UI qualification translator",
        reviewPolicy: "needs-review",
        sourceLang: "en",
        targetLang: "tr"
      },
      files: documents.map((file) => ({ documentId: file.id, dispatchId: file.id, status: "pending" }))
    };
    const service = {
      list: async () => [owner],
      discardPreview() {},
      previewReturn: async (_owner, _dispatches, choices) => {
        window.__assignmentChoiceProbe = structuredClone(choices);
        return {
          id: "ui-preview",
          ok: false,
          snapshot: { project, segments },
          results: [
            {
              documentId: documents[0].id,
              dispatchId: documents[0].id,
              blocked: [],
              changes: [],
              unchangedIds: [],
              conflicts: segments.slice(0, 16).map((row) => ({
                key: row.id,
                segmentId: row.id,
                kind: "target",
                base: { target: "Sent baseline", status: "draft", tags: [] },
                local: { target: row.target, status: row.status, tags: [] },
                returned: { target: "Returned translation", status: "confirmed", tags: [] }
              }))
            },
            {
              documentId: documents[1].id,
              dispatchId: documents[1].id,
              blocked: [],
              conflicts: [],
              unchangedIds: [],
              changes: segments
                .slice(16)
                .map((row) => ({ ...row, target: "Merged translation", reviewState: "needs-review" }))
            }
          ]
        };
      }
    };
    const focus = window.CatHan.focusController.createFocusController();
    const facade = {
      createElement: (...args) => document.createElement(...args),
      body: document.body,
      documentElement: document.documentElement,
      querySelector: () => null,
      get activeElement() {
        return document.activeElement;
      }
    };
    const ui = createAssignmentController({
      document: facade,
      service,
      session: { getProject: () => project },
      translate: (value) => window.CatHan.i18n.source(value),
      flush: async () => {},
      refresh: async () => {},
      resources: async () => [],
      showDialog: (dialog) => focus.showModal(dialog),
      confirm: () => true
    });
    await ui.open();
    for (const input of document.querySelectorAll("#assignmentDialog input[type=checkbox]")) {
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    [...document.querySelectorAll("#assignmentDialog button")]
      .find((button) => button.textContent === "Review selected returns")
      .click();
  });
  await wait(win, "Boolean(document.querySelector('#acceptReturnBtn'))", "bounded review fixture");
  const firstCount = await evaluate(win, "document.querySelectorAll('#assignmentDialog .assignment-conflict').length");
  uiCheck(firstCount === 10, "Conflict rendering did not stop at 10 rows");
  await run(win, () => {
    const first = document.querySelector("#assignmentDialog .assignment-conflict");
    first.querySelector("select").value = "manual";
    first.querySelector("select").dispatchEvent(new Event("change"));
    first.querySelector("textarea").value = "Manually chosen UI target";
    first.querySelector("textarea").dispatchEvent(new Event("input"));
    [...first.closest("section").querySelectorAll(":scope > .assignment-actions button")]
      .find((button) => button.textContent === "Next")
      .click();
  });
  await settle(win);
  const secondCount = await evaluate(win, "document.querySelectorAll('#assignmentDialog .assignment-conflict').length");
  uiCheck(secondCount === 6, "Conflict second page does not contain remaining 6 rows");
  await characterize(win, "16-conflict-second-page", { width: 390, height: 844 });
  await run(win, () => {
    [...document.querySelectorAll("#assignmentDialog .assignment-conflict")][0]
      .closest("section")
      .querySelector(":scope > .assignment-actions button")
      .click();
  });
  await settle(win);
  const restored = await evaluate(
    win,
    "document.querySelector('#assignmentDialog .assignment-conflict select').value==='manual' && document.querySelector('#assignmentDialog .assignment-conflict textarea').value==='Manually chosen UI target'"
  );
  uiCheck(restored, "Paging lost the chosen manual resolution");
  await clickText(win, "Refresh preview with resolutions");
  await wait(win, "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')", "review choices restored");
  const refreshed = await evaluate(
    win,
    "document.querySelector('#assignmentDialog .assignment-conflict select').value==='manual' && document.querySelector('#assignmentDialog .assignment-conflict textarea').value==='Manually chosen UI target' && window.__assignmentChoiceProbe['ui-segment-0'].target==='Manually chosen UI target'"
  );
  uiCheck(refreshed, "Refreshing the preview lost the chosen manual resolution");
  const lazyCount = await evaluate(
    win,
    "document.querySelectorAll('#assignmentDialog .assignment-target-comparison').length"
  );
  uiCheck(lazyCount === 0, "Collapsed merged-change details rendered rows eagerly");
  await run(win, () => {
    const detail = [...document.querySelectorAll("#assignmentDialog details")].find(
      (item) => item.querySelector("summary")?.textContent === "Inspect merged changes"
    );
    detail.open = true;
  });
  await wait(
    win,
    "document.querySelectorAll('#assignmentDialog .assignment-target-comparison').length > 0",
    "merged changes expanded"
  );
  const expandedCount = await evaluate(
    win,
    "document.querySelectorAll('#assignmentDialog .assignment-target-comparison').length"
  );
  uiCheck(expandedCount === 50, "Merged-change rendering did not stop at 50 rows");
  await run(win, () => {
    const detail = document.querySelector("#assignmentDialog .assignment-target-comparison").closest("details");
    [...detail.querySelectorAll(":scope > .assignment-actions button")]
      .find((button) => button.textContent === "Next")
      .click();
  });
  await settle(win);
  const finalCount = await evaluate(
    win,
    "document.querySelectorAll('#assignmentDialog .assignment-target-comparison').length"
  );
  uiCheck(finalCount === 11, "Merged-change second page does not contain remaining 11 rows");
  await characterize(win, "17-merged-changes-second-page");
  ux.bounded = {
    conflictPages: [firstCount, secondCount],
    manualChoiceAfterPaging: restored,
    manualChoiceAfterRefresh: refreshed,
    collapsedChanges: lazyCount,
    mergedChangePages: [expandedCount, finalCount]
  };
  await run(win, async () => {
    const fixture = document.querySelector("#assignmentDialog");
    fixture.close();
    fixture.remove();
    document.body.append(window.__originalAssignmentDialog);
    await window.CatHan.assignmentUi.open();
  });
}
async function pendingDecisionPriority(win, projectId) {
  const hierarchy = await run(
    win,
    async (id) => {
      const records = await window.CatHan.assignments.list(id);
      const proposals = records.filter((row) => row.kind === "term-proposal" && row.status === "pending");
      const waiting = records.filter(
        (row) =>
          row.kind === "owner" &&
          row.files.some((file) => file.status === "sent") &&
          !row.files.some((file) => file.status === "pending")
      );
      const ownerCards = [...document.querySelectorAll("#assignmentDialog [data-owner-id]")].filter((card) =>
        waiting.some((row) => row.id === card.dataset.ownerId)
      );
      const cards = [...document.querySelectorAll("#assignmentDialog [data-proposal-id]")];
      return {
        proposalCount: proposals.length,
        sentCards: ownerCards.length,
        decisions: proposals.map((proposal) => {
          const card = cards.find((element) => element.dataset.proposalId === proposal.id);
          const approve =
            card &&
            [...card.querySelectorAll("button")].find(
              (button) => button.textContent.trim() === window.CatHan.i18n.source("Approve term proposal")
            );
          return {
            found: Boolean(card),
            primary: Boolean(approve?.classList.contains("primary") && !approve.disabled),
            beforeSent: Boolean(
              card &&
              ownerCards.every((owner) => card.compareDocumentPosition(owner) & Node.DOCUMENT_POSITION_FOLLOWING)
            )
          };
        })
      };
    },
    projectId
  );
  ux.hierarchy = hierarchy;
  uiCheck(
    hierarchy.proposalCount > 0 &&
      hierarchy.sentCards > 0 &&
      hierarchy.decisions.every((decision) => decision.found && decision.primary && decision.beforeSent),
    "Pending terminology decision does not precede sent-only assignment cards as the primary action"
  );
}
async function fixtureDocx() {
  const { ZipWriter, BlobWriter, TextReader } = await import("@zip.js/zip.js");
  const zip = new ZipWriter(new BlobWriter(), { level: 0 });
  const records = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml":
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Hello from Word.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>',
    "word/styles.xml":
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="KeepMe"><w:name w:val="Original style"/></w:style></w:styles>'
  };
  for (const [name, xml] of Object.entries(records)) await zip.add(name, new TextReader(xml));
  return Buffer.from(await (await zip.close()).arrayBuffer()).toString("base64");
}
async function newProfile(label, url) {
  const win = new BrowserWindow({
    show: false,
    width: 1360,
    height: 1000,
    webPreferences: {
      partition: `persist:assignment-${label}-${process.pid}`,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  windows.push(win);
  await win.loadURL(url);
  await wait(
    win,
    "Boolean(window.CatHan?.assignments && document.querySelector('#newProjectBtn'))",
    label + " startup"
  );
  await installProfileFixture(win);
  return win;
}
async function installProfileFixture(win) {
  await run(win, () => {
    window.__assignmentOutputs = [];
    window.confirm = () => true;
    // Exercise the verified writable-stream export path without an OS picker.
    window.showSaveFilePicker = async ({ suggestedName }) => {
      let blob;
      return {
        createWritable: async () => {
          const chunks = [];
          return new WritableStream({
            write: (chunk) => chunks.push(chunk),
            close() {
              blob = new Blob(chunks, { type: "application/zip" });
              window.__assignmentOutputs.push({ name: suggestedName, blob });
            }
          });
        },
        getFile: async () => blob
      };
    };
  });
}
async function transferSaved(from, to, filename) {
  const bytes = await run(from, async () =>
    Array.from(new Uint8Array(await window.__assignmentOutputs.at(-1).blob.arrayBuffer()))
  );
  const file = path.join(output, filename);
  fs.writeFileSync(file, Buffer.from(bytes));
  await importSavedPackage(to, filename);
}
async function importSavedPackage(to, filename) {
  const file = path.join(output, filename);
  await evaluate(to, "window.CatHan.assignmentUi.open()");
  await run(
    to,
    (data, name) => {
      const input = document.querySelector("#assignmentPackageImportInput");
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(data)], name, { type: "application/zip" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    [...fs.readFileSync(file)],
    filename
  );
  await wait(
    to,
    "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')",
    "verified archive imported",
    largeResourceIndex ? 120000 : 30000
  );
  const error = await evaluate(to, "document.querySelector('#assignmentDialog [role=alert]')?.textContent || ''");
  if (error) throw Error(error);
  const status = await evaluate(to, "document.querySelector('#assignmentDialog [role=status]')?.textContent || ''");
  assert.doesNotMatch(
    status,
    /indexes need repair|index[^.\n]*failed|maximum call stack/i,
    "Import saved data but left resource lookup unavailable"
  );
}
async function qualifyResourceLookups(win, ids, stage, projectId = null) {
  const evidence = await run(
    win,
    async (fixture, label, selectedProjectId) => {
      const api = window.CatHan;
      const recipient = (await api.storage.getAll("assignmentRecords")).find((row) => row.kind === "recipient");
      const project = await api.storage.get("projects", selectedProjectId || recipient?.projectId);
      if (project?.assignmentContext?.role !== "translator")
        throw Error("Lookup probe requires the imported translator project");
      const links = project.resourceLinks;
      const linked = (originId) => links.find((link) => link.originResourceId === originId);
      const tm = linked(fixture.lookupTmId),
        tb = linked(fixture.lookupTbId),
        qa = linked("assignment-qa-tb");
      if (!tm?.lookup || !tb?.lookup || qa?.lookup !== false || qa?.qa !== true)
        throw Error("Imported lookup and QA-only resource flags changed");
      if (linked(fixture.mainId)?.lookup !== false) throw Error("Lookup-disabled main TM became active");
      for (const id of fixture.disabledIds) {
        if (linked(id) || (await api.storage.getAll("resources")).some((resource) => resource.originId === id))
          throw Error("Disabled resource was included in the translation package");
      }
      const options = { sourceLang: project.sourceLang, targetLang: project.targetLang, resourceLinks: links };
      const exact = await api.tm.findTmMatches({ ...options, source: "Hello from Word.", limit: 20 });
      const exactHit = exact.find(
        (hit) => hit.resourceId === tm.resourceId && hit.target === "Bellekten Word çevirisi."
      );
      if (!exactHit || exactHit.score !== 100) throw Error(`Imported TM exact lookup failed: ${JSON.stringify(exact)}`);
      const fuzzy = await api.tm.findTmMatches({ ...options, source: "Hello from Word today.", limit: 20 });
      const fuzzyHit = fuzzy.find(
        (hit) => hit.resourceId === tm.resourceId && hit.target === "Bellekten Word çevirisi."
      );
      if (!fuzzyHit || !(fuzzyHit.score > 0 && fuzzyHit.score < 100))
        throw Error(`Imported TM fuzzy lookup failed: ${JSON.stringify(fuzzy)}`);
      const terms = await api.termbase.findTerms({ ...options, source: "Hello from Word." });
      if (!terms.some((term) => term.resourceId === tb.resourceId && term.targetTerm === "Sözcük"))
        throw Error("Lookup-enabled imported TB did not return its term");
      if (terms.some((term) => term.resourceId === qa.resourceId || term.resourceId !== tb.resourceId))
        throw Error("QA-only or unrelated TB leaked into lookup");
      const qaTerms = await api.termbase.listTerms(options);
      if (
        !qaTerms.some((term) => term.resourceId === qa.resourceId) ||
        qaTerms.some((term) => term.resourceId === tb.resourceId)
      )
        throw Error("QA-only and lookup-only TB selection was not preserved");
      const disabledMainMatches = await api.tm.findTmMatches({ ...options, source: "Reference source", limit: 20 });
      if (disabledMainMatches.some((hit) => hit.resourceId === linked(fixture.mainId).resourceId))
        throw Error("Lookup-disabled original main TM leaked into matches");
      return {
        stage: label,
        projectId: project.id,
        exactScore: exactHit.score,
        fuzzyScore: fuzzyHit.score,
        termMatches: terms.length,
        qaTerms: qaTerms.length,
        disabledResourcesExcluded: true,
        readOnlyTm: Boolean(exactHit.readOnly),
        readOnlyTb: Boolean(terms[0]?.readOnly)
      };
    },
    ids,
    stage,
    projectId
  );
  assert.equal(evidence.readOnlyTm, true);
  assert.equal(evidence.readOnlyTb, true);
  resourceLookupEvidence.push(evidence);
  console.log("Resource lookup passed:", JSON.stringify(evidence));
  return evidence.projectId;
}
async function reopenImportedProject(win, projectId) {
  const projectName = await run(win, async (id) => (await window.CatHan.storage.get("projects", id)).name, projectId);
  await run(win, () => {
    document.querySelector("#assignmentDialog")?.close();
    document.querySelector("#projectsViewBtn").click();
  });
  await wait(
    win,
    "Boolean(document.querySelector('.project-tile button.primary'))",
    "imported project available to reopen"
  );
  await run(
    win,
    (name) => {
      const tile = [...document.querySelectorAll(".project-tile")].find(
        (item) => item.querySelector("h3")?.textContent === name
      );
      if (!tile) throw Error("Imported translator project is missing from the project list");
      tile.querySelector("button.primary").click();
    },
    projectName
  );
  await wait(
    win,
    "!document.querySelector('#projectHomeView').classList.contains('hidden')",
    "imported project reopened"
  );
}
async function qualifyEditorResourceSuggestions(win, projectId, stage) {
  await viewport(win);
  await reopenImportedProject(win, projectId);
  await run(win, () => {
    document.querySelector("#assignmentDialog")?.close();
    const card = [...document.querySelectorAll(".file-card")].find(
      (item) => item.querySelector("h4")?.textContent === "word.docx"
    );
    if (!card) throw Error("Assigned Word file is missing from the translator project");
    card.querySelector(".file-open").click();
  });
  await wait(
    win,
    "!document.querySelector('#editorView').classList.contains('hidden') && Boolean(document.querySelector('#segmentBody .target-cell [contenteditable=true],#segmentBody textarea'))",
    "assigned source opened in editor"
  );
  await evaluate(
    win,
    "document.querySelector('#segmentBody .target-cell [contenteditable=true],#segmentBody textarea').focus()"
  );
  await run(win, () => {
    document.querySelector("#inspectorTabMatches")?.click();
    for (const panel of ["#inspectorTmPanel", "#inspectorTbPanel"]) {
      const toggle = document.querySelector(`${panel} [data-panel-toggle]`);
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
    }
  });
  await wait(
    win,
    "document.querySelector('#tmMatches').textContent.includes('Bellekten Word çevirisi.')",
    "imported TM suggestion rendered in editor"
  );
  await wait(
    win,
    "document.querySelector('#termSuggestions').textContent.includes('Sözcük')",
    "imported TB suggestion rendered in editor"
  );
  const result = await run(win, () => ({
    source: document.querySelector("#segmentBody .source-cell")?.textContent,
    tm: document.querySelector("#tmMatches").textContent,
    tb: document.querySelector("#termSuggestions").textContent,
    tmVisible: document.querySelector("#tmMatches").checkVisibility(),
    tbVisible: document.querySelector("#termSuggestions").checkVisibility()
  }));
  assert.match(result.source, /Hello from Word/);
  assert.doesNotMatch(result.tm, /Disabled TM result/);
  assert.doesNotMatch(result.tb, /Disabled TB result|QA and proposals/);
  assert.equal(result.tmVisible, true);
  assert.equal(result.tbVisible, true);
  resourceLookupEvidence.push({ stage, projectId, editorTmSuggestion: true, editorTermSuggestion: true });
  await settle(win);
  fs.writeFileSync(
    path.join(output, `${stage.replaceAll(" ", "-")}.png`),
    (await win.webContents.capturePage()).toPNG()
  );
}
async function seedLargeResourceIndex(win, ids) {
  if (!largeResourceIndex) return { seeded: 0, remaining: 0 };
  const result = await run(
    win,
    async (fixture) => {
      const storage = window.CatHan.storage;
      const entry = (await storage.getAll("tmEntries")).find((row) => row.resourceId === fixture.mainId);
      if (!entry) throw Error("Original TM entry missing for large-index fixture");
      const started = performance.now(),
        count = 150000,
        chunkSize = 1000;
      for (let offset = 0; offset < count; offset += chunkSize) {
        await storage.bulkPut(
          "tmTokenIndex",
          Array.from({ length: Math.min(chunkSize, count - offset) }, (_, index) => ({
            id: `qa-stale-index:${offset + index}`,
            tmEntryId: entry.id,
            resourceId: fixture.mainId,
            languagePair: "en::tr",
            tmName: fixture.mainName,
            token: "qa-stale-index"
          }))
        );
      }
      const seeded = await storage.countByIndex("tmTokenIndex", "languagePairToken", ["en::tr", "qa-stale-index"]);
      return { seeded, seedMs: Math.round(performance.now() - started) };
    },
    ids
  );
  assert.equal(result.seeded, 150000);
  console.log("Large resource-index fixture ready:", JSON.stringify(result));
  return result;
}
async function savePackage(win, buttonId, expectedCount) {
  await evaluate(win, `document.querySelector('#${buttonId}').click()`);
  await wait(
    win,
    `window.__assignmentOutputs.length === ${expectedCount} && !document.querySelector('#assignmentDialog').hasAttribute('aria-busy')`,
    "package written and readback verified"
  );
  const error = await evaluate(win, "document.querySelector('#assignmentDialog [role=alert]')?.textContent || ''");
  if (error) throw Error(error);
}
async function prepareAssignmentUi(win, assignee, filenames) {
  await evaluate(win, "window.CatHan.assignmentUi.open()");
  await wait(win, "Boolean(document.querySelector('#createAssignmentBtn'))", "assignment overview");
  await clickText(win, "Create translation assignment");
  await wait(win, "Boolean(document.querySelector('#prepareAssignmentBtn'))", "assignment creation UI");
  await run(
    win,
    (name, selected) => {
      const assignee = document.querySelector("#assignmentDialog .assignment-form input[type=text]");
      assignee.value = name;
      assignee.dispatchEvent(new Event("input", { bubbles: true }));
      const files = [...document.querySelectorAll("#assignmentDialog fieldset")].find(
        (fieldset) =>
          fieldset.querySelector("input[data-document-id]") || fieldset.querySelector("legend").textContent === "Files"
      );
      for (const input of files.querySelectorAll("input")) {
        input.checked = selected.some((filename) => input.parentElement.textContent.includes(filename));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    },
    assignee,
    filenames
  );
  if (assignee === "Translator One") {
    await characterize(win, "02-create-assignment");
    await characterize(win, "02-create-assignment", { width: 390, height: 844 });
  }
  assert.equal(await evaluate(win, "document.querySelector('#prepareAssignmentBtn').disabled"), false);
  await evaluate(win, "document.querySelector('#prepareAssignmentBtn').click()");
  await wait(win, "Boolean(document.querySelector('#saveTranslationPackageBtn'))", "scoped package ready");
  if (assignee === "Translator One") await characterize(win, "03-prepared-export");
}
async function reopenAssignmentExport(win, assignee) {
  await evaluate(win, "window.CatHan.assignmentUi.open()");
  await run(
    win,
    (name) => {
      const section = [
        ...document.querySelectorAll("#assignmentDialog [data-owner-id],#assignmentDialog .assignment-file-review")
      ].find(
        (item) =>
          item.querySelector("h3")?.textContent.includes(name) &&
          [...item.querySelectorAll("button")].some((button) => button.textContent === "Export assignment again")
      );
      if (!section) throw Error("Exportable assignment missing: " + name);
      [...section.querySelectorAll("button")]
        .find((button) => button.textContent === "Export assignment again")
        .click();
    },
    assignee
  );
  await wait(win, "Boolean(document.querySelector('#saveTranslationPackageBtn'))", "assignment export reopened");
}
async function failedExportsStayPrepared(win) {
  const baseline = await run(win, async () => {
    window.__assignmentSavedPicker = window.showSaveFilePicker;
    const owner = (await window.CatHan.storage.getAll("assignmentRecords")).find((row) => row.kind === "owner");
    return { id: owner.id, record: owner, outputs: window.__assignmentOutputs.length };
  });
  for (const mode of ["cancel", "write-failure", "readback-failure"]) {
    await run(
      win,
      (failure) => {
        window.showSaveFilePicker = async () => {
          if (failure === "cancel")
            return new Promise((_resolve, reject) => {
              window.__assignmentCancelPicker = reject;
            });
          return {
            createWritable: async () =>
              new WritableStream({
                write() {
                  if (failure === "write-failure") throw Error("Qualification destination write failed");
                }
              }),
            getFile: async () => new Blob(["invalid archive readback"])
          };
        };
        document.querySelector("#saveTranslationPackageBtn").click();
      },
      mode
    );
    if (mode === "cancel") {
      await wait(win, "Boolean(window.__assignmentCancelPicker)", "save destination pending");
      await characterize(win, "04-export-busy", { accessibility: false });
      await press(win, "Escape");
      uiCheck(await evaluate(win, "document.querySelector('#assignmentDialog').open"), "Escape closed a busy write");
      await run(win, () =>
        window.__assignmentCancelPicker(new DOMException("Qualification export canceled", "AbortError"))
      );
    }
    await wait(
      win,
      "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy') && Boolean(document.querySelector('#assignmentDialog [role=alert]'))",
      mode + " leaves export unconfirmed"
    );
    assert.deepEqual(
      await run(win, async (id) => window.CatHan.storage.get("assignmentRecords", id), baseline.id),
      baseline.record
    );
    assert.equal(await evaluate(win, "window.__assignmentOutputs.length"), baseline.outputs);
    await characterize(win, "05-export-" + mode, { width: mode === "write-failure" ? 390 : 1360, height: 900 });
  }
  await evaluate(win, "window.showSaveFilePicker=window.__assignmentSavedPicker; true");
  await clickText(win, "Cancel prepared assignment");
  await wait(
    win,
    "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')",
    "prepared assignment canceled"
  );
  const canceled = await run(win, async (id) => window.CatHan.storage.get("assignmentRecords", id), baseline.id);
  assert.ok(canceled.canceledAt);
  assert.ok(canceled.files.every((file) => file.status === "canceled"));
  assert.equal(canceled.exportedAt, undefined);
}
async function browserDownloadNeedsAcknowledgment(win) {
  const state = await run(win, async () => {
    const owner = (await window.CatHan.storage.getAll("assignmentRecords")).find(
      (row) => row.kind === "owner" && !row.canceledAt
    );
    window.__assignmentSavedPicker = window.showSaveFilePicker;
    window.__assignmentAnchorClick = HTMLAnchorElement.prototype.click;
    window.__assignmentDownloadRequested = 0;
    window.showSaveFilePicker = undefined;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__assignmentDownloadRequested++;
        return;
      }
      return window.__assignmentAnchorClick.call(this);
    };
    document.querySelector("#saveTranslationPackageBtn").click();
    return { id: owner.id, record: owner };
  });
  await wait(
    win,
    "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy') && window.__assignmentDownloadRequested===1",
    "browser download requested without save acknowledgment"
  );
  assert.deepEqual(
    await run(win, async (id) => window.CatHan.storage.get("assignmentRecords", id), state.id),
    state.record
  );
  assert.equal(
    await evaluate(
      win,
      "[...document.querySelectorAll('#assignmentDialog button')].some(button=>button.textContent==='Mark package saved')"
    ),
    true
  );
  await characterize(win, "06-download-awaiting-acknowledgment", { width: 390, height: 844 });
  await clickText(win, "Mark package saved");
  await wait(
    win,
    "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')",
    "download explicitly marked saved"
  );
  const acknowledged = await run(win, async (id) => window.CatHan.storage.get("assignmentRecords", id), state.id);
  assert.ok(acknowledged.exportedAt);
  assert.ok(acknowledged.files.every((file) => file.status === "sent"));
  await evaluate(
    win,
    "window.showSaveFilePicker=window.__assignmentSavedPicker; HTMLAnchorElement.prototype.click=window.__assignmentAnchorClick; true"
  );
}
async function translateAll(win, prefix) {
  return run(
    win,
    async (translation) => {
      const api = window.CatHan;
      const recipient = (await api.storage.getAll("assignmentRecords")).find((row) => row.kind === "recipient");
      const project = await api.storage.get("projects", recipient.projectId);
      for (const segment of await api.storage.getAllByIndex("segments", "projectId", project.id)) {
        const tags = (segment.tags || [])
          .map((tag) => tag.text)
          .filter(Boolean)
          .join(" ");
        segment.target = `${translation} ${segment.source} ${tags}`.trim();
        segment.status = "confirmed";
        segment.reviewState = "";
        segment.revision = Number(segment.revision || 0) + 1;
        await api.tm.confirmSegmentWithMainTm(project, segment);
      }
      return { projectId: project.id, documents: project.documents, recipient };
    },
    prefix
  );
}
async function prepareReturnUi(win, names) {
  await evaluate(win, "window.CatHan.assignmentUi.open()");
  await run(
    win,
    (selected) => {
      for (const input of document.querySelectorAll("#assignmentDialog fieldset input[type=checkbox]")) {
        input.checked = selected.some((name) => input.parentElement.textContent.includes(name));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      document.querySelector("#prepareReturnBtn").click();
    },
    names
  );
  await wait(win, "Boolean(document.querySelector('#saveReturnPackageBtn'))", "completed-file return prepared");
}
async function reviewAndAcceptUi(win, name, resolveConflict = false) {
  await run(
    win,
    (filename) => {
      const input = [...document.querySelectorAll("#assignmentDialog input[type=checkbox]")].find(
        (item) => item.parentElement.textContent.includes(filename) && !item.disabled
      );
      if (!input) throw Error("Pending file not shown: " + filename);
      input.checked = true;
      input.dispatchEvent(new Event("change"));
      [...input.closest("section").querySelectorAll("button")]
        .find((button) => button.textContent === "Review selected returns")
        .click();
    },
    name
  );
  await wait(win, "Boolean(document.querySelector('#acceptReturnBtn'))", "return preview opened");
  if (resolveConflict) {
    assert.equal(await evaluate(win, "document.querySelector('#acceptReturnBtn').disabled"), true);
    await characterize(win, "09-conflict-unresolved");
    await characterize(win, "09-conflict-unresolved", { width: 390, height: 844 });
    await run(win, () => {
      for (const select of document.querySelectorAll("#assignmentDialog select")) {
        select.value = "returned";
        select.dispatchEvent(new Event("change"));
      }
    });
    await clickText(win, "Refresh preview with resolutions");
    await wait(
      win,
      "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy')",
      "conflict resolution recomputed"
    );
    await characterize(win, "10-conflict-resolved");
  }
  assert.equal(await evaluate(win, "document.querySelector('#acceptReturnBtn').disabled"), false);
  await evaluate(win, "document.querySelector('#acceptReturnBtn').click()");
  await wait(
    win,
    "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy') && (!document.querySelector('#acceptReturnBtn') || document.querySelector('#assignmentDialog [role=alert]'))",
    "guarded return applied"
  );
  const error = await evaluate(win, "document.querySelector('#assignmentDialog [role=alert]')?.textContent || ''");
  if (error) throw Error(error);
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(output, { recursive: true });
    const production = path.join(root, ".cache/renderer/production");
    server = http.createServer((req, res) => {
      const relative = decodeURIComponent(req.url.split("?")[0]).replace(/^\//, "") || "index.html";
      const resolved = path.resolve(root, relative);
      if (!resolved.startsWith(root + path.sep)) return res.writeHead(403).end();
      const generated = path.join(production, relative);
      try {
        res.setHeader(
          "Content-Type",
          {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".svg": "image/svg+xml",
            ".png": "image/png"
          }[path.extname(relative)] || "application/octet-stream"
        );
        res.end(fs.readFileSync(fs.existsSync(generated) ? generated : resolved));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    const owner = await newProfile("owner", url);
    const translator = await newProfile("translator", url);
    const trusted = await newProfile("trusted", url);
    await keyboardDialog(owner, "assignmentPackagesMenuBtn");
    await evaluate(owner, "window.CatHan.assignmentUi.open()");
    await characterize(owner, "01-empty-workspace");
    await press(owner, "Escape");
    await evaluate(owner, "document.querySelector('#newProjectBtn').click()");
    await wait(owner, "document.querySelector('#projectDialog').open", "project form");
    await evaluate(
      owner,
      "document.querySelector('#projectNameInput').value='Assignment qualification'; document.querySelector('#sourceLangInput').value='en'; document.querySelector('#targetLangInput').value='tr'; document.querySelector('#projectForm').requestSubmit()"
    );
    await wait(
      owner,
      "!document.querySelector('#projectDialog').open && !document.querySelector('#projectHomeView').classList.contains('hidden')",
      "owner project created"
    );
    await run(
      owner,
      (docx) => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(docx), (char) => char.charCodeAt(0))], "word.docx"));
        dt.items.add(
          new File(
            ['{"message":"Hello from JSON.","untouched":17,"nested":{"label":"Keep the shell."}}'],
            "strings.json"
          )
        );
        dt.items.add(
          new File(
            [
              '<xliff version="1.2"><file original="trusted" source-language="en" target-language="tr" datatype="plaintext"><body><trans-unit id="one"><source>Hello from XLIFF.</source><target/></trans-unit></body></file></xliff>'
            ],
            "trusted.xlf"
          )
        );
        const input = document.querySelector("#projectFileImportInput");
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      await fixtureDocx()
    );
    await wait(
      owner,
      "document.querySelector('#batchImportDialog')?.open && ![...document.querySelectorAll('#batchImportDialog button')].find(b=>b.textContent==='Import ready files')?.disabled",
      "source formats reviewed"
    );
    await evaluate(
      owner,
      "[...document.querySelectorAll('#batchImportDialog button')].find(b=>b.textContent==='Import ready files').click()"
    );
    await wait(
      owner,
      "document.querySelector('#batchImportDialog [role=status]').textContent.includes('3 imported')",
      "DOCX JSON and XLIFF imported"
    );
    await evaluate(
      owner,
      "[...document.querySelectorAll('#batchImportDialog button')].find(b=>b.textContent==='Close').click()"
    );
    const ids = await run(owner, async () => {
      const api = window.CatHan,
        storage = api.storage;
      const project = (await storage.getAll("projects"))[0];
      const main = project.resourceLinks.find((link) => link.type === "tm" && link.role === "main");
      const resource = await storage.get("resources", main.resourceId);
      await api.tm.saveTmEntry({
        source: "Reference source",
        target: "Reference target",
        sourceLang: "en",
        targetLang: "tr",
        tmName: resource.name,
        resourceId: resource.id
      });
      await storage.put("resources", {
        id: "assignment-qa-tb",
        type: "termbase",
        name: "QA and proposals",
        languages: ["en", "tr"],
        sourceLang: "en",
        targetLang: "tr"
      });
      await storage.put("terms", {
        id: "assignment-term",
        resourceId: "assignment-qa-tb",
        termBaseName: "QA and proposals",
        sourceTerm: "Word",
        targetTerm: "Word",
        sourceLang: "en",
        targetLang: "tr",
        languagePair: "en::tr"
      });
      const lookupTmId = "assignment-lookup-tm",
        lookupTbId = "assignment-lookup-tb";
      const disabledIds = ["assignment-disabled-tm", "assignment-disabled-tb"];
      for (const [id, type, name] of [
        [lookupTmId, "tm", "Lookup reference memory"],
        [lookupTbId, "termbase", "Lookup terminology"],
        [disabledIds[0], "tm", "Disabled reference memory"],
        [disabledIds[1], "termbase", "Disabled terminology"]
      ]) {
        await storage.put("resources", { id, type, name, languages: ["en", "tr"], sourceLang: "en", targetLang: "tr" });
        if (type === "tm") {
          await api.tm.saveTmEntry({
            resourceId: id,
            tmName: name,
            sourceLang: "en",
            targetLang: "tr",
            source: "Hello from Word.",
            target: id === lookupTmId ? "Bellekten Word çevirisi." : "Disabled TM result"
          });
        } else {
          await api.termbase.saveTerm({
            resourceId: id,
            termBaseName: name,
            sourceLang: "en",
            targetLang: "tr",
            sourceTerm: "Word",
            targetTerm: id === lookupTbId ? "Sözcük" : "Disabled TB result"
          });
        }
      }
      project.resourceLinks = [
        ...project.resourceLinks.map((link) =>
          link.resourceId === main.resourceId ? { ...link, lookup: false } : link
        ),
        {
          type: "termbase",
          resourceId: "assignment-qa-tb",
          name: "QA and proposals",
          cachedName: "QA and proposals",
          lookup: false,
          qa: true,
          contribute: true
        },
        {
          type: "tm",
          resourceId: lookupTmId,
          name: "Lookup reference memory",
          role: "reference",
          lookup: true,
          penalty: 0
        },
        {
          type: "termbase",
          resourceId: lookupTbId,
          name: "Lookup terminology",
          lookup: true,
          qa: false,
          contribute: false
        },
        { type: "tm", resourceId: disabledIds[0], name: "Disabled reference memory", role: "reference", lookup: false },
        {
          type: "termbase",
          resourceId: disabledIds[1],
          name: "Disabled terminology",
          lookup: false,
          qa: false,
          contribute: false
        }
      ];
      await storage.put("projects", project);
      return {
        projectId: project.id,
        mainId: resource.id,
        mainName: resource.name,
        lookupTmId,
        lookupTbId,
        disabledIds
      };
    });
    await run(
      translator,
      async (ids) => {
        await window.CatHan.storage.put("resources", {
          id: ids.mainId,
          type: "tm",
          name: ids.mainName,
          sourceLang: "en",
          targetLang: "tr",
          marker: "recipient-local"
        });
      },
      ids
    );
    await keyboardDialog(owner, "assignmentPackagesBtn");
    await prepareAssignmentUi(owner, "Canceled preparation", ["word.docx", "strings.json"]);
    await failedExportsStayPrepared(owner);
    await prepareAssignmentUi(owner, "Translator One", ["word.docx", "strings.json"]);
    await browserDownloadNeedsAcknowledgment(owner);
    await reopenAssignmentExport(owner, "Translator One");
    await savePackage(owner, "saveTranslationPackageBtn", 1);
    await characterize(owner, "07-export-recovered-and-verified");
    await transferSaved(owner, translator, "default.loopcat-translation.zip");
    await characterize(translator, "08-translator-assignment");
    const recipientProjectId = await qualifyResourceLookups(translator, ids, "isolated-profile import");
    await reopenImportedProject(translator, recipientProjectId);
    await qualifyResourceLookups(translator, ids, "isolated-profile reopen", recipientProjectId);
    await translator.reload();
    await wait(translator, "Boolean(window.CatHan?.assignments)", "translator restart for resource lookup");
    await installProfileFixture(translator);
    await qualifyResourceLookups(translator, ids, "isolated-profile restart", recipientProjectId);
    await qualifyEditorResourceSuggestions(translator, recipientProjectId, "isolated-profile-editor-suggestions");
    await reopenImportedProject(translator, recipientProjectId);
    const translated = await translateAll(translator, "Çeviri");
    assert.equal(translated.documents.length, 2);
    assert.equal(
      await run(translator, async (id) => (await window.CatHan.storage.get("resources", id)).marker, ids.mainId),
      "recipient-local"
    );
    await run(
      translator,
      async (projectId) => {
        const api = window.CatHan,
          recipient = (await api.assignments.list(projectId)).find((row) => row.kind === "recipient");
        await api.assignments.addTermProposal(projectId, {
          resourceId: "assignment-qa-tb",
          documentId: recipient.files[0].documentId,
          sourceTerm: "New term",
          targetTerm: "Yeni terim"
        });
      },
      translated.projectId
    );
    // The coordinator edits the same source segment after dispatch.
    await run(owner, async () => {
      const api = window.CatHan,
        project = (await api.storage.getAll("projects"))[0];
      const file = project.documents.find((item) => item.name === "word.docx");
      const segment = (await api.storage.getAllByIndex("segments", "projectId", project.id)).find(
        (item) => item.documentId === file.id
      );
      await api.storage.put("segments", {
        ...segment,
        target: "Owner concurrent edit",
        status: "draft",
        revision: Number(segment.revision || 0) + 1
      });
    });
    await prepareReturnUi(translator, ["word.docx"]);
    await savePackage(translator, "saveReturnPackageBtn", 1);
    await transferSaved(translator, owner, "batch-one.loopcat-return.zip");
    await reviewAndAcceptUi(owner, "word.docx", true);
    await pendingDecisionPriority(owner, ids.projectId);
    await characterize(owner, "11-owner-accepted-with-term-proposal");
    const defaultResult = await run(owner, async () => {
      const api = window.CatHan,
        rows = await api.storage.getAll("segments");
      const returned = rows.find((row) => row.assignmentProvenance);
      if (returned.reviewState !== "needs-review") throw Error("Default return bypassed review");
      if ((await api.storage.getAll("tmContributions")).length) throw Error("Pending return entered main TM");
      const proposals = (await api.storage.getAll("assignmentRecords")).filter((row) => row.kind === "term-proposal");
      if (!proposals.length || proposals.some((row) => row.status !== "pending"))
        throw Error("Term approval was not separate");
      return { segmentId: returned.id, target: returned.target, proposalId: proposals[0].id };
    });
    // A repeated package must show its accepted receipt without changing data.
    await transferSaved(translator, owner, "batch-one-repeated.loopcat-return.zip");
    assert.equal(
      await run(
        owner,
        async () =>
          (await window.CatHan.storage.getAll("assignmentRecords")).filter((row) => row.kind === "merge-receipt").length
      ),
      1
    );
    await run(
      owner,
      async ({ projectId, segmentId }) => {
        const api = window.CatHan,
          project = await api.storage.get("projects", projectId),
          segment = await api.storage.get("segments", segmentId);
        segment.target = "Owner approved correction";
        segment.status = "confirmed";
        segment.reviewState = "reviewed";
        segment.revision++;
        segment.assignmentProvenance = {
          ...segment.assignmentProvenance,
          ownerReviewedAt: new Date().toISOString(),
          ownerReviewedTarget: segment.target
        };
        await api.tm.reviewSegmentWithMainTm(project, segment);
      },
      { ...ids, segmentId: defaultResult.segmentId }
    );
    assert.equal(await run(owner, async () => (await window.CatHan.storage.getAll("tmContributions")).length), 1);
    await run(
      owner,
      async (proposalId) => window.CatHan.assignments.decideTerm(proposalId, "approve"),
      defaultResult.proposalId
    );
    await prepareReturnUi(translator, ["strings.json"]);
    await savePackage(translator, "saveReturnPackageBtn", 2);
    await transferSaved(translator, owner, "batch-two.loopcat-return.zip");
    await reviewAndAcceptUi(owner, "strings.json");
    assert.equal(
      await run(owner, async (id) => (await window.CatHan.storage.get("segments", id)).target, defaultResult.segmentId),
      "Owner approved correction"
    );
    // Second translator gets a different file under the trusted policy.
    const trustedPackage = await run(
      owner,
      async (projectId) => {
        const api = window.CatHan,
          project = await api.storage.get("projects", projectId);
        const assignment = await api.assignments.prepareAssignment({
          projectId,
          documentIds: [project.documents.find((file) => file.name === "trusted.xlf").id],
          assignee: "Translator Two",
          reviewPolicy: "trusted"
        });
        const written = await api.archive.writePackage(assignment.package);
        await api.assignments.markTranslationExported(assignment.id);
        window.__assignmentOutputs.push({ name: "trusted.loopcat-translation.zip", blob: written.data });
        return assignment.id;
      },
      ids.projectId
    );
    await transferSaved(owner, trusted, "trusted.loopcat-translation.zip");
    await translateAll(trusted, "Güvenilir");
    await prepareReturnUi(trusted, ["trusted.xlf"]);
    await savePackage(trusted, "saveReturnPackageBtn", 1);
    await transferSaved(trusted, owner, "trusted.loopcat-return.zip");
    await reviewAndAcceptUi(owner, "trusted.xlf");
    const fidelity = await run(
      owner,
      async (projectId) => {
        const api = window.CatHan,
          project = await api.storage.get("projects", projectId),
          segments = await api.storage.getAllByIndex("segments", "projectId", projectId);
        const word = project.documents.find((file) => file.name === "word.docx"),
          json = project.documents.find((file) => file.name === "strings.json");
        const bytes = await api.docx.buildTargetDocx(
          { ...project, docxStructure: project.docxStructures[word.id] },
          segments.filter((row) => row.documentId === word.id)
        );
        const parts = await api.archive.readEntries(new Blob([bytes]));
        const xml = new TextDecoder().decode(parts.get("word/document.xml").data);
        const styles = new TextDecoder().decode(parts.get("word/styles.xml").data);
        if (!xml.includes("Owner approved correction") || !xml.includes("w:b") || !styles.includes("Original style"))
          throw Error("DOCX reconstruction lost text or original formatting");
        const jsonText = await api.localization.buildLocalizationFile(
          "json",
          segments.filter((row) => row.documentId === json.id),
          project.localizationStructures[json.id]
        );
        const value = JSON.parse(typeof jsonText === "string" ? jsonText : new TextDecoder().decode(jsonText));
        if (value.untouched !== 17 || !value.message.includes("Çeviri")) throw Error("JSON shell or target was lost");
        const trusted = segments.find((row) => row.assignmentProvenance?.reviewPolicy === "trusted");
        if (!trusted || trusted.reviewState === "reviewed") throw Error("Trusted return impersonated owner review");
        const contributions = await api.storage.getAll("tmContributions");
        if (!contributions.some((item) => item.segmentId === trusted.id))
          throw Error("Trusted return did not automatically contribute");
        return {
          docx: true,
          json: true,
          contributions: contributions.length,
          terms: (await api.storage.getAll("terms")).length
        };
      },
      ids.projectId
    );
    await characterize(owner, "12-owner-completed");
    fs.writeFileSync(path.join(output, "assignment-dialog.png"), (await owner.webContents.capturePage()).toPNG());
    await theme(owner, "dark");
    await characterize(owner, "13-owner-completed-dark");
    await theme(owner, "light");
    // Characterize a real translated interface and persisted long-name data.
    // Synthetic closed receipts also expose accidental eager history rendering.
    await run(
      owner,
      async (projectId) => {
        const api = window.CatHan,
          project = await api.storage.get("projects", projectId);
        project.documents = project.documents.map((file, index) => ({
          ...file,
          name: `المستند_المترجم_Client2026_${"LongUnbrokenDocumentName".repeat(4)}_${index}.${file.name.split(".").at(-1)}`
        }));
        await api.storage.put("projects", project);
        await api.storage.bulkPut(
          "assignmentRecords",
          Array.from({ length: 200 }, (_, index) => ({
            id: `qualification-history-${String(index).padStart(3, "0")}`,
            kind: "term-receipt",
            projectId,
            status: "accepted",
            createdAt: "2026-11-28T12:00:00.000Z",
            effects: []
          }))
        );
      },
      ids.projectId
    );
    await run(owner, () => {
      document.querySelector("#assignmentDialog").close();
      document.querySelector("#projectsViewBtn").click();
    });
    await wait(
      owner,
      "Boolean(document.querySelector('.project-tile button.primary'))",
      "project available for refreshed session"
    );
    await run(owner, () => {
      const tile = [...document.querySelectorAll(".project-tile")].find(
        (item) => item.querySelector("h3")?.textContent === "Assignment qualification"
      );
      if (!tile) throw Error("Qualification project missing after fixture rename");
      tile.querySelector("button.primary").click();
    });
    await wait(
      owner,
      "document.body.innerText.includes('LongUnbrokenDocumentName')",
      "long filenames loaded into editor session"
    );
    await locale(owner, "ar");
    const arabic = await characterize(owner, "14-arabic-history-overview", { width: 390, height: 844 });
    uiCheck(arabic.lang === "ar" && arabic.dir === "rtl", "Arabic locale and RTL were not both active");
    uiCheck(arabic.elementCount < 2000, "Closed assignment history is rendered eagerly");
    const hasHistory = await evaluate(
      owner,
      "Boolean(document.querySelector('#assignmentDialog .assignment-history'))"
    );
    uiCheck(hasHistory, "Assignment history has no collapsible group");
    if (hasHistory) {
      await evaluate(owner, "document.querySelector('#assignmentDialog .assignment-history').open=true; true");
      await settle(owner);
      const history = await characterize(owner, "14-arabic-history-expanded", { width: 390, height: 844 });
      uiCheck(history.elementCount < 2000, "Expanded assignment history is not bounded");
      ux.history = { seededReceipts: 200, collapsedNodes: arabic.elementCount, expandedNodes: history.elementCount };
    }
    await evaluate(owner, "document.querySelector('#createAssignmentBtn').click()");
    await wait(owner, "Boolean(document.querySelector('#prepareAssignmentBtn'))", "Arabic assignment setup");
    await run(owner, () => {
      const input = document.querySelector("#assignmentDialog .assignment-form input[type=text]");
      input.value = "مترجم المشروع — TranslatorWithALongName@example.test";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(
      await evaluate(
        owner,
        "document.querySelector('#assignmentDialog').textContent.includes('LongUnbrokenDocumentName')"
      ),
      true,
      "Long filename fixture must be rendered, not only stored"
    );
    await viewport(owner, 390, 844);
    await run(owner, () => {
      const row = document.querySelector("#assignmentDialog input[data-document-id]");
      (row?.closest("tr") || row?.parentElement)?.scrollIntoView({ block: "center" });
    });
    await characterize(owner, "15-arabic-long-filenames", { width: 390, height: 844 });
    await viewport(owner, 320, 800);
    await run(owner, () => {
      const row = document.querySelector("#assignmentDialog input[data-document-id]");
      (row?.closest("tr") || row?.parentElement)?.scrollIntoView({ block: "center" });
    });
    await characterize(owner, "15-arabic-long-filenames", { width: 320, height: 800 });
    await locale(owner, "en-US");
    await boundedReviewUi(owner);
    fs.writeFileSync(path.join(output, "ux-report.json"), JSON.stringify(ux, null, 2));
    if (!characterizationOnly) assert.deepEqual(ux.failures, [], "Workflow visual/keyboard qualification failed");
    await owner.reload();
    await wait(owner, "Boolean(window.CatHan?.assignments)", "owner restart");
    assert.equal(
      await run(
        owner,
        async () =>
          (await window.CatHan.storage.getAll("assignmentRecords")).filter((row) => row.kind === "merge-receipt").length
      ),
      3
    );
    // Reproduce the owner's own package being reopened as a translator in the
    // same profile, where pre-existing large indexes and owner entries coexist.
    const originalResources = await run(
      owner,
      async (fixture) => {
        const selected = new Set([
          fixture.mainId,
          fixture.lookupTmId,
          fixture.lookupTbId,
          "assignment-qa-tb",
          ...fixture.disabledIds
        ]);
        const data = {};
        for (const store of ["resources", "tmEntries", "terms"]) {
          data[store] = (await window.CatHan.storage.getAll(store))
            .filter((row) => selected.has(store === "resources" ? row.id : row.resourceId))
            .sort((a, b) => a.id.localeCompare(b.id));
        }
        return data;
      },
      ids
    );
    const indexScale = await seedLargeResourceIndex(owner, ids);
    const sameProfileStarted = Date.now();
    await importSavedPackage(owner, "default.loopcat-translation.zip");
    indexScale.importMs = Date.now() - sameProfileStarted;
    indexScale.remaining = await run(owner, () =>
      window.CatHan.storage.countByIndex("tmTokenIndex", "languagePairToken", ["en::tr", "qa-stale-index"])
    );
    assert.equal(indexScale.remaining, 0, "Large stale index survived the package import rebuild");
    const sameProfileProjectId = await qualifyResourceLookups(owner, ids, "same-profile import");
    assert.notEqual(sameProfileProjectId, ids.projectId, "Owner project was reused as the translator project");
    const untouched = await run(
      owner,
      async (before) => {
        const after = {};
        for (const store of Object.keys(before)) {
          after[store] = await Promise.all(before[store].map((row) => window.CatHan.storage.get(store, row.id)));
        }
        return after;
      },
      originalResources
    );
    assert.deepEqual(untouched, originalResources, "Same-profile package import changed original owner resources");
    await qualifyEditorResourceSuggestions(owner, sameProfileProjectId, "same-profile-editor-suggestions");
    // Exercise recovery of a previously imported assignment whose derived rows
    // are missing while its authoritative read-only reference records survive.
    await run(
      owner,
      async (projectId, fixture) => {
        const api = window.CatHan,
          project = await api.storage.get("projects", projectId);
        const tm = project.resourceLinks.find((link) => link.originResourceId === fixture.lookupTmId);
        const tb = project.resourceLinks.find((link) => link.originResourceId === fixture.lookupTbId);
        await api.storage.deleteWhere("tmTokenIndex", (row) => row.resourceId === tm.resourceId);
        await api.storage.deleteWhere("termTokenIndex", (row) => row.resourceId === tb.resourceId);
      },
      sameProfileProjectId,
      ids
    );
    await evaluate(owner, "window.CatHan.assignmentUi.open()");
    await run(owner, () => {
      const maintenance = document.querySelector("#assignmentMaintenance");
      if (!maintenance) throw Error("Imported assignment has no resource-index recovery action");
      maintenance.open = true;
      document.querySelector("#assignmentRepairIndexesBtn").click();
    });
    await wait(
      owner,
      "!document.querySelector('#assignmentDialog').hasAttribute('aria-busy') && document.querySelector('#assignmentDialog [role=status]').textContent === 'Resource indexes are ready.'",
      "existing assignment indexes repaired"
    );
    await qualifyResourceLookups(owner, ids, "same-profile repaired indexes", sameProfileProjectId);
    await owner.reload();
    await wait(owner, "Boolean(window.CatHan?.assignments)", "same-profile translator restart");
    await qualifyResourceLookups(owner, ids, "same-profile restart", sameProfileProjectId);
    await qualifyEditorResourceSuggestions(owner, sameProfileProjectId, "same-profile-restarted-editor-suggestions");
    const report = {
      ...fidelity,
      profiles: 3,
      completedBatches: 3,
      conflictsResolved: 1,
      duplicateImport: true,
      canceledExports: true,
      failedDestination: true,
      failedReadback: true,
      preparedCancellation: true,
      browserDownloadAcknowledgment: true,
      restart: true,
      accessibility: true,
      narrowRtl: true,
      uxStates: ux.states.length,
      keyboardOpeners: ux.keyboard.length,
      uxFailures: ux.failures,
      resourceLookupEvidence,
      sameProfileOwnerToTranslator: true,
      indexScale,
      explicitIndexRecovery: true,
      trustedAssignment: trustedPackage
    };
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log("Assignment workflow passed:", JSON.stringify(report));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(output, "ux-report.json"), JSON.stringify(ux, null, 2));
    console.error(error.stack);
    for (const win of windows)
      if (!win.isDestroyed())
        console.error(await evaluate(win, "document.body.innerText.slice(-1600)").catch(() => ""));
    app.exit(1);
  } finally {
    server?.close();
  }
});
