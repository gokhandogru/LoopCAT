const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const moduleAt = (relativePath) => import(pathToFileURL(path.join(root, relativePath)).href);

function createHarness(createSegmentFilterService, overrides = {}) {
  const calls = [];
  const segments = overrides.segments || [
    { id: "a", documentId: "doc-a", source: "Install app", target: "Kur", status: "draft" },
    { id: "b", documentId: "doc-a", source: "Open file", target: "Dosya", status: "confirmed" },
    { id: "c", documentId: "doc-b", source: "Review", target: "İncele", status: "empty" }
  ];
  let filters = {
    query: "",
    scope: "both",
    regex: false,
    caseSensitive: false,
    status: "all",
    reviewState: "",
    aiState: "",
    ...(overrides.filters || {})
  };
  let documentId = overrides.documentId || "";
  const service = createSegmentFilterService({
    evaluateRegex: overrides.evaluateRegex,
    onResults: overrides.onResults,
    getSegments() {
      calls.push(["getSegments"]);
      return segments;
    },
    getFilters() {
      calls.push(["getFilters"]);
      return filters;
    },
    getDocumentId() {
      calls.push(["getDocumentId"]);
      return documentId;
    },
    normalizeCase(value) {
      calls.push(["normalizeCase", value]);
      return String(value || "").toLocaleLowerCase("en-US");
    },
    provenance: {
      hasAiDraft(segment) {
        calls.push(["hasAiDraft", segment.id]);
        return Boolean(segment.aiDraft);
      },
      hasAiSuggestions(segment) {
        calls.push(["hasAiSuggestions", segment.id]);
        return Boolean(segment.aiSuggestions);
      },
      aiRiskLevel(segment) {
        calls.push(["aiRiskLevel", segment.id]);
        return segment.risk || "";
      }
    }
  });
  return {
    calls,
    segments,
    service,
    setDocumentId(value) {
      documentId = value;
    },
    patchFilters(patch) {
      filters = { ...filters, ...patch };
    }
  };
}

test("SegmentFilterService preserves empty, scoped literal, normalized, and case-sensitive query matching", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const harness = createHarness(createSegmentFilterService);
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), true);
  harness.patchFilters({ query: "install", scope: "source" });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), true);
  harness.patchFilters({ scope: "target" });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), false);
  harness.patchFilters({ query: "Install", scope: "both", caseSensitive: true });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), true);
  harness.patchFilters({ query: "install" });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), false);
});

test("SegmentFilterService preserves regex case flags, scope, and invalid-pattern containment", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  let ready;
  const completed = new Promise((resolve) => {
    ready = resolve;
  });
  const harness = createHarness(createSegmentFilterService, {
    onResults: ready,
    evaluateRegex: ({ pattern, caseSensitive, records }) => {
      const regex = new RegExp(pattern, caseSensitive ? "" : "i");
      return Promise.resolve(records.map((record) => ({ id: record.id, match: regex.test(record.text) })));
    },
    filters: { query: "^install", scope: "source", regex: true }
  });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), false);
  await completed;
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), true);
  harness.patchFilters({ caseSensitive: true });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), false);
  harness.patchFilters({ query: "[" });
  assert.equal(harness.service.queryMatcher()(harness.segments[0]), false);
});

test("SegmentFilterService preserves AI filter modes and unknown-filter passthrough", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const segment = { id: "ai", aiDraft: true, aiSuggestions: true, risk: "high" };
  const harness = createHarness(createSegmentFilterService);
  assert.equal(harness.service.passesAiFilter(segment), true);
  harness.patchFilters({ aiState: "ai-draft" });
  assert.equal(harness.service.passesAiFilter(segment), true);
  harness.patchFilters({ aiState: "ai-suggestions" });
  assert.equal(harness.service.passesAiFilter(segment), true);
  harness.patchFilters({ aiState: "ai-review-risk" });
  assert.equal(harness.service.passesAiFilter(segment), true);
  harness.patchFilters({ aiState: "high-ai-risk" });
  assert.equal(harness.service.passesAiFilter(segment), true);
  segment.risk = "medium";
  assert.equal(harness.service.passesAiFilter(segment), false);
  harness.patchFilters({ aiState: "future-filter" });
  assert.equal(harness.service.passesAiFilter(segment), true);
});

test("SegmentFilterService preserves document, comments, review-state, open, exact-status, and query ordering", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const segment = {
    id: "review",
    documentId: "doc-a",
    source: "Source",
    target: "Target",
    status: "draft",
    comments: [],
    reviewNote: " note ",
    reviewState: "needs-review"
  };
  const harness = createHarness(createSegmentFilterService, { documentId: "doc-a" });
  let queryCalls = 0;
  assert.equal(
    harness.service.matches(segment, () => (++queryCalls, true)),
    true
  );
  harness.setDocumentId("doc-b");
  assert.equal(
    harness.service.matches(segment, () => (++queryCalls, true)),
    false
  );
  assert.equal(queryCalls, 1);
  harness.setDocumentId("");
  harness.patchFilters({ reviewState: "comments" });
  assert.equal(harness.service.matches(segment), true);
  segment.reviewNote = "";
  assert.equal(harness.service.matches(segment), false);
  harness.patchFilters({ reviewState: "needs-review" });
  assert.equal(harness.service.matches(segment), true);
  harness.patchFilters({ reviewState: "reviewed" });
  assert.equal(harness.service.matches(segment), false);
  harness.patchFilters({ reviewState: "", status: "open" });
  assert.equal(harness.service.matches(segment), true);
  segment.status = "confirmed";
  assert.equal(harness.service.matches(segment), false);
  harness.patchFilters({ status: "confirmed" });
  assert.equal(harness.service.matches(segment), true);
});

test("SegmentFilterService preserves project indexes, revision-keyed cache identity, filter-key refresh, and invalidation", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const harness = createHarness(createSegmentFilterService);
  assert.deepEqual(harness.service.allIndexes(), [0, 1, 2]);
  const first = harness.service.visibleIndexes();
  assert.deepEqual(first, [0, 1, 2]);
  assert.equal(harness.service.visibleIndexes(), first);
  harness.patchFilters({ status: "open" });
  const open = harness.service.visibleIndexes();
  assert.deepEqual(open, [0, 2]);
  assert.notEqual(open, first);
  harness.service.invalidate();
  const invalidated = harness.service.visibleIndexes();
  assert.deepEqual(invalidated, [0, 2]);
  assert.notEqual(invalidated, open);
});

test("SegmentFilterService preserves visible positions, missing fallback, first-visible fallback, and document-key refresh", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const harness = createHarness(createSegmentFilterService, { filters: { status: "open" } });
  assert.equal(harness.service.visiblePosition(0), 0);
  assert.equal(harness.service.visiblePosition(2), 1);
  assert.equal(harness.service.visiblePosition(1), -1);
  assert.equal(harness.service.firstVisible(), 0);
  harness.setDocumentId("missing");
  assert.deepEqual(harness.service.visibleIndexes(), []);
  assert.equal(harness.service.firstVisible(), -1);
});

test("SegmentFilterService validates boundaries and exposes an immutable API", async () => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  assert.throws(
    () => createSegmentFilterService({}),
    /requires segment, filter, document, case-normalization, and provenance boundaries/
  );
  const { service } = createHarness(createSegmentFilterService);
  assert.equal(Object.isFrozen(service), true);
});

test("regex target membership refreshes after drafts, undo and redo despite unchanged cached membership", async (t) => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  const { createSegmentDraftApplicationService } = await moduleAt(
    "src/features/editor/segment-draft-application-service.js"
  );
  const { createSegmentCommandRestorationController } = await moduleAt(
    "src/features/editor/segment-command-restoration-controller.js"
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [],
    presentations = [];
  let published = 0;
  const h = createHarness(createSegmentFilterService, {
    segments: [{ id: "a", source: "Source", target: "foo", status: "draft" }],
    filters: { query: "^foo$", scope: "target", regex: true },
    evaluateRegex(payload, options) {
      return new Promise((resolve) => {
        requests.push({ ...payload, ...options, resolve });
      });
    },
    onResults: () => {
      published++;
    }
  });
  const resolveRequest = async (index) => {
    const request = requests[index];
    const regex = new RegExp(request.pattern);
    request.resolve(request.records.map((row) => ({ id: row.id, match: regex.test(row.text) })));
    await Promise.resolve();
  };
  h.service.visibleIndexes();
  t.mock.timers.tick(200);
  await resolveRequest(0);
  assert.deepEqual(h.service.visibleIndexes(), [0]);
  const draft = createSegmentDraftApplicationService({
    targetState: {
      setTarget: (segment, target, status) => Object.assign(segment, { target, status }),
      touch: (segment, options) => {
        if (options.invalidateFilters) h.service.invalidate();
      },
      capturePatch: (segment) => ({ target: segment.target })
    },
    filters: h.service,
    presentation: {
      renderSegments: () => presentations.push("full"),
      scheduleRowUpdate: () => presentations.push("row"),
      cancelRowUpdate() {},
      renderProgress() {},
      scheduleHistory() {}
    },
    workspace: { markDirty() {} }
  });
  draft.apply({ index: 0, segment: h.segments[0], target: "bar" });
  assert.deepEqual(presentations, ["row"], "typing keeps the editor mounted while the query refreshes");
  t.mock.timers.tick(199);
  assert.equal(requests.length, 1);
  t.mock.timers.tick(1);
  assert.equal(requests[1].records[0].text, "bar");
  await resolveRequest(1);
  assert.deepEqual(h.service.visibleIndexes(), []);
  const restoration = createSegmentCommandRestorationController({
    editorSessionStore: {
      getSegments: () => h.segments,
      replaceSegmentAt: (index, row) => {
        h.segments[index] = row;
      }
    },
    targetState: {
      capturePatch: (segment) => ({ target: segment.target }),
      applyPatch: (segment, patch) => Object.assign(segment, patch),
      prepareHistory: (segment) => segment
    },
    autosave: { clear() {} },
    persistence: { save: () => Promise.resolve(), saveMany: () => Promise.resolve() },
    selection: {
      getActiveSegment: () => h.segments[0],
      select() {},
      selectGrid() {},
      inspect() {},
      normalize: (value) => value,
      focus() {},
      navigateNext: () => Promise.resolve()
    },
    filters: h.service,
    presentation: {
      renderSegments: h.service.visibleIndexes,
      renderProgress() {},
      renderHistory() {},
      renderAll: h.service.visibleIndexes,
      refreshContext: () => Promise.resolve()
    },
    workspace: { markDirty() {} },
    clone: structuredClone,
    now: () => "now"
  });
  await restoration.restorePatch("a", { target: "foo" });
  t.mock.timers.tick(200);
  await resolveRequest(2);
  assert.deepEqual(h.service.visibleIndexes(), [0]);
  await restoration.restorePatch("a", { target: "bar" });
  t.mock.timers.tick(200);
  await resolveRequest(3);
  assert.deepEqual(h.service.visibleIndexes(), []);
  assert.equal(published, 4);
});

test("regex results from older text, queries and projects never replace current membership", async (t) => {
  const { createSegmentFilterService } = await moduleAt("src/features/editor/segment-filter-service.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  let published = 0;
  const h = createHarness(createSegmentFilterService, {
    segments: [{ id: "a", target: "foo", status: "draft" }],
    filters: { query: "foo", scope: "target", regex: true },
    evaluateRegex(payload, options) {
      return new Promise((resolve) => {
        requests.push({ ...payload, ...options, resolve });
      });
    },
    onResults: () => {
      published++;
    }
  });
  h.service.visibleIndexes();
  t.mock.timers.tick(200);
  h.segments[0].target = "bar";
  h.service.invalidateText();
  t.mock.timers.tick(200);
  h.patchFilters({ query: "baz" });
  h.service.visibleIndexes();
  t.mock.timers.tick(200);
  h.segments.splice(0, 1, { id: "new-project-row", target: "baz", status: "draft" });
  h.service.invalidate();
  h.service.visibleIndexes();
  t.mock.timers.tick(200);
  requests[3].resolve([{ id: "new-project-row", match: true }]);
  await Promise.resolve();
  assert.deepEqual(h.service.visibleIndexes(), [0]);
  for (const request of requests.slice(0, 3).reverse()) {
    assert.equal(request.signal.aborted, true);
    request.resolve([{ id: "a", match: true }]);
    await Promise.resolve();
  }
  assert.equal(published, 1);
  assert.deepEqual(h.service.visibleIndexes(), [0]);
  assert.equal(h.service.matches(h.segments[0]), true);
});
