const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");

function loadFactory() {
  return import(pathToFileURL(path.join(root, "src/features/editor/tm-pretranslation-controller.js")).href);
}

function fakeButton() {
  const listeners = new Map();
  const attributes = new Map();
  return {
    disabled: false,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    },
    getAttribute: (name) => attributes.get(name),
    dispatch(type) {
      listeners.get(type)?.forEach((listener) => listener({ type, target: this }));
    }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function createHarness(createTmPretranslationController, overrides = {}) {
  const project = { id: "p1", sourceLang: "en", targetLang: "tr" };
  const segments = overrides.initialSegments || [
    { id: "s1", source: "Repeated", target: "", status: "empty", revision: 1, aiPretranslation: { model: "old" } },
    { id: "s2", source: "Repeated", target: "", status: "empty", revision: 2 },
    { id: "s3", source: "Unique", target: "", status: "empty", revision: 3 },
    { id: "filled", source: "Filled", target: "Existing", status: "draft", revision: 1 },
    { id: "confirmed", source: "Confirmed", target: "", status: "confirmed", revision: 1 },
    { id: "locked", source: "Locked", target: "", status: "empty", revision: 1, locked: true },
    { id: "empty-source", source: "", target: "", status: "empty", revision: 1 }
  ];
  const button = fakeButton();
  const calls = [];
  const statuses = [];
  const warnings = [];
  let createdOptions = null;
  let thresholdCalls = 0;

  const controller = createTmPretranslationController({
    pretranslateButton: button,
    editorSessionStore: overrides.session || {
      getProject: () => (overrides.noProject ? null : project),
      getSegments: () => segments
    },
    segments: {
      getDocumentSegments: () => overrides.documentSegments || segments,
      isLocked: (segment) => Boolean(segment.locked)
    },
    threshold: {
      request() {
        thresholdCalls += 1;
        calls.push(["requestThreshold"]);
        if (overrides.thresholdDeferred) return overrides.thresholdDeferred.promise;
        return Promise.resolve(Object.hasOwn(overrides, "threshold") ? overrides.threshold : "80");
      }
    },
    tm: {
      getNames: (activeProject) => {
        calls.push(["getNames", activeProject.id]);
        return ["Main TM", "Reference TM"];
      },
      findMatchesBatch(matchOptions) {
        calls.push(["findMatchesBatch", structuredClone(matchOptions)]);
        if (overrides.lookup) return overrides.lookup(matchOptions);
        if (overrides.lookupDeferred) return overrides.lookupDeferred.promise;
        if (overrides.lookupError) return Promise.reject(overrides.lookupError);
        return Promise.resolve(
          matchOptions.map(({ source }) => {
            if (overrides.noMatches) return [];
            return [
              {
                id: `  match-${source}  `,
                source,
                target: `Target ${source}`,
                score: source === "Repeated" ? 101 : 92,
                searchComplete: true,
                tmName: "  Main TM  "
              }
            ];
          })
        );
      }
    },
    commands: {
      bus: overrides.bus || {
        async execute(command) {
          calls.push(["execute"]);
          const result = await command.execute();
          return { result, receipt: { commandId: "tm-pretranslate" } };
        }
      },
      create(options) {
        calls.push(["create"]);
        createdOptions = options;
        if (overrides.commandFactory) return overrides.commandFactory(options);
        return { execute: options.applyFirst };
      },
      changed: () => calls.push(["commandsChanged"])
    },
    persistence: {
      flush: (projectId) => {
        calls.push(["flush", projectId]);
        return overrides.flushError ? Promise.reject(overrides.flushError) : Promise.resolve();
      },
      save: (updated, options) => {
        calls.push(["save", updated.map((segment) => segment.id)]);
        if (overrides.save) return overrides.save(updated, options);
        return overrides.saveError ? Promise.reject(overrides.saveError) : Promise.resolve();
      }
    },
    mutation: {
      capturePatch: (segment) => ({
        target: segment.target,
        status: segment.status,
        revision: segment.revision,
        tmPretranslation: segment.tmPretranslation,
        aiPretranslation: segment.aiPretranslation
      }),
      applyTarget(segment, target, status, reason) {
        calls.push(["applyTarget", segment.id, target, status, reason]);
        segment.target = target;
        segment.status = status;
      },
      touch(segment) {
        calls.push(["touch", segment.id]);
        segment.revision += 1;
      },
      restore(segment, snapshot) {
        calls.push(["restore", segment.id]);
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, structuredClone(snapshot));
      },
      prepareHistory: (segment) => calls.push(["prepareHistory", segment.id])
    },
    restoration: {
      restorePatches: (patches, context) => {
        calls.push(["restorePatches", patches, context]);
        if (overrides.restorePatches) return overrides.restorePatches(patches, context);
        return Promise.resolve();
      }
    },
    selection: {
      getActiveSegmentId: () => overrides.activeSegmentId || "s2",
      focusTarget: () => calls.push(["focusTarget"])
    },
    presentation: {
      yieldToUi: () => {
        calls.push(["yieldToUi"]);
        return Promise.resolve();
      },
      renderSegments: (options) => calls.push(["renderSegments", options]),
      renderProgress: () => calls.push(["renderProgress"]),
      renderHistory: () => calls.push(["renderHistory"]),
      refreshSidebar: () => {
        calls.push(["refreshSidebar"]);
        return overrides.sidebarError ? Promise.reject(overrides.sidebarError) : Promise.resolve();
      }
    },
    activity: {
      log(details) {
        calls.push(["activity", details]);
        return overrides.activityError ? Promise.reject(overrides.activityError) : Promise.resolve();
      }
    },
    workspace: { markDirty: () => calls.push(["markDirty"]) },
    status: { set: (message, mode) => statuses.push([message, mode]) },
    batchSize: overrides.batchSize || 1,
    clock: { now: () => "2026-08-13T15:00:00.000Z" },
    testHooks: { beforeSave: (updated) => calls.push(["beforeSave", updated.map((segment) => segment.id)]) },
    logger: { warn: (...args) => warnings.push(args) }
  });

  return {
    button,
    calls,
    controller,
    getCreatedOptions: () => createdOptions,
    getThresholdCalls: () => thresholdCalls,
    segments,
    statuses,
    warnings
  };
}

test("TM pretranslation owns button lifecycle, prevents threshold re-entry, and cleans busy state after cancellation", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const thresholdDeferred = deferred();
  const harness = createHarness(createTmPretranslationController, { thresholdDeferred });

  assert.equal(harness.controller.mount(), true);
  assert.equal(harness.controller.mount(), false);
  harness.button.dispatch("click");
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(harness.getThresholdCalls(), 1);
  assert.equal(await harness.controller.pretranslate(), null);
  assert.equal(harness.getThresholdCalls(), 1);

  thresholdDeferred.resolve(null);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(harness.button.disabled, false);
  assert.equal(harness.button.getAttribute("aria-busy"), "false");

  assert.equal(harness.controller.unmount(), true);
  harness.button.dispatch("click");
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(harness.getThresholdCalls(), 1);
});

test("TM pretranslation deduplicates batched lookups and saves one atomic command with normalized provenance", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const harness = createHarness(createTmPretranslationController, { batchSize: 1 });

  const execution = await harness.controller.pretranslate();

  assert.equal(execution.receipt.commandId, "tm-pretranslate");
  assert.deepEqual(harness.getCreatedOptions().segmentIds, ["s1", "s2", "s3"]);
  assert.deepEqual(harness.getCreatedOptions().provenance, {
    origin: "translation-memory",
    producer: "pretranslation",
    threshold: 80,
    matchCount: 3
  });
  const lookupCalls = harness.calls.filter(([name]) => name === "findMatchesBatch");
  assert.equal(lookupCalls.length, 2);
  assert.deepEqual(
    lookupCalls.map(([, matchOptions]) => matchOptions[0].source),
    ["Repeated", "Unique"]
  );
  assert.deepEqual(lookupCalls[0][1][0], {
    source: "Repeated",
    sourceLang: "en",
    targetLang: "tr",
    tmNames: ["Main TM", "Reference TM"],
    limit: 1
  });
  assert.deepEqual(harness.segments[0].tmPretranslation, {
    score: 100,
    tmName: "Main TM",
    matchId: "match-Repeated",
    appliedAt: "2026-08-13T15:00:00.000Z"
  });
  assert.equal(Object.hasOwn(harness.segments[0], "aiPretranslation"), false);
  assert.deepEqual(harness.statuses.at(-1), ["Pretranslated 3 segments at 80%+; Undo is available", "saved"]);
  assert.equal(harness.calls.filter(([name]) => name === "yieldToUi").length, 3);
  assert.ok(harness.calls.some(([name]) => name === "commandsChanged"));
  assert.ok(harness.calls.some(([name]) => name === "markDirty"));

  await harness.getCreatedOptions().restorePatches(harness.getCreatedOptions().beforePatches, { direction: "undo" });
  assert.ok(
    harness.calls.some(
      ([name, , context]) =>
        name === "restorePatches" && context.activeSegmentId === "s2" && context.direction === "undo"
    )
  );
});

test("eligible TM lookup exposes busy presentation until the batch settles", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const lookupDeferred = deferred();
  const harness = createHarness(createTmPretranslationController, { batchSize: 10, lookupDeferred });
  const pending = harness.controller.pretranslate();
  await new Promise((resolve) => {
    setImmediate(resolve);
  });

  assert.equal(harness.button.disabled, true);
  assert.equal(harness.button.getAttribute("aria-busy"), "true");
  assert.ok(harness.statuses.some(([message]) => message === "Pretranslating..."));

  lookupDeferred.resolve([
    [{ id: "repeated", target: "Target Repeated", score: 100, searchComplete: true, tmName: "Main TM" }],
    [{ id: "unique", target: "Target Unique", score: 100, searchComplete: true, tmName: "Main TM" }]
  ]);
  await pending;

  assert.equal(harness.button.disabled, false);
  assert.equal(harness.button.getAttribute("aria-busy"), "false");
});

test("TM pretranslation validation and candidate safeguards stop before lookup or persistence", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const invalid = createHarness(createTmPretranslationController, { threshold: "101" });
  assert.equal(await invalid.controller.pretranslate(), null);
  assert.deepEqual(invalid.statuses.at(-1), ["Enter a match percentage between 0 and 100.", "dirty"]);
  assert.equal(
    invalid.calls.some(([name]) => name === "findMatchesBatch"),
    false
  );

  const none = createHarness(createTmPretranslationController, {
    documentSegments: [
      { id: "filled", source: "Source", target: "Existing", status: "draft" },
      { id: "confirmed", source: "Source", target: "", status: "confirmed" },
      { id: "locked", source: "Source", target: "", status: "empty", locked: true },
      { id: "empty-source", source: "", target: "", status: "empty" }
    ]
  });
  assert.equal(await none.controller.pretranslate(), null);
  assert.deepEqual(none.statuses.at(-1), ["No empty segments to pretranslate.", "saved"]);
  assert.equal(
    none.calls.some(([name]) => name === "findMatchesBatch"),
    false
  );

  const unmatched = createHarness(createTmPretranslationController, { noMatches: true });
  assert.equal(await unmatched.controller.pretranslate(), null);
  assert.deepEqual(unmatched.statuses.at(-1), ["No TM matches at 80% or higher.", "saved"]);
  assert.equal(
    unmatched.calls.some(([name]) => name === "flush"),
    false
  );

  const projectless = createHarness(createTmPretranslationController, { noProject: true });
  assert.equal(await projectless.controller.pretranslate(), null);
  assert.deepEqual(projectless.calls, []);
});

test("failed TM persistence leaves live records untouched and releases busy presentation", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const harness = createHarness(createTmPretranslationController, {
    saveError: new Error("TM batch storage unavailable")
  });
  const before = structuredClone(harness.segments);

  assert.equal(await harness.controller.pretranslate(), null);

  assert.deepEqual(harness.segments, before);
  assert.deepEqual(harness.statuses.at(-1), ["TM batch storage unavailable", "dirty"]);
  for (const name of ["renderSegments", "renderProgress", "renderHistory", "focusTarget"]) {
    assert.ok(
      harness.calls.some(([callName]) => callName === name),
      `${name} should run`
    );
  }
  assert.equal(harness.button.disabled, false);
  assert.equal(
    harness.calls.some(([name]) => name === "restore" || name === "prepareHistory"),
    false
  );
  assert.equal(harness.button.getAttribute("aria-busy"), "false");
  assert.equal(
    harness.calls.some(([name]) => name === "commandsChanged"),
    false
  );
});

test("secondary activity and sidebar failures preserve the TM command, workspace update, and success status", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const activityError = new Error("activity unavailable");
  const sidebarError = new Error("sidebar unavailable");
  const harness = createHarness(createTmPretranslationController, { activityError, sidebarError });

  const execution = await harness.controller.pretranslate();

  assert.equal(execution.receipt.commandId, "tm-pretranslate");
  assert.equal(harness.segments[0].target, "Target Repeated");
  assert.deepEqual(harness.statuses.at(-1), ["Pretranslated 3 segments at 80%+; Undo is available", "saved"]);
  assert.deepEqual(harness.warnings, [
    ["Pretranslation activity log failed.", activityError],
    ["TM pretranslation sidebar refresh failed.", sidebarError]
  ]);
  assert.ok(harness.calls.some(([name]) => name === "markDirty"));
  assert.equal(
    harness.calls.some(([name]) => name === "restore"),
    true
  );
});

test("TM lookup keeps three intervening edits and records Undo only for 97 eligible targets", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const { createCommandBus } = await import("../../src/commands/command-bus.js");
  const { createUndoStore } = await import("../../src/commands/undo-store.js");
  const { createTmPretranslationCommand } = await import("../../src/commands/segment-commands.js");
  const rows = Array.from({ length: 100 }, (_, i) => ({
    id: `row-${i}`,
    projectId: "p1",
    documentId: "d",
    source: `Source ${i}`,
    target: "",
    status: "empty",
    revision: 1
  }));
  const session = createEditorSessionStore({
    project: { id: "p1", sourceLang: "en", targetLang: "tr" },
    segments: rows
  });
  const bus = createCommandBus({ undoStore: createUndoStore() });
  const lookup = deferred();
  let queried;
  const h = createHarness(createTmPretranslationController, {
    initialSegments: rows,
    session,
    bus,
    commandFactory: createTmPretranslationCommand,
    batchSize: 100,
    lookup: (options) => {
      queried = options;
      return lookup.promise;
    },
    save: (updated, options) => {
      options.assertCurrent();
      return Promise.resolve(updated);
    },
    restorePatches: (patches, context) => {
      context.segmentIds.forEach((id, i) =>
        Object.assign(
          rows.find((row) => row.id === id),
          patches[i]
        )
      );
      return Promise.resolve();
    }
  });
  const work = h.controller.pretranslate();
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  rows[0].target = "Human text";
  rows[1].status = "confirmed";
  rows[2].locked = true;
  lookup.resolve(queried.map(({ source }) => [{ source, target: `TM ${source}`, score: 100, searchComplete: true }]));
  const execution = await work;
  assert.equal(execution.result.affectedCount, 97);
  assert.deepEqual(
    execution.receipt.affectedIds,
    rows.slice(3).map((row) => row.id)
  );
  assert.equal(rows[0].target, "Human text");
  assert.equal(rows[1].target, "");
  assert.equal(rows[2].target, "");
  assert.match(h.statuses.at(-1)[0], /skipped 3/);
  await bus.undo("p1");
  assert.ok(rows.slice(3).every((row) => row.target === ""));
  assert.equal(rows[0].target, "Human text");
  await bus.redo("p1");
  assert.ok(rows.slice(3).every((row) => row.target.startsWith("TM ")));
  assert.equal(rows[0].target, "Human text");
});

test("TM retries an atomically rejected queued batch using only unchanged survivors", async () => {
  const { createTmPretranslationController } = await loadFactory();
  let attempts = 0,
    h;
  h = createHarness(createTmPretranslationController, {
    save: (updated, options) => {
      if (++attempts === 1) h.segments[0].target = "Typed while queued";
      options.assertCurrent();
      return Promise.resolve(updated);
    }
  });
  const result = await h.controller.pretranslate();
  assert.equal(attempts, 2);
  assert.equal(result.result.affectedCount, 2);
  assert.deepEqual(h.getCreatedOptions().segmentIds, ["s2", "s3"]);
  assert.equal(h.segments[0].target, "Typed while queued");
  assert.match(h.statuses.at(-1)[0], /skipped 1/);
});

test("TM skips all changed candidates and cancels lookup on navigation without provisional live edits", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  for (const navigate of [false, true]) {
    const rows = [{ id: "s", projectId: "p1", source: "Source", target: "", status: "empty", revision: 1 }];
    const session = createEditorSessionStore({ project: { id: "p1" }, segments: rows });
    const lookup = deferred();
    const h = createHarness(createTmPretranslationController, {
      initialSegments: rows,
      session,
      lookup: () => lookup.promise
    });
    const work = h.controller.pretranslate();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    assert.equal(rows[0].target, "");
    if (navigate) {
      const transition = session.beginNavigation();
      session.replace({ project: { id: "other" }, segments: [] });
      transition.complete();
    } else rows[0].target = "Human";
    lookup.resolve([[{ target: "TM", score: 100, searchComplete: true }]]);
    await work;
    assert.equal(
      h.calls.some(([name]) => name === "save"),
      false
    );
    assert.equal(rows[0].target, navigate ? "" : "Human");
    assert.equal(h.button.disabled, false);
  }
});

test("a committed TM batch retains its receipt when navigation wins subsequent presentation", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const rows = [{ id: "s", projectId: "p1", source: "Source", target: "", status: "empty", revision: 1 }];
  const session = createEditorSessionStore({ project: { id: "p1" }, segments: rows });
  let committed;
  const h = createHarness(createTmPretranslationController, {
    initialSegments: rows,
    session,
    save: (updated, options) => {
      options.assertCurrent();
      committed = structuredClone(updated);
      const transition = session.beginNavigation();
      session.replace({ project: { id: "other" }, segments: [] });
      transition.complete();
      return Promise.resolve(updated);
    }
  });
  const execution = await h.controller.pretranslate();
  assert.equal(committed.length, 1);
  assert.ok(execution.receipt);
  assert.equal(session.getProject().id, "other");
  assert.deepEqual(session.getSegments(), []);
  assert.equal(rows[0].target, "");
});

test("TM commit preserves queued human typing and its next autosave inherits the committed version", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const { createAutosaveService } = await import("../../src/features/editor/autosave-service.js");
  const { createCommandPersistenceService } = await import("../../src/features/editor/command-persistence-service.js");
  const { createCommandBus } = await import("../../src/commands/command-bus.js");
  const { createUndoStore } = await import("../../src/commands/undo-store.js");
  const { createTmPretranslationCommand } = await import("../../src/commands/segment-commands.js");
  const original = {
    id: "s",
    projectId: "p1",
    source: "Source",
    target: "",
    status: "empty",
    revision: 1,
    storageVersion: 1
  };
  const rows = [original];
  const session = createEditorSessionStore({ project: { id: "p1" }, segments: rows });
  const bus = createCommandBus({ undoStore: createUndoStore() });
  const gate = deferred(),
    entered = deferred();
  let stored = structuredClone(original);
  const repository = {
    async saveMany(updated, options) {
      options?.assertCurrent();
      assert.equal(updated[0].storageVersion, stored.storageVersion);
      stored = { ...structuredClone(updated[0]), storageVersion: stored.storageVersion + 1 };
      if (options) {
        entered.resolve();
        await gate.promise;
      }
      updated[0].storageVersion = stored.storageVersion;
      return [structuredClone(stored)];
    },
    save: (row) => repository.saveMany([row]).then(([saved]) => saved)
  };
  const autosave = createAutosaveService({
    editorSessionStore: session,
    repository,
    editLifecycle: { finalize() {}, finalizeProject() {}, finalizeAll() {} },
    status: { set() {} },
    setTimer: () => ({}),
    clearTimer() {}
  });
  const persistence = createCommandPersistenceService({ autosave, session, repository });
  const h = createHarness(createTmPretranslationController, {
    initialSegments: rows,
    session,
    bus,
    commandFactory: createTmPretranslationCommand,
    save: persistence.saveMany
  });
  const pending = h.controller.pretranslate();
  await entered.promise;
  Object.assign(original, { target: "Human draft", status: "draft", revision: 3 });
  autosave.debounce(original);
  const flush = autosave.flush("p1");
  gate.resolve();
  const execution = await pending;
  await flush;
  assert.equal(execution.receipt.commandId, "tm-pretranslate");
  assert.equal(bus.canUndo("p1"), true);
  assert.equal(original.target, "Human draft");
  assert.equal(original.revision, 3);
  assert.equal(original.storageVersion, 3);
  assert.equal(stored.target, "Human draft");
  assert.equal(stored.revision, 3);
  assert.equal(autosave.size(), 0);
});

test("TM pretranslation applies only previewed row IDs and never widens an empty scope", async () => {
  const { createTmPretranslationController } = await loadFactory();
  for (const segmentIds of [[], ["missing"], ["s2", "s3", "locked", "confirmed", "filled"]]) {
    const harness = createHarness(createTmPretranslationController, {
      threshold: { threshold: "80", segmentIds },
      documentSegments: []
    });
    await harness.controller.pretranslate();
    const saved = harness.calls.find(([name]) => name === "save")?.[1] || [];
    assert.deepEqual(saved, segmentIds.includes("s2") ? ["s2", "s3"] : []);
    assert.equal(harness.segments[0].target, "");
  }
});

test("TM pretranslation requires complete search before automatically applying exact or fuzzy suggestions", async () => {
  const { createTmPretranslationController } = await loadFactory();
  for (const [score, searchComplete] of [
    [100, false],
    [90, false],
    [100, undefined]
  ]) {
    const harness = createHarness(createTmPretranslationController, {
      lookup: (options) =>
        Promise.resolve(
          options.map(({ source }) => [{ source, target: "Unchecked", score, searchComplete, safeToApply: true }])
        )
    });
    assert.equal(await harness.controller.pretranslate(), null);
    assert.equal(harness.segments[0].target, "");
    assert.equal(
      harness.calls.some(([name]) => name === "save" || name === "execute"),
      false
    );
    assert.match(harness.statuses.at(-1)[0], /search is incomplete/);
  }
});

test("TM batch protects intentional blanks, incomplete adaptations and numeric review proposals", async () => {
  const { createTmPretranslationController } = await loadFactory();
  const initialSegments = [
    { targetCleared: true },
    { target: " " },
    { status: "draft" },
    { reviewState: "reviewed" },
    { reviewState: "blocked" },
    { humanEdited: true },
    { source: "Unsafe" },
    { source: "Numbers" },
    { source: "Partial" },
    { source: "Remap" }
  ].map((row, id) => ({ id: "s" + id, source: "Excluded", target: "", status: "empty", ...row }));
  const harness = createHarness(createTmPretranslationController, {
    initialSegments,
    batchSize: 10,
    lookup: (queries) => {
      assert.deepEqual(
        queries.map((row) => row.source),
        ["Unsafe", "Numbers", "Partial", "Remap"]
      );
      return queries.map(({ source }) => [
        {
          source,
          target: "Raw",
          score: 98,
          safeToApply: source !== "Unsafe",
          searchComplete: true,
          numericMismatch: source === "Numbers",
          matchKind: source === "Partial" ? "subsegment" : "fuzzy",
          adaptedTarget: "Adapted"
        }
      ]);
    }
  });
  await harness.controller.pretranslate();
  assert.deepEqual(
    initialSegments.map((row) => row.target),
    ["", " ", "", "", "", "", "", "", "", "Adapted"]
  );
});
