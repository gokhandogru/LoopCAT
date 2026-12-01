const assert = require("node:assert/strict");
const test = require("node:test");
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const tick = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });
test("operation registry cancels A to B to A work and blocks new actions during navigation", async () => {
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const { runProjectOperation } = await import("../../src/features/editor/project-operation.js");
  const session = createEditorSessionStore({ project: { id: "a" } });
  const old = session.beginOperation();
  const first = session.beginNavigation();
  let started = false;
  assert.equal(
    await runProjectOperation(session, () => {
      started = true;
    }),
    false
  );
  assert.equal(started, false);
  const second = session.beginNavigation();
  first.complete();
  assert.equal(first.isCurrent(), false);
  assert.equal(
    await runProjectOperation(session, () => {
      started = true;
    }),
    false
  );
  session.replaceProject({ id: "a" });
  second.complete();
  assert.equal(old.isCurrent(), false);
  assert.equal(await runProjectOperation(session, (operation) => operation.isCurrent()), true);
  old.finish();
});
test("navigation immediately interrupts computation, observes late errors and never dispatches queued writes", async () => {
  const { createProjectOperationRegistry } = await import("../../src/features/editor/project-operation.js");
  const registry = createProjectOperationRegistry(() => ({ id: "a" }));
  const pending = deferred();
  const operation = registry.begin();
  const wait = operation.wait(pending.promise);
  let wrote = false;
  const queued = operation.commit(() => {
    wrote = true;
  });
  const transition = registry.beginNavigation();
  await assert.rejects(wait, { name: "AbortError" });
  await assert.rejects(queued, { name: "AbortError" });
  await transition.settle();
  pending.reject(new Error("Late provider error"));
  await tick();
  assert.equal(wrote, false);
  operation.finish();
  transition.complete();
});
test("settlement waits for active transactions and successful commit survives cancellation", async () => {
  const { createProjectOperationRegistry } = await import("../../src/features/editor/project-operation.js");
  const registry = createProjectOperationRegistry(() => ({ id: "a" }));
  const pending = deferred();
  const operation = registry.begin();
  const write = operation.commit(({ signal }) => {
    assert.equal(signal.aborted, false);
    return pending.promise;
  });
  await tick();
  const transition = registry.beginNavigation();
  let settled = false;
  const settling = transition.settle().then(() => {
    settled = true;
  });
  await tick();
  assert.equal(settled, false);
  pending.resolve({ committed: true });
  assert.deepEqual(await write, { committed: true });
  await settling;
  assert.equal(settled, true);
  operation.finish();
  transition.complete();
});
test("proposal guards preserve newer live objects while allowing committed originals to publish", async () => {
  const { guardProjectSegments } = await import("../../src/features/editor/project-operation.js");
  let rows = [
    { id: "a", target: "before" },
    { id: "b", target: "before" }
  ];
  const guard = guardProjectSegments({ getSegments: () => rows }, rows);
  const proposals = structuredClone(rows).map((row) => ({ ...row, target: "AI" }));
  rows[0] = { ...rows[0], target: "Human" };
  assert.throws(guard.assertCurrent, /Segments changed/);
  guard.publish(proposals);
  assert.deepEqual(
    rows.map((row) => row.target),
    ["Human", "AI"]
  );
});

test("reliability ownership drops only stale acquired tokens and serializes handoffs", async () => {
  const { createReliabilityControls } = await import("../../src/app/reliability-controls.js");
  const slow = deferred(),
    acquired = [],
    released = [];
  let request = 1;
  const controls = createReliabilityControls({
    window: { CatHan: {} },
    document: { getElementById() {} },
    storage: {
      acquireProject(id) {
        acquired.push(id);
        return id === "a" ? slow.promise : Promise.resolve(22);
      },
      releaseProject(id, token) {
        released.push([id, token]);
        return Promise.resolve();
      }
    },
    session: { getProject: () => ({ id: "old" }) },
    autosave: { getState: () => ({ pending: 0, inFlight: 0 }), size: () => 0 },
    workspace: { connected: () => false },
    status: {},
    render() {}
  });
  const a = controls.open("a", { isCurrent: () => request === 1 });
  await tick();
  request = 2;
  const b = controls.open("b", { isCurrent: () => request === 2 });
  slow.resolve(11);
  await Promise.all([a, b]);
  assert.deepEqual(acquired, ["a", "b"]);
  assert.deepEqual(released, [["a", 11]]);
  await controls.open("c");
  assert.deepEqual(released, [
    ["a", 11],
    ["b", 22]
  ]);
});

test("navigation edit pauses block new editing while existing autosave obligations still flush", async () => {
  const { createReliabilityControls } = await import("../../src/app/reliability-controls.js");
  const { createAutosaveService } = await import("../../src/features/editor/autosave-service.js");
  const rows = [{ id: "s", projectId: "a", target: "Human draft", revision: 1 }],
    writes = [];
  const session = { getProject: () => ({ id: "a" }), getSegments: () => rows };
  const autosave = createAutosaveService({
    editorSessionStore: session,
    repository: {
      save: (row) => Promise.resolve(row),
      saveMany: (records) => {
        writes.push(structuredClone(records));
        return Promise.resolve(records);
      }
    },
    editLifecycle: { finalize() {}, finalizeProject() {}, finalizeAll() {} },
    status: { set() {} }
  });
  const host = { CatHan: {} };
  const controls = createReliabilityControls({
    window: host,
    document: { getElementById() {} },
    storage: {},
    session,
    autosave,
    status: {},
    render() {},
    workspace: { connected: () => false }
  });
  autosave.debounce(rows[0]);
  const resumeFirst = controls.pauseEditing(),
    resumeSecond = controls.pauseEditing();
  assert.throws(() => host.CatHan.ownership.assertWritable("a"), /read-only/);
  await autosave.flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].target, "Human draft");
  assert.equal(autosave.size(), 0);
  resumeFirst();
  resumeFirst();
  assert.equal(host.CatHan.ownership.isReadOnly("a"), true);
  resumeSecond();
  assert.equal(host.CatHan.ownership.isReadOnly("a"), false);
});
