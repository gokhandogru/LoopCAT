const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");
const stores = [
  "projects",
  "segments",
  "resources",
  "tmEntries",
  "tmContributions",
  "terms",
  "termConcepts",
  "termDesignations",
  "activityEvents",
  "trashEntries",
  "documentVersions",
  "versionSegments",
  "fileLifecycleReceipts",
  "assignmentRecords"
];
function harness(indexedDB = new IDBFactory()) {
  const context = vm.createContext({
    window: {},
    indexedDB,
    IDBKeyRange,
    crypto: globalThis.crypto,
    structuredClone,
    setInterval,
    clearInterval,
    console,
    Blob,
    TextEncoder,
    CustomEvent: globalThis.CustomEvent
  });
  for (const file of ["storage.js", "validation.js"])
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", file), "utf8"), context);
  return context.window.CatHan;
}
function fixture() {
  const backup = {
    app: "LoopCAT",
    schemaVersion: 10,
    exportedAt: "2026-11-28T12:00:00.000Z",
    ...Object.fromEntries(stores.map((store) => [store, []]))
  };
  const assignment = {
    id: "assignment",
    projectId: "owner",
    revision: 1,
    targetLang: "tr",
    documentIds: ["original-document"]
  };
  backup.projects = [
    {
      id: "recipient",
      name: "Translator",
      sourceLang: "en",
      targetLang: "tr",
      resourceLinks: [],
      documents: [{ id: "local-document", name: "A.txt", type: "txt" }],
      assignmentContext: { role: "translator", assignmentId: "assignment" },
      localizationStructures: { "local-document": { sourceJson: { assignmentContext: "A source key" } } }
    }
  ];
  backup.segments = [
    {
      id: "local-segment",
      projectId: "recipient",
      documentId: "local-document",
      source: "Hello",
      target: "Merhaba",
      status: "draft",
      assignmentProvenance: { assignmentId: "older-assignment", requiresReview: true }
    }
  ];
  backup.resources = [
    {
      id: "snapshot",
      type: "tm",
      name: "Snapshot",
      sourceLang: "en",
      targetLang: "tr",
      assignmentId: "assignment",
      readOnly: true
    }
  ];
  backup.assignmentRecords = [
    {
      id: "recipient:recipient",
      kind: "recipient",
      projectId: "recipient",
      packageId: "translation-package",
      assignment,
      files: [{ documentId: "original-document", dispatchId: "dispatch" }],
      originMap: {
        documents: { "original-document": "local-document" },
        segments: { "original-segment": "local-segment" }
      }
    }
  ];
  return backup;
}

test("assignment schema upgrade preserves existing data and adds the indexed assignment store", async () => {
  const indexedDB = new IDBFactory();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open("cathan-local-cat", 10);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("projects", { keyPath: "id" }).put({ id: "legacy", name: "Legacy" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const { storage } = harness(indexedDB);
  const db = await storage.openDatabase();
  assert.equal(db.version, 11);
  assert.equal((await storage.get("projects", "legacy")).name, "Legacy");
  assert(db.transaction("assignmentRecords").objectStore("assignmentRecords").indexNames.contains("projectId"));
  db.close();
});

test("JSON replacement and project snapshots preserve assignment state; copy restore clears its authority", async () => {
  const { storage } = harness();
  const data = fixture();
  await storage.commitRestore(await storage.prepareRestore(data, { mode: "replace" }));
  const exported = await storage.exportAllData();
  assert.equal(exported.assignmentRecords.length, 1);
  assert.equal((await storage.exportProjectSnapshot("recipient")).assignmentRecords[0].id, "recipient:recipient");
  const copied = await storage.commitRestore(await storage.prepareRestore(exported, { mode: "copy" }));
  const copyProject = await storage.get("projects", copied.projectIds[0]);
  assert.equal(copyProject.assignmentContext, undefined);
  assert.equal((await storage.getAllByIndex("assignmentRecords", "projectId", copyProject.id)).length, 0);
  assert.equal(
    (await storage.getAllByIndex("segments", "projectId", copyProject.id))[0].assignmentProvenance,
    undefined
  );
  const resources = await storage.getAll("resources");
  assert.equal(resources.find((resource) => resource.id === "snapshot").readOnly, true);
  const copiedResource = resources.find((resource) => resource.id !== "snapshot");
  assert.equal(copiedResource.readOnly, undefined);
  assert.equal(copiedResource.assignmentId, undefined);
  assert.equal(copyProject.localizationStructures["local-document"].sourceJson.assignmentContext, "A source key");
  (await storage.openDatabase()).close();
});

test("staged archive copies drop assignments while replacement preserves their recipient binding", async () => {
  const { storage } = harness();
  const data = fixture();
  const stage = await storage.stageBackupRecords(async (accept) => {
    await accept({ store: "metadata", value: { app: data.app, schemaVersion: data.schemaVersion } });
    for (const store of stores) for (const value of data[store]) await accept({ store, value });
  });
  await storage.commitRestore(await storage.prepareRestore(stage, { mode: "copy" }));
  assert.equal((await storage.getAll("assignmentRecords")).length, 0);
  assert.equal((await storage.getAll("projects"))[0].assignmentContext, undefined);
  await storage.commitRestore(await storage.prepareRestore(stage, { mode: "replace" }));
  assert.equal((await storage.getAll("assignmentRecords")).length, 1);
  assert.equal((await storage.get("projects", "recipient")).assignmentContext.role, "translator");
  (await storage.openDatabase()).close();
});

test("project-copy preparation drops ownership and forks supplied resource snapshots", async () => {
  const { createProjectPackagePortabilityService } =
    await import("../../src/features/import-export/project-package-portability-service.js");
  const data = fixture();
  let n = 0;
  const service = createProjectPackagePortabilityService({
    validation: { validate: () => ({ ok: true }) },
    storage: { getAll: (store) => Promise.resolve(data[store] || []) },
    records: { sanitize: structuredClone },
    ids: { make: (prefix) => `${prefix}-${++n}` },
    projects: { getAll: () => [] },
    clock: { now: () => "2026-11-28T12:00:00.000Z" }
  });
  const result = await service.prepare(
    {
      project: data.projects[0],
      segments: data.segments,
      resources: { resources: data.resources, tmEntries: [], terms: [] },
      assignmentRecords: data.assignmentRecords
    },
    { importAsCopy: true }
  );
  assert.equal(result.assignmentRecords.length, 0);
  assert.equal(result.project.assignmentContext, undefined);
  assert.equal(result.segments[0].assignmentProvenance, undefined);
  assert.notEqual(result.resources.resources[0].id, "snapshot");
  assert.equal(result.resources.resources[0].readOnly, undefined);
  assert.equal(result.project.localizationStructures["local-document"].sourceJson.assignmentContext, "A source key");
});

test("assignment restore validation rejects malformed bindings and retains legacy backup compatibility", async () => {
  const { storage, validation } = harness();
  const data = fixture();
  assert.equal(validation.validateBackupFile(data).ok, true);
  assert.equal(validation.validateBackupFile({ ...data, assignmentRecords: {} }).ok, false);
  await assert.rejects(
    storage.prepareRestore({ ...data, assignmentRecords: [] }, { mode: "replace" }),
    /missing its assignment binding/
  );
  const orphan = structuredClone(data);
  orphan.assignmentRecords[0].projectId = "missing";
  assert.equal(validation.validateBackupFile(orphan).ok, false);
  await assert.rejects(storage.prepareRestore(orphan, { mode: "replace" }), /existing project/);
  const legacy = fixture();
  legacy.schemaVersion = 9;
  delete legacy.assignmentRecords;
  delete legacy.projects[0].assignmentContext;
  assert.equal(validation.validateBackupFile(legacy).ok, true);
  const plan = await storage.prepareRestore(legacy, { mode: "replace" });
  await storage.commitRestore(plan);
  assert.equal((await storage.getAll("assignmentRecords")).length, 0);
  (await storage.openDatabase()).close();
});

test("whole assignment Trash preserves bindings for restore and permanent deletion clears them", async () => {
  const { storage, validation } = harness();
  const data = fixture();
  await storage.commitRestore(await storage.prepareRestore(data, { mode: "replace" }));
  const entry = {
    id: "project-trash",
    entityType: "project",
    entityId: "recipient",
    projectId: "recipient",
    payload: {
      project: await storage.get("projects", "recipient"),
      segments: await storage.getAllByIndex("segments", "projectId", "recipient"),
      activityEvents: []
    }
  };
  await storage.moveProjectToTrash("recipient", entry);
  assert.equal(await storage.get("projects", "recipient"), undefined);
  assert.equal((await storage.getAll("assignmentRecords")).length, 0);
  const trash = await storage.get("trashEntries", "project-trash");
  assert.equal(trash.payload.assignmentRecords.length, 1);
  const backup = await storage.exportAllData();
  assert.equal(validation.validateBackupFile(backup).ok, true);
  await storage.prepareRestore(backup, { mode: "replace" });
  await storage.restoreTrashRecords({
    entryId: trash.id,
    project: trash.payload.project,
    segments: trash.payload.segments,
    activityEvents: []
  });
  assert.equal((await storage.getAll("assignmentRecords")).length, 1);
  assert.equal((await storage.get("projects", "recipient")).assignmentContext.role, "translator");
  await storage.deleteProjectRecords("recipient");
  assert.equal((await storage.getAll("assignmentRecords")).length, 0);
  assert.equal(await storage.get("projects", "recipient"), undefined);
  (await storage.openDatabase()).close();
});
