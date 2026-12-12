// Check editable content independently of byte preservation, in a fresh renderer.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { documentFixtures } = require("../tests/fixtures/document-fidelity.cjs");
const { readExcelEntries, writeExcelEntries } = require("../tests/fixtures/multilingual-excel.cjs");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
const profile = path.join(root, "tmp", "document-fidelity-" + process.pid);
const results = path.join(root, "test-artifacts", "file-formats", "documents");
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(results, { recursive: true });
app.setPath("userData", profile);
app.disableHardwareAcceleration();
if (process.platform === "linux") app.commandLine.appendSwitch("disable-dev-shm-usage");
if (process.env.LOOPCAT_BROWSER_RUNNER_NO_SANDBOX === "1") app.commandLine.appendSwitch("no-sandbox");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});

async function checkFixture(fixture) {
  const { ext, bilingual, original } = fixture;
  const bytes = Uint8Array.from(atob(original), (c) => c.charCodeAt(0));
  const file = (value) => new File([value], "example." + ext);
  const api = window.CatHan;
  const xliff = ["xliff", "xlf", "sdlxliff"].includes(ext);
  const project = { name: "Check", sourceLang: "en", targetLang: "tr" };
  const parse = (value) =>
    ext === "docx"
      ? api.docx.extractDocxSegments(file(value))
      : xliff
        ? api.xliff.parseXliffFile(file(value), project)
        : api.localization.parseLocalizationFile(file(value), project);
  const compare = (actual, expected, what) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error(what + " expected " + JSON.stringify(expected) + " got " + JSON.stringify(actual));
  };
  const expectedSources = ["Hello", fixture.duplicate ? "Hello" : "Keep"];
  const expectedTargets = bilingual ? ["Old", fixture.duplicate ? "Old" : "Stay"] : ["", ""];
  const empty = await parse(new Uint8Array()).then(
    (result) => result.segments.length === 0,
    (error) => Boolean(error.message)
  );
  compare(empty, true, "empty input generated spurious text");
  const begin = performance.now();
  const parsed = await parse(bytes);
  compare(
    parsed.segments.map((s) => s.text),
    expectedSources,
    "import"
  );
  compare(
    parsed.segments.map((s) => s.target || ""),
    expectedTargets,
    "targets"
  );
  await Fidelity.retainDocumentOriginal(file(bytes), parsed);
  const { structure, segments } = JSON.parse(
    JSON.stringify({
      structure: parsed.structure,
      segments: parsed.segments.map((row, index) => ({
        id: "row-" + index,
        documentId: "check",
        documentIndex: index,
        source: row.text,
        target: row.target || "",
        status: row.status || (row.target ? "draft" : "empty"),
        structure: row.structure || null
      }))
    })
  );
  const imported = performance.now();
  const copy = await Fidelity.unchangedDocumentBytes(structure, segments, ext);
  compare(copy && btoa(String.fromCharCode(...copy)), original, "byte copy");
  const skipped = await Fidelity.unchangedDocumentBytes(structure, segments.slice(1), ext).then(
    () => false,
    (error) => /locations/.test(error.message)
  );
  compare(skipped, true, "missing mapped row accepted");
  const cycle = async (replacements) => {
    const changed = structuredClone(segments);
    replacements.forEach((value, i) => {
      if (value === null) return;
      changed[i].target = value;
      changed[i].status = "draft";
    });
    const key = ext === "docx" ? "docxStructures" : "localizationStructures";
    const packed = await Archive.writePackage({
      app: "LoopCAT",
      schemaVersion: 10,
      project: {
        ...project,
        id: "p",
        documents: [{ id: "check", type: ext, name: "example." + ext }],
        [key]: { check: structure }
      },
      segments: changed,
      resources: { resources: [] },
      activityEvents: []
    });
    const restored = await Archive.readPackage(packed.data);
    const rows = restored.value.segments;
    const layout = restored.value.project[key].check;
    compare(
      rows.map((row) => [row.id, row.source, row.target]),
      changed.map((row) => [row.id, row.source, row.target]),
      "package restore"
    );
    compare(await Fidelity.unchangedDocumentBytes(layout, rows, ext), null, "edit detection");
    const plan = api.validation.planDeliveryExport({ format: ext, segments: rows, structure: layout });
    const content = await (ext === "docx"
      ? api.docx.buildTargetDocx({ ...project, docxStructure: layout }, plan.segments)
      : xliff
        ? api.xliff.buildTargetXliff(project, plan.segments, layout, { output: "bytes" })
        : api.localization.buildLocalizationFile(ext, plan.segments, layout));
    const output = new Uint8Array(await file(content).arrayBuffer());
    const reread = await parse(output);
    const expected = (bilingual ? expectedTargets : expectedSources).map((text, i) => replacements[i] ?? text);
    compare(
      reread.segments.map((row) => row.text),
      bilingual ? expectedSources : expected,
      "reimport source"
    );
    if (bilingual)
      compare(
        reread.segments.map((row) => row.target),
        expected,
        "reimport translations"
      );
    await Fidelity.retainDocumentOriginal(file(output), reread);
    const second = await Fidelity.unchangedDocumentBytes(reread.structure, reread.segments, ext);
    compare(Array.from(second), Array.from(output), "second no-edit export");
    return btoa(String.fromCharCode(...output));
  };
  const one = await cycle(fixture.duplicate ? [null, fixture.long] : ["İğde"]);
  const both = fixture.duplicate ? null : await cycle(["İğde", "مَرْحَبًا e\u0301 🪐"]);
  const broken = structuredClone(structure);
  broken.originalFile.digest = "0".repeat(64);
  const rejected = await Fidelity.unchangedDocumentBytes(broken, segments, ext).then(
    () => false,
    () => true
  );
  compare(rejected, true, "damaged input accepted");
  const recovery = Fidelity.recoveryFile(
    project,
    [
      { ...segments[0], target: " \t " },
      { ...segments[1], target: "", targetCleared: true },
      { documentId: "elsewhere", source: "private" }
    ],
    "check",
    "damaged"
  );
  compare(
    JSON.parse(recovery.content).segments.map((s) => s.target),
    [" \t ", ""],
    "recovery"
  );
  return {
    one,
    both,
    sha256: structure.originalFile.digest,
    encoding: structure.sourceEncoding?.encoding,
    bytes: bytes.length,
    packageCycles: fixture.duplicate ? 1 : 2,
    importMs: imported - begin,
    cycleMs: performance.now() - begin,
    sources: expectedSources,
    targets: expectedTargets
  };
}

// Make a second, ambiguous-looking file. Keep distinct keys and locations,
// including PO contexts and Qt message IDs. Edit only the second occurrence.
async function duplicateCase(fixture, source, prior, execute) {
  const { id, ext, bilingual, packaged } = fixture;
  const long = "İstanbul".repeat(128);
  const transform = (text, edited) => {
    if (id === "po" || id === "pot") text = text.replace(/fixed (\d+)\r\n/g, 'fixed $1\r\nmsgctxt "context$1"\r\n');
    if (id === "qt") {
      let n = 0;
      text = text.replace(/<message>/g, () => '<message id="m' + ++n + '">');
    }
    if (edited) {
      const literal = id === "properties" ? long.replaceAll("İ", "\\u0130") : long;
      if (packaged && /^(doc[mx]|dot[mx]|xl[st][mx]|p[op][st][mx])$/.test(id))
        return text.replace(">Keep<", ' xml:space="preserve">' + literal + "<");
      if (bilingual) text = text.replace("Stay", literal);
      else text = text.replace(id === "json" ? "Ke\\u0065p" : "Keep", literal);
    }
    return text.replace("Stay", "Old").replace("Keep", "Hello").replace("Ke\\u0065p", "He\\u006clo");
  };
  const parts = (edited) =>
    Object.fromEntries(Object.entries(prior).map(([key, text]) => [key, transform(text, edited)]));
  const input = packaged
    ? Buffer.from(await writeExcelEntries(parts(false)))
    : Buffer.from(transform(source.toString(), false));
  const data = { ...fixture, original: input.toString("base64"), duplicate: true, long };
  const { one, both, ...details } = await execute("(" + checkFixture.toString() + ")(" + JSON.stringify(data) + ")");
  assert.equal(both, null);
  const bytes = Buffer.from(one, "base64");
  fs.writeFileSync(path.join(results, id + "-repeated." + ext), input);
  fs.writeFileSync(path.join(results, id + "-second." + ext), bytes);
  assert.equal(details.sha256, require("node:crypto").createHash("sha256").update(input).digest("hex"));
  if (packaged) assert.deepEqual(await readExcelEntries(bytes), parts(true), id + " changed outside second occurrence");
  else assert.equal(bytes.toString(), transform(source.toString(), true), id + " changed outside second occurrence");
  return details;
}

// A deliberately separate oracle. The fixtures have known lexical positions.
// Include only the three representation rules used by these particular files.
function expectedEdit(id, source, bilingual, both, packaged) {
  const represent = (text) =>
    id === "properties"
      ? text.replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
      : text;
  const edit = (value, before, after) => {
    if (packaged && /^(doc[mx]|dot[mx]|xl[st][mx]|p[op][st][mx])$/.test(id))
      return value.replace(">" + before + "<", ' xml:space="preserve">' + after + "<");
    return value.replace(before, represent(after));
  };
  const first = edit(source, bilingual ? "Old" : "Hello", "İğde");
  if (!both) return first;
  const second = "مَرْحَبًا e\u0301 🪐";
  return edit(
    first,
    bilingual ? "Stay" : id === "json" ? "Ke\\u0065p" : "Keep",
    ["yaml", "yml"].includes(id) ? JSON.stringify(second) : second
  );
}

async function verify() {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  const html = path.join(profile, "fixture.html");
  fs.writeFileSync(html, '<!doctype html><meta charset="utf-8"><title>Fixtures</title>');
  await win.loadFile(html);
  win.webContents.session.webRequest.onBeforeRequest((details, cb) => cb({ cancel: /^https?:/.test(details.url) }));
  const execute = (script) => win.webContents.executeJavaScript(script);
  await execute("window.CatHan = {}; void 0;");
  for (const name of ["encoding", "protected-tags", "docx", "localization", "xliff", "validation"])
    await execute(fs.readFileSync(path.join(root, name + ".js"), "utf8"));
  for (const [globalName, source] of [
    ["Fidelity", "src/features/import-export/document-fidelity.js"],
    ["Archive", "src/features/import-export/archive-adapter.js"],
    ["SafeHtml", "src/security/safe-html.js"]
  ]) {
    const bundle = require("esbuild").buildSync({
      entryPoints: [path.join(root, source)],
      bundle: true,
      format: "iife",
      write: false,
      globalName
    });
    await execute(bundle.outputFiles[0].text + "\nvoid 0;");
  }
  await execute(
    "window.CatHan.appRuntime={safeHtml:{trusted:SafeHtml.asTrustedHtml,fragment:SafeHtml.sanitizedFragment}}; void 0;"
  );
  const fixtures = await documentFixtures();
  assert.equal(new Set(fixtures.map((x) => x.ext)).size, 55);
  assert.equal(new Set(fixtures.map((x) => x.id)).size, 57);
  const summary = [];
  for (const fixture of fixtures) {
    const { id, ext, original, packaged } = fixture;
    const source = Buffer.from(original, "base64");
    fs.writeFileSync(path.join(results, id + "-original." + ext), source);
    try {
      const { one, both, ...details } = await execute(
        "(" + checkFixture.toString() + ")(" + JSON.stringify(fixture) + ")"
      );
      assert.equal(details.sha256, require("node:crypto").createHash("sha256").update(source).digest("hex"));
      const prior = packaged ? await readExcelEntries(source) : null;
      for (const [name, value] of [
        ["one", one],
        ["both", both]
      ]) {
        const bytes = Buffer.from(value, "base64");
        fs.writeFileSync(path.join(results, id + "-" + name + "." + ext), bytes);
        if (packaged) {
          const parts = await readExcelEntries(bytes);
          assert.deepEqual(Object.keys(parts).sort(), Object.keys(prior).sort());
          for (const [key, text] of Object.entries(prior)) {
            if (!text.includes("Hello")) assert.equal(parts[key], text, key + " changed");
            else {
              assert.equal(
                parts[key],
                expectedEdit(id, text, false, name === "both", true),
                key + " changed outside targeted text"
              );
              assert.ok(parts[key].includes("İğde"), key + " missing edit");
              if (name === "one") assert.ok(parts[key].includes("Keep"), key + " lost neighbor");
              if (text.includes("<f>")) assert.ok(parts[key].includes("<f>1+2</f><v>3</v>"), "formula changed");
            }
          }
        } else {
          const expected = expectedEdit(id, source.toString(), fixture.bilingual, name === "both", false);
          assert.deepEqual(bytes, Buffer.from(expected), id + " changed outside the selected translation");
        }
      }
      const repeated = await duplicateCase(fixture, source, prior, execute);
      console.log("PASS", id);
      summary.push({ id, ...details, repeated });
    } catch (error) {
      console.error("FAIL", id, error.message);
      summary.push({ id, error: error.message });
    }
  }
  fs.writeFileSync(
    path.join(results, "results.json"),
    JSON.stringify({ platform: process.platform, electron: process.versions.electron, summary }, null, 2)
  );
  win.destroy();
  console.log(summary.filter((x) => !x.error).length + "/" + summary.length + " document routes passed");
  return summary.some((x) => x.error) ? 1 : 0;
}
app
  .whenReady()
  .then(verify)
  .then((code) => app.exit(code))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
