/* Hidden, offline Electron exercise. Uses real inspector markup and editor modules.
   Compiles an in-memory test bundle only. No user profile, project or renderer rebuild. */
const path = require("node:path");
const fs = require("node:fs");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    timeout: 90000,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "loopcat-context-"));
app.setPath("userData", profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 900,
      height: 900,
      webPreferences: {
        sandbox: true,
        offscreen: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });
    const requests = [];
    win.webContents.session.webRequest.onBeforeRequest((request, done) => {
      const remote = /^https?:/.test(request.url);
      if (remote) requests.push(request.url);
      done({ cancel: remote });
    });
    const markup = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const extract = (pattern) => {
      const item = markup.match(pattern)?.[0];
      if (!item) throw new Error("Missing context markup " + pattern);
      return item;
    };
    const page = path.join(profile, "context.html");
    fs.writeFileSync(
      page,
      [
        "<!doctype html><meta charset=utf-8>",
        extract(/<meta\s+http-equiv="Content-Security-Policy"[^>]+>/),
        '<main id="editorView"><div id="grid"></div>',
        extract(/<button id="openSegmentContext"[^>]*><\/button>/),
        '<aside id="editorInspector" data-inspector-tab="matches" style="width:330px">',
        '<section id="inspectorInfoPanel">',
        extract(/<section id="segmentContextRoot"[^>]*><\/section>/),
        "</section></aside></main>"
      ].join("\n")
    );
    await win.loadFile(page);
    console.log("Loaded isolated preview fixture.");
    for (const name of [
      "styles.css",
      "src/ui/tokens.css",
      "src/ui/editor-workbench.css",
      "src/styles/productivity-context.css"
    ]) {
      await win.webContents.insertCSS(fs.readFileSync(path.join(root, name), "utf8"));
    }
    const modules = [
      "editor/context-controller",
      "editor/context-layout",
      "editor/segment-context",
      "editor/editor-session-store",
      "editor/filter-store",
      "editor/segment-filter-service"
    ];
    const entry =
      modules.map((name) => 'export * from "./src/features/' + name + '.js";').join("\n") +
      '\nexport { asTrustedHtml } from "./src/security/safe-html.js";';
    const built = await require("esbuild").build({
      stdin: { contents: entry, resolveDir: root },
      format: "iife",
      globalName: "ContextChecks",
      bundle: true,
      write: false
    });
    await win.webContents.executeJavaScript(built.outputFiles[0].text);
    console.log("Loaded editor preview modules.");
    const completed = await win.webContents.executeJavaScript("(" + exercise.toString() + ")()");
    if (requests.length) throw Error("Unexpected preview network requests: " + JSON.stringify(requests));
    for (const name of completed) console.log("PASS " + name);
    console.log("PASS preview triggered no network requests");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

async function exercise() {
  const {
    installSegmentContext,
    structuredBlocks,
    appendHtmlFragment,
    blockRows,
    lengthIssue,
    resolveLimits,
    createEditorSessionStore,
    createFilterStore,
    createSegmentFilterService,
    asTrustedHtml
  } = window.ContextChecks;
  const completed = [];
  const check = (condition, name) => {
    if (!condition) throw Error(name);
    completed.push(name);
  };
  const q = (selector) => document.querySelector(selector);
  const wait = async () => {
    for (let n = 0; n < 3; n++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };
  const choose = (selector, value) => {
    const picker = q(selector);
    picker.value = value;
    picker.dispatchEvent(new Event("change"));
  };
  const row = (index, shape = {}) => ({
    id: "s" + index,
    documentId: "d",
    documentIndex: index,
    status: index === 1 ? "confirmed" : "draft",
    source: "Source " + index,
    target: index ? "Target " + index : "",
    structure: shape
  });
  const project = { id: "p", documents: [{ id: "d", name: "fixture.txt" }] };
  const records = Array.from({ length: 10000 }, (_, index) => row(index, { key: "menu." + index }));
  records[0].comment = "Translator instruction";
  records.push({ ...row(10000), documentId: "private" });
  const session = createEditorSessionStore({ project, projects: [project], segments: records });
  const filterStore = createFilterStore({ status: "open" });
  const filters = createSegmentFilterService({
    getSegments: session.getSegments,
    getFilters: filterStore.getState,
    getDocumentId: () => "",
    normalizeCase: (value) => value.toLowerCase(),
    provenance: { hasAiDraft: () => false, hasAiSuggestions: () => false, aiRiskLevel: () => "" }
  });
  let activeIndex = 0,
    notify;
  const navigate = (index) => {
    activeIndex = index;
    notify();
  };
  const host = q("#grid");
  const root = q("#segmentContextRoot");
  const inspector = q("#editorInspector");
  const saves = [];
  const application = {
    getState: () => ({ navigation: { view: "editor", activeIndex } }),
    subscribe: (listener) => {
      notify = listener;
    }
  };
  const controller = installSegmentContext({
    document,
    session,
    application,
    filters,
    filterStore,
    host,
    translate: (text) => text,
    openInfo: () => {
      inspector.dataset.inspectorTab = "info";
    },
    select: navigate,
    save: async (project) => {
      saves.push(structuredClone(project));
      return saves.at(-1);
    },
    trust: asTrustedHtml,
    readEntries: async () => new Map(),
    dirty: () => {},
    changed: () => {}
  });
  controller.refresh();
  q("#openSegmentContext").click();
  await wait();
  const viewport = q("#contextReadingView");
  const active = () => q('.context-row[aria-current="true"]');
  check(
    viewport.clientHeight > 0 &&
      active()?.dataset.contextRow === "s0" &&
      root.querySelectorAll(".context-row").length < 40,
    "10,000 rows mount a bounded reading window"
  );
  check(
    q(".context-fallback")?.textContent === "Source 0" &&
      q(".context-meta").textContent.includes("menu.0") &&
      q(".context-notes").textContent.includes("Translator instruction"),
    "current key, imported note and untranslated source"
  );
  records[0].targetCleared = true;
  controller.refresh();
  check(q(".context-fallback")?.textContent === "Empty target", "intentional blanks do not repeat the source");
  delete records[0].targetCleared;
  q('[data-context-row="s1"]').click();
  check(
    activeIndex === 0 && q('[data-context-row="s1"]').disabled,
    "filtered neighbors are readable and cannot change the filter"
  );
  q('[data-context-row="s2"]').click();
  await wait();
  check(activeIndex === 2 && active()?.dataset.contextRow === "s2", "preview to grid navigation");
  navigate(9999);
  await wait();
  const bounds = viewport.getBoundingClientRect();
  const highlighted = active()?.getBoundingClientRect();
  check(
    active()?.dataset.contextRow === "s9999" &&
      highlighted.bottom <= bounds.bottom + 2 &&
      highlighted.top >= bounds.top - 2 &&
      !q('[data-context-row="s10000"]'),
    "grid to preview navigation, document isolation and measured last row"
  );
  viewport.scrollTop = 0;
  await wait();
  check(q('[data-context-row="s0"]') && activeIndex === 9999, "free reading leaves the active row unchanged");
  navigate(0);
  await wait();
  choose("#contextLanguage", "both");
  session.getSegments()[0].target = "😀ç";
  host.dispatchEvent(new Event("input"));
  await wait();
  check(
    q(".context-target")?.textContent === "😀ç" && q(".context-source")?.textContent === "Source 0",
    "live preview tracks unsaved target changes in bilingual mode"
  );
  q(".context-settings").open = true;
  q('.context-form [name="bytes"]').value = "5";
  q(".context-form").requestSubmit();
  await wait();
  check(
    saves.at(-1)?.contextLimits.bySegment.s0.bytes === 5 &&
      q("#openSegmentContext").dataset.over === "true" &&
      q(".context-counter").textContent.includes("6 / 5"),
    "per-segment byte warning and persistence"
  );
  choose("#contextLimitScope", "project");
  q('.context-form [name="characters"]').value = "1";
  q(".context-form").requestSubmit();
  await wait();
  check(
    saves.at(-1)?.contextLimits.defaults.characters === 1 && saves.at(-1)?.contextLimits.bySegment.s0.bytes === 5,
    "project limits save without replacing segment overrides"
  );
  choose("#contextMode", "layout");
  await wait();
  check(
    q(".context-hint").textContent.includes("Layout unavailable") && active(),
    "unsupported layout keeps searchable reading context"
  );
  choose("#contextMode", "images");
  await wait();
  const input = q("#contextScreenshotFile");
  const canvas = document.createElement("canvas");
  canvas.width = 60;
  canvas.height = 25;
  canvas.getContext("2d").fillRect(0, 0, 20, 20);
  const png = await new Promise((resolve) => canvas.toBlob(resolve));
  const files = new DataTransfer();
  files.items.add(new File([png], "test.png", { type: "image/png" }));
  input.files = files.files;
  input.dispatchEvent(new Event("change"));
  await wait();
  const image = q(".context-picture");
  check(
    image &&
      saves.at(-1)?.contextReferences[0]?.segmentId === "s0" &&
      saves.at(-1).contextReferences[0].dataUrl.startsWith("data:image/png;base64,"),
    "raster upload linked locally to the segment"
  );
  image.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  q(".context-shot .context-controls button").click();
  await wait();
  check(saves.at(-1).contextReferences[0].x === 51, "keyboard pin adjustment is saved explicitly");
  navigate(2);
  await wait();
  check(
    !q(".context-picture") && q(".context-link").textContent.includes("menu.0"),
    "screenshot links are scoped to their document"
  );
  q(".context-link").click();
  await wait();
  check(activeIndex === 0 && q(".context-picture"), "reference navigation selects its linked segment");
  window.confirm = () => true;
  q(".context-shot > button:last-child").click();
  await wait();
  check(
    !saves.at(-1).contextReferences.length && !q(".context-picture"),
    "screenshot removal updates the saved project"
  );
  const xliff = (version, source) => ({ localizationStructures: { d: { version, source } } });
  const shape = { format: "xliff", unitIndex: 0, unitId: "OK" };
  const unit = { ...row(1, shape), target: "çç" };
  const v1 = xliff(
    "1.2",
    '<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2"><file><body><trans-unit id="OK" maxwidth="3" size-unit="byte"/></body></file></xliff>'
  );
  const v2 = xliff(
    "2.1",
    '<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" xmlns:slr="urn:oasis:names:tc:xliff:sizerestriction:2.0"><file><unit id="OK" slr:sizeRestriction="1"><segment/></unit></file></xliff>'
  );
  check(
    lengthIssue(unit, v1).includes("UTF-8") &&
      lengthIssue(unit, v2).includes("character") &&
      !lengthIssue({ ...unit, structure: { ...shape, segmentMid: "part" } }, v1) &&
      !lengthIssue({ ...unit, structure: { ...shape, unitId: "other" } }, v1),
    "native XLIFF limits respect unit identity and split segments"
  );
  check(
    resolveLimits(unit, { ...v1, contextLimits: { defaults: { bytes: 9999 } } }).bytes === 3 &&
      lengthIssue(unit, { contextLimits: { defaults: { pixels: 1 } } }).includes("estimated"),
    "native hard ceiling and browser width measurements"
  );
  const word = {
    docxStructures: {
      d: {
        textParts: {
          "word/document.xml":
            '<w:document xmlns:w="urn:word"><w:body><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr></w:p><w:p/><w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>'
        }
      }
    }
  };
  const paragraphs = [0, 1, 1, 2, 3, 7].map((paragraphIndex, index) => row(index, { paragraphIndex }));
  const wordBlocks = await structuredBlocks(word, paragraphs, { trust: asTrustedHtml });
  check(
    wordBlocks.map((b) => b.kind).join("/") === "heading/paragraph/table/text" &&
      wordBlocks[1].rows.length === 2 &&
      wordBlocks[2].cells.length === 2 &&
      wordBlocks.flatMap(blockRows).length === paragraphs.length,
    "Word headings, grouped sentences, table cells and fallback rows"
  );
  const packageView = (kind, rows, parts, metadata = {}) =>
    structuredBlocks(
      {
        localizationStructures: {
          d: {
            format: "openxml",
            kind,
            packageBase64: btoa("fixture"),
            ...metadata
          }
        }
      },
      rows,
      {
        trust: asTrustedHtml,
        readEntries: async () =>
          new Map(Object.entries(parts).map(([name, value]) => [name, { data: new TextEncoder().encode(value) }]))
      }
    );
  const sheet = "xl/worksheets/sheet1.xml";
  const parts = {
    "xl/workbook.xml": '<workbook xmlns:r="urn:rels"><sheet r:id="w1" name="Apps"/></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="w1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>Word</t></si></sst>",
    [sheet]:
      '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Open</t></is></c><c r="C1" t="str"><v>Close</v></c><c r="D1"><v>5</v></c></row></worksheet>'
  };
  const sheetBlocks = await packageView(
    "spreadsheet",
    ["xl/sharedStrings.xml", sheet, sheet].map((path, i) => row(i, { path, itemIndex: i ? i - 1 : 0 })),
    parts
  );
  check(
    sheetBlocks[0].label === "Apps" &&
      sheetBlocks[0].cells[3].literal === "5" &&
      sheetBlocks
        .flatMap(blockRows)
        .map((r) => r.id)
        .join(",") === "s0,s1,s2",
    "Excel shared, inline, literal string and numeric cells in worksheet order"
  );
  const multi = await packageView("spreadsheet", [row(5, { sourceCell: "B1", targetCell: "C1", path: sheet })], parts, {
    multilingualExcel: { sheetPath: sheet }
  });
  check(
    multi[0].cells[1].side === "source" && multi[0].cells[2].side === "target",
    "multilingual Excel pairs mirror their assigned columns"
  );
  const slide = "ppt/slides/slide1.xml";
  const slides = await packageView(
    "presentation",
    [row(0, { path: slide, itemIndex: 0 }), row(1, { path: slide, itemIndex: 1 })],
    {
      "ppt/presentation.xml": '<presentation><sldSz cx="1000" cy="500"/></presentation>',
      [slide]:
        '<sld><sp><spPr><xfrm><off x="100" y="200"/><ext cx="500" cy="100"/></xfrm></spPr><txBody><p/></txBody></sp><p/></sld>'
    }
  );
  check(
    slides[0].ratio === 2 && slides[0].boxes[0].x === 0.1 && slides[0].boxes[0].y === 0.4 && slides[1].kind === "text",
    "PowerPoint slide coordinates, aspect ratio and unmatched text"
  );
  const shadow = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  appendHtmlFragment(
    shadow,
    '<strong onclick="window.bad=true" style="background:url(https://example.invalid)">Hi &amp; welcome</strong><script>window.bad=true;</script><iframe src="https://example.invalid">fail</iframe><img src="https://example.invalid"><a href="https://example.invalid">link</a>',
    "h2"
  );
  await wait();
  check(
    !window.bad &&
      shadow.querySelector("h2 strong") &&
      shadow.textContent === "Hi & welcomelink" &&
      !shadow.querySelector("a,img,script,style,iframe,[style],[onclick]"),
    "isolated HTML projection removes execution, active attributes and embedded requests"
  );
  document.documentElement.dir = "rtl";
  inspector.style.width = "245px";
  await wait();
  check(root.scrollWidth <= root.clientWidth + 1, "narrow RTL inspector keeps controls inside its column");
  return completed;
}
