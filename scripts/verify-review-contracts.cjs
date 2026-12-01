const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// These executable regressions replace obsolete source-string requirements for
// live mutation, rollback after cancellation, and uncaptured project reads.
// Keep the suites explicit: release verification must not silently skip a
// repaired boundary when a file moves or a test process fails to start.
const REVIEWED_BEHAVIOR_SUITES = Object.freeze(
  [
    "ai-alternatives-controller",
    "ai-command-lifecycle-coordinator",
    "ai-credential-storage-service",
    "ai-draft-editing-controller",
    "ai-local-settings-persistence-controller",
    "ai-openai-suggestion-controller",
    "ai-operation-boundaries",
    "ai-pretranslation-controller",
    "ai-project-brief-controller",
    "ai-prompt-test-controller",
    "ai-review-controller",
    "ai-suggestion-persistence-controller",
    "ai-tag-repair-controller",
    "ai-term-candidate-persistence-service",
    "ai-terminology-application-controller",
    "ai-terminology-extraction-controller",
    "ai-transport",
    "autosave-service",
    "command-persistence-service",
    "lazy-ai-command-controller-factories",
    "lazy-ai-openai-suggestion-controller",
    "lazy-ai-project-brief-controller",
    "project-activity-controller",
    "project-deletion-controller",
    "project-export-build-service",
    "project-import-restore-controller",
    "project-open-controller",
    "project-operation",
    "project-resource-context-service",
    "project-term-refresh-controller",
    "protected-provider-operations",
    "review-composition-wiring",
    "segment-operation-proposals",
    "tm-pretranslation-controller",
    "verify-review-contracts",
    "workspace-dirty-state-controller",
    "workspace-package-save-controller",
    "workspace-sync-controller"
  ].map((name) => `tests/unit/${name}.test.cjs`)
);

function verifyReviewedContracts({ root, run = spawnSync, exists = fs.existsSync } = {}) {
  const missing = REVIEWED_BEHAVIOR_SUITES.filter((file) => !exists(path.join(root, file)));
  if (missing.length) {
    return { failures: missing.map((file) => `Missing reviewed behavior suite: ${file}`), output: "", summary: "" };
  }
  const environment = { ...process.env };
  Reflect.deleteProperty(environment, "NODE_TEST_CONTEXT");
  const result = run(process.execPath, ["--test", "--test-reporter=tap", ...REVIEWED_BEHAVIOR_SUITES], {
    cwd: root,
    env: environment,
    encoding: "utf8",
    windowsHide: true,
    timeout: 180000,
    maxBuffer: 20 * 1024 * 1024
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  const failures = [];
  if (result.error || result.signal || result.status !== 0) {
    failures.push(
      `Reviewed behavior regressions failed (${result.error?.message || result.signal || `exit ${result.status}`}).\n${output}`
    );
  }
  const summary = output
    .split(/\r?\n/)
    .filter((line) => /^# (tests|pass|fail|cancelled|skipped|duration_ms) /.test(line))
    .join("\n");
  return { failures, output, summary };
}

module.exports = { REVIEWED_BEHAVIOR_SUITES, verifyReviewedContracts };

if (require.main === module) {
  const result = verifyReviewedContracts({ root: path.resolve(__dirname, "..") });
  if (result.failures.length) {
    console.error(result.failures.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(`Reviewed behavior contracts passed.\n${result.summary}`);
  }
}
