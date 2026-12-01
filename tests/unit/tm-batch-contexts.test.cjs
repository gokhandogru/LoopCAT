const assert = require("node:assert/strict");
const test = require("node:test");
test("batch contexts preserve document ordering, boundaries, descriptors and explicit context", async () => {
  const { buildTmBatchContexts } = await import("../../src/features/editor/tm-batch-contexts.js");
  const { linguistics } = await import("../../src/features/linguistics/core.js");
  const rows = [
    { id: "a", documentId: "one", documentName: "First", source: "Start", index: 9 },
    { id: "b", documentId: "two", documentName: "Second", source: "Alone", index: 1, contextKey: "explicit" },
    { id: "c", documentId: "one", documentName: "First", source: "End", index: 2, sourceDescriptor: { kind: "text" } }
  ];
  const contexts = buildTmBatchContexts(rows, { domain: "medical" });
  for (const row of rows) {
    const old = linguistics.contextFor(row, rows);
    old.previousSource ||= "";
    old.nextSource ||= "";
    old.domain = "medical";
    assert.deepEqual(contexts.get(row.id), old);
  }
  assert.equal(contexts.get("a").nextSource, "End");
  assert.equal(contexts.get("b").previousBoundary, true);
  assert.equal(contexts.get("b").nextBoundary, true);
});
test("TM context preparation uses bounded linear record access at 1000, 5000 and 10000 rows", async (t) => {
  const { buildTmBatchContexts } = await import("../../src/features/editor/tm-batch-contexts.js");
  const results = [];
  for (const count of [1000, 5000, 10000]) {
    let reads = 0;
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `s${i}`,
      source: `Source ${i}`,
      index: i,
      get documentId() {
        reads++;
        return `doc-${Math.floor(i / 100)}`;
      }
    }));
    const measurements = [];
    for (let repeat = 0; repeat < 5; repeat++) {
      reads = 0;
      const start = performance.now();
      const contexts = buildTmBatchContexts(rows, { domain: "test" });
      measurements.push(performance.now() - start);
      assert.equal(contexts.size, count);
      assert.ok(reads <= count * 10, `${reads} reads for ${count} rows`);
    }
    results.push({ rows: count, documentIdReads: reads, medianMs: measurements.sort((a, b) => a - b)[2] });
  }
  t.diagnostic(JSON.stringify(results));
});
