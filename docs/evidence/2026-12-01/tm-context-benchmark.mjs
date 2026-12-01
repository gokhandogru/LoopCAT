import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { linguistics } from "../../../src/features/linguistics/core.js";
import { buildTmBatchContexts } from "../../../src/features/editor/tm-batch-contexts.js";

const results = [];
function previousContexts(segments) {
  return segments.map((segment) => {
    const document = segments.filter((item) => item.documentId === segment.documentId);
    const index = document.findIndex((item) => item.id === segment.id);
    return {
      ...linguistics.contextFor(segment, segments),
      previousSource: document[index - 1]?.source || "",
      nextSource: document[index + 1]?.source || "",
      domain: ""
    };
  });
}
for (const count of [1000, 5000, 10000]) {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: `s${index}`,
    documentId: "single-document",
    index,
    source: `Source ${index}`
  }));
  const oldTimes = [],
    newTimes = [];
  for (let repeat = 0; repeat < 3; repeat++) {
    let start = performance.now();
    const old = previousContexts(rows);
    oldTimes.push(performance.now() - start);
    start = performance.now();
    const next = buildTmBatchContexts(rows);
    newTimes.push(performance.now() - start);
    for (const index of [0, Math.floor(count / 2), count - 1]) assert.deepEqual(next.get(rows[index].id), old[index]);
  }
  const oldMedianMs = oldTimes.sort((a, b) => a - b)[1],
    newMedianMs = newTimes.sort((a, b) => a - b)[1];
  results.push({ rows: count, runs: 3, oldMedianMs, newMedianMs, speedup: oldMedianMs / newMedianMs });
  console.log(JSON.stringify(results.at(-1)));
}
writeFileSync(
  new URL("tm-context-benchmark.json", import.meta.url),
  JSON.stringify({ node: process.version, generatedAt: new Date().toISOString(), results }, null, 2)
);
