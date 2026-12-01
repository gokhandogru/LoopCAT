const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { REVIEWED_BEHAVIOR_SUITES, verifyReviewedContracts } = require("../../scripts/verify-review-contracts.cjs");

const root = path.resolve(__dirname, "../..");

test("review release contracts explicitly execute repaired behavior suites and propagate every process failure", () => {
  for (const name of [
    "ai-operation-boundaries",
    "ai-transport",
    "protected-provider-operations",
    "review-composition-wiring",
    "project-operation",
    "workspace-sync-controller"
  ]) {
    assert.ok(REVIEWED_BEHAVIOR_SUITES.includes(`tests/unit/${name}.test.cjs`));
  }
  const invocations = [];
  const good = verifyReviewedContracts({
    root,
    run: (...args) => {
      invocations.push(args);
      return { status: 0, stdout: "# tests 12\n# pass 12\n# fail 0\n" };
    }
  });
  assert.deepEqual(good.failures, []);
  assert.equal(invocations[0][0], process.execPath);
  assert.deepEqual(invocations[0][1].slice(2), REVIEWED_BEHAVIOR_SUITES);
  assert.equal(invocations[0][2].cwd, root);
  assert.ok(invocations[0][2].timeout > 0);
  for (const result of [
    { status: 1, stdout: "assertion failed" },
    { status: null, error: new Error("spawn unavailable") },
    { status: 0, error: new Error("timeout") },
    { status: null, signal: "SIGTERM" }
  ]) {
    assert.equal(verifyReviewedContracts({ root, run: () => result }).failures.length, 1);
  }
});

test("review release contracts fail closed when any required suite is missing", () => {
  let ran = false;
  const missing = REVIEWED_BEHAVIOR_SUITES[0];
  const result = verifyReviewedContracts({
    root,
    exists: (file) => file !== path.join(root, missing),
    run: () => {
      ran = true;
    }
  });
  assert.deepEqual(result.failures, [`Missing reviewed behavior suite: ${missing}`]);
  assert.equal(ran, false);
});

function rejectsFault(testFile, testName, hook) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-release-contract-"));
  try {
    const hookFile = path.join(temporary, "fault.cjs");
    fs.writeFileSync(hookFile, hook);
    const environment = { ...process.env };
    Reflect.deleteProperty(environment, "NODE_TEST_CONTEXT");
    const result = spawnSync(
      process.execPath,
      [
        "--require",
        hookFile,
        "--test",
        "--test-reporter=tap",
        "--test-timeout=10000",
        `--test-name-pattern=${testName}`,
        testFile
      ],
      {
        cwd: root,
        env: environment,
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000
      }
    );
    const output = `${result.stdout || ""}${result.stderr || ""}`;
    assert.ifError(result.error);
    assert.equal(result.status, 1, output);
    assert.match(output, /ERR_ASSERTION|ERR_TEST_FAILURE/, output);
    assert.match(output, /# fail [1-9]/, output);
    assert.doesNotMatch(output, /fault anchor missing|test timed out|SyntaxError|Cannot find module/);
  } finally {
    const resolved = path.resolve(temporary);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("loopcat-release-contract-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

test("release operation regressions reject removal of the navigation guard without changing production files", () => {
  rejectsFault(
    "tests/unit/project-operation.test.cjs",
    "operation registry cancels A",
    `
    require("node:module").registerHooks({
      load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        if (!url.endsWith("/src/features/editor/project-operation.js")) return result;
        const source = String(result.source);
        const anchor = "!navigating && !controller.signal.aborted";
        if (!source.includes(anchor)) throw new Error("fault anchor missing");
        return { ...result, source: source.replace(anchor, "!controller.signal.aborted") };
      }
    });
  `
  );
});

test("release transport regressions reject bypassing the protected bridge without making real network requests", () => {
  rejectsFault(
    "tests/unit/ai-transport.test.cjs",
    "direct suggestions use the protected bridge",
    `
    const fs = require("node:fs");
    const original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      const source = original.call(this, file, ...args);
      if (!String(file).replaceAll("\\\\", "/").endsWith("/ai-command-domain.js")) return source;
      const anchor = "return await fetchJsonWithTimeout(OPENAI_RESPONSES_URL, request, {";
      if (!String(source).includes(anchor)) throw new Error("fault anchor missing");
      return String(source).replace(anchor, "return await fetch(OPENAI_RESPONSES_URL, request, {");
    };
  `
  );
});
