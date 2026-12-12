const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

async function setup(t) {
  const { verifyDocumentOriginals } = await import("../../src/features/import-export/document-fidelity.js");
  const { verifyResourceOriginals } = await import("../../src/features/import-export/resource-originals.js");
  const { retainOriginalBytes } = await import("../../src/features/resources/resource-file-codec.js");
  const { writePackage, readPackage } = await import("../../src/features/import-export/archive-adapter.js");
  const runtime = vm.createContext({
    window: { CatHan: { verifyResourceOriginals, verifyDocumentOriginals } },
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
    vm.runInContext(readFileSync(resolve(__dirname, "../..", file), "utf8"), runtime);
  const { storage, validation } = runtime.window.CatHan;
  const db = await storage.openDatabase();
  t.after(() => db.close());
  const bytes = new TextEncoder().encode("Source,Target,Hidden\r\nHello,Merhaba," + "ç".repeat(155000));
  const original = {
    ...(await retainOriginalBytes(bytes)),
    id: "client-csv",
    fileName: "list.csv",
    format: "csv",
    mapping: { source: 0, target: 1, hasHeader: true },
    encoding: "utf-8",
    sourceLang: "en",
    targetLang: "tr",
    occurrences: ["e", "e", null, "removed"].map((entryId, index) => ({ index, entryId })),
    complete: true
  };
  const resource = {
    id: "tb",
    name: "Glossary",
    type: "termbase",
    languages: ["en", "tr"],
    sourceLang: "en",
    targetLang: "tr",
    originalFiles: [original, { ...original, id: "second-import", fileName: "again.csv" }]
  };
  await storage.put("resources", resource);
  await storage.put("terms", {
    id: "e",
    resourceId: "tb",
    conceptId: "concept",
    sourceDesignationId: "source-designation",
    targetDesignationId: "target-designation",
    termBaseName: resource.name,
    languagePair: "en::tr",
    sourceTerm: "Hello",
    targetTerm: "Merhaba",
    sourceLang: "en",
    targetLang: "tr"
  });
  await storage.put("termConcepts", { id: "concept", resourceId: "tb" });
  for (const [id, language, text] of [
    ["source-designation", "en", "Hello"],
    ["target-designation", "tr", "Merhaba"]
  ])
    await storage.put("termDesignations", { id, language, text, conceptId: "concept", resourceId: "tb" });
  await storage.put("projects", {
    id: "p",
    name: "Project",
    sourceLang: "en",
    targetLang: "tr",
    documents: [],
    resourceLinks: [{ id: "link", type: "termbase", name: "Glossary", resourceId: "tb" }]
  });
  return { storage, validation, original, resource, writePackage, readPackage };
}

test("an original document survives an offline copy and a faulty replacement leaves the last good workspace intact", async (t) => {
  const { storage, writePackage, readPackage } = await setup(t);
  const { retainDocumentOriginal, unchangedDocumentBytes } =
    await import("../../src/features/import-export/document-fidelity.js");
  const file = new File(["\uFEFFHello\r\n"], "sample.txt");
  const original = { structure: { sourceLines: ["Hello", ""], format: "txt" }, segments: [{ text: "Hello" }] };
  await retainDocumentOriginal(file, original);
  const project = await storage.get("projects", "p");
  project.documents = [{ id: "d", name: file.name, type: "txt" }];
  project.localizationStructures = { d: original.structure };
  await storage.put("projects", project);
  await storage.put("segments", {
    id: "s",
    projectId: "p",
    documentId: "d",
    documentIndex: 0,
    index: 0,
    source: "Hello",
    target: "  Merhaba\t",
    status: "draft"
  });
  const data = await storage.exportAllData();
  const archive = await writePackage(data);
  const restored = await readPackage(archive.data);
  const snapshot = await storage.commitRestore(await storage.prepareRestore(restored.value, { mode: "copy" }));
  const id = snapshot.projectIds[0],
    copy = await storage.get("projects", id);
  const [segment] = await storage.getAllByIndex("segments", "projectId", id);
  assert.equal(segment.target, "  Merhaba\t");
  const structure = copy.localizationStructures[segment.documentId];
  assert.equal(await unchangedDocumentBytes(structure, [segment], "txt"), null);
  assert.deepEqual(
    await unchangedDocumentBytes(structure, [{ ...segment, status: "empty", target: "" }], "txt"),
    new Uint8Array(await file.arrayBuffer())
  );
  data.projects[0].localizationStructures.d.originalFile.digest = "0".repeat(64);
  await assert.rejects(storage.prepareRestore(data, { mode: "replace" }), /integrity/);
  await assert.rejects(writePackage(data), /integrity/);
  assert.equal((await storage.get("segments", "s")).target, "  Merhaba\t");
});

test("backups retain original files once per hash, rekey duplicate references and isolate missing entries", async (t) => {
  const { storage, validation, original, writePackage, readPackage } = await setup(t);
  const data = await storage.exportAllData();
  assert.equal(data.schemaVersion, 12);
  assert.equal(validation.validateBackupFile(data).ok, true);
  const { data: archive, manifest } = await writePackage(data);
  assert.equal(manifest.binaryParts.length, 1);
  const restored = await readPackage(archive);
  assert.equal(restored.value.resources[0].originalFiles[0].bytesBase64, original.bytesBase64);
  const stage = await storage.stageBackupRecords((onRecord) => readPackage(archive, { onRecord }));
  for (const input of [stage, data]) {
    const saved = await storage.commitRestore(await storage.prepareRestore(input, { mode: "copy" }));
    const project = await storage.get("projects", saved.projectIds[0]);
    const resource = await storage.get("resources", project.resourceLinks[0].resourceId);
    const [term] = await storage.getAllByIndex("terms", "resourceId", resource.id);
    assert.notEqual(resource.id, "tb");
    assert.notEqual(term.id, "e");
    const source = await storage.get("termDesignations", term.sourceDesignationId);
    const target = await storage.get("termDesignations", term.targetDesignationId);
    assert.equal(source.resourceId, resource.id);
    assert.equal(target.resourceId, resource.id);
    assert.equal(source.conceptId, term.conceptId);
    assert.equal(target.conceptId, term.conceptId);
    assert.equal(resource.originalFiles.length, 2);
    for (const file of resource.originalFiles) {
      assert.equal(file.bytesBase64, original.bytesBase64);
      assert.deepEqual(
        Array.from(file.occurrences, (row) => row.entryId),
        [term.id, term.id, null, null]
      );
    }
  }
  assert.equal((await storage.get("resources", "tb")).originalFiles[0].occurrences[0].entryId, "e");
});

test("project packages preserve linked originals, fork conflicting resource copies and never include unrelated originals", async (t) => {
  const { storage, resource, writePackage, readPackage } = await setup(t);
  const { createProjectPackagePortabilityService } =
    await import("../../src/features/import-export/project-package-portability-service.js");
  await storage.put("resources", { ...resource, id: "other", name: "Private" });
  const snapshot = await storage.exportProjectSnapshot("p");
  assert.deepEqual(
    Array.from(snapshot.resources, (r) => r.id),
    ["tb"]
  );
  const pkg = {
    app: "LoopCAT",
    schemaVersion: storage.constants.PROJECT_PACKAGE_SCHEMA_VERSION,
    project: snapshot.project,
    segments: snapshot.segments,
    activityEvents: [],
    resources: {
      resources: snapshot.resources,
      terms: snapshot.terms,
      tmEntries: [],
      termConcepts: snapshot.termConcepts,
      termDesignations: snapshot.termDesignations
    }
  };
  assert.equal(pkg.schemaVersion, 11);
  const { value } = await readPackage((await writePackage(pkg)).data);
  let id = 0;
  const service = createProjectPackagePortabilityService({
    validation: { validate: () => ({ ok: true }) },
    storage,
    records: { sanitize: storage.sanitizePortableValue },
    ids: { make: (prefix) => prefix + ++id },
    projects: { getAll: () => [] },
    clock: { now: () => new Date().toISOString() }
  });
  const copy = await service.prepare(value, { importAsCopy: true });
  const [tb] = copy.resources.resources,
    [term] = copy.resources.terms;
  assert.notEqual(tb.id, "tb");
  assert.notEqual(term.id, "e");
  assert.equal(term.resourceId, tb.id);
  assert.notEqual(term.sourceDesignationId, "source-designation");
  assert.notEqual(term.targetDesignationId, "target-designation");
  assert.equal(
    copy.resources.termDesignations.find((row) => row.id === term.sourceDesignationId).conceptId,
    term.conceptId
  );
  assert.equal(copy.resources.termDesignations.find((row) => row.id === term.targetDesignationId).resourceId, tb.id);
  assert.equal(copy.project.resourceLinks[0].resourceId, tb.id);
  assert.equal(tb.originalFiles[0].occurrences[0].entryId, term.id);
  await storage.importProjectPackageRecords({ ...copy.resources, project: copy.project });
  const restored = await storage.get("resources", tb.id);
  assert.equal(restored.originalFiles[0].bytesBase64, resource.originalFiles[0].bytesBase64);
});

test("invalid resource bytes and broken occurrence maps fail before restore, preserving stored work", async (t) => {
  const { storage, validation, original, writePackage } = await setup(t);
  const data = await storage.exportAllData();
  const file = data.resources[0].originalFiles[0];
  file.sha256 = "f".repeat(64);
  await assert.rejects(storage.prepareRestore(data, { mode: "replace" }), /checksum/);
  await assert.rejects(writePackage(data), /checksum/);
  await assert.rejects(
    storage.stageBackupRecords(async (accept) => {
      await accept({ store: "metadata", value: { app: data.app, schemaVersion: data.schemaVersion } });
      await accept({ store: "resources", value: data.resources[0] });
    }),
    /checksum/
  );
  file.sha256 = original.sha256;
  file.occurrences[1].index = 0;
  assert.equal(validation.validateBackupFile(data).ok, false);
  await assert.rejects(storage.prepareRestore(data, { mode: "replace" }), /mapping/);
  assert.equal((await storage.get("resources", "tb")).originalFiles[0].sha256, original.sha256);
  assert.equal((await storage.get("terms", "e")).targetTerm, "Merhaba");
});

test("the new reader accepts pre-original backups and rejects newer unrecognized schemas before restore", async (t) => {
  const { storage, validation, writePackage, readPackage } = await setup(t);
  const backup = await storage.exportAllData();
  backup.schemaVersion = 10;
  delete backup.resources[0].originalFiles;
  assert.equal(validation.validateBackupFile(backup).ok, true);
  const archive = (await writePackage(backup)).data;
  const stage = await storage.stageBackupRecords((onRecord) => readPackage(archive, { onRecord }));
  const saved = await storage.commitRestore(await storage.prepareRestore(stage, { mode: "copy" }));
  const project = await storage.get("projects", saved.projectIds[0]);
  const resource = await storage.get("resources", project.resourceLinks[0].resourceId);
  assert.equal(resource.originalFiles, undefined);
  assert.equal((await storage.getAllByIndex("terms", "resourceId", resource.id))[0].targetTerm, "Merhaba");
  backup.schemaVersion = 13;
  assert.equal(validation.validateBackupFile(backup).ok, false);
  await assert.rejects(storage.prepareRestore(backup, { mode: "replace" }), /version|newer/i);
  assert.equal((await storage.get("resources", "tb")).originalFiles.length, 2);
});

test("archive staging waits for package-worker validation and propagates recovery failures", async (t) => {
  const { archiveJob } = await import("../../src/features/import-export/archive-worker-client.js");
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const graph = { projects: [{ id: "p" }], segments: [], records: [{ id: "r" }] };
  let valid = false;
  let checks = 0;
  globalThis.window = {
    dispatchEvent() {},
    CatHan: {
      createFileWorker(url) {
        return {
          terminate() {},
          postMessage(message) {
            if (url === "./archive-worker.js") {
              if (message.type === "job") this.onmessage({ data: { type: "verify-exchange", id: 1, record: graph } });
              else if (!message.error) this.onmessage({ data: { type: "complete", result: "verified" } });
            } else {
              assert.equal(url, "./package-exchange-worker.js");
              assert.equal(message.operation, "validate-backup");
              assert.deepEqual(message.input, graph);
              checks++;
              this.onmessage({
                data: valid ? { type: "complete", result: {} } : { type: "error", message: "Corrupt assignment" }
              });
            }
          }
        };
      }
    }
  };
  await assert.rejects(archiveJob("stage", {}), /Corrupt assignment/);
  valid = true;
  assert.equal(await archiveJob("stage", {}), "verified");
  assert.equal(checks, 2);
});
