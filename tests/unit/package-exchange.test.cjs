const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");
const root = path.resolve(__dirname, "../..");
async function profile(t, prefix, { registerValidator = true, renderOriginals = false } = {}) {
  const runtime = vm.createContext({
    window: { dispatchEvent() {} },
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    crypto,
    structuredClone,
    setInterval,
    clearInterval,
    console,
    Blob,
    TextEncoder,
    TextDecoder,
    CustomEvent
  });
  for (const file of ["storage.js", "linguistic-core.js", "tm.js", "termbase.js"])
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), runtime);
  const storage = runtime.window.CatHan.storage,
    tm = runtime.window.CatHan.tm,
    db = await storage.openDatabase();
  t.after(async () => {
    for (const p of await storage.getAll("projects")) await storage.releaseProject(p.id);
    db.close();
  });
  const engine = await import("../../src/vendor/package-exchange.mjs");
  const { executePackageJob: job } = await import("../../src/features/assignments/package-exchange-operations.js");
  runtime.window.CatHan.verifyResourceOriginals = (
    await import("../../src/features/import-export/resource-originals.js")
  ).verifyResourceOriginals;
  const validateBackup = (input) => job("validate-backup", structuredClone(input));
  if (registerValidator) storage.setExchangeBackupValidator(validateBackup);
  const { createAssignmentService } = await import("../../src/features/assignments/assignment-service.js");
  const { createAssignmentPackageService } =
    await import("../../src/features/assignments/assignment-package-service.js");
  let serial = 0;
  const makeId = (name) => prefix + "-" + name + "-" + ++serial;
  const wire = {
    prepare: (input) => job("prepare", input),
    open: (input) => job("open", input),
    return: (legacyReturn, wire, legacy) => job("return", { legacyReturn, wire, legacy }),
    stage: (returned, wire, legacy) => job("stage", { returned, wire, legacy }),
    export: (file, segments, project, renderOriginal) => job("export", { file, segments, project, renderOriginal })
  };
  if (renderOriginals) {
    for (const file of ["validation.js", "encoding.js", "localization.js"])
      vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), runtime);
  }
  const service = createAssignmentService({
    storage,
    makeId,
    wire,
    originalFormats: renderOriginals
      ? {
          planDeliveryExport: runtime.window.CatHan.validation.planDeliveryExport,
          buildLocalizationFile: runtime.window.CatHan.localization.buildLocalizationFile,
          xliffDocumentTypes: new Set(["xlf", "xliff", "sdlxliff"])
        }
      : undefined,
    packages: createAssignmentPackageService({ sanitize: storage.sanitizePortableValue, makeId }),
    prepareTm: (project, segments) =>
      tm.prepareSegmentsTmMutation(
        project,
        segments.filter((row) => runtime.LoopCATLinguistics.eligibleForTmUpdate(row)),
        { recordReviewReceipt: false }
      )
  });
  return { storage, tm, termbase: runtime.window.CatHan.termbase, engine, job, service, validateBackup };
}
async function proAssignment(engine) {
  const native = JSON.parse(
    JSON.stringify(
      await engine.importDocument(
        "source.html",
        new TextEncoder().encode('<p>Hello <b>world</b>.</p><p translate="no">Keep this</p>')
      )
    )
  );
  const file = {
    id: "pro-file",
    documentId: "pro-document",
    sourceVersionId: "pro-version",
    dispatchId: "pro-dispatch",
    revision: 1,
    name: "source.html",
    format: "html",
    engine: { id: engine.proEngine.id, mappingVersion: native.metadata.mappingVersion },
    native,
    segments: native.segments.map((s, i) => ({
      id: "pro-segment-" + i,
      ...engine.proSegmentSource(native, i),
      baseline: { target: "", status: "empty", reviewState: "none", aiOrigin: false, comments: [] }
    })),
    sourceDigest: "",
    baselineDigest: ""
  };
  file.sourceDigest = engine.sourceDigest(file);
  file.baselineDigest = engine.baselineDigest(file.segments);
  return engine.sealAssignment({
    format: "loopcat-translation-package",
    schemaVersion: 2,
    id: "pro-package",
    createdAt: "2026-11-29T00:00:00.000Z",
    origin: { app: "loopcat-pro", projectId: "pro-project" },
    project: { name: "Pro owner", sourceLanguage: "en", targetLanguage: "tr" },
    assignment: {
      id: "pro-assignment",
      revision: 1,
      assignee: "Translator",
      instructions: "",
      reviewPolicy: "needs-review"
    },
    requiredCapabilities: [engine.CONTRACT_CAPABILITY],
    files: [file],
    resources: [],
    resourceLinks: []
  });
}

test("assignment originals survive duplicate pairs, restoration and returned translation without leaking unselected files", async (t) => {
  const owner = await profile(t, "original-owner");
  const receiver = await profile(t, "original-receiver", { renderOriginals: true });
  const { retainOriginalBytes } = await import("../../src/features/resources/resource-file-codec.js");
  const { retainDocumentOriginal } = await import("../../src/features/import-export/document-fidelity.js");
  const { RESOURCE_ORIGINALS } = await import("../../src/features/assignments/assignment-resource-originals.js");
  const original = {
    ...(await retainOriginalBytes(new TextEncoder().encode('<tmx version="1.4"><body><!--çığ--></body></tmx>'))),
    id: "original-tmx",
    format: "tmx",
    fileName: "client.tmx",
    sourceLang: "en",
    targetLang: "tr",
    complete: true,
    occurrences: ["e1", "e2", "e1", "removed", null].map((entryId, index) => ({ entryId, index }))
  };
  for (const id of ["main", "private"]) {
    await owner.storage.put("resources", {
      id,
      name: id,
      type: "tm",
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      originalFiles: [{ ...original, fileName: id === "main" ? original.fileName : "excluded.tmx" }]
    });
  }
  for (const id of ["e1", "e2"]) {
    await owner.storage.put("tmEntries", {
      id,
      resourceId: "main",
      tmName: "main",
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      source: "Hello",
      target: "Merhaba"
    });
  }
  const sourceBytes = new TextEncoder().encode('\ufeff{\r\n  "title"  : "Hello"\r\n}\r\n');
  const sourceStructure = {
    format: "json",
    sourceJson: { title: "Hello" },
    source: new TextDecoder().decode(sourceBytes)
  };
  const imported = { source: "Hello", target: "", status: "empty", structure: { path: ["title"], format: "json" } };
  await retainDocumentOriginal(new File([sourceBytes], "a.json"), { structure: sourceStructure, segments: [imported] });
  await owner.storage.put("projects", {
    id: "p",
    name: "Originals",
    sourceLang: "en",
    targetLang: "tr",
    mainTmName: "main",
    documents: [{ id: "d", name: "a.json", type: "json", sourceVersionId: "v1" }],
    resourceLinks: ["main", "private"].map((id) => ({
      type: "tm",
      resourceId: id,
      name: id,
      cachedName: id,
      role: id === "main" ? "main" : "reference",
      lookup: true
    })),
    docxStructures: {},
    localizationStructures: { d: sourceStructure }
  });
  await owner.storage.put("segments", {
    id: "s",
    projectId: "p",
    documentId: "d",
    ...imported,
    reviewState: "",
    revision: 1,
    index: 0,
    tags: [],
    comments: []
  });
  const record = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["d"],
    assignee: "Translator",
    resourceIds: ["main"]
  });
  const encoded = await owner.job("encode", record.wirePackage);
  const wire = await receiver.job("decode", encoded.bytes);
  assert(wire.requiredCapabilities.includes(RESOURCE_ORIGINALS));
  assert.equal(wire.resources.length, 1);
  assert.equal(wire.resources[0].entries.length, 1);
  assert.doesNotMatch(JSON.stringify(wire), /excluded\.tmx/);
  await assert.rejects(
    owner.engine.validateActivation(wire, new Set([owner.engine.CONTRACT_CAPABILITY]), new Map()),
    /capability/i
  );
  const broken = structuredClone(wire);
  broken.resources[0].native.definition.originalFiles[0].sha256 = "0".repeat(64);
  const reseal = ({ digest: _digest, ...body }) => ({ ...body, digest: owner.engine.digestJson(body) });
  await assert.rejects(receiver.service.openTranslation(reseal(broken)), /checksum/i);
  await assert.rejects(
    receiver.service.openTranslation(
      reseal({
        ...wire,
        requiredCapabilities: wire.requiredCapabilities.filter((value) => value !== RESOURCE_ORIGINALS)
      })
    ),
    /capability/i
  );
  assert.equal((await receiver.storage.getAll("projects")).length, 0);
  const { project } = await receiver.service.openTranslation(wire);
  const nativeDocument = await receiver.service.exportNative(project.id, project.documents[0].id);
  assert.deepEqual(nativeDocument.bytes, sourceBytes);
  const [segment] = await receiver.storage.getAllByIndex("segments", "projectId", project.id);
  await receiver.storage.put("segments", { ...segment, target: "Merhaba", status: "confirmed" });
  const translated = await receiver.service.exportNative(project.id, project.documents[0].id);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(translated.bytes)), { title: "Merhaba" });
  assert.deepEqual(translated.bytes, new TextEncoder().encode('\ufeff{\r\n  "title"  : "Merhaba"\r\n}\r\n'));
  assert.equal(translated.digest, owner.engine.digestBytes(translated.bytes));
  for (const [target, targetCleared, expected] of [
    ["  ", false, "  "],
    ["", true, ""],
    ["", false, "Hello"]
  ]) {
    const output = await receiver.service.exportNative(project.id, project.documents[0].id, [
      {
        ...segment,
        target,
        targetCleared,
        status: "draft"
      }
    ]);
    assert.equal(JSON.parse(new TextDecoder().decode(output.bytes)).title, expected);
  }
  await assert.rejects(
    receiver.service.exportNative(project.id, project.documents[0].id, [
      {
        ...segment,
        target: "Wrong",
        structure: { format: "json", path: ["unrelated"] }
      }
    ]),
    /mapping/
  );
  const supplied = (await receiver.storage.getAll("resources")).find((r) => r.readOnly);
  const rows = await receiver.storage.getAllByIndex("tmEntries", "resourceId", supplied.id);
  assert.equal(rows.length, 2);
  const rekey = new Map(rows.map((row) => [row.originId, row.id]));
  const file = supplied.originalFiles[0];
  assert.equal(file.bytesBase64, original.bytesBase64);
  assert.deepEqual(
    file.occurrences.map((row) => row.entryId),
    [rekey.get("e1"), rekey.get("e2"), rekey.get("e1"), null, null]
  );
  for (const user of [owner, receiver]) {
    const data = await user.storage.exportAllData();
    await user.storage.prepareRestore(data, { mode: "replace" });
  }
  const returned = await receiver.service.prepareReturn(
    project.id,
    project.documents.map((doc) => doc.id)
  );
  assert.equal(returned.dispatchDigest, wire.digest);
  assert(!JSON.stringify(returned).includes(original.bytesBase64));
  await owner.service.stageReturn(returned);
  const preview = await owner.service.previewReturn(record.id, [wire.files[0].dispatchId]);
  assert.equal(preview.ok, true);
  await owner.service.acceptReturn(preview.id);
  await owner.service.stageReturn(returned);
  assert.deepEqual((await owner.storage.get("resources", "main")).originalFiles[0], original);

  const { assignmentWithOriginals, assignmentToLocal } =
    await import("../../src/features/assignments/assignment-resource-originals.js");
  const large = structuredClone(record.package);
  const bytes = new Uint8Array(3 * 1024 * 1024 + 8);
  bytes.set(new TextEncoder().encode("TMX-tail"), bytes.length - 8);
  const retained = await retainOriginalBytes(bytes);
  Object.assign(large.resources.resources[0].originalFiles[0], retained);
  const chunked = await assignmentWithOriginals(large);
  const parts = chunked.resources[0].native.definition.originalFiles[0].byteParts;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].originalBase64.length, 4 * 1024 * 1024);
  assert.equal(
    (await assignmentToLocal(chunked)).resources.resources[0].originalFiles[0].bytesBase64,
    retained.bytesBase64
  );
  parts.pop();
  await assert.rejects(assignmentToLocal(reseal(chunked)), /checksum/);
});

test("Classic and Pro check Word paragraphs and subtitle cues with versioned and legacy originals", async () => {
  const { retainDocumentOriginal, unchangedDocumentBytes } =
    await import("../../src/features/import-export/document-fidelity.js");
  const { loopcatEngine, loopcatSegmentSource } = await import("../../src/vendor/package-exchange.mjs");
  const { createHash } = require("node:crypto");
  for (const format of ["docx", "srt", "vtt", "sbv"]) {
    const word = format === "docx";
    const source = new File(["original bytes"], "input." + format);
    const rows = ["First.", "Second."].map((text, index) => ({
      id: String(index),
      source: text,
      target: "",
      status: "empty",
      structure: word ? { partPath: "word/document.xml", paragraphIndex: 4 } : { cue: index }
    }));
    const layout = { format };
    const structure = { ...layout };
    await retainDocumentOriginal(source, { structure, segments: rows });
    const native = {
      document: { id: "doc", type: format },
      segments: rows,
      docxStructure: word ? structure : null,
      localizationStructure: word ? null : structure
    };
    const states = new Map(rows.map((row) => [row.id, { target: "", status: "empty", reviewState: "none" }]));
    const shared = () =>
      loopcatEngine.export(
        {
          engine: { id: loopcatEngine.id, mappingVersion: 1 },
          documentId: "doc",
          format,
          native,
          segments: rows.map((row) => ({ id: row.id, ...loopcatSegmentSource(row), baseline: states.get(row.id) }))
        },
        states
      );
    const classic = () => unchangedDocumentBytes(structure, rows, format);
    const expected = new Uint8Array(await source.arrayBuffer());
    const check = async () => {
      assert.deepEqual((await shared()).bytes, expected);
      assert.deepEqual(await classic(), expected);
    };
    const meta = structure.originalFile;
    assert.equal(meta.mappingVersion, 2);
    await check();
    rows[1].source = "Changed.";
    await assert.rejects(shared(), /mapping mismatch/);
    await assert.rejects(classic(), /no longer match/);
    rows[1].source = "Second.";
    delete meta.mappingVersion;
    await check();
    meta.layoutDigest = createHash("sha256")
      .update(JSON.stringify([layout, word ? [["word/document.xml", 4]] : []]))
      .digest("hex");
    await check();
    meta.mappingVersion = 2;
    await assert.rejects(shared(), /mapping mismatch/);
    await assert.rejects(classic(), /no longer match/);
    delete meta.mappingVersion;
    meta.digest = "0".repeat(64);
    await assert.rejects(shared(), /checksum/);
    await assert.rejects(classic(), /integrity/);
  }
});

test("assignment JSON returns retain document order when IndexedDB segment IDs sort backwards", async (t) => {
  const owner = await profile(t, "order-owner");
  const receiver = await profile(t, "order-receiver", { renderOriginals: true });
  const { retainDocumentOriginal } = await import("../../src/features/import-export/document-fidelity.js");
  const runtime = vm.createContext({ window: { CatHan: {} }, TextEncoder, TextDecoder, File, console });
  vm.runInContext(fs.readFileSync(path.join(root, "localization.js"), "utf8"), runtime);
  const file = new File(
    ['{"message":"Hello from JSON.","untouched":17,"nested":{"label":"Keep the shell."}}'],
    "strings.json"
  );
  const result = await runtime.window.CatHan.localization.parseLocalizationFile(file);
  await retainDocumentOriginal(file, result);
  await owner.storage.put("projects", {
    id: "ordered",
    name: "Ordered JSON",
    sourceLang: "en",
    targetLang: "tr",
    resourceLinks: [],
    documents: [{ id: "strings", name: file.name, type: "json", sourceVersionId: "v1" }],
    localizationStructures: { strings: structuredClone(result.structure) }
  });
  for (const [index, row] of result.segments.entries())
    await owner.storage.put("segments", {
      id: index ? "a-second" : "z-first",
      projectId: "ordered",
      documentId: "strings",
      documentIndex: index,
      index: index + 4,
      source: row.text,
      target: "",
      status: "empty",
      reviewState: "",
      tags: [],
      comments: [],
      revision: 1,
      structure: structuredClone(row.structure)
    });
  const record = await owner.service.prepareAssignment({
    projectId: "ordered",
    documentIds: ["strings"],
    assignee: "Translator"
  });
  const wire = await receiver.job("decode", (await owner.job("encode", record.wirePackage)).bytes);
  assert.deepEqual(
    wire.files[0].segments.map((row) => row.id),
    ["z-first", "a-second"]
  );
  const { project } = await receiver.service.openTranslation(wire);
  const documentId = project.documents[0].id;
  assert.deepEqual(
    (await receiver.service.exportNative(project.id, documentId)).bytes,
    new Uint8Array(await file.arrayBuffer())
  );
  for (const row of await receiver.storage.getAllByIndex("segments", "projectId", project.id)) {
    await receiver.tm.confirmSegmentWithMainTm(project, {
      ...row,
      target: "Çeviri " + row.source,
      status: "confirmed",
      revision: row.revision + 1
    });
  }
  const native = await receiver.service.exportNative(project.id, documentId);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(native.bytes)), {
    message: "Çeviri Hello from JSON.",
    untouched: 17,
    nested: { label: "Çeviri Keep the shell." }
  });
  const returned = await receiver.service.prepareReturn(project.id, [documentId]);
  await owner.service.stageReturn(returned);
  const firstPreview = await owner.service.previewReturn(record.id, [wire.files[0].dispatchId]);
  const secondPreview = await owner.service.previewReturn(record.id, [wire.files[0].dispatchId]);
  assert.equal(firstPreview.ok, true);
  assert.deepEqual(firstPreview.results, secondPreview.results);
  await owner.service.acceptReturn(secondPreview.id);
  assert.equal((await owner.storage.get("segments", "a-second")).target, "Çeviri Keep the shell.");
});

test("LoopCAT assignment-native XLIFF bytes have a truthful encoding declaration", async (t) => {
  const h = await profile(t, "encoding");
  const source =
    '<?xml version="1.0" encoding="UTF-16"?><xliff version="1.2"><file original="a" source-language="en" target-language="tr"><body><trans-unit id="u"><source>Hello</source><target state="translated">Original</target></trans-unit></body></file></xliff>';
  await h.storage.put("projects", {
    id: "p",
    name: "Encoding",
    sourceLang: "en",
    targetLang: "tr",
    documents: [{ id: "d", name: "a.xlf", type: "xlf", sourceVersionId: "v1" }],
    resourceLinks: [],
    docxStructures: {},
    localizationStructures: {
      d: {
        format: "xliff",
        version: "1.2",
        source,
        sourceEncoding: { encoding: "utf-16le", bom: true, canPreserve: true }
      }
    }
  });
  await h.storage.put("segments", {
    id: "s",
    projectId: "p",
    documentId: "d",
    source: "Hello",
    target: "Original",
    status: "confirmed",
    reviewState: "",
    revision: 0,
    index: 0,
    structure: { format: "xliff", version: "1.2", unitIndex: 0, unitId: "u", fileIndex: 0, fileOriginal: "a" },
    tags: [],
    comments: []
  });
  const assignment = await h.service.prepareAssignment({ projectId: "p", documentIds: ["d"], assignee: "Recipient" });
  const file = assignment.wirePackage.files[0];
  const row = { ...(await h.storage.get("segments", "s")), originId: file.segments[0].id, target: "日本語 😀" };
  const result = await h.job("export", { file, segments: [row], project: assignment.wirePackage.project });
  const text = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
  assert.match(text, /^<\?xml version="1.0" encoding="UTF-8"/);
  assert.match(text, /日本語 😀/);
  assert.equal(result.digest, h.engine.digestBytes(result.bytes));
  assert.ok(result.warnings.some((warning) => warning.includes("UTF-8")));
});
test("previous Pro HTML v2 dispatches still open, export, and return against their original digest", async (t) => {
  const receiver = await profile(t, "previous-pro");
  // Real dispatch produced by the pre-upgrade browser engine (379a0aef).
  const pack = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/pro-html-v2-assignment.json"), "utf8"));
  const { project } = await receiver.service.openTranslation(pack);
  const rows = await receiver.storage.getAllByIndex("segments", "projectId", project.id);
  for (const row of rows) {
    if (row.structure?.editable === false) continue;
    await receiver.tm.confirmSegmentWithMainTm(project, {
      ...row,
      target: row.source.replace("Hello", "Merhaba"),
      status: "confirmed",
      reviewState: "",
      revision: 1
    });
  }
  const output = await receiver.service.exportNative(project.id, project.documents[0].id);
  const html = new TextDecoder().decode(output.bytes);
  assert.match(html, /Merhaba/);
  assert.match(html, /Keep this/);
  const reply = await receiver.service.prepareReturn(project.id, [project.documents[0].id]);
  assert.equal(reply.dispatchDigest, pack.digest);
  receiver.engine.validateReturn(pack, reply);
});

test("Pro packages open in Loopcat, export with Pro mappings, return completed files and survive stored reopening", async (t) => {
  const h = await profile(t, "receiver"),
    pack = await proAssignment(h.engine);
  const opened = await h.service.openTranslation(pack),
    project = opened.project;
  assert.equal(project.assignmentContext.exchangeVersion, 2);
  const rows = await h.storage.getAllByIndex("segments", "projectId", project.id);
  for (const row of rows)
    await h.tm.confirmSegmentWithMainTm(project, {
      ...row,
      target: row.source.replace("Hello", "Merhaba"),
      status: "confirmed",
      reviewState: "",
      revision: 1
    });
  const native = await h.service.exportNative(project.id, project.documents[0].id);
  assert.match(new TextDecoder().decode(native.bytes), /Merhaba/);
  assert.match(new TextDecoder().decode(native.bytes), /Keep this/);
  const returned = await h.service.prepareReturn(
    project.id,
    project.documents.map((d) => d.id)
  );
  assert.equal(returned.format, "loopcat-return-package");
  h.engine.validateReturn(pack, returned);
  const owner = await h.engine.proEngine.export(
    pack.files[0],
    new Map(returned.files[0].segments.map((s) => [s.id, s.state]))
  );
  assert.deepEqual(native.bytes, owner.bytes);
  assert.equal((await h.service.openTranslation(pack)).project.id, project.id);
  const records = await h.storage.getAllByIndex("assignmentRecords", "projectId", project.id);
  assert.equal(records.find((r) => r.kind === "recipient").lastWireReturn.digest, returned.digest);
  const backup = await h.storage.exportProjectSnapshot(project.id);
  assert.equal(backup.assignmentRecords.find((r) => r.kind === "recipient").wirePackage.digest, pack.digest);
  const restored = await profile(t, "restored");
  await restored.storage.importProjectPackageRecords({ ...backup, ...backup.resources });
  assert.equal((await restored.service.openTranslation(pack)).project.id, project.id);
  assert.deepEqual((await restored.service.exportNative(project.id, project.documents[0].id)).bytes, native.bytes);
  const bad = structuredClone(backup);
  delete bad.assignmentRecords.find((row) => row.kind === "recipient").originMap.segments[pack.files[0].segments[0].id];
  const rejected = await profile(t, "rejected");
  await assert.rejects(rejected.storage.importProjectPackageRecords({ ...bad, ...bad.resources }), /origin map/);
  assert.equal((await rejected.storage.getAll("projects")).length, 0);
  const { createProjectPackagePortabilityService } =
    await import("../../src/features/import-export/project-package-portability-service.js");
  let serial = 0;
  const portability = createProjectPackagePortabilityService({
    validation: { validate: () => ({ ok: true }) },
    storage: h.storage,
    records: { sanitize: h.storage.sanitizePortableValue },
    ids: { make: (prefix) => "copy-" + prefix + ++serial },
    projects: { getAll: () => [project] },
    clock: { now: () => pack.createdAt }
  });
  const portable = {
    ...backup,
    resources: Object.fromEntries(
      ["resources", "tmEntries", "tmContributions", "terms", "termConcepts", "termDesignations"].map((key) => [
        key,
        backup[key] || []
      ])
    )
  };
  const copy = await portability.prepare(portable, { importAsCopy: true });
  await h.storage.importProjectPackageRecords({ ...copy, ...copy.resources });
  assert.equal(copy.project.assignmentContext, undefined);
  assert.equal((await h.storage.getAllByIndex("assignmentRecords", "projectId", copy.project.id)).length, 0);
  assert.deepEqual((await h.service.exportNative(copy.project.id, copy.project.documents[0].id)).bytes, native.bytes);
  const dispatch = await h.service.prepareAssignment({
    projectId: copy.project.id,
    documentIds: copy.project.documents.map((row) => row.id),
    assignee: "Next translator"
  });
  assert.equal(dispatch.wirePackage.origin.projectId, copy.project.id);
  assert.equal(dispatch.wirePackage.files[0].engine.id, h.engine.proEngine.id);
  assert.notEqual(dispatch.wirePackage.id, pack.id);
});
test("exchange backup validation is explicitly registered and fails closed before restore mutations", async (t) => {
  const source = await profile(t, "source");
  const pack = await proAssignment(source.engine);
  const opened = await source.service.openTranslation(pack);
  const backup = await source.storage.exportProjectSnapshot(opened.project.id);
  const destination = await profile(t, "destination", { registerValidator: false });
  const restore = () => destination.storage.importProjectPackageRecords({ ...backup, ...backup.resources });
  for (const invalid of [undefined, null, {}, "validate"]) {
    assert.throws(() => destination.storage.setExchangeBackupValidator(invalid), /requires a function/);
  }
  await assert.rejects(restore(), /Update Loopcat to restore this translation-package backup/);
  assert.equal((await destination.storage.getAll("projects")).length, 0);
  assert.equal((await destination.storage.getAll("assignmentRecords")).length, 0);
  const rejection = new Error("Rejected exchange graph");
  destination.storage.setExchangeBackupValidator(() => {
    throw rejection;
  });
  await assert.rejects(restore(), (error) => error === rejection);
  assert.equal((await destination.storage.getAll("segments")).length, 0);
  destination.storage.setExchangeBackupValidator(destination.validateBackup);
  await restore();
  assert.equal((await destination.storage.get("projects", opened.project.id)).assignmentContext.exchangeVersion, 2);
  assert.equal((await destination.storage.getAll("assignmentRecords")).length, 1);
});

test("Loopcat owners dispatch v2, accept Pro-shaped returns with review and deduplicate retransmission", async (t) => {
  const h = await profile(t, "owner");
  await h.storage.put("resources", {
    id: "main",
    name: "Main",
    type: "tm",
    sourceLang: "en",
    targetLang: "tr",
    languagePair: "en::tr"
  });
  await h.storage.put("projects", {
    id: "p",
    name: "Owner",
    sourceLang: "en",
    targetLang: "tr",
    mainTmName: "Main",
    documents: [{ id: "d", name: "a.json", type: "json", sourceVersionId: "source-1" }],
    resourceLinks: [{ type: "tm", resourceId: "main", name: "Main", cachedName: "Main", role: "main", lookup: true }],
    docxStructures: {},
    localizationStructures: { d: { format: "json", sourceJson: { title: "Hello" } } }
  });
  await h.storage.put("segments", {
    id: "s",
    projectId: "p",
    documentId: "d",
    source: "Hello",
    target: "",
    status: "empty",
    reviewState: "",
    revision: 0,
    index: 0,
    structure: { format: "json", path: ["title"] },
    tags: [],
    comments: []
  });
  const owner = await h.service.prepareAssignment({ projectId: "p", documentIds: ["d"], assignee: "Pro translator" }),
    wire = owner.wirePackage,
    file = wire.files[0];
  assert.equal(wire.format, "loopcat-translation-package");
  const returned = h.engine.sealReturn({
    format: "loopcat-return-package",
    schemaVersion: 2,
    id: "return-pro",
    createdAt: wire.createdAt,
    origin: wire.origin,
    packageId: wire.id,
    assignmentId: wire.assignment.id,
    assignmentRevision: wire.assignment.revision,
    dispatchDigest: wire.digest,
    files: [
      {
        fileId: file.id,
        dispatchId: file.dispatchId,
        revision: file.revision,
        sourceDigest: file.sourceDigest,
        baselineDigest: file.baselineDigest,
        segments: file.segments.map((s) => ({
          id: s.id,
          state: { ...s.baseline, target: "Merhaba", status: "confirmed" }
        })),
        termProposals: []
      }
    ]
  });
  await h.service.stageReturn(returned);
  const preview = await h.service.previewReturn(owner.id, [file.dispatchId]);
  assert.equal(preview.ok, true);
  await h.service.acceptReturn(preview.id);
  assert.equal((await h.storage.get("segments", "s")).reviewState, "needs-review");
  assert.equal((await h.storage.getAll("tmEntries")).length, 0);
  await h.service.stageReturn(returned);
  assert.equal((await h.storage.get("assignmentRecords", owner.id)).files[0].status, "accepted");
});

async function spellingDispatch(t) {
  const owner = await profile(t, "spelling-owner");
  const ids = ["a", "b", "c", "private"];
  const spelling = { locale: "tr-TR", packId: "tr-tr", words: ["Owner", "OutsideScope", "Café"] };
  await owner.storage.put("projects", {
    id: "p",
    name: "Spelling",
    sourceLang: "en",
    targetLang: "tr",
    documents: ids.map((id) => ({ id, name: id + ".json", type: "json", sourceVersionId: "v-" + id })),
    resourceLinks: [],
    docxStructures: {},
    localizationStructures: Object.fromEntries(ids.map((id) => [id, { format: "json", sourceJson: { title: id } }])),
    spelling: { ...spelling, personal: ["NeverSendMe"], ignores: ["SecretIgnore"], bytes: "NoPackBytes" }
  });
  for (const [index, documentId] of ids.entries()) {
    await owner.storage.put("segments", {
      id: "s-" + documentId,
      projectId: "p",
      documentId,
      source: documentId,
      target: documentId === "private" ? "OutsideScope" : "Merhaba",
      status: "confirmed",
      reviewState: "",
      revision: 0,
      index,
      structure: { format: "json", path: ["title"] },
      tags: [],
      comments: []
    });
  }
  const record = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ids.slice(0, 3),
    assignee: "Recipient"
  });
  const pack = owner.engine.decodeTranslationArchive(owner.engine.encodeTranslationArchive(record.wirePackage));
  assert.ok(pack.requiredCapabilities.includes(owner.engine.SPELLING_CAPABILITY));
  assert.equal(pack.files.length, 3);
  assert.deepEqual(pack.project.spelling, spelling);
  assert.doesNotMatch(JSON.stringify(record.package), /NeverSendMe|SecretIgnore|NoPackBytes/);
  assert.doesNotMatch(JSON.stringify(pack), /NeverSendMe|SecretIgnore|NoPackBytes/);
  const receiver = await profile(t, "spelling-recipient");
  const { project } = await receiver.service.openTranslation(pack);
  assert.deepEqual(project.spelling, spelling);
  assert.equal(project.targetLang, "tr");
  const saveWords = async (words) =>
    receiver.storage.put("projects", {
      ...(await receiver.storage.get("projects", project.id)),
      spelling: { words, personal: ["NeverSendMe"], ignores: ["SecretIgnore"] }
    });
  const send = async (...indices) => {
    const returned = await receiver.service.prepareReturn(
      project.id,
      indices.map((i) => project.documents[i].id)
    );
    return owner.engine.decodeTranslationArchive(owner.engine.encodeTranslationArchive(returned));
  };
  return { owner, receiver, project, pack, record, spelling, send, saveWords };
}

test("v2 dictionaries include every project word, freeze per-file deltas and merge only on acceptance", async (t) => {
  const { owner, pack, record, spelling, send, saveWords } = await spellingDispatch(t);
  const ownerProject = () => owner.storage.get("projects", "p");
  const original = await ownerProject();
  await owner.storage.put("projects", { ...original, spelling: { ...spelling, words: ["Owner", "Concurrent"] } });
  await saveWords(["Cafe\u0301", "Concurrent", " École ", "E\u0301cole", "école"]);
  const first = await send(0);
  assert.deepEqual(first.files[0].spellingAdditions, ["Concurrent", "École", "école"]);
  assert.doesNotMatch(JSON.stringify(first), /NeverSendMe|SecretIgnore|tr-tr/);
  await saveWords(["Owner", "École", "Later"]);
  const both = await send(0, 1);
  assert.deepEqual(both.files[0], first.files[0]);
  assert.deepEqual(both.files[1].spellingAdditions, ["École", "Later"]);
  await owner.service.stageReturn(first);
  await owner.service.stageReturn(both);
  const [a, b, c] = pack.files.map((file) => file.dispatchId);
  const accept = async (dispatchId) => {
    const preview = await owner.service.previewReturn(record.id, [dispatchId]);
    assert.ok(preview.ok);
    return (await owner.service.acceptReturn(preview.id)).receipt;
  };
  assert.deepEqual((await ownerProject()).spelling.words, ["Owner", "Concurrent"]);
  const firstReceipt = await accept(a);
  assert.deepEqual((await ownerProject()).spelling.words, ["Owner", "Concurrent", "École", "école"]);
  const secondReceipt = await accept(b);
  await owner.service.stageReturn(both);
  await saveWords(["Rejected"]);
  await owner.service.stageReturn(await send(2));
  await owner.service.rejectReturn(record.id, [c]);
  const merged = await ownerProject();
  assert.deepEqual(merged.spelling, { ...spelling, words: ["Owner", "Concurrent", "École", "école", "Later"] });
  await owner.storage.put("projects", {
    ...merged,
    spelling: { ...merged.spelling, words: [...merged.spelling.words, "Extra"] }
  });
  const backup = await owner.storage.exportProjectSnapshot("p");
  const restored = await profile(t, "restored-owner");
  const bad = structuredClone(backup);
  bad.assignmentRecords.find((row) => row.id === firstReceipt.id).spellingClaims.push("Owner");
  await assert.rejects(
    restored.storage.importProjectPackageRecords({ ...bad, ...bad.resources }),
    /spelling merge receipt/
  );
  await restored.storage.importProjectPackageRecords({ ...backup, ...backup.resources });
  await restored.service.undo(firstReceipt.id);
  assert.deepEqual((await restored.storage.get("projects", "p")).spelling.words, [
    "Owner",
    "Concurrent",
    "École",
    "Later",
    "Extra"
  ]);
  await restored.service.undo(secondReceipt.id);
  assert.deepEqual((await restored.storage.get("projects", "p")).spelling.words, ["Owner", "Concurrent", "Extra"]);
});

test("spelling capability, dispatch baseline, return digest and recipient backup resist tampering", async (t) => {
  const { owner, receiver, project, pack, send, saveWords } = await spellingDispatch(t);
  const { engine } = owner;
  assert.throws(
    () => engine.sealAssignment({ ...pack, requiredCapabilities: [engine.CONTRACT_CAPABILITY] }),
    /spelling capability/
  );
  for (const spelling of [{ personal: ["No"] }, { words: ["bad\nword"] }, { words: ["a".repeat(257)] }]) {
    assert.throws(() => engine.sealAssignment({ ...pack, project: { ...pack.project, spelling } }));
  }
  await saveWords(["Owner", "Returned"]);
  const returned = await send(0);
  const forged = structuredClone(returned);
  forged.files[0].spellingAdditions = ["Different"];
  await assert.rejects(owner.service.stageReturn(forged), /digest/i);
  forged.files[0].spellingAdditions = ["bad\tword"];
  assert.throws(() => engine.sealReturn(forged));
  // The fake private fields exercise outbound filtering. Only portable project
  // settings can be restored from a backup.
  await receiver.storage.put("projects", {
    ...(await receiver.storage.get("projects", project.id)),
    spelling: { ...pack.project.spelling, words: ["Owner", "Returned"] }
  });
  const backup = await receiver.storage.exportProjectSnapshot(project.id);
  const restored = await profile(t, "restored-recipient");
  const bad = structuredClone(backup);
  bad.assignmentRecords.find((row) => row.kind === "recipient").legacyPackage.project.spelling.words = ["Incorrect"];
  await assert.rejects(restored.storage.importProjectPackageRecords({ ...bad, ...bad.resources }), /spelling baseline/);
  await restored.storage.importProjectPackageRecords({ ...backup, ...backup.resources });
  const next = await restored.service.prepareReturn(project.id, [project.documents[1].id]);
  assert.deepEqual(next.files[0].spellingAdditions, ["Returned"]);
});

test("standalone project dictionaries are validated before restore without loading an exchange graph", async (t) => {
  const { storage, validateBackup } = await profile(t, "dictionary-only");
  const project = {
    id: "p",
    name: "Ordinary project",
    sourceLang: "tr",
    targetLang: "en",
    documents: [{ id: "d", name: "words.json", type: "json" }],
    spelling: { locale: "en-GB", packId: "en-gb", words: ["LoopCAT"] }
  };
  storage.setExchangeBackupValidator((input) => {
    assert.deepEqual(Object.keys(input.projects[0]).sort(), ["id", "spelling"]);
    assert.equal(input.segments.length, 0);
    return validateBackup(input);
  });
  for (const spelling of [{ words: {} }, { words: ["\t"] }, { locale: [] }, { personal: ["Private"] }]) {
    await assert.rejects(
      storage.importProjectPackageRecords({ project: { ...project, spelling } }),
      /project spelling/i
    );
    assert.equal(await storage.get("projects", project.id), undefined);
  }
  const stage = (spelling) =>
    storage.stageBackupRecords(async (accept) => {
      await accept({ store: "metadata", value: { app: "LoopCAT", schemaVersion: 1 } });
      await accept({ store: "projects", value: { ...project, spelling } });
    });
  await assert.rejects(stage({ words: [false] }), /project spelling/i);
  assert.equal((await stage(project.spelling)).validation.ok, true);
  await storage.importProjectPackageRecords({ project });
  assert.deepEqual((await storage.get("projects", project.id)).spelling, project.spelling);
});

test("shared package round trips preserve isolated multilingual terminology and backup relationships", async (t) => {
  const owner = await profile(t, "terminology-owner");
  await owner.storage.put("resources", {
    id: "main",
    name: "Main",
    type: "tm",
    sourceLang: "en",
    targetLang: "tr",
    languagePair: "en::tr"
  });
  await owner.storage.put("resources", {
    id: "tb",
    name: "Multilingual",
    type: "termbase",
    languages: ["en", "tr", "es"]
  });
  await owner.storage.put("projects", {
    id: "p",
    name: "Terminology owner",
    sourceLang: "en",
    targetLang: "tr",
    mainTmName: "Main",
    documents: [{ id: "d", name: "a.json", type: "json", sourceVersionId: "v1" }],
    resourceLinks: [
      { type: "tm", resourceId: "main", name: "Main", cachedName: "Main", role: "main", lookup: false },
      {
        type: "termbase",
        resourceId: "tb",
        name: "Multilingual",
        cachedName: "Multilingual",
        lookup: true,
        qa: false,
        contribute: true
      }
    ],
    docxStructures: {},
    localizationStructures: { d: { format: "json", sourceJson: { title: "Word" } } }
  });
  await owner.storage.put("segments", {
    id: "s",
    projectId: "p",
    documentId: "d",
    source: "Word",
    target: "",
    status: "empty",
    reviewState: "",
    revision: 0,
    index: 0,
    structure: { format: "json", path: ["title"] },
    tags: [],
    comments: []
  });
  const originalTerm = await owner.termbase.saveTerm({
    resourceId: "tb",
    termBaseName: "Multilingual",
    sourceLang: "en",
    targetLang: "tr",
    sourceTerm: "Word",
    targetTerm: "Sözcük"
  });
  await owner.storage.put("termDesignations", {
    id: "spanish",
    resourceId: "tb",
    conceptId: originalTerm.conceptId,
    language: "es",
    text: "Palabra",
    status: "preferred"
  });
  const dispatched = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["d"],
    assignee: "Translator"
  });
  const wire = dispatched.wirePackage;
  const originalDigest = wire.digest;
  const invalidGraph = structuredClone(wire);
  invalidGraph.resources.find((resource) => resource.id === "tb").native.concepts[0].resourceId = "outside-scope";
  await assert.rejects(owner.job("open", owner.engine.sealAssignment(invalidGraph)), /unavailable resource/);
  const recipient = await profile(t, "terminology-recipient");
  const { project } = await recipient.service.openTranslation(wire);
  assert.equal(wire.digest, originalDigest);
  assert.equal(recipient.engine.parseAssignment(wire).digest, originalDigest);
  const [binding] = await recipient.storage.getAllByIndex("assignmentRecords", "projectId", project.id);
  const mappedTb = binding.originMap.resources.tb;
  const [term] = await recipient.storage.getAllByIndex("terms", "resourceId", mappedTb);
  const [concept] = await recipient.storage.getAllByIndex("termConcepts", "resourceId", mappedTb);
  const designations = await recipient.storage.getAllByIndex("termDesignations", "resourceId", mappedTb);
  assert.equal(term.conceptId, concept.id);
  assert.notEqual(concept.id, originalTerm.conceptId);
  assert.deepEqual(designations.map((row) => row.language).sort(), ["en", "es", "tr"]);
  assert.ok(designations.every((row) => row.conceptId === concept.id && row.readOnly));
  assert.equal(term.sourceDesignationId, designations.find((row) => row.language === "en").id);
  assert.equal(term.targetDesignationId, designations.find((row) => row.language === "tr").id);
  assert.notEqual(term.sourceDesignationId, originalTerm.sourceDesignationId);
  const link = project.resourceLinks.find((row) => row.originResourceId === "tb");
  assert.equal(link.lookup, true);
  assert.equal(link.qa, false);
  assert.equal(link.allowTermProposals, true);
  assert.ok((await recipient.storage.get("resources", mappedTb)).readOnly);
  const backup = await recipient.storage.exportProjectSnapshot(project.id);
  const restored = await profile(t, "terminology-restored");
  await restored.storage.importProjectPackageRecords({ ...backup, ...backup.resources });
  assert.deepEqual(
    structuredClone(
      restored.storage.sanitizePortableValue(
        await restored.storage.getAllByIndex("termDesignations", "resourceId", mappedTb)
      )
    ),
    structuredClone(recipient.storage.sanitizePortableValue(designations))
  );
  const [row] = await restored.storage.getAllByIndex("segments", "projectId", project.id);
  await restored.tm.confirmSegmentWithMainTm(project, { ...row, target: "Sözcük", status: "confirmed", revision: 1 });
  const returned = await restored.service.prepareReturn(
    project.id,
    project.documents.map((file) => file.id)
  );
  await owner.service.stageReturn(returned);
  const preview = await owner.service.previewReturn(dispatched.id, [wire.files[0].dispatchId]);
  assert.equal(preview.ok, true);
  await owner.service.acceptReturn(preview.id);
  assert.equal((await owner.storage.get("segments", "s")).target, "Sözcük");
  assert.equal((await owner.storage.get("terms", originalTerm.id)).conceptId, originalTerm.conceptId);
  assert.equal((await owner.storage.getAllByIndex("termDesignations", "resourceId", "tb")).length, 3);
});
