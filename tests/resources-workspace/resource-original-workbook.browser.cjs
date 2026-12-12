// Isolated browser smoke test for native DOMParser, ZIP and byte-preserving export.
// Run directly with Node, no production renderer or user profile is required.
const { chromium } = require("playwright");
const { build } = require("esbuild");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

async function scenario() {
  const { createResourceTransferService, ZipWriter, Uint8ArrayWriter, Uint8ArrayReader, readEntries } =
    window.Resources;
  const modules = window.CatHan;
  const saved = [],
    resources = new Map();
  const memory = modules.storage;
  memory.get = (store, id) => resources.get(id);
  memory.put = (store, resource) => resources.set(resource.id, resource);
  memory.getAllByIndex = () => saved;
  const project = {
    createResource(input) {
      const resource = { ...input, id: "resource" };
      resources.set(resource.id, resource);
      return resource;
    }
  };
  const transfer = createResourceTransferService({
    ...modules,
    project,
    termbase: {
      ...modules.termbase,
      importTerms(rows) {
        saved.push(...rows);
        return rows.length;
      }
    }
  });
  const sheet =
    '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>source</t></is></c><c r="B1" t="inlineStr"><is><t>target</t></is></c><c r="C1" t="inlineStr"><is><t>status</t></is></c></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>red</t></is></c><c r="B3" t="s" s="7"><v>0</v></c><c r="C3" t="inlineStr"><is><t>admitted</t></is></c><c r="D3"/></row>' +
    '<row r="4"><c r="A4" t="inlineStr"><is><t>apple</t></is></c><c r="B4" t="s"><v>0</v></c></row>' +
    '<row r="5"><c r="A5" t="inlineStr"><is><t>blue</t></is></c><c r="B5" t="inlineStr"><is><t>mavi</t></is></c><c r="C5"><f>SUM(1,2)</f><v>3</v></c></row>' +
    '<row r="6"><c r="A6" t="inlineStr"><is><t>green</t></is></c><c r="B6" t="s"><v>1</v></c></row>' +
    "</sheetData></worksheet>";
  const entries = {
    "xl/workbook.xml":
      '<workbook xmlns:r="urn:rels"><sheets><sheet name="Review" r:id="hidden" state="veryHidden"/><sheet name="Instructions" r:id="notes"/><sheet name="Words" r:id="main"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="main" Target="worksheets/words.xml"/><Relationship Id="hidden" Target="worksheets/hidden.xml"/><Relationship Id="notes" Target="worksheets/notes.xml"/></Relationships>',
    "xl/sharedStrings.xml":
      '<sst count="4" uniqueCount="2"><si><r><rPr><b/></rPr><t>kırmızı</t></r></si><si><r><t>ye</t></r><r><t>şil</t></r></si></sst>',
    "xl/worksheets/words.xml": sheet,
    "xl/worksheets/notes.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Instructions</t></is></c></row></sheetData></worksheet>',
    "xl/worksheets/hidden.xml":
      '<worksheet><sheetData><row r="1"><c r="B1" t="s"><v>0</v></c></row></sheetData></worksheet>',
    "xl/custom.bin": new Uint8Array([0, 194, 228, 5, 8, 2, 245, 0])
  };
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [name, value] of Object.entries(entries)) {
    await writer.add(name, new Uint8ArrayReader(typeof value === "string" ? new TextEncoder().encode(value) : value));
  }
  const bytes = await writer.close();
  const file = new File([bytes], "terms.xlsx");
  const preview = await transfer.prepareImport(file, { type: "tb", sourceLang: "en", targetLang: "tr" });
  if (preview.sheetName !== "Instructions" || preview.sheetNames.join() !== "Instructions,Words")
    throw new Error("Visible worksheet selection is incorrect");
  const { resource } = await transfer.importFile(file, {
    sheetName: "Words",
    type: "tb",
    sourceLang: "en",
    targetLang: "tr"
  });
  const output = () => transfer.exportOriginal("tb", resource, saved, resource.originalFiles[0].id);
  const same = (left, right) => left.length === right.length && left.every((value, index) => right[index] === value);
  if (!same((await output()).content, bytes)) throw new Error("No-edit workbook changed");
  if (saved.length !== 4 || saved[3].targetTerm !== "yeşil") throw new Error("Incorrect workbook import");
  saved[0].targetTerm = "al & sarı";
  saved[0].status = "forbidden";
  saved[0].isForbidden = true;
  saved[2].targetTerm = "<renk> _x005F_";
  const updated = await output();
  const parts = await readEntries(updated.content);
  const xml = (name) => new TextDecoder().decode(parts.get(name).data);
  const expected = sheet
    .replace('<c r="B3" t="s" s="7"><v>0', '<c r="B3" t="s" s="7"><v>2')
    .replace("admitted", "forbidden")
    .replace("mavi", "&lt;renk&gt; _x005F_x005F_");
  if (xml("xl/worksheets/words.xml") !== expected) throw new Error("Unexpected worksheet mutation");
  if (
    xml("xl/sharedStrings.xml") !==
    entries["xl/sharedStrings.xml"]
      .replace('uniqueCount="2"', 'uniqueCount="3"')
      .replace("</sst>", "<si><r><rPr><b/></rPr><t>al &amp; sarı</t></r></si></sst>")
  )
    throw new Error("Shared strings or style changed");
  if (
    xml("xl/worksheets/hidden.xml") !== entries["xl/worksheets/hidden.xml"] ||
    !same(parts.get("xl/custom.bin").data, entries["xl/custom.bin"])
  )
    throw new Error("Unrelated workbook part changed");
  saved[3].targetTerm = "farklı";
  let blocked = false;
  try {
    await output();
  } catch (error) {
    blocked = error.message.includes("rich-text");
  }
  if (!blocked) throw new Error("Ambiguous rich-text edits must fail safely");
  return { rows: saved.length, updated: updated.updated, parts: parts.size };
}

async function run() {
  const compiled = await build({
    stdin: {
      contents:
        'export {createResourceTransferService} from "./src/features/resources/resource-transfer-service.js"; export {readEntries} from "./src/features/import-export/archive-adapter.js"; export {ZipWriter,Uint8ArrayReader,Uint8ArrayWriter} from "@zip.js/zip.js";',
      resolveDir: root
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    globalName: "Resources"
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.LOOPCAT_BROWSER_CHANNEL || "chrome" });
  try {
    const page = await browser.newPage();
    await page.route("https://loopcat.test/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Workbook test</title>" })
    );
    await page.goto("https://loopcat.test/");
    await page.addScriptTag({
      content: "window.CatHan={storage:{makeId:()=>crypto.randomUUID()},tm:{normalizeText:s=>s}};"
    });
    for (const name of ["encoding.js", "tmx.js", "tbx.js", "termbase.js"])
      await page.addScriptTag({ path: path.join(root, name) });
    await page.addScriptTag({ content: compiled.outputFiles[0].text });
    const result = await page.evaluate(scenario);
    assert.deepEqual(result, { rows: 4, updated: 2, parts: 7 });
    console.log("Workbook original and validated edits passed", result);
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
