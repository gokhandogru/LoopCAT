const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { collectUiMessages } = require("../../scripts/i18n-ui-extract.cjs");
const { extractScript } = require("../../scripts/i18n-extract.cjs");

test("assignment helper extraction captures multiline labels and leaves literal content and stable option values alone", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-assignment-i18n-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, "src/features/assignments");
  fs.mkdirSync(directory, { recursive: true });
  for (const file of ["ai.js", "ai-command-domain.js", "qa.js", "quality.js", "validation.js"])
    fs.writeFileSync(path.join(root, file), "");
  fs.writeFileSync(
    path.join(directory, "assignment-controller.js"),
    [
      'node("h2", "Translation packages", body);',
      'button(\n "Save translation package",\n footer, action);',
      'select("Review policy", body, [["needs-review", "Needs owner review"], ["trusted", "Trusted assignment"]]);',
      'input("Translator name", body);',
      'node("p", "User supplied text", body, true);',
      't("Package saved");',
      'function statusLabel(value) { switch (value) { case "prepared": return t("Prepared"); case "sent": return t("Sent"); case "pending": return t("Pending"); case "accepted": return t("Accepted"); case "rejected": return t("Rejected"); case "superseded": return t("Superseded"); } }',
      'const decision = receipt.kind === "term-receipt" ? t("Term decision") : t("Return decision");',
      'const receiptStatus = receipt.undoneAt ? t("Undone") : statusLabel(receipt.status);',
      'errors.push("Source reconstruction has changed.");'
    ].join("\n")
  );
  const messages = new Set(collectUiMessages(root).map((entry) => entry.message));
  for (const text of [
    "Translation packages",
    "Save translation package",
    "Review policy",
    "Needs owner review",
    "Trusted assignment",
    "Translator name",
    "Package saved",
    "Prepared",
    "Sent",
    "Pending",
    "Accepted",
    "Rejected",
    "Superseded",
    "Term decision",
    "Return decision",
    "Undone",
    "Source reconstruction has changed."
  ])
    assert(messages.has(text), text);
  assert(!messages.has("needs-review"));
  assert(!messages.has("trusted"));
  assert(!messages.has("User supplied text"));
  assert(!messages.has("prepared"));
  assert(!messages.has("term-receipt"));
});

test("nested translated HTML templates preserve ICU placeholders without extracting JavaScript tails", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-nested-i18n-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, "src/features/quality");
  fs.mkdirSync(directory, { recursive: true });
  for (const file of ["ai.js", "ai-command-domain.js", "qa.js", "quality.js", "validation.js"])
    fs.writeFileSync(path.join(root, file), "");
  const file = path.join(directory, "revision-history-presentation-service.js");
  fs.writeFileSync(
    file,
    [
      'const note = `<p class="muted">${escapeHtml(localization.source("Showing the latest {value1} of {value2} revisions.", { value1: visible.length, value2: history.length }))}</p>`;',
      "const staticNote = `<p>Previous target revisions</p>`;"
    ].join("\n")
  );
  const messages = new Map(collectUiMessages(root).map((entry) => [entry.message, entry]));
  extractScript(messages, file, "src/features/quality/revision-history-presentation-service.js");
  assert(messages.has("Showing the latest {value1} of {value2} revisions."));
  assert(messages.has("Previous target revisions"));
  assert(
    ![...messages.keys()].some(
      (message) => message.includes("visible.length") || message.includes("history.length") || message.includes("}))}")
    )
  );
});
