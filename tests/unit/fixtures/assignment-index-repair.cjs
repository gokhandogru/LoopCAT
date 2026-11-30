const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

const root = path.resolve(__dirname, "../../..");
const cacheRows = Number(process.env.LOOPCAT_INDEX_REPAIR_ROWS) || 20000;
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

async function main() {
  for (const file of ["storage.js", "linguistic-core.js", "tm.js", "termbase.js"])
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), runtime, { filename: file });
  const { storage, tm, termbase } = runtime.window.CatHan;
  const db = await storage.openDatabase();
  try {
    await storage.put("tmEntries", {
      id: "existing-memory",
      tmName: "Existing TM",
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      source: "Existing memory sentence",
      target: "Mevcut bellek cümlesi"
    });
    await storage.put("terms", {
      id: "existing-term",
      termBaseName: "Existing TB",
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      sourceTerm: "memory",
      targetTerm: "bellek"
    });
    const originals = {
      tmEntries: await storage.getAll("tmEntries"),
      terms: await storage.getAll("terms")
    };
    const staleRows = Array.from({ length: cacheRows }, (_, index) => ({
      id: `stale-${String(index).padStart(6, "0")}`
    }));
    // Cover large mutations during both cache writes and rebuild deletion.
    await storage.commitMutation(null, null, {
      changes: staleRows.map((value) => ({ store: "tmTokenIndex", value }))
    });
    await storage.bulkPut("termTokenIndex", staleRows);

    const rebuildIndexes = async () => {
      await tm.rebuildAllTmIndexes();
      await termbase.rebuildAllTermIndexes();
    };
    const { createAssignmentPackageService } =
      await import("../../../src/features/assignments/assignment-package-service.js");
    const { createAssignmentService } = await import("../../../src/features/assignments/assignment-service.js");
    let serial = 0;
    const makeId = (kind) => `${kind}-${++serial}`;
    const packages = createAssignmentPackageService({ sanitize: storage.sanitizePortableValue, makeId });
    const project = {
      id: "owner-project",
      name: "Imported assignment",
      sourceLang: "en",
      targetLang: "tr",
      documents: [{ id: "assigned-file", name: "assigned.txt", type: "txt" }],
      resourceLinks: []
    };
    const segments = Array.from({ length: 316 }, (_, index) => ({
      id: `segment-${index}`,
      projectId: project.id,
      documentId: "assigned-file",
      source: `Source sentence ${index}`,
      target: "",
      status: "empty",
      index
    }));
    const pkg = await packages.buildTranslationPackage({
      snapshot: { project, segments },
      assignment: { id: "assignment", projectId: project.id, documentIds: ["assigned-file"] }
    });
    const service = createAssignmentService({ storage, packages, makeId, rebuildIndexes });
    const result = await service.openTranslation(pkg);
    assert.equal(result.warning, null, result.warning);
    assert.equal((await storage.getAllByIndex("segments", "projectId", result.project.id)).length, 316);
    for (const [indexStore, entityStore, entityKey, expected] of [
      ["tmTokenIndex", "tmEntries", "tmEntryId", "existing-memory"],
      ["termTokenIndex", "terms", "termId", "existing-term"]
    ]) {
      const rows = await storage.getAll(indexStore);
      assert.ok(rows.length > 0);
      assert.ok(rows.every((row) => row[entityKey] === expected));
      assert.deepEqual(await storage.getAll(entityStore), originals[entityStore]);
    }
    assert.equal((await storage.get("appMeta", "tm-token-index:en::tr")).dirty, false);
    assert.equal((await storage.get("appMeta", "term-token-index:en::tr")).dirty, false);
    assert.equal(await service.repairIndexes(), null);
    assert.equal((await service.openTranslation(pkg)).reused, true);
    assert.equal((await storage.getAll("projects")).length, 1);
    console.log(
      JSON.stringify({
        completedAt: new Date().toISOString(),
        cacheRowsPerIndex: cacheRows,
        importedSegments: 316,
        warning: result.warning
      })
    );
  } finally {
    for (const project of await storage.getAll("projects")) await storage.releaseProject(project.id);
    db.close();
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
