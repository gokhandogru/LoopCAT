const assert = require("node:assert/strict");
const test = require("node:test");

const tick = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const variants = [
  ["alternatives", "suggestActive"],
  ["alternatives", "suggestBatch"],
  ["terminology-application", "applyActive"],
  ["terminology-application", "applyBatch"],
  ["terminology-extraction", "extractActive"],
  ["terminology-extraction", "extractBatch"],
  ["pretranslation", "pretranslate"],
  ["project-brief", "generate"],
  ["review", "reviewActive"],
  ["review", "reviewBatch"],
  ["draft-editing", "polishActive"],
  ["draft-editing", "polishBatch"],
  ["draft-editing", "adaptActive"],
  ["draft-editing", "adaptBatch"]
];

// Real session generations, command receipts, suggestion persistence and term
// candidate persistence are composed here. Only provider/repository/UI edges
// are controlled. In particular repositories see the actual signal and final
// assertCurrent callback, and durable records are separate from live objects.
async function harness(kind, stage = "provider", { nestedSettings = false, beforeSave } = {}) {
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const { createAiSuggestionPersistenceController } =
    await import("../../src/features/ai/ai-suggestion-persistence-controller.js");
  const { createAiTermCandidatePersistenceService } =
    await import("../../src/features/ai/ai-term-candidate-persistence-service.js");
  const { createCommandBus } = await import("../../src/commands/command-bus.js");
  const { createUndoStore } = await import("../../src/commands/undo-store.js");
  const { createAiPretranslationCommand } = await import("../../src/commands/segment-commands.js");
  const module = await import(`../../src/features/ai/ai-${kind}-controller.js`);
  const factory = Object.values(module)[0];
  const project = {
    id: "A",
    sourceLang: "en",
    targetLang: "tr",
    aiSettings: {},
    resourceLinks: [{ type: "termbase", name: "Project TB", resourceId: "tb-A" }]
  };
  const initial = [
    {
      id: "s1",
      projectId: "A",
      source: "Source",
      target: kind === "pretranslation" ? "" : "Draft",
      status: "draft",
      revision: 1,
      targetHistory: [],
      comments: [],
      aiSuggestions: []
    }
  ];
  const session = createEditorSessionStore({ project, projects: [project], segments: structuredClone(initial) });
  const gate = deferred();
  const entered = deferred();
  const calls = [];
  const durable = [];
  const activityJobs = [];
  const requests = [];
  const lifecycle = [];
  let busy = false;
  let seen = false;
  const effect =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
    };
  async function checkpoint(name) {
    calls.push([name]);
    if (name === stage && !seen) {
      seen = true;
      entered.resolve();
      await gate.promise;
    }
  }
  async function save(record, options = {}) {
    calls.push(["saveOptions", options]);
    assert.ok(options.signal instanceof AbortSignal, "production write receives cancellation");
    await checkpoint("queue");
    options.signal.throwIfAborted();
    options.assertCurrent?.();
    durable.push(structuredClone(record));
    await checkpoint("commit");
    return structuredClone(record);
  }
  const presentation = Object.fromEntries(
    [
      "renderCommandCentre",
      "renderReview",
      "renderAiProgress",
      "renderOutput",
      "renderSuggestions",
      "updateRow",
      "renderAll",
      "renderSegments",
      "renderProjectProgress",
      "renderHistory",
      "invalidateFilters"
    ].map((name) => [name, effect(name)])
  );
  Object.assign(presentation, {
    refreshSidebar: () => checkpoint("sidebar"),
    refreshProjectTerms: () => checkpoint("sidebar"),
    refreshTerms: () => checkpoint("refreshTerms")
  });
  const activity = async (...args) => {
    const job = args.at(-1);
    activityJobs.push(job);
    assert.equal(job?.projectId, "A", "activity retains originating operation");
    await checkpoint("activity");
  };
  const mutation = {
    touch: (row) => {
      row.revision += 1;
    },
    clearPending: effect("clearPending"),
    restore: effect("restore"),
    restoreInPlace: (row, next) => Object.assign(row, next),
    prepareHistory: effect("prepareHistory"),
    prepareHistories: (rows) => rows,
    capturePatch: (row) => structuredClone(row),
    applyPatch: Object.assign,
    recordHistory: (row) => row.targetHistory.push({ target: row.target })
  };
  const suggestionStore = createAiSuggestionPersistenceController({
    mutation,
    persistence: { clearPending: mutation.clearPending, save },
    activity: {
      log: async (_type, _message, _details, opts) => {
        assert.equal(opts.projectId, "A");
        await checkpoint("activity");
      }
    },
    presentation,
    workspace: { markDirty: effect("markDirty"), markActivityWarningDirty: effect("markActivityWarningDirty") },
    status: { set: effect("status") },
    redact: String,
    ids: { suggestion: () => "suggestion" }
  });
  const candidateStore = createAiTermCandidatePersistenceService({
    project: { get: session.getProject },
    termbase: {
      list: async () => {
        await checkpoint("term-list");
        return [];
      },
      save
    },
    normalize: { stableLower: (text) => String(text).toLowerCase() },
    workspace: { markProjectsUsingResourceDirty: effect("resourceDirty") }
  });
  const settings = { providerId: "local", model: "test", mode: "project", includeNearbyContext: true };
  const terms = async () => {
    await checkpoint("terms");
    return [{ sourceTerm: "Source", targetTerm: "Kaynak" }];
  };
  async function provider(request) {
    requests.push(request);
    if (kind === "pretranslation") {
      await request.glossaryTermsForSegment(request.segments[0]);
      request.segments[0].target = "AI target";
    }
    await checkpoint("provider");
    return {
      variants: [{ suggestedTarget: "Alternative" }],
      suggestedTarget: "Terminology revision",
      terms: [{ sourceTerm: "Source", targetTerm: "Kaynak" }],
      brief: "Use concise text",
      reviewText: "High | Review this translation",
      updatedSegmentIds: ["s1"],
      failed: 0,
      skipped: 0,
      canceled: false
    };
  }
  const undoStore = createUndoStore();
  const commandBus = createCommandBus({ undoStore });
  const boundaries = {
    editorSessionStore: session,
    selection: {
      getActiveSegment: () => session.getSegments()[0],
      getActiveIndex: () => 0,
      getActiveSegmentId: () => "s1"
    },
    scope: {
      getSegments: session.getSegments,
      getVisibleSegments: session.getSegments,
      getDocumentSegments: session.getSegments,
      isLocked: () => false,
      getTags: () => [],
      getOptions: () => ({ selectedSegmentIds: ["s1"], visibleSegmentIds: ["s1"] })
    },
    settings: {
      persist: async () => {
        await checkpoint("settings");
        return settings;
      },
      runtimeConfig: () => ({}),
      assertReady() {},
      projectDefaults: () => ({}),
      normalizeProjectAiSettings: (value) => value
    },
    providers: { get: () => ({ completePrompt() {} }), sharesExternally: () => false },
    consent: { externalShare: () => true, overwrite: () => true },
    context: {
      activeTerms: terms,
      batchTerms: terms,
      termsForSegment: terms,
      findTerms: terms,
      getTermBaseNames: () => ["Project TB"],
      getTerms: terms,
      getSampleSegments: session.getSegments,
      getDocuments: () => [],
      glossaryTermsForSegment: terms,
      tmMatchesForSegment: () => [],
      surroundingSegmentsForSegment: () => []
    },
    domain: {
      suggestSegmentVariants: provider,
      applyTerminology: provider,
      extractSegmentTerms: provider,
      generateProjectBrief: provider,
      reviewSegment: provider,
      parseRisk: () => ({ level: "high", label: "High" }),
      polish: provider,
      adapt: provider,
      pretranslateSegments: provider,
      selectSegments: (rows) => ({ candidates: rows, skipped: [] })
    },
    lifecycle: {
      isRunning: () => busy,
      isPromptBusy: () => busy,
      isBusy: () => busy,
      sync: (value) => {
        busy = Boolean(value.running || value.promptBusy);
        lifecycle.push(value);
      }
    },
    suggestions: {
      normalize: suggestionStore.normalize,
      nextId: () => "suggestion",
      append: (...args) => {
        const [row, suggestion, job] = kind === "draft-editing" ? args.slice(1) : args;
        return suggestionStore.append(row, suggestion, "AI", "AI suggestion", job);
      }
    },
    persistence: {
      flush: () => checkpoint("flush"),
      saveOne: save,
      saveMany: save,
      save,
      updateProject: save,
      load: () => Promise.reject(new Error("Controller must not reload over live human edits"))
    },
    termbase: { getSelectedName: () => "Project TB", saveCandidates: candidateStore.saveCandidates },
    mutation,
    presentation,
    activity: { log: activity, logActive: activity, logBatch: activity },
    workspace: { markDirty: effect("markDirty") },
    status: { set: effect("status") },
    redact: String,
    labels: { risk: String },
    administration: { setStyleGuide: effect("setStyleGuide") },
    commands: { bus: commandBus, create: createAiPretranslationCommand, changed: effect("commandsChanged") },
    restoration: { restorePatches: effect("restorePatches") },
    testHooks: { beforeSave },
    logger: { warn: effect("warn") }
  };
  if (kind === "local-settings-persistence")
    Object.assign(boundaries, {
      form: { readSettings: () => settings },
      settings: { normalize: (value) => value, projectUpdateFields: () => ({ model: "AI model" }) },
      endpoint: { assertAllowed() {} },
      localStore: { save: effect("saveLocal") }
    });
  if (nestedSettings) {
    const { createAiLocalSettingsPersistenceController } =
      await import("../../src/features/ai/ai-local-settings-persistence-controller.js");
    const settingsController = createAiLocalSettingsPersistenceController({
      editorSessionStore: session,
      form: { readSettings: () => settings },
      settings: { normalize: (value) => value, projectUpdateFields: () => ({ model: "AI model" }) },
      endpoint: { assertAllowed() {} },
      localStore: { save: effect("saveLocal") },
      persistence: { updateProject: save },
      workspace: boundaries.workspace,
      status: boundaries.status
    });
    boundaries.settings.persist = settingsController.persistSilently;
  }
  const controller = factory(boundaries);
  function navigate(id) {
    const navigation = session.beginNavigation();
    busy = false; // Production navigation resets the global lifecycle owner.
    session.replaceProject({ id, aiSettings: {} });
    session.replaceSegments([{ id: "s1", projectId: id, source: "New source", target: "Human", revision: 8 }]);
    navigation.complete();
    return navigation;
  }
  return {
    controller,
    session,
    gate,
    entered,
    calls,
    durable,
    requests,
    lifecycle,
    initial,
    activityJobs,
    commandBus,
    navigate,
    isBusy: () => busy
  };
}

for (const [kind, method] of variants) {
  for (const stage of ["settings", "provider", ...(kind === "terminology-extraction" ? ["term-list"] : ["terms"])]) {
    test(`${kind}.${method} ignores A -> B -> A navigation during ${stage}`, async () => {
      const h = await harness(kind, stage);
      const pending = h.controller[method]();
      await h.entered.promise;
      h.navigate("B");
      h.navigate("A");
      const count = h.calls.length;
      const lifecycleCount = h.lifecycle.length;
      await pending; // Cancellation settles even when the provider ignores abort.
      h.gate.reject(new Error("Late rejected operation"));
      await tick();
      assert.equal(h.durable.length, 0);
      assert.equal(h.calls.length, count);
      assert.equal(h.lifecycle.length, lifecycleCount);
      assert.equal(h.session.getSegments()[0].target, "Human");
      if (stage === "provider") assert.equal(h.requests[0].signal.aborted, true);
    });
  }
  test(`${kind}.${method} rejects a queued write after navigation`, async () => {
    const h = await harness(kind, "queue");
    const pending = h.controller[method]();
    await h.entered.promise;
    assert.deepEqual(h.session.getSegments(), h.initial, "provider proposals never mutate live records");
    const navigation = h.navigate("B");
    const count = h.calls.length;
    h.gate.resolve();
    await pending;
    await navigation.settle();
    assert.equal(h.durable.length, 0);
    assert.equal(h.calls.length, count);
    assert.equal(h.session.getSegments()[0].target, "Human");
    assert.equal(h.commandBus.canUndo("A"), false);
  });
  test(`${kind}.${method} preserves a completed commit when navigation wins presentation`, async () => {
    const h = await harness(kind, "commit");
    const pending = h.controller[method]();
    await h.entered.promise;
    assert.equal(h.durable.length, 1);
    const navigation = h.navigate("B");
    const count = h.calls.length;
    h.gate.resolve();
    await pending;
    await navigation.settle();
    assert.equal(h.durable.length, 1);
    assert.equal(h.session.getSegments()[0].target, "Human");
    // Committed term resources still need workspace dirtiness, even when their
    // originating editor is no longer visible. No other UI effects may run.
    assert.deepEqual(
      h.calls.slice(count).map(([name]) => name),
      kind === "terminology-extraction" ? ["resourceDirty"] : []
    );
    assert.equal(h.commandBus.canUndo("A"), kind === "pretranslation");
    assert.equal(h.commandBus.canUndo("B"), false);
  });
}

for (const [kind, method] of variants.filter(([kind]) => kind !== "terminology-extraction")) {
  test(`${kind}.${method} does not overwrite human edits while its write is queued`, async () => {
    const h = await harness(kind, "queue");
    const pending = h.controller[method]();
    await h.entered.promise;
    if (kind === "project-brief") h.session.getProject().aiSettings.styleGuide = "Human instructions";
    else h.session.getSegments()[0].target = "Human revision";
    h.gate.resolve();
    await pending;
    assert.equal(h.durable.length, 0);
    assert.equal(h.session.getSegments()[0].target, kind === "project-brief" ? "Draft" : "Human revision");
    if (kind === "project-brief") assert.equal(h.session.getProject().aiSettings.styleGuide, "Human instructions");
  });
}

test("active terminology rejects a human edit made before suggestion persistence is entered", async () => {
  const h = await harness("terminology-application", "provider");
  const pending = h.controller.applyActive();
  await h.entered.promise;
  h.session.getSegments()[0].target = "Human revision";
  h.gate.resolve();
  assert.equal(await pending, false);
  assert.equal(h.durable.length, 0);
  assert.equal(h.session.getSegments()[0].aiSuggestions.length, 0);
});

for (const stage of ["queue", "commit"]) {
  test(`local settings ${stage} remains bound to its originating project`, async () => {
    const h = await harness("local-settings-persistence", stage);
    const pending = h.controller.persist();
    await h.entered.promise;
    const navigation = h.navigate("B");
    const count = h.calls.length;
    h.gate.resolve();
    await pending;
    await navigation.settle();
    assert.equal(h.durable.length, stage === "commit" ? 1 : 0);
    assert.deepEqual(h.session.getProject(), { id: "B", aiSettings: {} });
    assert.equal(h.calls.length, count);
  });
}

test("local settings final queued check preserves newer same-project settings", async () => {
  const h = await harness("local-settings-persistence", "queue");
  const pending = h.controller.persist();
  await h.entered.promise;
  h.session.getProject().aiSettings.styleGuide = "Human instructions";
  h.gate.resolve();
  await assert.rejects(pending, /Project settings changed/);
  assert.equal(h.durable.length, 0);
  assert.equal(h.session.getProject().aiSettings.styleGuide, "Human instructions");
});

for (const [kind, method] of variants) {
  test(`${kind}.${method} cancellation also cancels its real nested settings write`, async () => {
    const h = await harness(kind, "queue", { nestedSettings: true });
    const pending = h.controller[method]();
    await h.entered.promise;
    assert.equal(h.controller.cancel(), true);
    await pending;
    h.gate.resolve();
    await tick();
    assert.equal(h.durable.length, 0, "nested settings must use the caller signal at the final write boundary");
    assert.equal(h.requests.length, 0);
    assert.equal(h.isBusy(), false);
  });
  for (const stage of ["activity", ...(kind === "project-brief" || method.endsWith("Active") ? [] : ["sidebar"])]) {
    test(`${kind}.${method} suppresses late ${stage} effects after a durable save`, async () => {
      const h = await harness(kind, stage);
      const pending = h.controller[method]();
      await h.entered.promise;
      assert.equal(h.durable.length, 1);
      h.navigate("B");
      const count = h.calls.length;
      h.gate.reject(new Error("Late secondary failure"));
      await pending;
      await tick();
      assert.equal(h.durable.length, 1);
      assert.equal(h.calls.length, count);
      assert.equal(h.session.getSegments()[0].target, "Human");
    });
  }
  test(`${kind}.${method} releases direct cancellation even for an uncooperative provider`, async () => {
    const h = await harness(kind, "provider");
    const pending = h.controller[method]();
    await h.entered.promise;
    assert.equal(h.controller.cancel(), true);
    await pending;
    assert.equal(h.isBusy(), false);
    assert.equal(h.durable.length, 0);
    assert.deepEqual(h.session.getSegments(), h.initial);
    h.gate.resolve();
    await tick();
    assert.equal(h.durable.length, 0);
  });
}

test("pretranslation callbacks cannot query the newly opened project after provider cancellation", async () => {
  const h = await harness("pretranslation", "provider");
  const pending = h.controller.pretranslate();
  await h.entered.promise;
  h.navigate("B");
  await pending;
  const request = h.requests[0];
  const count = h.calls.length;
  assert.throws(() => request.glossaryTermsForSegment(request.segments[0]), { name: "AbortError" });
  assert.throws(() => request.tmMatchesForSegment(request.segments[0]), { name: "AbortError" });
  assert.throws(() => request.surroundingSegmentsForSegment(request.segments[0]), { name: "AbortError" });
  assert.equal(h.calls.length, count);
  h.gate.resolve();
  await tick();
});

test("pretranslation failure injection inspects original symbol flags without leaking them into proposals", async () => {
  const flag = Symbol("save-failure");
  let checked = false;
  const h = await harness("pretranslation", "provider", {
    beforeSave(proposals, originals) {
      assert.equal(proposals[0][flag], undefined);
      assert.equal(originals[0][flag], true);
      checked = true;
      throw new Error("Simulated pretranslation save failure");
    }
  });
  h.session.getSegments()[0][flag] = true;
  const pending = h.controller.pretranslate();
  await h.entered.promise;
  h.gate.resolve();
  assert.equal(await pending, null);
  assert.equal(checked, true);
  assert.equal(h.durable.length, 0);
  assert.equal(h.session.getSegments()[0].target, "");
  assert.equal(h.commandBus.canUndo("A"), false);
});
