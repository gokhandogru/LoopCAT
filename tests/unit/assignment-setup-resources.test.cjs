const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function setupResources(storageApi) {
  const source = fs.readFileSync(path.join(__dirname, "../../src/app/application-composition.js"), "utf8");
  const start = source.indexOf("setupResources: async (project) =>");
  const end = source.indexOf("    needsTranslation:", start);
  assert.ok(start >= 0 && end > start, "assignment metadata hook exists");
  const callback = source
    .slice(start + "setupResources: ".length, end)
    .trim()
    .replace(/,$/, "");
  return vm.runInNewContext("(" + callback + ")", { storageApi });
}

test("modern assignment setup reads linked IDs and counts without scanning resource definitions", async () => {
  const calls = [];
  const read = setupResources({
    getAll() {
      throw Error("modern setup should not scan definitions");
    },
    get(store, id) {
      assert.ok(id);
      calls.push([store, id]);
      return { id, name: "Main", type: "tm" };
    },
    countByIndex(store, index, value) {
      assert.ok(value);
      calls.push([store, index, value]);
      return 7;
    }
  });
  const rows = await read({ resourceLinks: [{ type: "tm", resourceId: "tm-main" }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].entryCount, 7);
  assert.deepEqual(calls, [
    ["resources", "tm-main"],
    ["tmEntries", "resourceId", "tm-main"]
  ]);
});

test("legacy assignment setup resolves names by language pair and never queries an undefined key", async () => {
  const calls = [];
  const read = setupResources({
    getAll(store) {
      assert.equal(store, "resources");
      return [
        { id: "other", type: "tm", name: "Shared", sourceLang: "en", targetLang: "es" },
        { id: "matching", type: "tm", name: "Shared", sourceLang: "en", targetLang: "tr" }
      ];
    },
    get() {
      throw Error("name-only links have no ID lookup");
    },
    countByIndex(store, index, value) {
      assert.ok(value);
      calls.push([store, index, value]);
      return 4;
    }
  });
  const rows = await read({
    sourceLang: "en",
    targetLang: "tr",
    resourceLinks: [
      { type: "tm", cachedName: "Shared", role: "main" },
      { type: "termbase", name: "Legacy terms", qa: true },
      { type: "termbase" }
    ]
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "matching");
  assert.equal(rows[0].legacyName, "Shared");
  assert.equal(rows[1].legacyName, "Legacy terms");
  assert.deepEqual(calls, [
    ["tmEntries", "resourceId", "matching"],
    ["terms", "termBaseName", "Legacy terms"]
  ]);
});

test("implicit package defaults preserve active name-only TM and TB links and exclude inactive resources", async () => {
  const { createAssignmentPackageService } =
    await import("../../src/features/assignments/assignment-package-service.js");
  let serial = 0;
  const packages = createAssignmentPackageService({
    sanitize: (value) => structuredClone(value),
    makeId: (kind) => kind + "-" + ++serial
  });
  const project = {
    id: "legacy-project",
    name: "Legacy",
    sourceLang: "en",
    targetLang: "tr",
    documents: [{ id: "doc", name: "source.txt", type: "txt" }],
    resourceLinks: [
      { type: "tm", name: "Legacy TM", role: "main", lookup: true },
      { type: "termbase", name: "Legacy TB", lookup: false, qa: true },
      { type: "termbase", name: "Inactive", lookup: false, qa: false, contribute: false }
    ]
  };
  const pair = { sourceLang: "en", targetLang: "tr" };
  const pkg = await packages.buildTranslationPackage({
    snapshot: {
      project,
      resources: [],
      segments: [
        { id: "seg", projectId: project.id, documentId: "doc", source: "Hello", target: "", status: "empty", index: 0 }
      ],
      tmEntries: [{ id: "tm-entry", tmName: "Legacy TM", source: "Hello", target: "Merhaba", ...pair }],
      terms: [
        { id: "term", termBaseName: "Legacy TB", sourceTerm: "Hello", targetTerm: "Merhaba", ...pair },
        { id: "inactive-term", termBaseName: "Inactive", sourceTerm: "Other", targetTerm: "Diğer", ...pair }
      ],
      termConcepts: [],
      termDesignations: []
    },
    assignment: { id: "assignment", projectId: project.id, documentIds: ["doc"], resourceIds: undefined }
  });
  assert.deepEqual(
    pkg.resources.resources.map((row) => row.name),
    ["Legacy TM", "Legacy TB"]
  );
  assert.equal(pkg.resources.tmEntries.length, 1);
  assert.equal(pkg.resources.terms.length, 1);
  assert.ok(pkg.project.resourceLinks.every((link) => link.resourceId));
});
