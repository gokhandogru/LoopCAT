const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { Linter } = require("eslint");

const source = readFileSync(path.join(__dirname, "../../src/app/application-composition.js"), "utf8");
const factoryOptions = new Map();
const compositionFunctions = new Map();
new Linter().verify(source, {
  languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  plugins: {
    capture: {
      rules: {
        options: {
          create: () => ({
            CallExpression(node) {
              if (node.callee.type === "MemberExpression")
                factoryOptions.set(node.callee.property.name, node.arguments[0]);
            },
            FunctionDeclaration(node) {
              if (node.id) compositionFunctions.set(node.id.name, node);
            }
          })
        }
      }
    }
  },
  rules: { "capture/options": "error" }
});
function boundary(factory, name, scope) {
  const object = factoryOptions.get(factory);
  assert.ok(object, `Composition initializes ${factory}`);
  const property = object.properties.find((item) => item.key?.name === name);
  assert.ok(property?.value, `${factory} supplies ${name}`);
  return vm.runInNewContext(`(${source.slice(...property.value.range)})`, scope);
}

const operationActivityAdapters = [
  ["createTmPretranslationController", "log", [], "pretranslate", "TM pretranslation applied"],
  ["createAiPretranslationController", "log", [], "ai-pretranslate", "Local AI pretranslation applied"],
  ["createAiReviewController", "logActive", [], "ai-review", "AI segment review created"],
  ["createAiReviewController", "logBatch", [], "ai-batch-review", "Batch AI QA completed"],
  ["createAiTagRepairController", "logBatch", [], "ai-tag-repair-batch", "Batch AI tag repair suggestions created"],
  ["createAiAlternativesController", "logActive", [], "ai-target-variants", "AI target alternatives created"],
  [
    "createAiAlternativesController",
    "logBatch",
    [],
    "ai-target-variants-batch",
    "Batch AI target alternatives created"
  ],
  [
    "createAiTerminologyApplicationController",
    "logBatch",
    [],
    "ai-apply-terminology-batch",
    "Batch AI terminology suggestions created"
  ],
  ["createAiDraftEditingController", "logBatch", ["polish"], "ai-polish-batch", "Batch AI polish suggestions created"],
  [
    "createAiDraftEditingController",
    "logBatch",
    ["adapt"],
    "ai-adapt-batch",
    "Batch AI adaptation suggestions created"
  ],
  ["createAiTerminologyExtractionController", "logActive", [], "ai-term-extraction", "AI term candidates extracted"],
  [
    "createAiTerminologyExtractionController",
    "logBatch",
    [],
    "ai-term-extraction-batch",
    "Batch AI term candidates extracted"
  ],
  ["createAiProjectBriefController", "log", [], "ai-project-brief", "AI project brief generated"],
  ["createAiSuggestionApplicationController", "log", [], "ai-apply-suggestion", "AI suggestion applied to target"],
  [
    "createAiSuggestionPersistenceController",
    "log",
    ["custom-ai-suggestion", "Suggestion saved"],
    "custom-ai-suggestion",
    "Suggestion saved"
  ]
];

for (const [factory, method, prefix, type, message] of operationActivityAdapters) {
  test(`production ${factory}.${method} ${type} forwards the originating operation without reading the live project`, async () => {
    const calls = [];
    const result = Object.freeze({ recorded: true });
    const pending = Promise.resolve(result);
    const activity = boundary(factory, "activity", {
      editorSessionStore: {
        getProject: () => assert.fail("An activity adapter must not infer ownership from the currently open project")
      },
      projectActivityController: {
        log: () => assert.fail("AI and TM activity must use the operation-aware writer"),
        logOperation: (...args) => {
          calls.push(args);
          return pending;
        }
      }
    });
    const controller = new AbortController();
    const operation = Object.freeze({ projectId: "origin-project", signal: controller.signal, isCurrent: () => false });
    const details = Object.freeze({ segmentId: "origin-segment", updatedCount: 1 });
    controller.abort(); // Even a late call must retain this operation, never use a new session.
    assert.equal(activity[method](...prefix, details, operation), pending);
    assert.equal(await pending, result);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], type);
    assert.equal(calls[0][1], message);
    assert.equal(calls[0][2], details);
    assert.equal(calls[0][3], operation);
    assert.equal(calls[0].length, 4);
  });
}

test("unavailable folder freshness cannot delay or suppress independent committed-resource refresh", async () => {
  const dirtyIds = new Set(["existing-dirty"]),
    calls = [],
    warnings = [];
  let rejectFolder;
  const folder = new Promise((resolve, reject) => {
    rejectFolder = reject;
  });
  const context = vm.createContext({
    state: { workspaceStatus: { connected: true }, workspaceDirtyProjectIds: dirtyIds },
    workspaceStorage: {
      listProjectPackages: () => {
        calls.push("folder");
        return folder;
      }
    },
    storageApi: {
      listProjectPackageDirtyProjects: () =>
        assert.fail("A failed folder read has no authoritative package references"),
      listResourceDirtyProjects: () => Promise.resolve([{ projectId: "linked", generation: 7 }])
    },
    knownResourceGenerations: new Map(),
    workspaceDirtyStateController: {
      markProjects: (ids) => {
        for (const id of ids) dirtyIds.add(id);
      }
    },
    applicationStore: { getState: () => ({ navigation: { view: "resources" } }) },
    resourceCatalogRefreshController: {
      refresh: () => {
        calls.push("catalog");
        return Promise.resolve();
      }
    },
    editorSessionStore: {
      getProject: () => ({ id: "linked" }),
      replaceQaChecks: (rows) => {
        assert.equal(rows.length, 0);
        calls.push("qa-reset");
      }
    },
    projectTermRefreshController: {
      refresh: () => {
        calls.push("terms");
        return Promise.resolve();
      }
    },
    tmMatchesController: {
      refresh: () => {
        calls.push("tm");
        return Promise.resolve();
      }
    },
    termSuggestionsController: {
      refresh: () => {
        calls.push("suggestions");
        return Promise.resolve();
      }
    },
    qaResultsController: { render: () => calls.push("qa-render") },
    console: { warn: (...args) => warnings.push(args) }
  });
  for (const name of ["refreshWorkspaceFreshness", "refreshSharedResourceEntries", "refreshSharedResources"]) {
    const node = compositionFunctions.get(name);
    assert.ok(node, `Composition defines ${name}`);
    vm.runInContext(source.slice(...node.range), context);
  }
  const pending = context.refreshSharedResources();
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.deepEqual([...dirtyIds], ["existing-dirty", "linked"]);
  for (const action of ["catalog", "terms", "tm", "suggestions", "qa-reset", "qa-render"])
    assert.ok(calls.includes(action), action);
  const unavailable = new Error("Folder permission was revoked");
  rejectFolder(unavailable);
  await pending;
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][1], unavailable);
  assert.deepEqual([...dirtyIds], ["existing-dirty", "linked"]);
});

test("production suggestion activity failure hook survives staged publication without persisting hidden metadata", async () => {
  const { createAiSuggestionPersistenceController } =
    await import("../../src/features/ai/ai-suggestion-persistence-controller.js");
  const saveFailure = Symbol("save-failure");
  const activityFailure = Symbol("activity-failure");
  const historyCache = Symbol("history-cache");
  const testHooks = boundary("createAiSuggestionPersistenceController", "testHooks", {
    LOOPCAT_TEST_BUILD: true,
    AI_APPEND_SAVE_FAILURE_TEST_FLAG: saveFailure,
    AI_SUGGESTION_ACTIVITY_FAILURE_TEST_FLAG: activityFailure
  });
  const mutation = boundary("createAiSuggestionPersistenceController", "mutation", {
    segmentTargetStateService: {
      touch: (segment) => {
        segment.revision++;
      },
      prepareHistory: (segment) => segment
    }
  });
  const row = { id: "s1", projectId: "p1", target: "Original", revision: 1, aiSuggestions: [] };
  Object.defineProperty(row, activityFailure, { value: true, configurable: true });
  Object.defineProperty(row, historyCache, { value: { oldTarget: "Stale" }, configurable: true });
  let persisted;
  let activityCount = 0;
  const statuses = [];
  const controller = createAiSuggestionPersistenceController({
    mutation,
    persistence: {
      clearPending() {},
      save: (record) => {
        persisted = structuredClone(record);
        return Promise.resolve();
      }
    },
    activity: {
      log: () => {
        activityCount++;
        return Promise.resolve();
      }
    },
    presentation: { renderSuggestions() {}, renderHistory() {} },
    workspace: { markDirty() {}, markActivityWarningDirty() {} },
    status: { set: (...values) => statuses.push(values) },
    redact: String,
    ids: { suggestion: () => "suggestion" },
    testHooks
  });

  assert.deepEqual(await controller.append(row, { suggestedTarget: "Saved" }, "ai-test", "Suggestion saved"), {
    ok: true,
    activityLogged: false
  });
  assert.equal(persisted.aiSuggestions.length, 1);
  assert.equal(row.aiSuggestions.length, 1);
  assert.equal(activityCount, 0);
  assert.deepEqual(statuses.at(-1), ["Suggestion saved; activity log failed", "dirty"]);
  assert.deepEqual(Object.getOwnPropertySymbols(persisted), []);
  assert.deepEqual(Object.getOwnPropertySymbols(row), []);
  assert.deepEqual(await controller.append(row, { suggestedTarget: "Second" }, "ai-test", "Suggestion saved"), {
    ok: true,
    activityLogged: true
  });
  assert.equal(activityCount, 1);
});

test("production project-open wiring cancels jobs, pauses editing and publishes an atomic session", async () => {
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  const session = createEditorSessionStore({ project: { id: "a" }, segments: [{ id: "a-row" }] });
  let pauses = 0,
    resets = 0;
  const wired = boundary("createProjectOpenController", "session", {
    editorSessionStore: session,
    aiCommandLifecycleCoordinator: {
      reset: () => {
        resets++;
      }
    },
    reliabilityControls: {
      pauseEditing: () => {
        pauses++;
        return () => {
          pauses--;
        };
      }
    }
  });
  const operation = session.beginOperation(),
    transition = wired.beginNavigation();
  assert.equal(operation.signal.aborted, true);
  assert.equal(pauses, 1);
  assert.equal(resets, 1);
  assert.equal(wired.replace, session.replace);
  await transition.settle();
  transition.complete();
  assert.equal(pauses, 0);
  operation.finish();
});

test("production draft and TM wiring use text invalidation and one batch context builder", () => {
  const segmentFilterService = { matches() {}, invalidateText() {} };
  const filters = boundary("createSegmentDraftApplicationService", "filters", { segmentFilterService });
  assert.equal(filters.invalidateText, segmentFilterService.invalidateText);
  function buildTmBatchContexts() {}
  const tm = boundary("createTmPretranslationController", "tm", {
    buildTmBatchContexts,
    projectResourceContextService: { tmNames() {}, lookupTmLinks() {} },
    projectTmMatchService: { findBatch() {} }
  });
  assert.equal(tm.contexts, buildTmBatchContexts);
});

test("production workspace save and sync use authoritative snapshot guards", async () => {
  const calls = [];
  const storageApi = {
    getProjectPackageSnapshot: (id) => {
      calls.push(["snapshot", id]);
      return Promise.resolve("stamp");
    },
    acknowledgeProjectPackage: (snapshot, reference) => {
      calls.push(["ack", snapshot, reference]);
      return Promise.resolve(true);
    },
    checkProjectPackageFreshness: (id, reference) => {
      calls.push(["check", id, reference]);
      return Promise.resolve({ allowed: false });
    }
  };
  const scope = {
    storageApi,
    workspaceStorage: { listProjectPackages: () => Promise.resolve([{ id: "a", packagePath: "remote.zip" }]) },
    state: { workspaceDirtyProjectIds: new Set() },
    refreshWorkspaceFreshness() {},
    workspaceProjectCoverageService: { markMissingLocalDirty() {} },
    workspaceDirtyStateController: { generation() {}, clear() {}, mark() {}, ids() {} },
    workspaceRecoveryPresentationService: { ids() {} }
  };
  const workspace = boundary("createWorkspacePackageSaveController", "workspace", scope);
  assert.equal(await workspace.captureSnapshot("a"), "stamp");
  assert.equal(await workspace.acknowledgeSnapshot("stamp", "ref"), true);
  assert.equal(workspace.refreshDirty, scope.refreshWorkspaceFreshness);
  await workspace.checkWrite("a");
  assert.deepEqual(calls.at(-1), ["check", "a", { id: "a", packagePath: "remote.zip" }]);
  calls.pop();
  const saveOptions = { expectedReference: { packagePath: "remote.zip" } };
  const storage = boundary("createWorkspacePackageSaveController", "storage", {
    workspaceStorage: {
      saveProjectPackage: (pkg, options) => {
        assert.equal(options, saveOptions);
        return Promise.resolve(pkg);
      }
    }
  });
  assert.equal(await storage.saveProjectPackage("package", saveOptions), "package");
  const freshness = boundary("createWorkspaceSyncController", "freshness", { storageApi });
  assert.equal((await freshness.check("a", "ref")).allowed, false);
  assert.deepEqual(calls, [
    ["snapshot", "a"],
    ["ack", "stamp", "ref"],
    ["check", "a", "ref"]
  ]);
});

test("deletion, import and sync transitions cancel old jobs without pausing their own writable commands", async () => {
  const { createEditorSessionStore } = await import("../../src/features/editor/editor-session-store.js");
  for (const factory of [
    "createProjectDeletionController",
    "createProjectImportRestoreController",
    "createWorkspaceSyncController"
  ]) {
    const session = createEditorSessionStore({ project: { id: "a" }, segments: [] });
    let resets = 0;
    const wired = boundary(factory, "session", {
      editorSessionStore: session,
      aiCommandLifecycleCoordinator: {
        reset: () => {
          resets++;
        }
      },
      reliabilityControls: { pauseEditing: () => assert.fail("Delete/import must keep their own commands writable") }
    });
    const operation = session.beginOperation(),
      transition = wired.beginNavigation();
    assert.equal(operation.signal.aborted, true);
    assert.equal(resets, 1);
    await transition.settle();
    transition.complete();
    operation.finish();
  }
});

test("shared AI suggestion activity forwards operation identity and cancellation through logOperation", async () => {
  const { createProjectActivityController } =
    await import("../../src/features/projects/project-activity-controller.js");
  const writes = [],
    published = [],
    dirty = [];
  const controller = new AbortController();
  let project = { id: "origin" },
    settle;
  const activityController = createProjectActivityController({
    session: {
      getProject: () => project,
      prependActivityEvent: (event) => published.push(event),
      replaceActivityEvents() {}
    },
    repository: {
      record: (event, options) => {
        assert.equal(options.signal, controller.signal);
        return new Promise((resolve, reject) => {
          settle = () => {
            if (options.signal.aborted) {
              reject(new DOMException("Canceled", "AbortError"));
              return;
            }
            writes.push(event);
            resolve(event);
          };
        });
      },
      list: () => []
    },
    workspace: { mark: (id) => dirty.push(id) },
    reminder: { render() {} },
    ids: { make() {} },
    defaults: { workspaceId() {}, userId() {} },
    clock: { iso() {} },
    portable: { sanitize: (value) => value },
    logger: { warn() {} },
    testHooks: { beforeOptionalCurrent() {}, beforeOptionalProject() {} }
  });
  const activity = boundary("createAiSuggestionPersistenceController", "activity", {
    projectActivityController: activityController
  });
  const pending = activity.log("ai-suggestion", "Created", {}, { projectId: "origin", signal: controller.signal });
  project = { id: "other" };
  controller.abort();
  settle();
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(writes, []);
  assert.deepEqual(published, []);
  assert.deepEqual(dirty, []);
  const committed = new AbortController();
  let resolveCommitted;
  // A durable write may finish before cancellation becomes observable.
  const committedController = createProjectActivityController({
    session: {
      getProject: () => project,
      prependActivityEvent: (event) => published.push(event),
      replaceActivityEvents() {}
    },
    repository: {
      record: (event, options) => {
        assert.equal(event.projectId, "origin");
        assert.equal(options.signal, committed.signal);
        writes.push(event);
        return new Promise((resolve) => {
          resolveCommitted = () => resolve(event);
        });
      },
      list: () => []
    },
    workspace: { mark: (id) => dirty.push(id) },
    reminder: { render() {} },
    ids: { make() {} },
    defaults: { workspaceId() {}, userId() {} },
    clock: { iso() {} },
    portable: { sanitize: (value) => value },
    logger: { warn() {} },
    testHooks: { beforeOptionalCurrent() {}, beforeOptionalProject() {} }
  });
  const committedActivity = boundary("createAiSuggestionPersistenceController", "activity", {
    projectActivityController: committedController
  });
  const completed = committedActivity.log(
    "ai-suggestion",
    "Created",
    {},
    { projectId: "origin", signal: committed.signal }
  );
  committed.abort();
  resolveCommitted();
  await completed;
  assert.equal(writes.length, 1);
  assert.deepEqual(published, []);
  assert.deepEqual(dirty, ["origin"]);
});
