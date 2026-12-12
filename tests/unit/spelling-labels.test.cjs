const assert = require("node:assert/strict");
const test = require("node:test");

const controls = [
  "Spelling",
  "Language packs",
  "Project dictionary",
  "Personal dictionary",
  "Check project spelling",
  "Spelling not checked",
  "Spelling warnings",
  "No spelling warnings",
  "Scan cancelled",
  "Text changed. Run again.",
  "Checking spelling",
  "Cancel",
  "Next",
  "Previous",
  "Go to segment",
  "Segment",
  "Showing first 50 warnings",
  "Choose a dictionary",
  "Dictionary missing",
  "No matching dictionary",
  "Available for this session",
  "Keep the file to import it again.",
  "Later",
  "Close",
  "Install",
  "Install from file",
  "Download",
  "Save pack file",
  "Refresh catalogue",
  "Import catalogue",
  "Installed",
  "All languages",
  "Search languages",
  "No matches",
  "Active",
  "Use for this project",
  "Update",
  "Remove",
  "Licence",
  "Withdrawn",
  "Language",
  "Version",
  "Add word",
  "Search words",
  "No words yet",
  "New word",
  "This project only",
  "All projects in this language",
  "Open a project first.",
  "Working…",
  "Ready",
  "Could not load the dictionary.",
  "Reinstall",
  "Select a dictionary for this project.",
  "Project language",
  "No dictionary is installed.",
  "Dictionary verified.",
  "Catalogue updated.",
  "Remove this dictionary?",
  "Use a downloaded pack file to install offline.",
  "Select a language pack to enable spellchecking.",
  "Open spelling settings",
  "Saved",
  "Import",
  "Search",
  "Check again",
  "Unable to save.",
  "Unavailable",
  "Remove word",
  "Open",
  "All",
  "Undo",
  "Warning",
  "Pack manager",
  "Spelling check",
  "Details",
  "Search dictionary",
  "No project",
  "Source",
  "Download and install",
  "The previous dictionary is still available.",
  "Try again",
  "Spelling suggestions",
  "No spelling suggestions",
  "Ignore once",
  "Add to project dictionary",
  "Add to personal dictionary",
  "Copy",
  "Paste",
  "Use the keyboard shortcut to paste.",
  "Use the keyboard shortcut to copy.",
  "Possible spelling errors",
  "Press Shift+F10 on a word for suggestions."
];

test("spelling settings, QA and correction menus use the UI locale, including regional variants", async () => {
  const { spellingLabel } = await import("../../src/features/spelling/labels.js");
  for (const english of controls) {
    assert.equal(spellingLabel(english, "en-US"), english);
    for (const lang of ["es-ES", "ca-ES", "tr_TR", "ar"]) {
      const label = spellingLabel(english, lang);
      assert.ok(label.trim());
      if (english === "Segment" && (lang === "ca-ES" || lang === "tr_TR")) continue;
      assert.notEqual(label, english, lang + " " + english);
      if (lang === "ar") assert.match(label, /\p{Script=Arabic}/u);
    }
  }
  assert.equal(spellingLabel("Spelling", "es-MX"), "Ortografía");
  assert.equal(spellingLabel("Check project spelling", "ca"), "Revisa l’ortografia del projecte");
  assert.equal(spellingLabel("Ignore once", "tr-TR"), "Bir kez yoksay");
  assert.equal(spellingLabel("Spelling check", "ar-SA"), "التدقيق الإملائي");
  assert.equal(spellingLabel("Open", "it"), "Open");
  assert.equal(spellingLabel("Unknown control", "ca"), "Unknown control");
});
