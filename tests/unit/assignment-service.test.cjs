const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

const root = path.resolve(__dirname, "../..");

async function nativeExportFixture() {
  const { createAssignmentService } = await import("../../src/features/assignments/assignment-service.js");
  const retained = {
    file: { documentId: "origin-a", name: "captured.docx", segments: [{ id: "origin-s" }] },
    project: { id: "origin-p", targetLang: "tr" }
  };
  const capturedProject = { id: "p", localizationStructures: { a: { exchangeSource: retained } } };
  const liveProject = structuredClone(capturedProject);
  const currentRows = [
    { id: "s", documentId: "a", target: "Captured target", structure: { exchangeSegmentId: "origin-s" } },
    { id: "other-s", documentId: "b", target: "Other document" }
  ];
  let projectReads = 0;
  const service = createAssignmentService({
    storage: {
      async getAllByIndex(store) {
        assert.equal(store, "assignmentRecords", "captured rows should not be read again");
        // A metadata update lands while export is awaiting its assignment lookup.
        await Promise.resolve();
        liveProject.localizationStructures.a.exchangeSource = {
          file: { documentId: "replacement-a", name: "replacement.docx", segments: [] },
          project: { id: "replacement-p", targetLang: "fr" }
        };
        return [];
      },
      get(store, id) {
        assert.equal(store, "projects");
        assert.equal(id, "p");
        projectReads += 1;
        return Promise.resolve(liveProject);
      }
    },
    wire: { export: (file, segments, project) => ({ file, segments, project }) }
  });
  return { service, capturedProject, currentRows, projectReads: () => projectReads };
}

test("native export keeps retained source metadata with the captured target rows", async () => {
  const h = await nativeExportFixture();
  const before = structuredClone(h.capturedProject);
  const result = await h.service.exportNative("p", "a", h.currentRows, h.capturedProject);
  assert.deepEqual(result.file, before.localizationStructures.a.exchangeSource.file);
  assert.deepEqual(result.project, before.localizationStructures.a.exchangeSource.project);
  assert.deepEqual(result.segments, [{ ...h.currentRows[0], originId: "origin-s" }]);
  assert.equal(h.projectReads(), 0);
  assert.deepEqual(h.capturedProject, before);
});

test("native export does not pick up a source absent from the captured project", async () => {
  const h = await nativeExportFixture();
  delete h.capturedProject.localizationStructures.a.exchangeSource;
  assert.equal(await h.service.exportNative("p", "a", h.currentRows, h.capturedProject), null);
  assert.equal(h.projectReads(), 0);
});

test("native export without a project snapshot preserves the existing storage lookup", async () => {
  const h = await nativeExportFixture();
  const result = await h.service.exportNative("p", "a", h.currentRows);
  assert.equal(result.file.name, "replacement.docx");
  assert.equal(result.project.targetLang, "fr");
  assert.equal(result.segments[0].target, "Captured target");
  assert.equal(h.projectReads(), 1);
});

test("native export rejects a snapshot from another project", async () => {
  const h = await nativeExportFixture();
  await assert.rejects(
    h.service.exportNative("p", "a", h.currentRows, { ...h.capturedProject, id: "another-project" }),
    /snapshot.*project/i
  );
});

async function profile(t, name) {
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
    CustomEvent
  });
  for (const file of ["storage.js", "linguistic-core.js", "tm.js"])
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), runtime);
  const storage = runtime.window.CatHan.storage;
  const tm = runtime.window.CatHan.tm;
  const db = await storage.openDatabase();
  t.after(async () => {
    for (const project of await storage.getAll("projects")) await storage.releaseProject(project.id);
    db.close();
  });
  let serial = 0;
  const makeId = (prefix) => `${name}-${prefix}-${++serial}`;
  const { createAssignmentPackageService } =
    await import("../../src/features/assignments/assignment-package-service.js");
  const packages = createAssignmentPackageService({ sanitize: storage.sanitizePortableValue, makeId });
  const hooks = {};
  const adapter = {
    ...storage,
    getMany(store, keys) {
      hooks.readMany?.(store, keys);
      return storage.getMany(store, keys);
    },
    exportProjectSnapshot(projectId) {
      hooks.exportSnapshot?.(projectId);
      return storage.exportProjectSnapshot(projectId);
    },
    async commitMutation(...args) {
      if (hooks.beforeCommit) await hooks.beforeCommit(args[2]);
      return storage.commitMutation(...args);
    }
  };
  const { createAssignmentService } = await import("../../src/features/assignments/assignment-service.js");
  const service = createAssignmentService({
    storage: adapter,
    packages,
    makeId,
    prepareTm: (project, segments) => {
      const eligible = segments.filter((segment) => runtime.LoopCATLinguistics.eligibleForTmUpdate(segment));
      return tm.prepareSegmentsTmMutation(project, eligible, { recordReviewReceipt: false });
    }
  });
  return { storage, tm, runtime, service, hooks };
}

async function seed(h) {
  await h.storage.put("resources", {
    id: "main",
    name: "Main",
    type: "tm",
    sourceLang: "en",
    targetLang: "tr",
    languagePair: "en::tr"
  });
  await h.storage.put("resources", { id: "tb", name: "Terms", type: "termbase", languages: ["en", "tr"] });
  await h.storage.put("projects", {
    id: "p",
    name: "Owner project",
    sourceLang: "en",
    targetLang: "tr",
    mainTmName: "Main",
    termBaseName: "Terms",
    documents: ["a", "b"].map((id) => ({ id, name: `${id}.json`, type: "json", sourceVersionId: `version-${id}` })),
    docxStructures: {},
    localizationStructures: { a: { sourceJson: { title: "Hello" } }, b: { sourceJson: { title: "World" } } },
    resourceLinks: [
      { type: "tm", resourceId: "main", name: "Main", cachedName: "Main", role: "main", lookup: true },
      {
        type: "termbase",
        resourceId: "tb",
        name: "Terms",
        cachedName: "Terms",
        lookup: true,
        qa: true,
        contribute: true
      }
    ]
  });
  await h.storage.bulkPut(
    "segments",
    ["a", "b"].map((id, index) => ({
      id: `s-${id}`,
      projectId: "p",
      documentId: id,
      documentName: `${id}.json`,
      documentType: "json",
      index,
      source: id === "a" ? "Hello" : "World",
      target: "",
      status: "empty",
      tags: [],
      revision: 0,
      structure: { jsonPath: ["title"] },
      comments: []
    }))
  );
}

async function dispatch(owner, translator, options = {}) {
  const record = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Translator",
    ...options
  });
  await owner.service.markTranslationExported(record.id);
  const opened = await translator.service.openTranslation(record.package);
  return { record: await owner.storage.get("assignmentRecords", record.id), opened };
}

async function translate(h, projectId, documentIds = null) {
  const project = await h.storage.get("projects", projectId);
  const rows = await h.storage.getAllByIndex("segments", "projectId", projectId);
  for (const row of rows.filter((segment) => !documentIds || documentIds.includes(segment.documentId))) {
    await h.tm.confirmSegmentWithMainTm(project, {
      ...row,
      target: `${row.source} translated`,
      status: "confirmed",
      reviewState: "",
      revision: (row.revision || 0) + 1
    });
  }
}

async function returned(owner, translator, options = {}) {
  const sent = await dispatch(owner, translator, options);
  await translate(translator, sent.opened.project.id);
  const pkg = await translator.service.prepareReturn(
    sent.opened.project.id,
    sent.opened.project.documents.map((document) => document.id)
  );
  await owner.service.stageReturn(pkg);
  return { ...sent, pkg };
}

test("assignment preparation reads selected libraries and legacy rows without loading history", async (t) => {
  const owner = await profile(t, "scoped-owner");
  await seed(owner);
  await owner.storage.put("resources", {
    id: "inactive",
    name: "Inactive",
    type: "tm",
    sourceLang: "en",
    targetLang: "tr"
  });
  await owner.storage.put("resources", { id: "foreign", name: "Main", type: "tm", sourceLang: "en", targetLang: "tr" });
  const project = await owner.storage.get("projects", "p");
  project.resourceLinks[0].lookup = false;
  project.resourceLinks.push({
    type: "tm",
    resourceId: "inactive",
    name: "Inactive",
    role: "reference",
    lookup: false
  });
  await owner.storage.put("projects", project);
  await owner.storage.bulkPut(
    "tmEntries",
    [
      { id: "main-entry", resourceId: "main", tmName: "Main" },
      { id: "legacy-entry", tmName: "Main" },
      { id: "inactive-entry", resourceId: "inactive", tmName: "Inactive" },
      { id: "foreign-entry", resourceId: "foreign", tmName: "Main" }
    ].map((row) => ({
      ...row,
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      source: row.id,
      target: "Translation"
    }))
  );
  await owner.storage.put("termConcepts", { id: "concept", resourceId: "tb" });
  await owner.storage.bulkPut(
    "termDesignations",
    ["en", "tr", "es"].map((lang) => ({
      id: `designation-${lang}`,
      resourceId: "tb",
      conceptId: "concept",
      lang,
      term: lang
    }))
  );
  const db = await owner.storage.openDatabase();
  const transaction = db.transaction.bind(db);
  const readStores = [];
  t.mock.method(db, "transaction", (stores, mode) => {
    if (mode === "readonly") readStores.push(...(typeof stores === "string" ? [stores] : stores));
    return transaction(stores, mode);
  });
  const snapshot = await owner.storage.getAssignmentPackageSnapshot("p");
  assert.deepEqual(new Set(snapshot.tmEntries.map((row) => row.id)), new Set(["main-entry", "legacy-entry"]));
  assert.equal(snapshot.segments.length, 2);
  assert.equal(snapshot.termDesignations.length, 3);
  for (const name of ["assignmentRecords", "activityEvents", "versionSegments", "trashEntries"])
    assert.equal(readStores.includes(name), false, name);
  const explicitlySelected = await owner.storage.getAssignmentPackageSnapshot("p", ["inactive"]);
  assert.deepEqual(new Set(explicitlySelected.resources.map((row) => row.id)), new Set(["main", "inactive"]));
  assert.equal(explicitlySelected.termDesignations.length, 0);
  owner.hooks.exportSnapshot = () => assert.fail("Modern linked assignments must use the scoped getter");
  const prepared = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Translator",
    resourceIds: ["inactive"]
  });
  assert.deepEqual(
    new Set(prepared.package.resources.tmEntries.map((row) => row.id)),
    new Set(["main-entry", "legacy-entry", "inactive-entry"])
  );
  assert.equal(prepared.package.project.resourceLinks.find((link) => link.resourceId === "inactive").lookup, false);
});

test("name-only legacy assignment links retain their resource lookup compatibility", async (t) => {
  const owner = await profile(t, "legacy-owner");
  await seed(owner);
  const project = await owner.storage.get("projects", "p");
  project.resourceLinks = [{ type: "tm", name: "Main", role: "main", lookup: true }];
  await owner.storage.put("projects", project);
  await owner.storage.put("tmEntries", {
    id: "legacy-entry",
    tmName: "Main",
    sourceLang: "en",
    targetLang: "tr",
    languagePair: "en::tr",
    source: "Hello",
    target: "Merhaba"
  });
  const prepared = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Translator"
  });
  assert.deepEqual(
    prepared.package.resources.tmEntries.map((row) => row.id),
    ["legacy-entry"]
  );
  assert.equal(prepared.package.resources.tmEntries[0].resourceId, prepared.package.resources.resources[0].id);
});

test("merge previews read only project state, isolate caller changes, and can be discarded", async (t) => {
  const owner = await profile(t, "preview-owner");
  const translator = await profile(t, "preview-translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  owner.hooks.exportSnapshot = () => assert.fail("Preview must not load resources, history, or other assignments");
  const ids = [sent.record.files[0].dispatchId];
  const discarded = await owner.service.previewReturn(sent.record.id, ids);
  assert.equal(owner.service.discardPreview(discarded.id), true);
  assert.equal(owner.service.discardPreview(discarded.id), false);
  await assert.rejects(owner.service.acceptReturn(discarded.id), /structural issue/);
  const preview = await owner.service.previewReturn(sent.record.id, ids);
  assert.equal(preview.owner.package, undefined);
  assert.equal(preview.snapshot.project.localizationStructures, undefined);
  assert.deepEqual(
    preview.snapshot.segments.map((row) => row.documentId),
    ["a"]
  );
  preview.results[0].changes[0].target = "Caller mutation";
  preview.snapshot.segments[0].target = "Caller mutation";
  const reads = [];
  owner.hooks.readMany = (store, keys) => reads.push({ store, keys });
  const accepted = await owner.service.acceptReturn(preview.id);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "Hello translated");
  assert.deepEqual(
    reads.filter((read) => read.store === "segments"),
    [{ store: "segments", keys: ["s-a"] }]
  );
  await owner.service.undo(accepted.receipt.id);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "");
});

test("preview retention is bounded while independent preview IDs remain usable", async (t) => {
  const owner = await profile(t, "bounded-owner");
  const translator = await profile(t, "bounded-translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  const previews = [];
  for (let index = 0; index < 5; index++)
    previews.push(await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]));
  await assert.rejects(owner.service.acceptReturn(previews[0].id), /structural issue/);
  assert.equal(owner.service.discardPreview(previews[4].id), true);
  await owner.service.acceptReturn(previews[1].id);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "Hello translated");
});

test("two independent translator profiles return disjoint files; default review delays master TM", async (t) => {
  const owner = await profile(t, "owner"),
    first = await profile(t, "first"),
    second = await profile(t, "second");
  await seed(owner);
  const a = await returned(owner, first);
  const b = await returned(owner, second, { documentIds: ["b"] });
  for (const submission of [a, b]) {
    const preview = await owner.service.previewReturn(
      submission.record.id,
      submission.record.files.map((file) => file.dispatchId)
    );
    assert.equal(preview.ok, true, JSON.stringify(preview.results));
    await owner.service.acceptReturn(preview.id);
  }
  assert.equal((await owner.storage.getAll("tmEntries")).length, 0);
  for (const id of ["s-a", "s-b"]) {
    const row = await owner.storage.get("segments", id);
    assert.equal(row.status, "confirmed");
    assert.equal(row.reviewState, "needs-review");
    assert.equal(row.assignmentProvenance.reviewPolicy, "needs-review");
  }
  const row = await owner.storage.get("segments", "s-a");
  await assert.rejects(owner.tm.confirmSegmentWithMainTm(await owner.storage.get("projects", "p"), row), /review/);
  assert.equal((await first.storage.getAll("tmEntries")).length, 1);
  assert.equal((await second.storage.getAll("tmEntries")).length, 1);
});

test("trusted acceptance atomically contributes and duplicate envelopes cannot resurrect decisions", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator, { reviewPolicy: "trusted" });
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  assert.equal(preview.ok, true, JSON.stringify(preview.results));
  const accepted = await owner.service.acceptReturn(preview.id);
  assert.equal((await owner.storage.getAll("tmEntries")).length, 1);
  assert.equal((await owner.storage.getAll("tmContributions")).length, 1);
  const duplicate = structuredClone(sent.pkg);
  duplicate.id = "different-envelope";
  const after = await owner.service.stageReturn(duplicate);
  assert.equal(after.files[0].status, "accepted");
  assert.equal(after.files[0].receiptId, accepted.receipt.id);
  await assert.rejects(owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]), /pending/);
  duplicate.files[0].segments[0].target = "Changed submission";
  await assert.rejects(owner.service.stageReturn(duplicate), /immutable/);
});

test("owner concurrent edits conflict; resolved previews cannot overwrite subsequent edits", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  await owner.storage.put("segments", {
    ...(await owner.storage.get("segments", "s-a")),
    target: "Owner edit",
    status: "draft"
  });
  const ids = [sent.record.files[0].dispatchId];
  const conflict = await owner.service.previewReturn(sent.record.id, ids);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.results[0].conflicts[0].segmentId, "s-a");
  const resolved = await owner.service.previewReturn(sent.record.id, ids, { "s-a": "returned" });
  assert.equal(resolved.ok, true);
  await owner.storage.put("segments", { ...(await owner.storage.get("segments", "s-a")), target: "Later owner edit" });
  await assert.rejects(owner.service.acceptReturn(resolved.id), /changed after review/);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "Later owner edit");
});

test("source replacement blocks merge while filename changes remain eligible", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  const project = await owner.storage.get("projects", "p");
  project.documents[0].name = "renamed.json";
  await owner.storage.put("projects", project);
  assert.equal((await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId])).ok, true);
  const next = await owner.storage.get("projects", "p");
  next.documents[0].sourceVersionId = "new-source";
  await owner.storage.put("projects", next);
  const blocked = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  assert.equal(blocked.ok, false);
  assert.match(blocked.results[0].blocked.join(" "), /source/i);
});

test("a changed project language pair blocks old-language return even under default review", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  const project = await owner.storage.get("projects", "p");
  await owner.storage.put("projects", { ...project, targetLang: "de" });
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  assert.equal(preview.ok, false);
  assert.match(preview.results[0].blocked.join(" "), /language pair/);
  assert.deepEqual(preview.results[0].unchangedIds, []);
  await assert.rejects(owner.service.acceptReturn(preview.id), /structural issue/);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "");
});

test("complete files return in batches; reissue supersedes only selected files", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator, { documentIds: ["a", "b"] });
  await assert.rejects(
    owner.service.prepareAssignment({ projectId: "p", documentIds: ["a"], assignee: "Other" }),
    /active assignment/
  );
  const a = sent.opened.project.documents[0].id,
    b = sent.opened.project.documents[1].id;
  await translate(translator, sent.opened.project.id, [a]);
  const first = await translator.service.prepareReturn(sent.opened.project.id, [a]);
  await owner.service.stageReturn(first);
  await owner.service.rejectReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  await owner.service.stageReturn({ ...first, id: "resend-rejected" });
  assert.equal((await owner.storage.get("assignmentRecords", sent.record.id)).files[0].status, "rejected");
  const reissued = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Correction"
  });
  assert.equal(reissued.assignment.revision, 2);
  await translate(translator, sent.opened.project.id, [b]);
  const second = await translator.service.prepareReturn(sent.opened.project.id, [b]);
  await owner.service.stageReturn(second);
  assert.equal((await owner.service.previewReturn(sent.record.id, [sent.record.files[1].dispatchId])).ok, true);
  const immutableRow = (await translator.storage.getAllByIndex("segments", "projectId", sent.opened.project.id)).find(
    (row) => row.documentId === a
  );
  await assert.rejects(
    translator.storage.put("segments", { ...immutableRow, target: "Correction without reissue" }),
    /already returned/
  );
});

test("late superseded returns are retained but cannot be applied", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator);
  await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Replacement",
    supersede: true
  });
  await translate(translator, sent.opened.project.id);
  const pkg = await translator.service.prepareReturn(
    sent.opened.project.id,
    sent.opened.project.documents.map((document) => document.id)
  );
  const staged = await owner.service.stageReturn(pkg);
  assert.equal(staged.files[0].status, "superseded");
  assert.ok(staged.files[0].returnedFile);
  await assert.rejects(owner.service.previewReturn(staged.id, [staged.files[0].dispatchId]), /pending/);
});

test("canceling an unexported assignment releases reservations and prevents its export", async (t) => {
  const owner = await profile(t, "owner");
  await seed(owner);
  const prepared = await owner.service.prepareAssignment({ projectId: "p", documentIds: ["a"], assignee: "Canceled" });
  await owner.service.cancelPrepared(prepared.id);
  assert.equal((await owner.storage.get("assignmentRecords", prepared.id)).files[0].status, "canceled");
  await assert.rejects(owner.service.markTranslationExported(prepared.id), /canceled/);
  const next = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Actual translator"
  });
  await owner.service.markTranslationExported(next.id);
  await assert.rejects(owner.service.cancelPrepared(next.id), /unexported/);
});

test("canceling a prepared reassignment restores the prior dispatch and its retained late return", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const original = await dispatch(owner, translator, { documentIds: ["a", "b"] });
  const replacement = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Replacement",
    supersede: true
  });
  await translate(translator, original.opened.project.id);
  const pkg = await translator.service.prepareReturn(original.opened.project.id, [
    original.opened.project.documents[0].id
  ]);
  await owner.service.stageReturn(pkg);
  await owner.service.cancelPrepared(replacement.id);
  const restored = await owner.storage.get("assignmentRecords", original.record.id);
  assert.equal(restored.files[0].status, "pending");
  assert.equal(restored.files[1].status, "sent");
  assert.ok(restored.files[0].returnedFile);
  assert.equal((await owner.service.previewReturn(restored.id, [restored.files[0].dispatchId])).ok, true);
});

test("simultaneous package opens cannot create duplicate translator workspaces", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const prepared = await owner.service.prepareAssignment({
    projectId: "p",
    documentIds: ["a"],
    assignee: "Translator"
  });
  const results = await Promise.allSettled([
    translator.service.openTranslation(prepared.package),
    translator.service.openTranslation(prepared.package)
  ]);
  assert.ok(results.some((result) => result.status === "fulfilled"));
  assert.equal((await translator.storage.getAll("projects")).length, 1);
  const reopened = await translator.service.openTranslation(prepared.package);
  assert.equal(reopened.reused, true);
});

test("transaction failure leaves segments, master TM and merge receipt unchanged", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator, { reviewPolicy: "trusted" });
  const project = sent.opened.project;
  assert.deepEqual(project.spelling.words, []);
  await translator.storage.put("projects", { ...project, spelling: { words: ["Added"] } });
  await translate(translator, project.id);
  const pkg = await translator.service.prepareReturn(project.id, [project.documents[0].id]);
  assert.deepEqual(pkg.files[0].spellingAdditions, ["Added"]);
  await owner.service.stageReturn(pkg);
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  owner.hooks.beforeCommit = async (mutation) => {
    if (mutation.changes.some((change) => change.value?.kind === "merge-receipt"))
      mutation.changes.push({
        store: "resources",
        value: await owner.storage.get("resources", "main"),
        insertOnly: true
      });
  };
  await assert.rejects(owner.service.acceptReturn(preview.id), /conflict/);
  assert.equal((await owner.storage.get("projects", "p")).spelling, undefined);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "");
  assert.equal((await owner.storage.getAll("tmEntries")).length, 0);
  assert.equal((await owner.storage.getAll("tmContributions")).length, 0);
  assert.equal((await owner.service.list("p")).filter((record) => record.kind === "merge-receipt").length, 0);
});

test("new term proposals stay separate from translation acceptance and require compatible approval", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator);
  await translator.service.addTermProposal(sent.opened.project.id, {
    documentId: "a",
    resourceId: "tb",
    sourceTerm: "Hello",
    targetTerm: "Merhaba",
    note: "New suggestion"
  });
  await translate(translator, sent.opened.project.id);
  const pkg = await translator.service.prepareReturn(
    sent.opened.project.id,
    sent.opened.project.documents.map((document) => document.id)
  );
  await owner.service.stageReturn(pkg);
  const proposal = (await owner.service.list("p")).find((record) => record.kind === "term-proposal");
  assert.equal((await owner.storage.getAll("terms")).length, 0);
  await owner.storage.put("resources", { id: "wrong-tb", type: "termbase", name: "Wrong", languages: ["fr", "de"] });
  await assert.rejects(owner.service.decideTerm(proposal.id, "approve", "wrong-tb"), /languages/);
  await owner.service.decideTerm(proposal.id, "approve");
  assert.equal((await owner.storage.getAll("terms")).length, 1);
  assert.equal((await owner.storage.get("assignmentRecords", sent.record.id)).files[0].status, "pending");
});

test("guarded undo restores accepted targets and TM, but preserves later work", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator, { reviewPolicy: "trusted" });
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  const accepted = await owner.service.acceptReturn(preview.id);
  await owner.service.undo(accepted.receipt.id);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "");
  assert.equal((await owner.storage.getAll("tmEntries")).length, 0);
  await assert.rejects(owner.service.undo(accepted.receipt.id), /cannot be undone/);
  const another = await returned(owner, translator, { documentIds: ["b"], reviewPolicy: "trusted" });
  const otherPreview = await owner.service.previewReturn(another.record.id, [another.record.files[0].dispatchId]);
  const otherAccepted = await owner.service.acceptReturn(otherPreview.id);
  await owner.storage.put("segments", { ...(await owner.storage.get("segments", "s-b")), target: "Later correction" });
  await assert.rejects(owner.service.undo(otherAccepted.receipt.id), /Later work/);
  assert.equal((await owner.storage.get("segments", "s-b")).target, "Later correction");
});

test("undo retains TM entry and lookup index when another project contributes the same translation", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator, { reviewPolicy: "trusted" });
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  const accepted = await owner.service.acceptReturn(preview.id);
  const project = await owner.storage.put("projects", {
    id: "other-project",
    sourceLang: "en",
    targetLang: "tr",
    resourceLinks: [{ type: "tm", role: "main", resourceId: "main", name: "Main", cachedName: "Main" }]
  });
  const segment = await owner.storage.put("segments", {
    id: "other-segment",
    projectId: project.id,
    documentId: "other-file",
    source: "Hello",
    target: "Hello translated",
    status: "confirmed"
  });
  await owner.tm.confirmSegmentWithMainTm(project, segment);
  const entry = (await owner.storage.getAll("tmEntries"))[0];
  const indexes = await owner.storage.getAllByIndex("tmTokenIndex", "tmEntryId", entry.id);
  assert.ok(indexes.length);
  await owner.service.undo(accepted.receipt.id);
  assert.ok(await owner.storage.get("tmEntries", entry.id));
  assert.equal((await owner.storage.getAllByIndex("tmTokenIndex", "tmEntryId", entry.id)).length, indexes.length);
  assert.equal((await owner.storage.getAll("tmContributions")).length, 1);
  assert.equal((await owner.storage.get("segments", "s-a")).target, "");
});

test("reviewing the owner's correction contributes that current target instead of the returned snapshot", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await returned(owner, translator);
  const preview = await owner.service.previewReturn(sent.record.id, [sent.record.files[0].dispatchId]);
  await owner.service.acceptReturn(preview.id);
  const segment = await owner.storage.get("segments", "s-a");
  segment.target = "Owner's corrected translation";
  segment.revision += 1;
  const { createSegmentConfirmationStateService } =
    await import("../../src/features/editor/segment-confirmation-state-service.js");
  const confirmation = createSegmentConfirmationStateService({
    targetState: {
      recordHistory() {},
      touch(row) {
        row.revision += 1;
      }
    },
    now: () => "2026-11-28T15:00:00.000Z"
  });
  confirmation.confirm(segment);
  await owner.tm.confirmSegmentWithMainTm(await owner.storage.get("projects", "p"), segment);
  const entries = await owner.storage.getAll("tmEntries");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].target, "Owner's corrected translation");
  assert.equal(
    (await owner.storage.get("segments", "s-a")).assignmentProvenance.ownerReviewedTarget,
    entries[0].target
  );
});

test("assignment baselines and deduplication receipts survive sanitized backup export", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const project = await owner.storage.get("projects", "p");
  project.localizationStructures.a.sourceJson.password = "Password";
  project.localizationStructures.a.sourceJson.fileHandle = "Handle";
  await owner.storage.put("projects", project);
  const sent = await returned(owner, translator);
  const backup = await owner.storage.exportAllData();
  const saved = backup.assignmentRecords.find((record) => record.id === sent.record.id);
  const { validateTranslationPackage, validateReturnPackage, sha256 } =
    await import("../../src/features/assignments/assignment-contract.js");
  const validation = await validateTranslationPackage(saved.package);
  assert.equal(
    validation.ok,
    true,
    JSON.stringify({
      validation,
      saved: saved.package.project.localizationStructures,
      original: sent.record.package.project.localizationStructures
    })
  );
  assert.equal(validateReturnPackage(sent.pkg, saved.package).ok, true);
  assert.equal(await sha256(saved.files[0].returnedFile), saved.files[0].digest);
  assert.equal(saved.package.project.localizationStructures.a.sourceJson.password, "Password");
  assert.equal(saved.package.project.localizationStructures.a.sourceJson.fileHandle, "Handle");
});

test("undoing a term approval preserves the term when another proposal approval uses it", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator);
  for (const note of ["First note", "Different note for explicit owner review"])
    await translator.service.addTermProposal(sent.opened.project.id, {
      documentId: "a",
      resourceId: "tb",
      sourceTerm: "Hello",
      targetTerm: "Merhaba",
      note
    });
  await translate(translator, sent.opened.project.id);
  const pkg = await translator.service.prepareReturn(
    sent.opened.project.id,
    sent.opened.project.documents.map((document) => document.id)
  );
  await owner.service.stageReturn(pkg);
  const proposals = (await owner.service.list("p")).filter((record) => record.kind === "term-proposal");
  await owner.service.decideTerm(proposals[0].id, "approve");
  await owner.service.decideTerm(proposals[1].id, "approve");
  const first = await owner.storage.get("assignmentRecords", proposals[0].id);
  await owner.service.undo(first.receiptId);
  const terms = await owner.storage.getAll("terms");
  assert.equal(terms.length, 1);
  assert.equal(terms[0].note, proposals[0].proposal.note);
  assert.equal(
    (await owner.storage.get("assignmentRecords", proposals[1].id)).proposal.note,
    proposals[1].proposal.note
  );
});

test("a simultaneous second approval prevents stale undo from deleting a newly shared term", async (t) => {
  const owner = await profile(t, "owner"),
    translator = await profile(t, "translator");
  await seed(owner);
  const sent = await dispatch(owner, translator);
  for (const note of ["First", "Second"])
    await translator.service.addTermProposal(sent.opened.project.id, {
      documentId: "a",
      resourceId: "tb",
      sourceTerm: "Hello",
      targetTerm: "Merhaba",
      note
    });
  await translate(translator, sent.opened.project.id);
  await owner.service.stageReturn(
    await translator.service.prepareReturn(
      sent.opened.project.id,
      sent.opened.project.documents.map((document) => document.id)
    )
  );
  const proposals = (await owner.service.list("p")).filter((record) => record.kind === "term-proposal");
  await owner.service.decideTerm(proposals[0].id, "approve");
  const approved = await owner.storage.get("assignmentRecords", proposals[0].id);
  owner.hooks.beforeCommit = async (mutation) => {
    if (mutation.changes.some((change) => change.value?.undoneAt)) {
      owner.hooks.beforeCommit = null;
      await owner.service.decideTerm(proposals[1].id, "approve");
    }
  };
  await assert.rejects(owner.service.undo(approved.receiptId), /changed after review/);
  assert.equal((await owner.storage.getAll("terms")).length, 1);
  assert.equal((await owner.storage.get("assignmentRecords", proposals[1].id)).status, "approved");
});
