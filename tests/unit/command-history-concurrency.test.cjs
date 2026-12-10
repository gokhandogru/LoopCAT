const assert = require("node:assert/strict");
const test = require("node:test");

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

async function harness() {
  const [{ createCommandBus }, { createUndoStore }] = await Promise.all([
    import("../../src/commands/command-bus.js"),
    import("../../src/commands/undo-store.js")
  ]);
  const store = createUndoStore();
  return { store, bus: createCommandBus({ undoStore: store }) };
}

test("typing recorded during undo starts a new branch without resurrecting stale redo", async () => {
  const { bus } = await harness();
  const gate = deferred();
  let value = "B";
  bus.recordApplied({
    id: "B",
    projectId: "p",
    execute: () => {
      value = "B";
    },
    undo: async () => {
      value = "A";
      await gate.promise;
    }
  });
  const undo = bus.undo("p");
  value = "C";
  bus.recordApplied({
    id: "C",
    projectId: "p",
    execute: () => {
      value = "C";
    },
    undo: () => {
      value = "A";
    }
  });
  gate.resolve();
  assert.equal((await undo).superseded, true);
  assert.equal(value, "C");
  assert.equal(bus.canRedo("p"), false);
  assert.equal(await bus.redo("p"), null);
});

test("concurrent undo calls run in stack order and do not block another project", async () => {
  const { bus } = await harness();
  const gate = deferred();
  const calls = [];
  bus.recordApplied({ id: "A", projectId: "p", execute() {}, undo: () => calls.push("A") });
  bus.recordApplied({
    id: "B",
    projectId: "p",
    execute() {},
    undo: async () => {
      calls.push("B:start");
      await gate.promise;
      calls.push("B:end");
    }
  });
  const first = bus.undo("p");
  const second = bus.undo("p");
  await bus.execute({ id: "other", projectId: "q", execute: () => calls.push("other") });
  assert.deepEqual(calls, ["B:start", "other"]);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ["B:start", "other", "B:end", "A"]);
});

test("execute waits for project undo and clears its completed redo branch", async () => {
  const { bus } = await harness();
  const gate = deferred();
  let value = "B";
  bus.recordApplied({
    id: "B",
    projectId: "p",
    execute() {},
    undo: async () => {
      await gate.promise;
      value = "A";
    }
  });
  const undo = bus.undo("p");
  const edit = bus.execute({
    id: "C",
    projectId: "p",
    execute: () => {
      value = "C";
    },
    undo() {}
  });
  assert.equal(value, "B");
  gate.resolve();
  await Promise.all([undo, edit]);
  assert.equal(value, "C");
  assert.equal(bus.canRedo("p"), false);
});

test("failed undo restores its entry below newer typing and does not poison the queue", async () => {
  const { bus, store } = await harness();
  const gate = deferred();
  bus.recordApplied({ id: "B", projectId: "p", execute() {}, undo: () => gate.promise });
  const undo = bus.undo("p");
  const rejected = assert.rejects(undo, /failed/);
  bus.recordApplied({ id: "C", projectId: "p", execute() {}, undo() {} });
  gate.reject(new Error("failed"));
  await rejected;
  assert.equal(store.popUndo("p").command.id, "C");
  assert.equal(store.popUndo("p").command.id, "B");
  await bus.execute({ id: "D", projectId: "p", execute() {}, undo() {} });
  assert.equal(store.popUndo("p").command.id, "D");
});

test("failed redo cannot restore an entry onto a new typing branch", async () => {
  const { bus } = await harness();
  const gate = deferred();
  bus.recordApplied({ id: "B", projectId: "p", execute: () => gate.promise, undo() {} });
  await bus.undo("p");
  const redo = bus.redo("p");
  const rejected = assert.rejects(redo, /failed/);
  bus.recordApplied({ id: "C", projectId: "p", execute() {}, undo() {} });
  gate.reject(new Error("failed"));
  await rejected;
  assert.equal(bus.canRedo("p"), false);
});

test("in-flight history entries invalidated by a structural edit are not restored", async () => {
  for (const fail of [false, true]) {
    const gate = deferred();
    // Use this bus's store so invalidation can also see a temporarily popped entry.
    const h = await harness();
    h.bus.recordApplied({ id: "B", projectId: "p", affectedIds: ["retired"], execute() {}, undo: () => gate.promise });
    const undo = h.bus.undo("p");
    const result = fail ? assert.rejects(undo, /failed/) : undo;
    h.store.invalidateAffected("p", ["retired"]);
    if (fail) gate.reject(new Error("failed"));
    else gate.resolve();
    await result;
    assert.equal(h.bus.canUndo("p"), false);
    assert.equal(h.bus.canRedo("p"), false);
  }
});

test("an async execute records before typing that was applied during its commit", async () => {
  const { bus, store } = await harness();
  const gate = deferred();
  const applying = bus.execute({ id: "B", projectId: "p", execute: () => gate.promise, undo() {} });
  bus.recordApplied({ id: "C", projectId: "p", execute() {}, undo() {} });
  gate.resolve();
  await applying;
  assert.equal(store.popUndo("p").command.id, "C");
  assert.equal(store.popUndo("p").command.id, "B");
});

test("an empty structural invalidation during undo preserves its redo branch", async () => {
  const { bus, store } = await harness();
  bus.recordApplied({
    id: "trash-files",
    projectId: "p",
    affectedIds: ["document"],
    execute() {},
    undo() {
      // Restoring files refreshes the session without retiring any segment IDs.
      store.invalidateAffected("p", []);
    }
  });
  const result = await bus.undo("p");
  assert.notEqual(result.superseded, true);
  assert.equal(bus.canRedo("p"), true);
});
