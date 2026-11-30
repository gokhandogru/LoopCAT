const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

function portableSanitizer() {
  const context = vm.createContext({
    window: {},
    indexedDB: new IDBFactory(),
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../../storage.js"), "utf8"), context);
  return context.window.CatHan.storage.sanitizePortableValue;
}

async function setup() {
  const { createAssignmentPackageService } =
    await import("../../src/features/assignments/assignment-package-service.js");
  let count = 0;
  const service = createAssignmentPackageService({
    sanitize: portableSanitizer(),
    makeId: (prefix) => `${prefix}-${++count}`,
    now: () => "2026-11-28T12:00:00.000Z"
  });
  const project = {
    id: "owner-project",
    name: "Client project",
    sourceLang: "en",
    targetLang: "tr",
    creatorName: "Owner",
    documents: [
      { id: "document-a", name: "A.json", type: "json" },
      { id: "document-b", name: "B.docx", type: "docx" }
    ],
    docxStructures: { "document-b": { docxPackageBase64: "PRIVATE-B" } },
    localizationStructures: {
      "document-a": { sourceJson: { password: "Password", message: "Hello" } },
      "document-b": { source: "PRIVATE-B" }
    },
    docxStructure: { docxPackageBase64: "PRIVATE-B" },
    legacyDocxDocumentId: "document-b",
    apiKey: "secret-key",
    exportHistory: [{ name: "PRIVATE-HISTORY" }],
    assignmentProvenance: { private: true },
    resourceLinks: [
      {
        id: "link-main",
        type: "tm",
        resourceId: "tm-main",
        name: "Main",
        role: "main",
        lookup: false,
        priority: 0,
        penalty: 2
      },
      {
        id: "link-ref",
        type: "tm",
        resourceId: "tm-ref",
        name: "Reference",
        role: "reference",
        lookup: true,
        priority: 1,
        penalty: 7
      },
      {
        id: "link-disabled",
        type: "tm",
        resourceId: "tm-disabled",
        name: "Disabled",
        role: "reference",
        lookup: false
      },
      { id: "link-qa", type: "termbase", resourceId: "tb-qa", name: "QA", lookup: false, qa: true, contribute: false },
      {
        id: "link-write",
        type: "termbase",
        resourceId: "tb-write",
        name: "Write",
        lookup: false,
        qa: false,
        contribute: true
      },
      {
        id: "link-off",
        type: "termbase",
        resourceId: "tb-off",
        name: "Off",
        lookup: false,
        qa: false,
        contribute: false
      }
    ]
  };
  const snapshot = {
    project,
    segments: [
      {
        id: "segment-a",
        projectId: project.id,
        documentId: "document-a",
        source: "Hello",
        target: "Merhaba",
        status: "draft",
        index: 0,
        documentIndex: 0,
        structure: { jsonPath: ["message"] },
        targetHistory: [{ target: "PRIVATE-OLD-TARGET" }],
        assignmentProvenance: { needsReview: true }
      },
      {
        id: "segment-b",
        projectId: project.id,
        documentId: "document-b",
        source: "PRIVATE-B",
        target: "",
        status: "empty",
        index: 1
      }
    ],
    resources: project.resourceLinks.map((link) => ({
      id: link.resourceId,
      name: link.name,
      type: link.type,
      ...(link.type === "tm" ? { sourceLang: "en", targetLang: "tr" } : { languages: ["en", "tr", "fr"] })
    })),
    tmEntries: [
      {
        id: "entry-main",
        resourceId: "tm-main",
        tmName: "Main",
        source: "Hello",
        target: "Merhaba",
        sourceLang: "en",
        targetLang: "tr"
      },
      {
        id: "entry-ref",
        resourceId: "tm-ref",
        tmName: "Reference",
        source: "World",
        target: "Dünya",
        sourceLang: "en",
        targetLang: "tr"
      },
      {
        id: "entry-off",
        resourceId: "tm-disabled",
        tmName: "Disabled",
        source: "NO",
        target: "NO",
        sourceLang: "en",
        targetLang: "tr"
      },
      {
        id: "entry-other-pair",
        resourceId: "tm-ref",
        tmName: "Reference",
        source: "Hello",
        target: "Bonjour",
        sourceLang: "en",
        targetLang: "fr"
      }
    ],
    terms: [
      {
        id: "term-qa",
        resourceId: "tb-qa",
        termBaseName: "QA",
        conceptId: "concept-qa",
        sourceTerm: "Hello",
        targetTerm: "Merhaba",
        sourceLang: "en",
        targetLang: "tr"
      }
    ],
    termConcepts: [
      { id: "concept-qa", resourceId: "tb-qa", definition: "A greeting" },
      { id: "concept-off", resourceId: "tb-off" }
    ],
    termDesignations: [
      { id: "designation-en", resourceId: "tb-qa", conceptId: "concept-qa", language: "en", term: "Hello" },
      { id: "designation-tr", resourceId: "tb-qa", conceptId: "concept-qa", language: "tr", term: "Merhaba" },
      { id: "designation-fr", resourceId: "tb-qa", conceptId: "concept-qa", language: "fr", term: "Bonjour" },
      { id: "designation-off", resourceId: "tb-off", conceptId: "concept-off", language: "en", term: "NO" }
    ],
    tmContributions: [{ id: "private-contribution" }],
    documentVersions: [{ id: "PRIVATE-VERSION" }],
    activityEvents: [{ id: "PRIVATE-ACTIVITY" }]
  };
  const assignment = {
    id: "assignment-a",
    revision: 1,
    projectId: project.id,
    documentIds: ["document-a"],
    assignee: "Translator",
    reviewPolicy: "needs-review"
  };
  return { service, snapshot, assignment };
}

test("prepared imports retain a private validated snapshot and cannot be consumed twice", async () => {
  const { service, snapshot, assignment } = await setup();
  const { sha256 } = await import("../../src/features/assignments/assignment-contract.js");
  const pkg = await service.buildTranslationPackage({ snapshot, assignment });
  const expectedDigest = await sha256(pkg);
  const expectedSource = pkg.segments[0].source;
  const prepared = await service.prepareTranslationImport(pkg);
  pkg.id = "changed-after-validation";
  pkg.segments[0].source = "changed-after-validation";
  pkg.resources.tmEntries.length = 0;
  const isolated = prepared.isolate();
  assert.equal(prepared.packageDigest, expectedDigest);
  assert.equal(isolated.packageId, prepared.packageId);
  assert.equal(isolated.segments[0].source, expectedSource);
  assert.ok(isolated.resources.tmEntries.length > 0);
  assert.throws(() => prepared.isolate(), /unavailable/);
  await assert.rejects(service.prepareTranslationImport(pkg), /baseline/);
});

test("assignment package includes assigned source reconstruction and active purposes without unrelated history", async () => {
  const { service, snapshot, assignment } = await setup();
  const original = structuredClone(snapshot);
  const pkg = await service.buildTranslationPackage({ snapshot, assignment });
  assert.deepEqual(
    pkg.project.documents.map((document) => document.id),
    ["document-a"]
  );
  assert.equal(pkg.project.localizationStructures["document-a"].sourceJson.password, "Password");
  assert.deepEqual(pkg.project.docxStructures, {});
  assert.equal(pkg.project.docxStructure, undefined);
  assert.deepEqual(
    pkg.resources.resources.map((resource) => resource.id),
    ["tm-main", "tm-ref", "tb-qa", "tb-write"]
  );
  assert.deepEqual(
    pkg.resources.tmEntries.map((entry) => entry.id),
    ["entry-main", "entry-ref"]
  );
  assert.equal(pkg.project.resourceLinks.find((link) => link.resourceId === "tm-main").lookup, false);
  assert.equal(pkg.project.resourceLinks.find((link) => link.resourceId === "tm-ref").penalty, 7);
  assert.deepEqual(
    pkg.resources.termDesignations.map((term) => term.id),
    ["designation-en", "designation-tr", "designation-fr"]
  );
  assert.equal(pkg.files.length, 1);
  assert.equal(pkg.files[0].documentId, "document-a");
  assert.equal(pkg.segments[0].assignmentProvenance, undefined);
  assert.doesNotMatch(JSON.stringify(pkg), /PRIVATE-|secret-key/);
  assert.deepEqual(snapshot, original);
});

test("assignment package isolates every resource identity and provides its own writable main TM", async () => {
  const { service, snapshot, assignment } = await setup();
  const pkg = await service.buildTranslationPackage({ snapshot, assignment });
  const first = await service.isolateTranslationPackage(pkg);
  const second = await service.isolateTranslationPackage(pkg);
  assert.notEqual(first.project.id, pkg.project.id);
  assert.notEqual(first.project.id, second.project.id);
  assert.notEqual(first.originMap.resources["tm-main"], second.originMap.resources["tm-main"]);
  assert.equal(first.segments[0].documentId, first.originMap.documents["document-a"]);
  assert.equal(first.segments[0].id, first.originMap.segments["segment-a"]);
  assert.equal(first.segments[0].assignmentProvenance, undefined);
  assert.equal(first.project.assignmentContext.role, "translator");
  assert.equal(first.project.assignmentContext.ownerProjectId, pkg.project.id);
  const working = first.resources.resources.find((resource) => resource.assignmentWorking);
  assert.equal(working.readOnly, false);
  assert.equal(first.project.resourceLinks.find((link) => link.role === "main").resourceId, working.id);
  assert(
    first.resources.resources.filter((resource) => !resource.assignmentWorking).every((resource) => resource.readOnly)
  );
  assert.equal(first.resources.terms[0].conceptId, first.originMap.termConcepts["concept-qa"]);
  assert.equal(first.resources.termDesignations[0].resourceId, first.originMap.resources["tb-qa"]);
  assert.notEqual(first.resources.tmEntries[0].tmName, "Main");
  assert.notEqual(first.resources.tmEntries[0].tmName, second.resources.tmEntries[0].tmName);
  assert.equal(
    first.resources.tmEntries[0].tmName,
    first.project.resourceLinks.find((link) => link.originResourceId === "tm-main").name
  );
  assert.equal(first.project.activeTermBaseId, null);
  assert(first.project.resourceLinks.filter((link) => link.type === "termbase").every((link) => !link.contribute));
  assert.deepEqual(
    first.project.localizationStructures[first.originMap.documents["document-a"]],
    pkg.project.localizationStructures["document-a"]
  );
  assert.deepEqual(first.files, pkg.files);
});

test("a scoped DOCX retains its original package and segment mapping through recipient isolation", async () => {
  const { service, snapshot, assignment } = await setup();
  const pkg = await service.buildTranslationPackage({
    snapshot,
    assignment: { ...assignment, documentIds: ["document-b"] }
  });
  const imported = await service.isolateTranslationPackage(pkg);
  const localId = imported.originMap.documents["document-b"];
  assert.equal(pkg.project.docxStructures["document-b"].docxPackageBase64, "PRIVATE-B");
  assert.equal(imported.project.docxStructures[localId].docxPackageBase64, "PRIVATE-B");
  assert.equal(imported.segments[0].documentId, localId);
  assert.equal(pkg.project.localizationStructures["document-a"], undefined);
  assert.equal(imported.project.docxStructures["document-b"], undefined);
});

test("assignment packages reject missing files, missing resources and incompatible TM identities", async () => {
  const { service, snapshot, assignment } = await setup();
  await assert.rejects(
    service.buildTranslationPackage({ snapshot, assignment: { ...assignment, documentIds: ["missing"] } }),
    /no longer/
  );
  await assert.rejects(
    service.buildTranslationPackage({
      snapshot,
      assignment: { ...assignment, documentIds: ["document-a", "document-a"] }
    }),
    /unique/
  );
  const missing = structuredClone(snapshot);
  missing.resources = missing.resources.filter((resource) => resource.id !== "tm-main");
  await assert.rejects(service.buildTranslationPackage({ snapshot: missing, assignment }), /unavailable/);
  const incompatible = structuredClone(snapshot);
  incompatible.resources.find((resource) => resource.id === "tm-main").targetLang = "fr";
  await assert.rejects(service.buildTranslationPackage({ snapshot: incompatible, assignment }), /incompatible/);
});

test("explicit resource selection includes inactive snapshots without activating them and retains the main destination", async () => {
  const { service, snapshot, assignment } = await setup();
  const pkg = await service.buildTranslationPackage({
    snapshot,
    assignment: { ...assignment, resourceIds: ["tm-disabled", "tb-off"] }
  });
  assert.deepEqual(
    pkg.resources.resources.map((resource) => resource.id),
    ["tm-main", "tm-disabled", "tb-off"]
  );
  assert.equal(pkg.project.resourceLinks.find((link) => link.resourceId === "tm-disabled").lookup, false);
  const tb = pkg.project.resourceLinks.find((link) => link.resourceId === "tb-off");
  assert.equal(tb.lookup, false);
  assert.equal(tb.qa, false);
  assert.equal(tb.contribute, false);
  await assert.rejects(
    service.buildTranslationPackage({ snapshot, assignment: { ...assignment, resourceIds: ["foreign"] } }),
    /linked to this project/
  );
});
