const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const fidelity = import("../../src/features/import-export/document-fidelity.js");

test("resegmentation changes the mapping without replacing the original with live XLIFF edits", async () => {
  const { retainDocumentOriginal, retainResegmentedOriginal, unchangedDocumentBytes } = await fidelity;
  const original = {
    structure: { format: "xliff", source: "original" },
    segments: [{ text: "A B", target: "One Two" }]
  };
  await retainDocumentOriginal(new File(["original"], "case.xlf"), original);
  const next = [
    { text: "A", target: "One" },
    { text: "B", target: "Two" }
  ];
  const unchanged = { format: "xliff", source: "rebuilt" };
  await retainResegmentedOriginal(original.structure, original.segments, unchanged, next);
  assert.equal(new TextDecoder().decode(await unchangedDocumentBytes(unchanged, next, "xlf")), "original");
  const edited = { format: "xliff", source: "edited" };
  original.segments[0].target = "New Two";
  next[0].target = "New";
  await retainResegmentedOriginal(original.structure, original.segments, edited, next);
  assert.equal(await unchangedDocumentBytes(edited, next, "xlf"), null);
  assert.equal(edited.originalFile.bytesBase64, unchanged.originalFile.bytesBase64);
});

function delivery(input) {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../../validation.js"), "utf8"), context);
  return structuredClone(context.window.CatHan.validation.planDeliveryExport(input));
}

test("original bytes survive a persisted project and ordered JSON, independently of target edit state", async () => {
  const { retainDocumentOriginal, unchangedDocumentBytes } = await fidelity;
  const bytes = Buffer.concat([Buffer.from([255, 254]), Buffer.from(" \tHello\r\n".repeat(9000), "utf16le")]);
  const content = {
    structure: { sourceLines: ["Hello"], format: "txt" },
    segments: [{ text: "Hello", structure: { start: 0, end: 1 } }]
  };
  await retainDocumentOriginal(new File([bytes], "X.TXT"), content);
  const structure = JSON.parse(JSON.stringify(content.structure));
  const rows = [{ source: "Hello", target: "", documentIndex: 0, structure: { end: 1, start: 0 }, status: "empty" }];
  assert.deepEqual(Buffer.from(await unchangedDocumentBytes(structure, rows, "txt")), bytes);
  for (const patch of [
    { target: " " },
    { target: "Hello" },
    { status: "draft" },
    { targetCleared: true },
    { subtitle: { start: 2 } }
  ])
    assert.equal(await unchangedDocumentBytes(structure, [{ ...rows[0], ...patch }], "txt"), null);
  await assert.rejects(unchangedDocumentBytes(structure, [], "txt"), /locations/);
  await assert.rejects(unchangedDocumentBytes(structure, [{ ...rows[0], source: "Different" }], "txt"), /locations/);
  await assert.rejects(
    unchangedDocumentBytes(structure, [{ ...rows[0], structure: { start: 1, end: 2 } }], "txt"),
    /locations/
  );
  await assert.rejects(unchangedDocumentBytes(structure, rows, "po"), /format/);
  assert.equal(await unchangedDocumentBytes({}, rows, "txt"), null);
  structure.sourceLines[0] = "changed";
  await assert.rejects(unchangedDocumentBytes(structure, rows, "txt"), /locations/);
});

test("a package has a single copy of the input and refuses corrupted bytes after edits", async () => {
  const { retainDocumentOriginal, unchangedDocumentBytes } = await fidelity;
  const bytes = Buffer.from("PK-opaque");
  const content = { structure: { packageBase64: bytes.toString("base64") }, segments: [{ text: "Hello" }] };
  await retainDocumentOriginal(new File([bytes], "X.xlsx"), content);
  assert.equal("bytesBase64" in content.structure.originalFile, false);
  assert.deepEqual(Buffer.from(await unchangedDocumentBytes(content.structure, content.segments, "xlsx")), bytes);
  content.structure.packageBase64 = Buffer.from("PK-change").toString("base64");
  await assert.rejects(
    unchangedDocumentBytes(content.structure, [{ source: "Hello", target: "edited" }], "xlsx"),
    /integrity/
  );
  delete content.structure.packageBase64;
  await assert.rejects(unchangedDocumentBytes(content.structure, content.segments, "xlsx"), /incomplete/);
});

test("delivery distinguishes whitespace, source copies, untouched targets and explicit deletion through undo, redo and reload", async () => {
  const { createSegmentTargetStateService } = await import("../../src/features/editor/segment-target-state-service.js");
  const rows = [
    { source: "orig", target: "Old", status: "draft" },
    { source: "blank", target: "" },
    { source: "space", target: "   \t " },
    { source: "copy", target: "copy" }
  ];
  const state = createSegmentTargetStateService({
    getSegments: () => rows,
    createId: () => "id",
    nowIso: () => new Date(0).toISOString(),
    nowMs: () => 0,
    clone: structuredClone,
    invalidateFilters() {}
  });
  const before = state.capturePatch(rows[0]);
  state.setTarget(rows[0], "", "empty", "edit");
  const after = state.capturePatch(rows[0]);
  state.applyPatch(rows[0], before);
  assert.equal(rows[0].target, "Old");
  assert.ok(!rows[0].targetCleared);
  state.applyPatch(rows[0], after);
  const segments = JSON.parse(JSON.stringify(rows));
  const plan = delivery({ format: "json", segments });
  assert.deepEqual(
    plan.segments.map((x) => x.target),
    ["", "blank", "   \t ", "copy"]
  );
  assert.equal(plan.sourceFallbackCount, 1);
  assert.equal(plan.preservedEmptyTargetCount, 1);
  assert.equal(delivery({ format: "tmx", segments }).sourceFallbackCount, 0);
  assert.equal(rows[1].target, "");
});

test("document recovery keeps exact scoped text, marks unsaved edits and omits unrelated records", async () => {
  const { recoveryFile } = await fidelity;
  const project = { name: "project", sourceLang: "en-US", targetLang: "tr-TR", resources: ["unrelated"] };
  const rows = [
    {
      id: "1",
      documentId: "a",
      source: "Hello\u0000",
      target: " \r\n\t ",
      status: "draft",
      targetHistory: ["unrelated"]
    },
    { id: "2", documentId: "a", source: "Two", target: "", targetCleared: true },
    { id: "3", documentId: "b", source: "unrelated", target: "unrelated" }
  ];
  const file = recoveryFile(project, rows, "a", "failed", true);
  assert.ok(!file.content.includes("unrelated"));
  const data = JSON.parse(file.content);
  assert.equal(data.targetLanguage, "tr-TR");
  assert.equal(data.originalFormattingIncluded, false);
  assert.equal(data.mayIncludeUnsavedEdits, true);
  assert.equal(data.segments[0].source, rows[0].source);
  assert.deepEqual(
    data.segments.map((x) => x.target),
    [" \r\n\t ", ""]
  );
  assert.equal(data.segments[1].targetCleared, true);
  assert.equal(recoveryFile(project, rows, "missing", "failed"), null);
});
