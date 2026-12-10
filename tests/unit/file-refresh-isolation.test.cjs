const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "src/app/application-composition.js"), "utf8");
const start = source.indexOf("  const refreshFileLifecycle = async (projectId) => {");
const end = source.indexOf("  const fileManagementController =", start);
assert.ok(start >= 0 && end > start);
const load = (file) => import(pathToFileURL(path.join(root, file)).href);

for (const stage of ["project", "segments", "summary"]) {
  for (const navigateBack of [false, true]) {
    test(`file refresh does not publish after ${stage} navigation${navigateBack ? " A-B-A" : " A-B"}`, async () => {
      const { createEditorSessionStore } = await load("src/features/editor/editor-session-store.js");
      const { runProjectOperation } = await load("src/features/editor/project-operation.js");
      const projectA = { id: "A", documents: [] };
      const store = createEditorSessionStore({
        project: projectA,
        projects: [projectA],
        segments: [{ id: "old", projectId: "A" }]
      });
      let release, reached;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const started = new Promise((resolve) => {
        reached = resolve;
      });
      const calls = [];
      const pause = async (name, value) => {
        if (stage === name) {
          reached();
          await gate;
        }
        return value;
      };
      const noop = () => {};
      const refresh = vm.runInNewContext(source.slice(start, end) + "\nrefreshFileLifecycle;", {
        runProjectOperation,
        editorSessionStore: store,
        applicationStore: { getState: () => ({ navigation: { documentId: "" } }) },
        storageApi: { get: () => pause("project", projectA) },
        getProjectSegments: () => pause("segments", [{ id: "stored", projectId: "A" }]),
        segmentTargetStateService: { prepareHistories: (value) => value },
        appRuntime: { commands: { undoStore: { invalidateAffected: noop } } },
        segmentSelection: { sync: noop },
        segmentFilterService: { invalidate: noop },
        workspaceDirtyStateController: { mark: noop },
        projectSummaryController: { refresh: () => pause("summary") },
        applicationAggregatePresentationController: { render: () => calls.push("render") },
        fileManagementController: { refresh: () => calls.push("files") },
        editorContextController: { refresh: () => calls.push("context") }
      });
      const pending = refresh("A");
      await started;
      store.beginNavigation().complete();
      store.replace({ project: { id: "B", documents: [] }, segments: [{ id: "b", projectId: "B" }] });
      if (navigateBack) {
        store.beginNavigation().complete();
        store.replace({ project: projectA, segments: [{ id: "reopened", projectId: "A" }] });
      }
      release();
      await pending;
      assert.equal(store.getProject().id, navigateBack ? "A" : "B");
      assert.equal(store.getSegments()[0].id, navigateBack ? "reopened" : "b");
      assert.deepEqual(calls, []);
    });
  }
}

for (const changed of ["project", "segments"]) {
  test(`file refresh preserves newer ${changed} while storage is pending`, async () => {
    const { createEditorSessionStore } = await load("src/features/editor/editor-session-store.js");
    const { runProjectOperation } = await load("src/features/editor/project-operation.js");
    const project = { id: "A", name: "old", documents: [] };
    const store = createEditorSessionStore({ project, segments: [{ id: "a", target: "saved" }] });
    let release, reached;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      reached = resolve;
    });
    const refresh = vm.runInNewContext(source.slice(start, end) + "\nrefreshFileLifecycle;", {
      runProjectOperation,
      editorSessionStore: store,
      applicationStore: { getState: () => ({ navigation: { documentId: "" } }) },
      storageApi: { get: () => Promise.resolve(structuredClone(project)) },
      getProjectSegments: async () => {
        reached();
        await gate;
        return [{ id: "stale" }];
      },
      segmentTargetStateService: { prepareHistories: (value) => value }
    });
    const pending = refresh("A");
    await started;
    if (changed === "project") store.getProject().name = "New name";
    else store.getSegments()[0].target = "New typing";
    release();
    assert.equal(await pending, false);
    assert.equal(store.getSegments()[0].id, "a");
    assert.equal(
      changed === "project" ? store.getProject().name : store.getSegments()[0].target,
      changed === "project" ? "New name" : "New typing"
    );
  });
}
