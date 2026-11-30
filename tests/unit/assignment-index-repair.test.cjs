const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

test("assignment import rebuilds existing large TM and TB indexes without argument-stack overflow", () => {
  // Reducing the child stack reproduces the same V8 argument-limit failure with
  // 20,000 real cached records, keeping the regular suite inexpensive. The
  // fixture can also qualify 130,000+ records with the normal stack explicitly.
  const result = spawnSync(
    process.execPath,
    ["--stack_size=128", path.join(__dirname, "fixtures/assignment-index-repair.cjs")],
    { encoding: "utf8", timeout: 120000, windowsHide: true }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  const report = JSON.parse(result.stdout.trim());
  assert.equal(report.cacheRowsPerIndex, 20000);
  assert.equal(report.importedSegments, 316);
  assert.equal(report.warning, null);
});
