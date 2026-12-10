const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

async function harness(save, options = {}) {
  const { createAutosaveService } = await import("../../src/features/editor/autosave-service.js");
  const tasks = [];
  const segments = [{ id: "s", projectId: "p", target: "draft", revision: 1, storageVersion: 1 }];
  const statuses = [];
  const service = createAutosaveService({
    editorSessionStore: { getSegments: () => segments },
    repository: { save, saveMany: (rows) => Promise.all(rows.map(save)) },
    editLifecycle: { finalize() {}, finalizeProject() {}, finalizeAll() {} },
    status: { set: (...args) => statuses.push(args) },
    setTimer(fn, delay) {
      const task = { fn, delay };
      tasks.push(task);
      return task;
    },
    clearTimer(task) {
      if (task) task.cancelled = true;
    },
    ...options
  });
  const active = () => tasks.filter((task) => !task.cancelled && !task.ran);
  async function tick() {
    const task = active()[0];
    assert.ok(task, "an automatic save is scheduled");
    task.ran = true;
    await task.fn();
  }
  return { service, segments, statuses, active, tick };
}

for (const name of [
  "StorageConflictError",
  "QuotaExceededError",
  "StorageOwnershipError",
  "StorageValidationError",
  "AbortError"
]) {
  test(`${name} retains its draft without retrying on timers, typing, or background flush`, async () => {
    const error = Object.assign(new Error("permanent save failure"), { name });
    let attempts = 0;
    const h = await harness(() => {
      attempts++;
      throw error;
    });
    h.service.debounce(h.segments[0]);
    await h.tick();
    assert.equal(h.active().length, 0);
    assert.equal(h.service.size(), 1);
    Object.assign(h.segments[0], { target: "newer retained typing", revision: 2 });
    h.service.debounce(h.segments[0]);
    assert.equal(h.active().length, 0);
    for (let tick = 0; tick < 100; tick++) await assert.rejects(h.service.flush("p"), { name });
    assert.equal(attempts, 1);
    assert.equal(h.service.pendingRecords("p")[0].segment.target, "newer retained typing");
    assert.equal(h.statuses.at(-1)[1], "dirty");
  });
}

test("explicit retry writes the latest retained draft and clears its paused obligation", async () => {
  let fail = true;
  const written = [];
  const h = await harness((segment) => {
    if (fail) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    written.push(structuredClone(segment));
    return { ...segment, storageVersion: 2 };
  });
  h.service.debounce(h.segments[0]);
  await h.tick();
  Object.assign(h.segments[0], { target: "latest draft", revision: 2 });
  h.service.debounce(h.segments[0]);
  fail = false;
  await h.service.retryPaused("p");
  assert.equal(written[0].target, "latest draft");
  assert.equal(h.service.size(), 0);
  assert.equal(h.active().length, 0);
});

test("transient failures use bounded exponential retries then retain the draft until explicit retry", async () => {
  let attempts = 0;
  const h = await harness(
    () => {
      attempts++;
      throw new Error("transient unavailable");
    },
    { maxAutoRetries: 3 }
  );
  h.service.debounce(h.segments[0]);
  await h.tick();
  assert.equal(h.active()[0].delay, 2000);
  await h.tick();
  assert.equal(h.active()[0].delay, 4000);
  await h.tick();
  assert.equal(h.active()[0].delay, 8000);
  await h.tick();
  assert.equal(attempts, 4);
  assert.equal(h.active().length, 0);
  assert.equal(h.service.size(), 1);
  await assert.rejects(h.service.flush(), /transient unavailable/);
  assert.equal(attempts, 4);
});

test("a terminal failure pauses newer typing already waiting behind its in-flight save", async () => {
  let reject;
  let attempts = 0;
  const h = await harness(() => {
    attempts++;
    return new Promise((resolve, fail) => {
      reject = fail;
    });
  });
  h.service.debounce(h.segments[0]);
  const first = h.service.flush();
  await Promise.resolve();
  Object.assign(h.segments[0], { target: "latest queued", revision: 2 });
  h.service.debounce(h.segments[0]);
  const second = h.service.flush();
  const outcomes = Promise.allSettled([first, second]);
  reject(Object.assign(new Error("conflict"), { name: "StorageConflictError" }));
  assert.ok((await outcomes).every((outcome) => outcome.status === "rejected"));
  assert.equal(attempts, 1);
  assert.equal(h.service.pendingRecords()[0].segment.target, "latest queued");
  assert.equal(h.active().length, 0);
});

test("a paused segment does not prevent other segments from saving or falsely report Saved", async () => {
  const saved = [];
  const h = await harness((segment) => {
    if (segment.id === "s") throw Object.assign(new Error("conflict"), { name: "StorageConflictError" });
    saved.push(segment.id);
  });
  h.service.debounce(h.segments[0]);
  await h.tick();
  h.service.debounce({ id: "other", projectId: "q", target: "safe" });
  await h.tick();
  assert.deepEqual(saved, ["other"]);
  assert.equal(h.statuses.at(-1)[1], "dirty");
  assert.match(h.statuses.at(-1)[0], /paused/i);
  h.service.discard("s");
  assert.equal(h.service.size(), 0);
});

test("a real storage conflict produces one recovery copy across repeated background flushes", async () => {
  const context = vm.createContext({
    window: {},
    indexedDB: new IDBFactory(),
    crypto: globalThis.crypto,
    structuredClone,
    setInterval,
    clearInterval,
    console,
    Blob,
    TextEncoder,
    IDBKeyRange,
    CustomEvent: globalThis.CustomEvent
  });
  vm.runInContext(readFileSync(path.join(__dirname, "../../storage.js"), "utf8"), context);
  const storage = context.window.CatHan.storage;
  const h = await harness((segment) => storage.put("segments", segment));
  try {
    const original = await storage.put("segments", { id: "s", projectId: "p", target: "original", revision: 1 });
    await storage.put("segments", { ...original, target: "durable winner", revision: 3 });
    Object.assign(h.segments[0], original, { target: "conflicting draft", revision: 2 });
    h.service.debounce(h.segments[0]);
    await h.tick();
    for (let tick = 0; tick < 100; tick++) await assert.rejects(h.service.flush(), { name: "StorageConflictError" });
    assert.equal(h.active().length, 0);
    assert.equal((await storage.getAll("conflictCopies")).length, 1);
    assert.equal((await storage.get("segments", "s")).target, "durable winner");
    assert.equal(h.service.pendingRecords()[0].segment.target, "conflicting draft");
  } finally {
    h.service.clearAll();
    await storage.releaseProject("p");
    (await storage.openDatabase()).close();
  }
});
