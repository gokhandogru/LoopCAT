const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

test("1000-segment package round trip scopes 5000 active TM records and merges every returned target", async (t) => {
  const context = vm.createContext({
    window: {},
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
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../../storage.js"), "utf8"), context);
  const { createAssignmentPackageService } =
    await import("../../src/features/assignments/assignment-package-service.js");
  const { validateTranslationPackage, validateReturnPackage, sha256 } =
    await import("../../src/features/assignments/assignment-contract.js");
  const { mergeReturnedFile } = await import("../../src/features/assignments/assignment-merge.js");
  let serial = 0;
  const packages = createAssignmentPackageService({
    sanitize: context.window.CatHan.storage.sanitizePortableValue,
    makeId: (prefix) => `${prefix}-${++serial}`
  });
  const document = { id: "assigned", name: "large.json", type: "json", sourceVersionId: "source-1" };
  const sourceJson = Object.fromEntries(
    Array.from({ length: 1000 }, (_, index) => [`key${index}`, `Source sentence ${index}.`])
  );
  const project = {
    id: "owner",
    name: "Large package qualification",
    sourceLang: "en",
    targetLang: "tr",
    documents: [document, { id: "private", name: "private.json", type: "json" }],
    localizationStructures: { assigned: { sourceJson }, private: { sourceJson: { secret: "Unassigned file" } } },
    resourceLinks: [
      { type: "tm", resourceId: "active", name: "Active", role: "main", lookup: true },
      { type: "tm", resourceId: "inactive", name: "Inactive", role: "reference", lookup: false }
    ]
  };
  const segments = Array.from({ length: 1000 }, (_, index) => ({
    id: `segment-${index}`,
    projectId: project.id,
    documentId: document.id,
    documentName: document.name,
    index,
    documentIndex: index,
    source: sourceJson[`key${index}`],
    target: "",
    status: "empty",
    tags: [],
    structure: { jsonPath: [`key${index}`] },
    revision: 0
  }));
  const snapshot = {
    project,
    segments: [
      ...segments,
      {
        id: "private-segment",
        projectId: project.id,
        documentId: "private",
        source: "Unassigned file",
        target: "",
        status: "empty"
      }
    ],
    resources: ["active", "inactive"].map((id) => ({
      id,
      name: id === "active" ? "Active" : "Inactive",
      type: "tm",
      sourceLang: "en",
      targetLang: "tr"
    })),
    tmEntries: Array.from({ length: 5200 }, (_, index) => ({
      id: `tm-${index}`,
      resourceId: index < 5000 ? "active" : "inactive",
      tmName: index < 5000 ? "Active" : "Inactive",
      source: `Memory source ${index}.`,
      target: `Bellek hedefi ${index}.`,
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr"
    })),
    terms: [],
    termConcepts: [],
    termDesignations: []
  };
  const assignment = {
    id: "assignment-scale",
    revision: 1,
    projectId: project.id,
    documentIds: [document.id],
    reviewPolicy: "needs-review"
  };
  const started = performance.now();
  const pkg = await packages.buildTranslationPackage({ snapshot, assignment });
  const builtAt = performance.now();
  assert.equal(pkg.segments.length, 1000);
  assert.equal(pkg.resources.tmEntries.length, 5000);
  assert.deepEqual(
    pkg.project.documents.map((file) => file.id),
    [document.id]
  );
  assert.deepEqual(Object.keys(pkg.project.localizationStructures), [document.id]);
  assert.deepEqual(
    pkg.resources.resources.map((resource) => resource.id),
    ["active"]
  );
  const serialized = JSON.stringify(pkg);
  const transported = JSON.parse(serialized);
  assert.equal((await validateTranslationPackage(transported)).ok, true);
  assert.equal(await sha256(pkg), await sha256(transported));
  const isolated = await packages.isolateTranslationPackage(transported);
  const isolatedAt = performance.now();
  assert.equal(isolated.segments.length, 1000);
  assert.equal(isolated.resources.tmEntries.length, 5000);
  assert.ok(isolated.resources.tmEntries.every((entry) => entry.readOnly));
  assert.equal(new Set(isolated.segments.map((segment) => segment.id)).size, 1000);
  const baseline = transported.files[0];
  const returnedFile = {
    dispatchId: baseline.dispatchId,
    documentId: baseline.documentId,
    sourceVersionId: baseline.sourceVersionId,
    baselineDigest: baseline.digest,
    segments: baseline.segments.map(({ source: _source, ...segment }, index) => ({
      ...segment,
      target: `Çevrilen cümle ${index}.`,
      status: "confirmed"
    }))
  };
  const returned = {
    app: "LoopCAT",
    type: "return-package",
    version: 1,
    id: "scale-return",
    assignment,
    files: [returnedFile]
  };
  assert.equal(validateReturnPackage(returned, transported).ok, true);
  const result = await mergeReturnedFile({
    baseline,
    currentSegments: segments,
    returnedFile,
    projectId: project.id,
    currentDocument: document,
    currentSourceStructure: { docxStructure: null, localizationStructure: project.localizationStructures.assigned }
  });
  const finished = performance.now();
  assert.equal(result.ok, true);
  assert.equal(result.changes.length, 1000);
  assert.ok(
    result.changes.every((segment) => segment.status === "confirmed" && segment.reviewState === "needs-review")
  );
  assert.equal(result.changes[999].target, "Çevrilen cümle 999.");
  assert.ok(segments.every((segment) => segment.target === ""));
  t.diagnostic(
    `Payload ${(Buffer.byteLength(serialized) / 1024 / 1024).toFixed(2)} MiB; build ${(builtAt - started).toFixed(1)} ms; JSON validation/digest/isolation ${(isolatedAt - builtAt).toFixed(1)} ms; complete-file merge ${(finished - isolatedAt).toFixed(1)} ms; total ${(finished - started).toFixed(1)} ms. Timings are observations, not pass thresholds.`
  );
});
