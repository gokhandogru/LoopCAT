const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");
const root = path.resolve(__dirname, "../..");
async function profile(t, prefix, { registerValidator = true } = {}) {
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
    export: (file, segments, project) => job("export", { file, segments, project })
  };
  const service = createAssignmentService({
    storage,
    makeId,
    wire,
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
    engine: { id: engine.proEngine.id, mappingVersion: 2 },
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
