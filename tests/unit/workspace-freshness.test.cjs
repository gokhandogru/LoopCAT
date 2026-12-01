const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

function storageHarness(indexedDB = new IDBFactory()) {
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
  vm.runInContext(readFileSync(path.join(__dirname, "../../storage.js"), "utf8"), context);
  return context.window.CatHan.storage;
}
const reference = (projectId, folder = "folder-a", digest = "verified-digest") => ({
  id: projectId,
  workspaceId: folder,
  packagePath: `${projectId}.zip`,
  digest,
  verified: true
});
async function seed(storage, id = "a") {
  const project = await storage.put("projects", {
    id,
    name: id,
    sourceLang: "en",
    targetLang: "tr",
    documents: [{ id: `${id}-doc` }],
    resourceLinks: []
  });
  const segment = await storage.put("segments", {
    id: `${id}-s`,
    projectId: id,
    documentId: `${id}-doc`,
    target: "old",
    revision: 1
  });
  return { project, segment };
}
async function close(storage, ids = ["a", "b"]) {
  for (const id of ids) await storage.releaseProject(id);
  (await storage.openDatabase()).close();
}

test("workspace freshness survives independent windows, lost UI markers and restart", async () => {
  const database = new IDBFactory();
  const a = storageHarness(database),
    b = storageHarness(database);
  const first = await seed(a, "a");
  await seed(b, "b");
  for (const [storage, id] of [
    [a, "a"],
    [b, "b"]
  ])
    assert.equal(
      await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot(id), reference(id)),
      true
    );
  await a.put("segments", { ...first.segment, target: "new local work", revision: 2 });
  assert.equal(await b.acknowledgeProjectPackage(await b.getProjectPackageSnapshot("b"), reference("b")), true);
  const restarted = storageHarness(database);
  assert.equal((await restarted.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  assert.equal((await restarted.checkProjectPackageFreshness("b", reference("b"))).allowed, true);
  assert.deepEqual(Array.from(await restarted.listProjectPackageDirtyProjects([reference("a"), reference("b")])), [
    "a"
  ]);
  await close(a);
  await close(b);
  await close(restarted);
});

test("acknowledgements bind exact verified folder/package and refuse exports overtaken by edits", async () => {
  const storage = storageHarness();
  const { segment } = await seed(storage);
  const snapshot = await storage.getProjectPackageSnapshot("a");
  assert.equal(await storage.acknowledgeProjectPackage(snapshot, { ...reference("a"), verified: false }), false);
  assert.equal(await storage.acknowledgeProjectPackage(snapshot, reference("a")), true);
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a", "folder-b"))).allowed, false);
  assert.equal(
    (await storage.checkProjectPackageFreshness("a", reference("a", "folder-a", "older-digest"))).allowed,
    false
  );
  await storage.put("segments", { ...segment, revision: 2, target: "during export" });
  assert.equal(await storage.acknowledgeProjectPackage(snapshot, reference("a")), false);
  await close(storage);
});

test("linked resource edits and link changes invalidate freshness, save activity does not", async () => {
  const storage = storageHarness();
  const { project } = await seed(storage);
  await storage.put("resources", { id: "tm", type: "tm", name: "TM" });
  await storage.put("projects", { ...project, resourceLinks: [{ type: "tm", resourceId: "tm", name: "TM" }] });
  const snapshot = await storage.getProjectPackageSnapshot("a");
  await storage.acknowledgeProjectPackage(snapshot, reference("a"));
  await storage.put("activityEvents", { id: "save", projectId: "a", type: "workspace-save", summary: "Saved" });
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, true);
  await storage.put("tmEntries", { id: "tm-row", resourceId: "tm", source: "Hello", target: "Merhaba" });
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), reference("a"));
  await storage.put("projects", { ...(await storage.get("projects", "a")), resourceLinks: [] });
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await close(storage);
});

test("sync guard is rechecked atomically and preserves edits made after preview", async () => {
  const storage = storageHarness();
  const { project, segment } = await seed(storage);
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), reference("a"));
  const guard = await storage.checkProjectPackageFreshness("a", reference("a"));
  await storage.put("segments", { ...segment, target: "newer", revision: 2 });
  await assert.rejects(
    storage.importProjectPackageRecords({
      project,
      segments: [segment],
      replaceProjectId: "a",
      workspaceImportGuard: guard
    }),
    /Local work changed/
  );
  assert.equal((await storage.get("segments", "a-s")).target, "newer");
  await close(storage);
});

test("verified same-folder descendants sync unchanged local work and become the new baseline", async () => {
  const storage = storageHarness();
  const { project, segment } = await seed(storage);
  const baseline = reference("a");
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), baseline);
  const remote = {
    ...reference("a", "folder-a", "newer-digest"),
    packagePath: "newer.zip",
    lineageVerified: true,
    ancestors: [baseline]
  };
  const guard = await storage.checkProjectPackageFreshness("a", remote);
  assert.equal(guard.allowed, true);
  assert.equal(guard.localDirty, false);
  assert.equal(guard.canSave, false);
  assert.deepEqual(Array.from(await storage.listProjectPackageDirtyProjects([remote])), []);
  await storage.importProjectPackageRecords({
    project,
    segments: [{ ...segment, target: "Remote human edit" }],
    replaceProjectId: "a",
    workspaceImportGuard: guard
  });
  assert.equal((await storage.get("segments", "a-s")).target, "Remote human edit");
  const after = await storage.checkProjectPackageFreshness("a", remote);
  assert.equal(after.allowed, true);
  assert.equal(after.canSave, true);
  await close(storage);
});

test("unproven remote changes, old-writer updates and divergent branches cannot trigger autosave", async () => {
  const storage = storageHarness();
  const { segment } = await seed(storage);
  const baseline = reference("a");
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), baseline);
  for (const remote of [
    { ...reference("a", "folder-a", "unknown") },
    { ...reference("a", "folder-a", "old-writer"), ancestors: [baseline] },
    { ...reference("a", "folder-a", "branch"), lineageVerified: true, ancestors: [baseline], historyDiverged: true },
    { ...reference("a", "folder-b"), lineageVerified: true, ancestors: [baseline] },
    { ...reference("a", "folder-a", "too-far"), lineageVerified: true, ancestors: Array(65).fill(baseline) }
  ]) {
    const state = await storage.checkProjectPackageFreshness("a", remote);
    assert.equal(state.allowed, false);
    assert.equal(state.canSave, false);
    assert.deepEqual(Array.from(await storage.listProjectPackageDirtyProjects([remote])), []);
  }
  // An old writer retaining the exact package reference still has a safe baseline.
  assert.equal((await storage.checkProjectPackageFreshness("a", baseline)).canSave, true);
  await storage.put("segments", { ...segment, revision: 2, target: "Local divergent edit" });
  const remote = { ...reference("a", "folder-a", "remote-edit"), lineageVerified: true, ancestors: [baseline] };
  const conflict = await storage.checkProjectPackageFreshness("a", remote);
  assert.equal(conflict.localDirty, true);
  assert.equal(conflict.canSave, false);
  assert.equal(conflict.allowed, false);
  assert.deepEqual(Array.from(await storage.listProjectPackageDirtyProjects([remote])), []);
  assert.equal(
    (await storage.checkProjectPackageFreshness("a", undefined)).canSave,
    true,
    "First save to an empty folder is supported"
  );
  await close(storage);
});

test("descendant import proof is rechecked when another window changes the acknowledged baseline", async () => {
  const storage = storageHarness();
  const { project, segment } = await seed(storage);
  const baseline = reference("a");
  const snapshot = await storage.getProjectPackageSnapshot("a");
  await storage.acknowledgeProjectPackage(snapshot, baseline);
  const remote = { ...reference("a", "folder-a", "descendant"), lineageVerified: true, ancestors: [baseline] };
  const guard = await storage.checkProjectPackageFreshness("a", remote);
  assert.equal(guard.allowed, true);
  await storage.acknowledgeProjectPackage(snapshot, reference("a", "folder-a", "different-ack"));
  await assert.rejects(
    storage.importProjectPackageRecords({
      project,
      segments: [{ ...segment, target: "Obsolete branch" }],
      replaceProjectId: "a",
      workspaceImportGuard: guard
    }),
    /Local work changed/
  );
  assert.equal((await storage.get("segments", "a-s")).target, "old");
  await close(storage);
});

test("an older writer cannot conceal a local edit behind newer save telemetry", async () => {
  const storage = storageHarness();
  const { segment } = await seed(storage);
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), reference("a"));
  const database = await storage.openDatabase();
  // The previous release writes project-generation, but knows nothing about the
  // newer content-only generation used to exclude workspace-save activity.
  const generation = (await storage.getCommittedGeneration()) + 1;
  const transaction = database.transaction(["segments", "appMeta"], "readwrite");
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  transaction.objectStore("segments").put({ ...segment, target: "Older writer's human edit" });
  transaction.objectStore("appMeta").put({ key: "project-generation:a", value: generation });
  transaction.objectStore("appMeta").put({ key: "committed-generation", value: generation });
  await done;
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await storage.recordActivityEvent({ id: "save-after-old-edit", projectId: "a", type: "workspace-save" });
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await close(storage);
});

test("unknown legacy provenance, deletion and portable replacement never inherit a clean baseline", async () => {
  const storage = storageHarness();
  await seed(storage);
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await storage.acknowledgeProjectPackage(await storage.getProjectPackageSnapshot("a"), reference("a"));
  const backup = await storage.exportAllData();
  await storage.commitRestore(await storage.prepareRestore(backup, { mode: "replace" }));
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  await storage.deleteProjectRecords("a");
  assert.equal((await storage.checkProjectPackageFreshness("a", reference("a"))).allowed, false);
  assert.equal((await storage.checkProjectPackageFreshness("never-local", reference("never-local"))).allowed, true);
  await close(storage);
});

test("queued canceled mutations never acquire project ownership or write records", async () => {
  const storage = storageHarness();
  await storage.openDatabase();
  let release, entered;
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  const barrier = storage.withWorkspaceBarrier(() => {
    entered();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  await ready;
  const controller = new AbortController();
  const pending = storage.put("segments", { id: "queued", projectId: "a" }, { signal: controller.signal });
  controller.abort();
  release();
  await barrier;
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(await storage.get("segments", "queued"), undefined);
  assert.equal(await storage.get("ownershipLeases", "project:a"), undefined);
  await close(storage);
});

test("active transaction cancellation rolls back records, journal and generation; late cancellation preserves commit", async () => {
  const storage = storageHarness();
  const { segment } = await seed(storage);
  const db = await storage.openDatabase();
  const before = await storage.getCommittedGeneration();
  const transaction = db.transaction.bind(db);
  const controller = new AbortController();
  db.transaction = (...args) => {
    const tx = transaction(...args);
    if (args[1] === "readwrite" && Array.from(args[0]).includes("journal")) queueMicrotask(() => controller.abort());
    return tx;
  };
  await assert.rejects(
    storage.put("segments", { ...segment, target: "canceled", revision: 2 }, { signal: controller.signal }),
    { name: "AbortError" }
  );
  db.transaction = transaction;
  assert.equal(await storage.getCommittedGeneration(), before);
  assert.equal((await storage.get("segments", "a-s")).target, "old");
  const late = new AbortController();
  const committed = await storage.put(
    "segments",
    { ...segment, target: "committed", revision: 2 },
    { signal: late.signal }
  );
  late.abort();
  assert.equal((await storage.get("segments", "a-s")).storageVersion, committed.storageVersion);
  await close(storage);
});

test("live-state guard rejects a stale queued batch atomically", async () => {
  const storage = storageHarness();
  const { segment } = await seed(storage);
  let checks = 0;
  await assert.rejects(
    storage.bulkPut("segments", [{ ...segment, target: "obsolete", revision: 2 }], {
      assertCurrent() {
        if (++checks >= 3) throw new Error("Stale candidate");
      }
    }),
    /Stale candidate/
  );
  assert.equal((await storage.get("segments", "a-s")).target, "old");
  await close(storage);
});

test("whole-batch live guards have constant call count and late rejection rolls back every queued record", async () => {
  const storage = storageHarness();
  await seed(storage);
  const rows = (count) =>
    Array.from({ length: count }, (_, index) => ({
      id: `batch-${count}-${index}`,
      projectId: "a",
      source: `Source ${index}`,
      target: "Proposed",
      revision: 1
    }));
  for (const count of [1, 1000]) {
    let checks = 0;
    await storage.bulkPut("segments", rows(count), {
      assertCurrent: () => {
        checks++;
      }
    });
    assert.ok(checks >= 3 && checks <= 4, `${count} records invoked the full-batch guard ${checks} times`);
  }
  const generation = await storage.getCommittedGeneration();
  const journalCount = (await storage.getAll("journal")).length;
  let checks = 0;
  await assert.rejects(
    storage.bulkPut("segments", rows(999), {
      assertCurrent: () => {
        if (++checks === 4) throw new Error("Human edit detected at final commit guard");
      }
    }),
    /final commit guard/
  );
  assert.equal(await storage.get("segments", "batch-999-0"), undefined);
  assert.equal(await storage.get("segments", "batch-999-998"), undefined);
  assert.equal(await storage.getCommittedGeneration(), generation);
  assert.equal((await storage.getAll("journal")).length, journalCount);
  await close(storage);
});
