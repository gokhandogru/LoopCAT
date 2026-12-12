const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createHash } = require("node:crypto");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

const root = resolve(__dirname, "../..");
const fixture = resolve(root, "tests/fixtures/modernization/baseline-backup.json");
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function freshProfile(t) {
  const archiveAssets = await import("../../src/features/import-export/record-assets.js");
  const { verifyResourceOriginals } = await import("../../src/features/import-export/resource-originals.js");
  const { verifyDocumentOriginals } = await import("../../src/features/import-export/document-fidelity.js");
  const profile = vm.createContext({
    window: { CatHan: { archiveAssets, verifyResourceOriginals, verifyDocumentOriginals } },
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
  for (const file of ["storage.js", "validation.js"])
    vm.runInContext(readFileSync(resolve(root, file), "utf8"), profile);
  const { storage, validation } = profile.window.CatHan;
  const db = await storage.openDatabase();
  t.after(() => db.close());
  assert.equal((await storage.getAll("projects")).length, 0);
  return { storage, validation };
}

test("a rollback checkpoint recovers post-upgrade edits alongside old and new archives without changing either source", async (t) => {
  const { storage, validation } = await freshProfile(t);
  const { writePackage, readPackage } = await import("../../src/features/import-export/archive-adapter.js");
  const { retainOriginalBytes } = await import("../../src/features/resources/resource-file-codec.js");
  const previous = readFileSync(fixture);
  const before = checksum(previous);
  const old = JSON.parse(previous);
  const seed = old.segments[0];
  assert.equal(old.schemaVersion, 5);
  const restore = async (input, mode) => storage.commitRestore(await storage.prepareRestore(input, { mode }));
  const stage = (blob) => storage.stageBackupRecords((onRecord) => readPackage(blob, { onRecord }));
  const target = async (projectId) =>
    (await storage.getAllByIndex("segments", "projectId", projectId)).find((row) => row.source === seed.source).target;
  const update = async (text) => {
    const row = await storage.get("segments", seed.id);
    await storage.put("segments", { ...row, target: text, revision: (row.revision || 0) + 1 });
  };
  await restore(old, "replace");
  assert.equal(await target(seed.projectId), seed.target);
  const original = {
    ...(await retainOriginalBytes(new TextEncoder().encode("en,tr,fr\r\nHello,Merhaba,Bonjour\r\n"))),
    id: "csv-1",
    format: "csv",
    fileName: "terms.csv",
    occurrences: [],
    complete: true
  };
  await storage.put("resources", {
    id: "tb-new",
    type: "termbase",
    name: "New terms",
    languages: ["en", "tr", "fr"],
    originalFiles: [original]
  });
  const project = await storage.get("projects", seed.projectId);
  project.resourceLinks.push({
    id: "tb-link",
    type: "termbase",
    resourceId: "tb-new",
    name: "New terms",
    lookup: true
  });
  await storage.put("projects", project);
  await update("Portable project edit");
  const { createProjectExportBuildService } =
    await import("../../src/features/import-export/project-export-build-service.js");
  const { createProjectPackagePortabilityService } =
    await import("../../src/features/import-export/project-package-portability-service.js");
  const clock = { now: () => new Date().toISOString() };
  const exporter = createProjectExportBuildService({
    session: { getProject: () => project, getSegments: () => old.segments },
    autosave: { flush: storage.flushMutations },
    storage: {
      ...storage,
      getProjectSegments: (id) => storage.getAllByIndex("segments", "projectId", id),
      listTerms: () => Promise.resolve([])
    },
    resources: { getLinks: (p) => p.resourceLinks, getTmNames: () => [], getTermBaseNames: () => ["New terms"] },
    documents: { manifest: (p) => p.documents },
    ai: { normalizeProjectSettings: (value) => value || {} },
    portable: {
      createContext: storage.createPortableSanitizerContext,
      sanitize: storage.sanitizePortableValue,
      validateProjectPackage: validation.validateProjectPackage,
      hasOriginalLocalizationStructure: (x) => Boolean(x?.source)
    },
    backup: { validate: validation.validateBackupFile },
    validation: { summary: validation.reportSummary },
    workspace: { isConnected: () => false },
    constants: { appName: "LoopCAT", projectPackageSchemaVersion: storage.constants.PROJECT_PACKAGE_SCHEMA_VERSION },
    clock
  });
  const portable = await exporter.buildProjectPackage();
  assert.equal(portable.schemaVersion, 11);
  const packageFile = (await writePackage(portable)).data;
  const packageDigest = checksum(new Uint8Array(await packageFile.arrayBuffer()));
  await update("After upgrade");
  const later = await storage.exportAllData();
  assert.equal(later.schemaVersion, 12);
  const { data: archive } = await writePackage(later);
  const archiveDigest = checksum(new Uint8Array(await archive.arrayBuffer()));
  await update("Most recent local edit");

  // Neither damaged ZIP data nor an unrecognized schema may reach live stores.
  await assert.rejects(stage(archive.slice(0, Math.floor(archive.size / 2))));
  const future = { ...later, schemaVersion: later.schemaVersion + 1 };
  assert.equal(validation.validateBackupFile(future).ok, false);
  await assert.rejects(storage.prepareRestore(future, { mode: "replace" }), /newer|version/i);
  assert.equal(await target(seed.projectId), "Most recent local edit");

  // Replace only this isolated test profile. The real restore path should
  // create a rollback point for edits made after the last exported archive.
  const rolledBack = await restore(await stage((await writePackage(JSON.parse(previous))).data), "replace");
  assert(rolledBack.rollbackCheckpoint);
  assert.equal(await target(seed.projectId), seed.target);
  assert.equal(await storage.get("resources", "tb-new"), undefined);
  const archived = await restore(await stage(archive), "copy");
  const recovered = await restore(await storage.stageCheckpoint(rolledBack.rollbackCheckpoint), "copy");
  const archivedId = archived.projectIds[0],
    recoveredId = recovered.projectIds[0];
  assert.equal(new Set([seed.projectId, archivedId, recoveredId]).size, 3);
  assert.equal(await target(seed.projectId), seed.target);
  assert.equal(await target(archivedId), "After upgrade");
  assert.equal(await target(recoveredId), "Most recent local edit");
  const projectList = await storage.getAll("projects");
  const importer = createProjectPackagePortabilityService({
    validation: { validate: validation.validateProjectPackage },
    storage,
    records: { sanitize: storage.sanitizePortableValue },
    ids: { make: (prefix) => prefix + "-" + crypto.randomUUID() },
    projects: { getAll: () => projectList },
    clock
  });
  const isolated = await importer.prepare((await readPackage(packageFile)).value, { importAsCopy: true });
  await storage.importProjectPackageRecords({
    ...isolated.resources,
    project: isolated.project,
    segments: isolated.segments,
    activityEvents: isolated.activityEvents
  });
  assert.equal(await target(isolated.project.id), "Portable project edit");
  assert.equal((await storage.getAll("projects")).length, 4);
  const restoredResources = (await storage.getAll("resources")).filter((row) => row.originalFiles?.length);
  assert.equal(restoredResources.length, 3);
  for (const row of restoredResources) assert.equal(row.originalFiles[0].bytesBase64, original.bytesBase64);

  // Reconcile just the selected target, leaving both recovery copies available.
  await update(await target(recoveredId));
  assert.equal(await target(seed.projectId), "Most recent local edit");
  assert.equal(await target(archivedId), "After upgrade");
  assert.equal(checksum(readFileSync(fixture)), before);
  assert.equal(checksum(new Uint8Array(await archive.arrayBuffer())), archiveDigest);
  assert.equal(checksum(new Uint8Array(await packageFile.arrayBuffer())), packageDigest);
});
