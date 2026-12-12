const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const load = async () => ({
  ...(await import(
    pathToFileURL(path.resolve(__dirname, "../../src/features/assignments/assignment-contract.js")).href
  )),
  ...(await import(pathToFileURL(path.resolve(__dirname, "../../src/features/assignments/assignment-merge.js")).href))
});

async function fixture() {
  const api = await load();
  const document = { id: "doc-1", name: "source.json", type: "json", sourceVersionId: "version-1" };
  const sourceStructure = {
    docxStructure: null,
    localizationStructure: { sourceJson: { title: "Hello", body: "World" } }
  };
  const segments = ["Hello", "World"].map((source, index) => ({
    id: `segment-${index}`,
    projectId: "project-1",
    documentId: document.id,
    documentName: document.name,
    source,
    target: "",
    tags: [],
    status: "empty",
    reviewState: "",
    comment: "",
    reviewNote: "",
    comments: [],
    revision: 2,
    storageVersion: 10,
    structure: { jsonPath: index ? ["body"] : ["title"] }
  }));
  const baseline = await api.createFileBaseline({
    dispatchId: "dispatch-1",
    projectId: "project-1",
    document,
    segments,
    sourceStructure
  });
  const returnedFile = {
    dispatchId: baseline.dispatchId,
    documentId: baseline.documentId,
    sourceVersionId: baseline.sourceVersionId,
    baselineDigest: baseline.digest,
    segments: baseline.segments.map(({ source: _source, ...segment }) => structuredClone(segment))
  };
  const assignment = {
    id: "assignment-1",
    revision: 1,
    projectId: "project-1",
    documentIds: [document.id],
    reviewPolicy: "needs-review"
  };
  const pkg = {
    app: "LoopCAT",
    type: "translation-package",
    version: 1,
    id: "package-1",
    assignment,
    project: {
      id: "project-1",
      documents: [document],
      resourceLinks: [],
      docxStructures: {},
      localizationStructures: { [document.id]: sourceStructure.localizationStructure }
    },
    segments,
    resources: { resources: [], tmEntries: [], terms: [] },
    files: [baseline]
  };
  const run = (overrides = {}) =>
    api.mergeReturnedFile({
      baseline,
      currentSegments: segments,
      returnedFile,
      projectId: "project-1",
      currentDocument: document,
      currentSourceStructure: sourceStructure,
      ...overrides
    });
  return { api, document, sourceStructure, segments, baseline, returnedFile, pkg, run };
}

test("canonical assignment digest is order-independent for object keys, preserves arrays and source keys", async () => {
  const { canonicalStringify, sha256 } = await load();
  assert.equal(await sha256({ b: 2, a: 1 }), await sha256({ a: 1, b: 2 }));
  assert.notEqual(await sha256([1, 2]), await sha256([2, 1]));
  assert.equal(
    canonicalStringify(JSON.parse('{"constructor":"localized","__proto__":"source text"}')),
    '{"__proto__":"source text","constructor":"localized"}'
  );
  assert.throws(() => canonicalStringify({ x: Infinity }), /JSON/);
  assert.throws(() => canonicalStringify([undefined]), /JSON/);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalStringify(cyclic), /JSON/);
});

test("envelope safety traversal retains canonical JSON rejection rules without serializing resources", async () => {
  const { api, pkg } = await fixture();
  const cycle = {};
  cycle.self = cycle;
  const invalid = [Infinity, NaN, 1n, () => {}, Symbol("value"), new Date(), [undefined], Array(1), cycle];
  for (const value of invalid) {
    assert.throws(() => api.canonicalStringify({ value }), /JSON/);
    const report = await api.validateTranslationPackage({ ...pkg, assignment: { ...pkg.assignment, value } });
    assert.equal(report.ok, false);
    assert.match(report.errors.join(" "), /JSON/);
  }
  assert.equal(
    (await api.validateTranslationPackage({ ...pkg, assignment: { ...pkg.assignment, absent: undefined } })).ok,
    true
  );
});

test("source hashing is reused within each operation while changed input is always rechecked", async (t) => {
  const { api, pkg, baseline, run, segments } = await fixture();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  let sourceHashes = 0;
  t.mock.method(crypto.subtle, "digest", (algorithm, bytes) => {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (value && Object.hasOwn(value, "source") && Object.hasOwn(value, "sourceDescriptor")) sourceHashes++;
    return digest(algorithm, bytes);
  });
  assert.equal((await api.validateTranslationPackage(pkg)).ok, true);
  assert.equal(sourceHashes, baseline.segments.length);
  sourceHashes = 0;
  assert.equal((await run()).ok, true);
  assert.equal(sourceHashes, baseline.segments.length);
  segments[0].source = "Changed after an earlier validation";
  assert.equal((await api.validateTranslationPackage(pkg)).ok, false);
  assert.equal((await run()).ok, false);
});

test("translation contract validates reconstruction and immutable baseline state", async () => {
  const { api, pkg } = await fixture();
  assert.equal((await api.validateTranslationPackage(pkg)).ok, true);
  const changed = structuredClone(pkg);
  changed.project.localizationStructures["doc-1"].sourceJson.body = "Another source";
  assert.equal((await api.validateTranslationPackage(changed)).ok, false);
  const tampered = structuredClone(pkg);
  tampered.files[0].segments[0].target = "tampered";
  assert.equal((await api.validateTranslationPackage(tampered)).ok, false);
});

test("legacy spelling metadata is optional, bounded and scoped to the dispatched dictionary", async () => {
  const { api, pkg, returnedFile } = await fixture();
  const { spellingWords } = await import("../../src/features/assignments/assignment-spelling.js");
  assert.deepEqual(spellingWords([" Lépine ", "Le\u0301pine", "lépine", "حَلَب", "İzmir"]), [
    "Lépine",
    "lépine",
    "حَلَب",
    "İzmir"
  ]);
  const returned = {
    app: "LoopCAT",
    type: "return-package",
    version: 1,
    id: "return-1",
    assignment: pkg.assignment,
    files: [returnedFile]
  };
  assert.ok(api.validateReturnPackage(returned, pkg).ok);
  returnedFile.spellingAdditions = ["Extra"];
  assert.match(api.validateReturnPackage(returned, pkg).errors.join(" "), /does not support spelling/);
  pkg.project.spelling = { words: [] };
  assert.ok(api.validateReturnPackage(returned, pkg).ok);
  for (const invalid of [
    null,
    {},
    "word",
    [21],
    ["  "],
    ["bad\u007fword"],
    ["a".repeat(257)],
    Array(50001).fill("a")
  ]) {
    returnedFile.spellingAdditions = invalid;
    pkg.project.spelling.words = invalid;
    assert.equal(api.validateReturnPackage(returned, pkg).ok, false);
    assert.equal((await api.validateTranslationPackage(pkg)).ok, false);
  }
  for (const invalid of [{ locale: "en_US" }, { packId: 7 }, { personal: ["secret"] }, { ignores: [] }, null]) {
    pkg.project.spelling = invalid;
    assert.equal((await api.validateTranslationPackage(pkg)).ok, false);
  }
});

test("malformed package collections and hidden source files produce validation reports rather than crashes", async () => {
  const { api, pkg } = await fixture();
  for (const change of [
    (value) => {
      value.assignment.documentIds = {};
    },
    (value) => {
      value.project.documents = [null];
    },
    (value) => {
      value.project.resourceLinks = null;
    },
    (value) => {
      value.segments = [null];
    },
    (value) => {
      value.resources.tmEntries = {};
    },
    (value) => {
      value.resources.termConcepts = [null];
    },
    (value) => {
      value.project.localizationStructures.foreign = { source: "Not assigned" };
    },
    (value) => {
      value.project.docxStructure = { docxPackageBase64: "unscoped" };
    }
  ]) {
    const changed = structuredClone(pkg);
    change(changed);
    assert.equal((await api.validateTranslationPackage(changed)).ok, false);
  }
});

test("return contract rejects source writes, unknown records, duplicate IDs and incomplete files", async () => {
  const { api, returnedFile, baseline, pkg } = await fixture();
  const envelope = {
    app: "LoopCAT",
    type: "return-package",
    version: 1,
    id: "return-1",
    assignment: pkg.assignment,
    files: [returnedFile]
  };
  assert.equal(api.validateReturnPackage(envelope, pkg).ok, true);
  for (const mutate of [
    (file) => {
      file.segments[0].source = "unauthorized";
    },
    (file) => {
      file.segments[0].structure = {};
    },
    (file) => {
      file.segments[0].id = "unknown";
    },
    (file) => {
      file.segments[1].id = file.segments[0].id;
    },
    (file) => {
      file.segments.pop();
    },
    (file) => {
      file.baselineDigest = "0".repeat(64);
    }
  ]) {
    const file = structuredClone(returnedFile);
    mutate(file);
    assert.equal(api.validateReturnedFile(file, baseline).ok, false);
  }
});

test("returned term proposals allow new additions and reject edit/delete operations or foreign files", async () => {
  const { api, returnedFile, baseline } = await fixture();
  const proposal = {
    id: "proposal-1",
    resourceId: "tb-1",
    sourceTerm: "Hello",
    targetTerm: "Merhaba",
    sourceLang: "en",
    targetLang: "tr",
    documentId: "doc-1"
  };
  returnedFile.proposals = [proposal];
  assert.equal(api.validateReturnedFile(returnedFile, baseline).ok, true);
  proposal.operation = "delete";
  assert.equal(api.validateReturnedFile(returnedFile, baseline).ok, false);
  delete proposal.operation;
  proposal.documentId = "doc-other";
  assert.equal(api.validateReturnedFile(returnedFile, baseline).ok, false);
});

test("unchanged return preserves coordinator edits, approval, history and runtime state", async () => {
  const { run, segments } = await fixture();
  Object.assign(segments[0], {
    target: "Coordinator",
    status: "confirmed",
    reviewState: "reviewed",
    customLocal: "keep"
  });
  const before = structuredClone(segments);
  const result = await run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.unchangedIds, ["segment-0", "segment-1"]);
  assert.deepEqual(segments, before);
});

test("incoming confirmation keeps translator status but defaults to pending review", async () => {
  const { run, returnedFile, segments } = await fixture();
  Object.assign(returnedFile.segments[0], { target: "Merhaba", status: "confirmed", reviewState: "reviewed" });
  const result = await run();
  assert.equal(result.ok, true);
  assert.equal(result.changes[0].target, "Merhaba");
  assert.equal(result.changes[0].status, "confirmed");
  assert.equal(result.changes[0].reviewState, "needs-review");
  assert.equal(result.changes[0].revision, 3);
  assert.equal(result.changes[0].storageVersion, 10);
  assert.equal(segments[0].target, "");
  const trusted = await run({ reviewPolicy: "trusted" });
  assert.equal(trusted.changes[0].reviewState, "");
});

test("trusted imports preserve owner blocks and translator requests for review", async () => {
  const { run, returnedFile, segments } = await fixture();
  Object.assign(returnedFile.segments[0], { target: "Merhaba", status: "confirmed", reviewState: "needs-review" });
  assert.equal((await run({ reviewPolicy: "trusted" })).changes[0].reviewState, "needs-review");
  segments[0].reviewState = "blocked";
  assert.equal((await run({ reviewPolicy: "trusted" })).changes[0].reviewState, "blocked");
});

test("concurrent target/tag/status edits require a single explicit choice and block the whole file", async () => {
  const { run, returnedFile, segments } = await fixture();
  Object.assign(segments[0], { target: "Local", status: "draft", tags: [{ id: "local-tag" }] });
  Object.assign(returnedFile.segments[0], { target: "Returned", status: "confirmed", tags: [{ id: "remote-tag" }] });
  Object.assign(returnedFile.segments[1], { target: "Ready", status: "draft" });
  const conflict = await run();
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicts[0].key, "segment-0");
  assert.deepEqual(conflict.changes, []);
  const selected = await run({ choices: { "segment-0": "returned" } });
  assert.equal(selected.ok, true);
  assert.deepEqual(selected.changes[0].tags, [{ id: "remote-tag" }]);
  assert.equal(selected.changes.length, 2);
  const manual = await run({
    reviewPolicy: "trusted",
    choices: { "segment-0": { target: "Reviewed resolution", status: "confirmed" } }
  });
  assert.equal(manual.changes[0].status, "draft");
  assert.equal(manual.changes[0].reviewState, "needs-review");
});

test("identical concurrent targets do not demote current review or duplicate changes", async () => {
  const { run, returnedFile, segments } = await fixture();
  Object.assign(segments[0], { target: "Same", status: "confirmed", reviewState: "reviewed" });
  Object.assign(returnedFile.segments[0], { target: "Same", status: "confirmed" });
  assert.deepEqual((await run()).changes, []);
});

test("explicit clearing of a previously translated target is a change", async () => {
  const f = await fixture();
  Object.assign(f.segments[0], { target: "Old", status: "confirmed" });
  const baseline = await f.api.createFileBaseline({
    dispatchId: "dispatch-1",
    projectId: "project-1",
    document: f.document,
    segments: f.segments,
    sourceStructure: f.sourceStructure
  });
  f.returnedFile.baselineDigest = baseline.digest;
  const result = await f.run({ baseline });
  assert.equal(result.ok, true);
  assert.equal(result.changes[0].target, "");
  assert.equal(result.changes[0].status, "empty");
});

test("stable comment identities combine independent additions and expose conflicting edits", async () => {
  const f = await fixture();
  f.segments[0].comments = [{ id: "base-comment", body: "Original", state: "open" }];
  const baseline = await f.api.createFileBaseline({
    dispatchId: "dispatch-1",
    projectId: "project-1",
    document: f.document,
    segments: f.segments,
    sourceStructure: f.sourceStructure
  });
  f.returnedFile.baselineDigest = baseline.digest;
  f.returnedFile.segments[0].comments = [
    { id: "base-comment", body: "Original", state: "open" },
    { id: "remote-comment", body: "Remote note", state: "open" }
  ];
  f.segments[0].comments.push({ id: "local-comment", body: "Local note", state: "open" });
  const combined = await f.run({ baseline });
  assert.equal(combined.ok, true);
  assert.deepEqual(
    combined.changes[0].comments.map((comment) => comment.id),
    ["base-comment", "local-comment", "remote-comment"]
  );
  f.segments[0].comments[0].body = "Local edit";
  f.returnedFile.segments[0].comments[0].body = "Remote edit";
  const conflict = await f.run({ baseline });
  assert.equal(conflict.conflicts[0].key, "segment-0:comment:base-comment");
  assert.deepEqual(conflict.changes, []);
  const resolved = await f.run({ baseline, choices: { "segment-0:comment:base-comment": "local" } });
  assert.equal(resolved.changes[0].comments[0].body, "Local edit");
});

test("file rename and local storage generations are harmless while source revision/reconstruction changes block", async () => {
  const { run, document, segments, sourceStructure } = await fixture();
  document.name = "renamed.json";
  segments.forEach((segment) => {
    segment.documentName = document.name;
    segment.storageVersion += 5;
  });
  assert.equal((await run()).ok, true);
  document.sourceVersionId = "new-version";
  assert.equal((await run()).ok, false);
  document.sourceVersionId = "version-1";
  sourceStructure.localizationStructure.sourceJson.body = "changed shell";
  assert.equal((await run()).ok, false);
});

test("resegmentation, source edits and missing current segments block without changing records", async () => {
  for (const mutate of [
    (segments) => {
      segments[0].id = "new-segment";
    },
    (segments) => {
      segments[0].source = "Updated source";
    },
    (segments) => {
      segments[0].structure.jsonPath = ["different"];
    },
    (segments) => {
      segments.pop();
    }
  ]) {
    const { run, segments } = await fixture();
    mutate(segments);
    const result = await run();
    assert.equal(result.ok, false);
    assert.ok(result.blocked.length);
    assert.deepEqual(result.changes, []);
  }
});
