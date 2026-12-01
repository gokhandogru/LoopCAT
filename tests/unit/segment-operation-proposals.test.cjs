const assert = require("node:assert/strict");
const test = require("node:test");

async function fixture(kind) {
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const { createAutosaveService } = await import("../../src/features/editor/autosave-service.js");
  const { guardProjectSegments } = await import("../../src/features/editor/project-operation.js");
  const { createSegmentOperationProposals } = await import("../../src/features/editor/segment-operation-proposals.js");
  const original = { id: "s", projectId: "A", target: "Before", revision: 4, storageVersion: 1 };
  const session = createEditorSessionStore({ project: { id: "A" }, segments: [original] });
  let durable = structuredClone(original);
  const save = (row) => {
    assert.equal(
      row.storageVersion,
      durable.storageVersion,
      "queued human edit must inherit the completed commit's token"
    );
    durable = { ...structuredClone(row), storageVersion: durable.storageVersion + 1 };
    return Promise.resolve(structuredClone(durable));
  };
  const autosave = createAutosaveService({
    editorSessionStore: session,
    repository: { save, saveMany: (rows) => Promise.all(rows.map(save)) },
    editLifecycle: { finalize() {}, finalizeProject() {}, finalizeAll() {} },
    status: { set() {} },
    setTimer: () => ({}),
    clearTimer() {}
  });
  const guard =
    kind === "guard" ? guardProjectSegments(session, [original]) : createSegmentOperationProposals(session, [original]);
  const proposal = { ...structuredClone(original), target: "AI target", revision: 5 };
  let releaseCommit;
  let command;
  function commit() {
    durable = { ...structuredClone(proposal), storageVersion: 2 };
    command = new Promise((resolve) => {
      releaseCommit = resolve;
    }).then(() => {
      // project.saveSegment(s) assigns this token only after storage commits.
      proposal.storageVersion = 2;
      return structuredClone(durable);
    });
    // This is the production CommandPersistenceService barrier, installed
    // before its awaited repository write yields back to the controller.
    autosave.trackCommand([proposal], command);
  }
  async function complete() {
    releaseCommit();
    await command;
  }
  function publish() {
    if (kind === "guard") guard.publish([proposal]).forEach((row) => autosave.clear(row));
    else guard.publish([proposal], { clearPending: autosave.clear });
  }
  return { original, proposal, session, autosave, guard, commit, complete, publish, durable: () => durable };
}

for (const kind of ["guard", "drafts"]) {
  test(`${kind}: committed token follows a newer human edit without dropping its pending autosave`, async () => {
    const h = await fixture(kind);
    h.commit();
    Object.assign(h.original, { target: "Human revision", revision: 6, humanMetadata: "keep" });
    h.autosave.debounce(h.original);
    const expected = { ...h.original, storageVersion: 2 };
    const pendingFlush = h.autosave.flush("A");
    await h.complete();
    h.publish();
    assert.deepEqual(h.original, expected);
    assert.equal(h.autosave.has("s"), true);
    await pendingFlush;
    assert.equal(h.durable().target, "Human revision");
    assert.equal(h.durable().revision, 6);
    assert.equal(h.durable().humanMetadata, "keep");
    assert.equal(h.original.storageVersion, 3);
    assert.equal(h.autosave.size(), 0);
  });

  test(`${kind}: publishing never downgrades a version advanced by another committed write`, async () => {
    const h = await fixture(kind);
    h.commit();
    Object.assign(h.original, { target: "Human revision", revision: 7, storageVersion: 3 });
    h.autosave.debounce(h.original);
    const expected = structuredClone(h.original);
    await h.complete();
    h.publish();
    assert.deepEqual(h.original, expected);
    assert.equal(h.autosave.has("s"), true);
  });

  test(`${kind}: a replacement object with the same ID cannot inherit an old operation's commit`, async () => {
    const h = await fixture(kind);
    h.commit();
    const replacement = { ...h.original };
    h.session.replaceSegments([replacement]);
    h.autosave.debounce(replacement);
    const assertCurrent = h.guard.assertCurrent || h.guard.assertUnchanged;
    assert.throws(() => assertCurrent(), /changed/i);
    await h.complete();
    h.publish();
    assert.deepEqual(replacement, { id: "s", projectId: "A", target: "Before", revision: 4, storageVersion: 1 });
    assert.equal(h.autosave.has("s"), true);
  });
}
