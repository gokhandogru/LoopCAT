const assert = require("node:assert/strict");
const test = require("node:test");

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const method of ["undo", "redo"]) {
  for (const stage of ["command", "refresh"]) {
    test(`an extra ${method} with no entry does not cancel the successful ${stage} refresh`, async () => {
      const [
        { createCommandBus },
        { createUndoStore },
        { createEditorSessionStore },
        { createApplicationCommandHistoryController }
      ] = await Promise.all([
        import("../../src/commands/command-bus.js"),
        import("../../src/commands/undo-store.js"),
        import("../../src/features/editor/editor-session-store.js"),
        import("../../src/app/application-command-history-controller.js")
      ]);
      const gate = deferred();
      const reached = deferred();
      const project = { id: "p" };
      const session = createEditorSessionStore({ project, projects: [project], segments: [{ id: "old" }] });
      const bus = createCommandBus({ undoStore: createUndoStore() });
      let pauseCommand = false;
      let loads = 0;
      const command = async () => {
        if (pauseCommand && stage === "command") {
          reached.resolve();
          await gate.promise;
        }
        return { activeSegmentId: "restored" };
      };
      bus.recordApplied({ id: "delete-document", projectId: "p", execute: command, undo: command });
      if (method === "redo") await bus.undo("p");
      pauseCommand = true;
      const noop = () => {};
      const controls = { undo: { disabled: false }, redo: { disabled: false } };
      const controller = createApplicationCommandHistoryController({
        controls,
        context: { getProjectId: () => "p", getView: () => "editor" },
        commands: bus,
        edits: { finalizeProject: noop, finalizeAll: noop, focusActive: noop },
        session,
        projects: {
          async load() {
            loads += 1;
            if (stage === "refresh") {
              reached.resolve();
              await gate.promise;
            }
          },
          open: noop,
          readSegments: () => Promise.resolve([{ id: "restored" }]),
          prepareHistories: (rows) => rows
        },
        navigation: { getActiveIndex: () => 0, selectSegment: noop, clearSelection: noop, showProjects: noop },
        resources: {
          markLinkedDirty: noop,
          refreshResources: noop,
          refreshTerms: noop,
          refreshSuggestions: noop,
          refreshEditorContext: noop
        },
        trash: { isOpen: () => false, renderList: noop, renderSummary: noop },
        presentation: { renderAll: noop },
        status: { set: noop }
      });
      const first = controller[method]();
      await reached.promise;
      const extra = controller[method]();
      if (stage === "refresh") assert.equal(await extra, false);
      gate.resolve();
      const results = await Promise.all([first, extra]);
      assert.equal(results[0].receipt.commandId, "delete-document");
      assert.equal(results[1], false);
      assert.equal(loads, 1);
      assert.deepEqual(session.getSegments(), [{ id: "restored" }]);
      assert.equal(controls[method].disabled, true);
      assert.equal(controls[method === "undo" ? "redo" : "undo"].disabled, false);
    });
  }
}
