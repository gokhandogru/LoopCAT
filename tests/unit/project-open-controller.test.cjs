const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const load = (name) => import(pathToFileURL(path.join(__dirname, "../../src", name)).href);
function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const tick = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });
async function harness(overrides = {}) {
  const { createProjectOpenController } = await load("features/projects/project-open-controller.js");
  const { createEditorSessionStore } = await load("features/editor/editor-session-store.js");
  const session = createEditorSessionStore({ project: { id: "old" }, segments: [{ id: "old-row", projectId: "old" }] });
  const publications = [],
    ownership = [],
    filters = [],
    navigations = [],
    remembered = [];
  let command;
  session.subscribe((state) => publications.push(state));
  const options = {
    session,
    autosave: { flush: overrides.flush || (() => Promise.resolve()) },
    repository: {
      getProject: overrides.getProject || ((id) => Promise.resolve({ id })),
      listSegments: overrides.listSegments || ((id) => Promise.resolve([{ id: `${id}-row`, projectId: id }])),
      listActivity: overrides.listActivity || ((id) => Promise.resolve([{ id: `${id}-event`, projectId: id }]))
    },
    ownership: {
      open:
        overrides.ownership ||
        ((id, guard) => {
          if (guard.isCurrent()) ownership.push(id);
          return Promise.resolve();
        })
    },
    command: {
      setProjectId: (id) => {
        command = id;
      }
    },
    histories: { prepare: (rows) => rows },
    terms: {
      load: overrides.terms || ((project) => Promise.resolve(project ? [{ projectId: project.id }] : [])),
      refresh: () => Promise.resolve()
    },
    filters: {
      ready: () => Promise.resolve(),
      restore: (id, guard) => {
        if (guard.isCurrent()) filters.push(id);
        return Promise.resolve();
      }
    },
    navigation: { open: (...args) => navigations.push(args) },
    presentation: { renderAll() {} },
    context: { getView: () => "projects", refreshEditor: () => Promise.resolve() },
    ...(overrides.preload ? { preload: { take: overrides.preload, remember: (id) => remembered.push(id) } } : {})
  };
  return {
    controller: createProjectOpenController(options),
    options,
    session,
    publications,
    ownership,
    filters,
    navigations,
    remembered,
    getCommand: () => command
  };
}
function assertConsistent(state, id) {
  assert.equal(state.project?.id || null, id);
  for (const field of ["segments", "activityEvents", "projectTerms"])
    assert.ok(
      state[field].every((record) => record.projectId === id),
      `${field} belongs to ${id}`
    );
}
test("project opening stages records and publishes one internally consistent session", async () => {
  const activity = deferred();
  const h = await harness({ listActivity: () => activity.promise });
  const opening = h.controller.open("a");
  await tick();
  assert.equal(h.session.getProject().id, "old");
  assert.equal(h.publications.length, 0);
  assert.deepEqual(h.ownership, []);
  activity.resolve([{ projectId: "a" }]);
  await opening;
  assert.equal(h.publications.length, 1);
  assertConsistent(h.publications[0], "a");
  assert.equal(h.getCommand(), "a");
  assert.deepEqual(h.ownership, ["a"]);
  assert.deepEqual(h.filters, ["a"]);
  assert.deepEqual(h.navigations, [["a", 0]]);
});
test("delayed A cannot replace B or change ownership, filters and command context", async () => {
  const delayed = deferred();
  const h = await harness({
    listSegments: (id) => (id === "a" ? delayed.promise : Promise.resolve([{ projectId: id }]))
  });
  const a = h.controller.open("a");
  await tick();
  await h.controller.open("b");
  delayed.resolve([{ projectId: "a" }]);
  await a;
  assertConsistent(h.session.getState(), "b");
  assert.equal(h.publications.length, 1);
  assert.deepEqual(h.ownership, ["b"]);
  assert.deepEqual(h.filters, ["b"]);
  assert.equal(h.getCommand(), "b");
});
test("A to B to A distinguishes navigation generations even when identity returns to A", async () => {
  const a = deferred(),
    b = deferred();
  let aLoads = 0;
  const h = await harness({
    getProject: (id) =>
      id === "a" && ++aLoads === 1 ? a.promise : id === "b" ? b.promise : Promise.resolve({ id, latest: true })
  });
  const first = h.controller.open("a");
  await tick();
  const middle = h.controller.open("b");
  await tick();
  await h.controller.open("a");
  a.resolve({ id: "a", latest: false });
  b.resolve({ id: "b" });
  await Promise.all([first, middle]);
  assertConsistent(h.session.getState(), "a");
  assert.equal(h.session.getProject().latest, true);
  assert.equal(h.publications.length, 1);
  assert.deepEqual(h.ownership, ["a"]);
});
test("navigation cancels old jobs before flush and waits for active writes to settle", async () => {
  let flushes = 0;
  const write = deferred();
  const h = await harness({
    flush: () => {
      flushes++;
      return Promise.resolve();
    }
  });
  const operation = h.session.beginOperation();
  const commit = operation.commit(() => write.promise);
  await tick();
  const opening = h.controller.open("b");
  assert.equal(operation.signal.aborted, true);
  await tick();
  assert.equal(flushes, 0);
  write.resolve("committed");
  assert.equal(await commit, "committed");
  await opening;
  assert.equal(flushes, 2);
  assertConsistent(h.session.getState(), "b");
  operation.finish();
});
test("failed autosave, staged loads and ownership preserve the previous complete session", async () => {
  for (const boundary of ["flush", "getProject", "listSegments", "listActivity", "terms", "ownership"]) {
    const h = await harness({ [boundary]: () => Promise.reject(new Error(boundary)) });
    await assert.rejects(h.controller.open("b"), new RegExp(boundary));
    assert.equal(h.session.getProject().id, "old");
    assert.equal(h.session.getSegments()[0].id, "old-row");
    assert.equal(h.publications.length, 0);
    assert.equal(h.navigations.length, 0);
  }
});
test("missing projects clear records; preload hit and miss preserve staged consistency", async () => {
  const missing = await harness({
    getProject: () => Promise.resolve(null),
    listSegments: () => Promise.reject(new Error("Unexpected read"))
  });
  await missing.controller.open("deleted");
  assertConsistent(missing.session.getState(), null);
  assert.deepEqual(missing.navigations, [["deleted", -1]]);
  for (const hit of [true, false]) {
    let reads = 0;
    const h = await harness({
      preload: (id) => Promise.resolve(hit ? { segments: [{ projectId: id }], activity: [{ projectId: id }] } : null),
      listSegments: (id) => {
        reads++;
        return Promise.resolve([{ projectId: id }]);
      }
    });
    await h.controller.open("a");
    assertConsistent(h.session.getState(), "a");
    assert.equal(reads, hit ? 0 : 1);
    assert.deepEqual(h.remembered, ["a"]);
  }
});
test("stale terms cannot reach ownership; required boundaries remain checked", async () => {
  const delayed = deferred();
  const h = await harness({
    terms: (project) => (project.id === "a" ? delayed.promise : Promise.resolve([{ projectId: project.id }]))
  });
  const first = h.controller.open("a");
  await tick();
  await h.controller.open("b");
  delayed.resolve([{ projectId: "a" }]);
  await first;
  assertConsistent(h.session.getState(), "b");
  assert.deepEqual(h.ownership, ["b"]);
  const { createProjectOpenController } = await load("features/projects/project-open-controller.js");
  for (const key of [
    "autosave",
    "session",
    "repository",
    "command",
    "histories",
    "terms",
    "filters",
    "navigation",
    "presentation",
    "context"
  ])
    assert.throws(() => createProjectOpenController({ ...h.options, [key]: null }), /ProjectOpenController requires/);
});
