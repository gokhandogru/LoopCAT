// Run with Node 24 and both checkouts' development dependencies installed.
// The optional argument is the Pro repository path. No renderer build,
// installed application profile, server listener or external service is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createAssignmentPackageService } from "../src/features/assignments/assignment-package-service.js";
import { createAssignmentService } from "../src/features/assignments/assignment-service.js";
import { executePackageJob as job } from "../src/features/assignments/package-exchange-operations.js";
import { verifyResourceOriginals } from "../src/features/import-export/resource-originals.js";
import { verifyDocumentOriginals } from "../src/features/import-export/document-fidelity.js";

const root = resolve(import.meta.dirname, "..");
const proRoot = realpathSync(process.argv[2] || resolve(root, "../LoopCAT-Pro"));
const manifest = join(proRoot, "package.json");
assert.equal(JSON.parse(readFileSync(manifest, "utf8")).name, "loopcat-pro", "Expected the LoopCAT Pro checkout.");
const loadPro = createRequire(manifest);
const { createServer } = await import(pathToFileURL(loadPro.resolve("vite")).href);

async function openLoopcat() {
  const runtime = vm.createContext({
    window: { dispatchEvent() {}, CatHan: { verifyResourceOriginals, verifyDocumentOriginals } },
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
    vm.runInContext(readFileSync(join(root, file), "utf8"), runtime);
  const { storage, tm } = runtime.window.CatHan;
  const db = await storage.openDatabase();
  storage.setExchangeBackupValidator((graph) => job("validate-backup", structuredClone(graph)));
  const makeId = (prefix) => prefix + "-" + randomUUID();
  const service = createAssignmentService({
    storage,
    makeId,
    wire: {
      prepare: (pkg) => job("prepare", pkg),
      open: (pkg) => job("open", pkg),
      return: (legacyReturn, wire, legacy) => job("return", { legacyReturn, wire, legacy }),
      stage: (returned, wire, legacy) => job("stage", { returned, wire, legacy }),
      export: (file, segments, project) => job("export", { file, segments, project })
    },
    packages: createAssignmentPackageService({ sanitize: storage.sanitizePortableValue, makeId }),
    prepareTm: (project, rows) =>
      tm.prepareSegmentsTmMutation(
        project,
        rows.filter((row) => runtime.LoopCATLinguistics.eligibleForTmUpdate(row)),
        { recordReviewReceipt: false }
      )
  });
  return {
    storage,
    tm,
    service,
    async close() {
      for (const project of await storage.getAll("projects")) await storage.releaseProject(project.id);
      db.close();
    }
  };
}

const server = await createServer({
  root: proRoot,
  configFile: join(proRoot, "vitest.config.ts"),
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }
});
const pro = (module) => server.ssrLoadModule("/" + module + ".ts");
let directories, database, loopcat;
try {
  const { createTemporaryDirectories } = await pro("tests/helpers/store-fixtures");
  const { Store } = await pro("packages/storage/src/store");
  const { importDocument } = await pro("packages/formats/src/index");
  const { openTranslationPackage, prepareTranslationPackage, exportAssignmentDocument } = await pro(
    "packages/storage/src/translation-packages"
  );
  const { finalizeTranslationReturn, stageTranslationReturn, previewTranslationReturn, acceptTranslationReturn } =
    await pro("packages/storage/src/translation-returns");
  const { encodeTranslationArchive, decodeTranslationArchive } = await pro(
    "packages/translation-packages/src/package-archive"
  );
  directories = createTemporaryDirectories();
  database = new Store(directories.create("loopcat-assignment-interop-"));
  loopcat = await openLoopcat();

  // Populate a real owner database from a fixed, portable sample. Both
  // dispatches and both return archives below are freshly produced each run.
  const sample = JSON.parse(
    readFileSync(join(proRoot, "tests/fixtures/translation-packages/loopcat-originals-v1.json"), "utf8")
  );
  const { legacy } = await job("open", sample);
  const { storage, service, tm } = loopcat;
  await storage.put("projects", { ...legacy.project, mainTmName: "memory" });
  for (const [store, rows] of Object.entries({ ...legacy.resources, segments: legacy.segments }))
    for (const row of rows) await storage.put(store, row);
  const issued = await service.prepareAssignment({
    projectId: legacy.project.id,
    documentIds: ["d"],
    assignee: "Pro recipient"
  });
  const dispatch = (await job("encode", issued.wirePackage)).bytes;
  const received = await openTranslationPackage(database, decodeTranslationArchive(dispatch));
  const document = received.package.files[0];
  const original = await exportAssignmentDocument(database, received.localId, document.id);
  assert.deepEqual(original.bytes, new TextEncoder().encode('\ufeff{\r\n  "title"  : "Hello"\r\n}\r\n'));
  const [row] = database.allSegments({ projectId: received.projectId });
  database.updateSegment({ id: row.id, target: "Merhaba", expectedRevision: row.revision }, true);
  const returned = await finalizeTranslationReturn(database, received.localId, {
    requestId: randomUUID(),
    fileIds: [document.id]
  });
  const archive = encodeTranslationArchive(returned);
  await service.stageReturn(await job("decode", archive));
  const preview = await service.previewReturn(issued.id, [document.dispatchId]);
  assert(preview.ok);
  await service.acceptReturn(preview.id);
  assert.equal((await storage.get("segments", "s")).target, "Merhaba");
  assert.equal((await storage.getAllByIndex("tmEntries", "resourceId", "memory")).length, 2);
  for (const definition of legacy.resources.resources)
    assert.deepEqual((await storage.get("resources", definition.id)).originalFiles, definition.originalFiles);
  console.log("LoopCAT → Pro → LoopCAT passed", dispatch.length, archive.length, "bytes");

  const project = database.createProject({ name: "Pro owner", sourceLanguage: "en", targetLanguage: "tr" }).project;
  database.importDocument(
    project.id,
    await importDocument(
      "source.html",
      new TextEncoder().encode('<p>Hello <b>world</b>.</p><p translate="no">Keep this</p>')
    )
  );
  const main = database.resources(project.id).find((resource) => resource.role === "main");
  database.addEntry({ resourceId: main.id, source: "Hello", target: "Merhaba", notes: "Supplied memory" });
  const sent = await prepareTranslationPackage(database, {
    projectId: project.id,
    requestId: randomUUID(),
    fileIds: database.documents(project.id).map((file) => file.id),
    assignee: "LoopCAT recipient"
  });
  const proDispatch = encodeTranslationArchive(sent.package);
  const opened = await service.openTranslation(await job("decode", proDispatch));
  const local = opened.project;
  for (const segment of await storage.getAllByIndex("segments", "projectId", local.id)) {
    if (segment.structure?.editable === false) continue;
    await tm.confirmSegmentWithMainTm(local, {
      ...segment,
      target: segment.source.replace("Hello", "Merhaba").replace("world", "dünya"),
      status: "confirmed",
      reviewState: "",
      revision: Number(segment.revision || 0) + 1
    });
  }
  const output = await service.exportNative(local.id, local.documents[0].id);
  const html = new TextDecoder().decode(output.bytes);
  assert.match(html, /Merhaba <b>dünya<\/b>/);
  assert.match(html, /<p translate="no">Keep this<\/p>/);
  const reply = await service.prepareReturn(
    local.id,
    local.documents.map((file) => file.id)
  );
  const proReturn = (await job("encode", reply)).bytes;
  const staged = await stageTranslationReturn(database, decodeTranslationArchive(proReturn));
  const reviewed = previewTranslationReturn(database, sent.localId, staged.returned.id);
  const request = {
    previewId: reviewed.id,
    requestId: randomUUID(),
    fileIds: sent.package.files.map((file) => file.id)
  };
  assert(acceptTranslationReturn(database, request).result.changedSegments > 0);
  assert(acceptTranslationReturn(database, request).replayed);
  assert(
    database
      .allSegments({ projectId: project.id })
      .some((value) => value.target.includes("Merhaba") && value.reviewState === "needs-review")
  );
  assert.equal(database.allEntries(main.id).length, 1);
  console.log("Pro → LoopCAT → Pro passed", proDispatch.length, proReturn.length, "bytes");
} finally {
  try {
    await loopcat?.close();
  } finally {
    database?.close();
    directories?.cleanup();
    await server.close();
  }
}
