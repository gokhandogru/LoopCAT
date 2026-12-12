// Standalone browser regression. No app profile, clipboard or project data.
// node tests/spelling/live-editor.browser.cjs
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const playwright = require("playwright");
const { buildSync } = require("esbuild");
const root = path.resolve(__dirname, "../..");

async function run() {
  const engine = playwright[process.env.LOOPCAT_TEST_BROWSER || "chromium"];
  const browser = await engine.launch({
    headless: true,
    channel: process.env.LOOPCAT_BROWSER_CHANNEL ||
      (engine === playwright.chromium && !fs.existsSync(engine.executablePath()) ? "chrome" : undefined)
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.setContent(
      '<table><tbody id="segmentBody"></tbody></table><textarea id="other" spellcheck="true"></textarea>'
    );
    for (const style of ["tokens", "spelling-live"])
      await page.addStyleTag({ path: path.join(root, "src/ui", style + ".css") });
    const modules = [
      "features/editor/inline-tag-editor",
      "features/editor/target-edit-controller",
      "features/spelling/live-editor",
      "features/spelling/live-labels",
      "commands/edit-target-session",
      "commands/segment-commands",
      "commands/command-bus",
      "commands/undo-store"
    ];
    const bundle = buildSync({
      bundle: true,
      globalName: "api",
      write: false,
      stdin: { resolveDir: root, contents: modules.map((name) => 'export * from "./src/' + name + '.js";').join("\n") }
    });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(() => {
      const { api } = window;
      const body = document.getElementById("segmentBody");
      const commandBus = api.createCommandBus({ undoStore: api.createUndoStore() });
      const editTargetSessions = api.createEditTargetSessionStore({
        commandBus,
        createEditTargetCommand: api.createEditTargetCommand
      });
      const state = (window.state = {
        context: "project-a/en",
        locked: false,
        saves: [],
        actions: [],
        checks: [],
        errors: [],
        original: '🙂 teh <ph id="teh"/>teh',
        calls: []
      });
      const segment = (state.segment = { projectId: "p", id: "s", target: state.original });
      const detectTags = (text) =>
        Array.from(text.matchAll(/<ph [^>]+>/g), (m) => ({ text: m[0], index: m.index, label: "1" }));
      const targetEdit = api.createTargetEditController({
        editorSessionStore: { getProject: () => ({ id: "p" }), getSegments: () => [segment] },
        commandBus,
        editTargetSessions,
        persistence: { debounce: (item) => state.saves.push(item.target) },
        status: { commandsChanged() {} },
        selection: { getActiveIndex: () => 0, ensureVisible() {}, findEditor: () => state.editor },
        createPatch: (item) => ({ target: item.target }),
        restorePatch: (_id, patch) => {
          state.editor.value = segment.target = patch.target;
        },
        applyDraft: ({ target }) => {
          segment.target = target;
          return { segment };
        },
        protectedTags: { targetTags: (item) => detectTags(item.target) },
        undo: () => commandBus.undo("p"),
        redo: () => commandBus.redo("p")
      });
      state.mount = (text, fallback = false) => {
        body.replaceChildren();
        const row = body.insertRow();
        row.dataset.index = "0";
        const cell = row.insertCell();
        cell.className = "target-cell";
        const textarea = document.createElement("textarea");
        textarea.spellcheck = false;
        cell.append(textarea);
        const editor = (state.editor = fallback ? textarea : api.createInlineTagEditor(textarea, { detectTags }));
        editor.dir = "auto";
        editor.lang = "en";
        editor.value = segment.target = text;
        targetEdit.bindTargetEditor({ textarea: editor, editingCell: cell, index: 0, segmentId: segment.id });
        editor.addEventListener("input", (event) => state.calls.push(event.inputType));
      };
      state.live = api.installLiveSpelling({
        document,
        debounceMs: 40,
        getContext: () => state.context,
        canEdit: () => !state.locked,
        check: ({ text }) => {
          state.checks.push(text);
          return Array.from(text.matchAll(/teh|خطا/g), (match) => ({
            word: match[0],
            start: match.index,
            end: match.index + match[0].length
          }));
        },
        suggest: ({ word }) => {
          if (state.delay)
            return new Promise((resolve) => {
              state.resume = () => resolve(["stale"]);
            });
          return word === "teh" ? ["the", "the", "then", '<ph id="danger"/>'] : ["خطأ"];
        },
        protectedRanges: ({ text }) =>
          detectTags(text).map(({ index, text }) => ({ start: index, end: index + text.length })),
        ignoreOnce: ({ word, start }) => state.actions.push(["ignore", word, start]),
        addWord: ({ word, scope }) => state.actions.push([scope, word]),
        clipboardAction: (action) => state.actions.push([action]),
        onError: (error) => state.errors.push(error.message)
      });
      state.mount(state.original);
    });
    const count = (n) => page.waitForFunction((n) => CSS.highlights.get("loopcat-spelling")?.size === n, n);
    const menu = page.locator(".spelling-live-menu");
    const button = (action) => menu.locator('[data-action="' + action + '"]').first();
    await count(2);
    assert.deepEqual(
      await page.evaluate(() => [
        state.editor.spellcheck,
        document.querySelector("#other").spellcheck,
        state.editor.querySelectorAll("*").length,
        ...Array.from(CSS.highlights.get("loopcat-spelling"), (range) => range.toString())
      ]),
      [false, true, 1, "teh", "teh"]
    );
    const point = await page.evaluate(() => {
      const range = [...CSS.highlights.get("loopcat-spelling")][1];
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await page.mouse.click(point.x, point.y, { button: "right" });
    await menu.waitFor();
    assert.equal(await menu.locator('[data-action="replace"]').count(), 2);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await count(1);
    const expected = '🙂 teh <ph id="teh"/>then';
    assert.deepEqual(
      await page.evaluate(() => [
        state.editor.value,
        state.segment.target,
        state.editor.selectionStart,
        state.saves,
        state.calls
      ]),
      [expected, expected, expected.length, [expected], ["insertReplacementText"]]
    );
    await page.keyboard.press("Control+z");
    await count(2);
    assert.equal(await page.evaluate(() => state.editor.value === state.original), true);
    await page.keyboard.press("Control+Shift+z");
    await count(1);
    await page.evaluate(() => state.mount(state.saves.at(-1)));
    await count(1);
    assert.equal(await page.evaluate(() => state.editor.value), expected);

    await page.evaluate(() => {
      state.editor.focus();
      state.editor.setSelectionRange(4, 4);
    });
    await page.keyboard.press("Shift+F10");
    await menu.waitFor();
    await page.keyboard.press("Escape");
    assert.equal(
      await page.evaluate(() => document.activeElement === state.editor && state.editor.selectionStart === 4),
      true
    );
    for (const action of ["ignore", "project", "personal", "copy", "paste"]) {
      await count(1);
      assert.equal(await page.evaluate(() => state.live.menuFor(state.editor, 4)), true);
      await button(action).click();
    }
    assert.deepEqual(await page.evaluate(() => state.actions), [
      ["ignore", "teh", 3],
      ["project", "teh"],
      ["personal", "teh"],
      ["copy"],
      ["paste"]
    ]);

    for (const change of ["context", "caret", "text", "lock", "row", "escape"]) {
      await page.evaluate(() => {
        state.delay = true;
        state.resume = null;
        state.pending = state.live.menuFor(state.editor, 4);
      });
      await page.waitForFunction(() => !!state.resume);
      assert.equal(
        await page.evaluate((change) => {
          if (change === "context") state.context = "project-b/de";
          if (change === "caret") state.editor.setSelectionRange(0, 0);
          if (change === "text") state.editor.value += " changed";
          if (change === "lock") state.locked = true;
          if (change === "row") state.mount(state.original);
          if (change === "escape")
            state.editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          state.resume();
          return state.pending;
        }, change),
        false,
        change
      );
      assert.equal(await menu.count(), 0);
      await page.evaluate(() => {
        state.delay = false;
        state.locked = false;
        state.mount(state.original);
      });
      await count(2);
    }
    assert.equal(
      await page.evaluate(() => {
        state.mount(state.original);
        return state.live.menuFor(state.editor, 4);
      }),
      true
    );
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      state.editor.readOnly = true;
    });
    await count(0);
    assert.equal(await page.evaluate(() => state.live.menuFor(state.editor, 4)), false);
    await page.evaluate(() => {
      state.editor.readOnly = false;
      state.editor.focus();
      state.editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      state.checks.length = 0;
      state.editor.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    });
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => state.checks), []);
    await page.evaluate(() => {
      state.editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      for (let i = 0; i < 10; i++) {
        state.editor.value = "teh " + i;
        state.editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
    });
    await count(1);
    assert.deepEqual(await page.evaluate(() => state.checks), ["teh 9"]);
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "خطا");
      state.editor.setSelectionRange(0, state.editor.value.length);
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
      // Firefox ignores clipboardData in the synthetic constructor.
      if (event.clipboardData?.getData("text/plain") !== "خطا") {
        Object.defineProperty(event, "clipboardData", { value: clipboardData });
      }
      state.editor.dispatchEvent(event);
    });
    assert.equal(await page.evaluate(() => state.editor.value), "خطا");
    await count(1);
    await page.evaluate(() => state.live.menuFor(state.editor, 1));
    await button("replace").click();
    assert.equal(await page.evaluate(() => state.editor.value), "خطأ");
    await page.evaluate(() => state.mount("teh", true));
    await page.locator(".spelling-live-count").click();
    await button("replace").click();
    assert.equal(await page.evaluate(() => state.editor.value), "the");
    assert.deepEqual(
      await page.evaluate(() => {
        state.live.destroy();
        return [CSS.highlights.has("loopcat-spelling"), ...state.errors];
      }),
      [false]
    );
    assert.deepEqual(errors, []);
    console.log("Live spelling editor browser verification passed.");
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
