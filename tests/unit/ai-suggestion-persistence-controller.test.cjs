const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");

function loadFactory() {
  return import(pathToFileURL(path.join(root, "src/features/ai/ai-suggestion-persistence-controller.js")).href);
}

function createHarness(createAiSuggestionPersistenceController, overrides = {}) {
  const segment = {
    id: "s1",
    target: "Original target",
    revision: 3,
    updatedAt: "before",
    targetHistory: [],
    aiSuggestions: [{ id: "existing", suggestedTarget: "Existing target" }]
  };
  const calls = [];
  const statuses = [];
  let nextId = 0;
  const controller = createAiSuggestionPersistenceController({
    mutation: {
      touch(value) {
        calls.push(["touch"]);
        value.revision += 1;
        value.updatedAt = "after";
      },
      restoreInPlace(value, snapshot) {
        calls.push(["restoreInPlace"]);
        Reflect.ownKeys(value).forEach((key) => delete value[key]);
        Object.assign(value, structuredClone(snapshot));
      },
      prepareHistory: (value) => {
        calls.push(["prepareHistory"]);
        value.targetHistory = Array.isArray(value.targetHistory) ? value.targetHistory : [];
        return value;
      }
    },
    persistence: {
      clearPending: (value) => calls.push(["clearPending", value.id]),
      save: (value) => {
        calls.push(["save", value.aiSuggestions.length]);
        return overrides.saveError ? Promise.reject(overrides.saveError) : Promise.resolve();
      }
    },
    activity: {
      log: (type, message, details) => {
        calls.push(["activity", type, message, details]);
        return overrides.activityError ? Promise.reject(overrides.activityError) : Promise.resolve();
      }
    },
    presentation: {
      renderSuggestions: () => calls.push(["renderSuggestions"]),
      renderHistory: () => calls.push(["renderHistory"])
    },
    workspace: {
      markDirty: () => calls.push(["markDirty"]),
      markActivityWarningDirty: () => calls.push(["markActivityWarningDirty"])
    },
    status: { set: (message, mode) => statuses.push([message, mode]) },
    redact: (value) => String(value).replace(/Bearer\s+\S+/gi, "[redacted secret]"),
    ids: {
      suggestion: () => {
        nextId += 1;
        return `generated-${nextId}`;
      }
    },
    clock: { now: () => "2026-08-14T12:00:00.000Z" },
    logger: { warn: (...values) => calls.push(["warn", ...values]) }
  });
  return { calls, controller, segment, statuses };
}

test("AI suggestion persistence normalizes a portable bounded redacted storage record", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController);
  const record = harness.controller.normalize({
    provider: "Provider Bearer provider-secret",
    model: "model Bearer model-secret",
    segmentId: " s1 ",
    suggestedTarget: "Suggested target",
    confidence: "not-finite",
    explanation: Array.from({ length: 12 }, (_, index) => `Explanation ${index} Bearer explanation-secret`),
    status: "",
    origin: "",
    scope: "",
    reviewState: "",
    contextDisclosure: Array.from({ length: 10 }, (_, index) => `Context ${index} Bearer context-secret`)
  });

  assert.deepEqual(record, {
    id: "generated-1",
    provider: "Provider [redacted secret]",
    model: "model [redacted secret]",
    segmentId: "s1",
    suggestedTarget: "Suggested target",
    confidence: 0,
    explanation: Array.from({ length: 8 }, (_, index) => `Explanation ${index} [redacted secret]`),
    status: "review",
    origin: "Provider [redacted secret]",
    scope: "active segment",
    reviewState: "suggested",
    contextDisclosure: Array.from({ length: 8 }, (_, index) => `Context ${index} [redacted secret]`),
    createdAt: "2026-08-14T12:00:00.000Z"
  });
});

test("AI suggestion persistence preserves supplied finite metadata and IDs", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController);
  const record = harness.controller.normalize({
    id: "supplied-id",
    provider: "Provider",
    model: "model",
    confidence: 87,
    status: "review",
    origin: "AI polish",
    scope: "visible segments",
    reviewState: "needs-review",
    createdAt: "2026-08-13T00:00:00.000Z"
  });

  assert.equal(record.id, "supplied-id");
  assert.equal(record.confidence, 87);
  assert.equal(record.origin, "AI polish");
  assert.equal(record.scope, "visible segments");
  assert.equal(record.reviewState, "needs-review");
  assert.equal(record.createdAt, "2026-08-13T00:00:00.000Z");
});

test("AI suggestion persistence appends, saves, logs, presents, and marks workspace dirty", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController);

  const result = await harness.controller.append(
    harness.segment,
    { id: "new", provider: "OpenAI", model: "model", suggestedTarget: "Suggested" },
    "ai-openai-suggestion",
    "OpenAI suggestion created"
  );

  assert.deepEqual(result, { ok: true, activityLogged: true });
  assert.equal(harness.segment.aiSuggestions.length, 2);
  assert.equal(harness.segment.aiSuggestions[1].suggestedTarget, "Suggested");
  assert.equal(harness.segment.revision, 4);
  assert.deepEqual(
    harness.calls.slice(0, 6).map(([name]) => name),
    ["touch", "save", "restoreInPlace", "clearPending", "activity", "renderSuggestions"]
  );
  assert.ok(harness.calls.some(([name]) => name === "markDirty"));
  assert.equal(harness.statuses.length, 0);
});

test("primary AI suggestion persistence failure leaves the exact segment unchanged and refreshes presentation", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController, {
    saveError: new Error("segment storage unavailable")
  });

  const result = await harness.controller.append(
    harness.segment,
    { id: "new", suggestedTarget: "Suggested" },
    "ai-test",
    "AI suggestion created"
  );

  assert.equal(result, false);
  assert.equal(harness.segment.aiSuggestions.length, 1);
  assert.equal(harness.segment.revision, 3);
  assert.equal(harness.segment.updatedAt, "before");
  assert.deepEqual(harness.statuses.at(-1), ["segment storage unavailable", "dirty"]);
  for (const expected of ["renderSuggestions", "renderHistory"]) {
    assert.ok(
      harness.calls.some(([name]) => name === expected),
      `${expected} should run`
    );
  }
  assert.equal(
    harness.calls.some(([name]) => name === "activity"),
    false
  );
  assert.equal(
    harness.calls.some(([name]) => name === "markDirty"),
    false
  );
  assert.equal(
    harness.calls.some(([name]) => name === "restoreInPlace"),
    false
  );
});

test("suggestion failure injection receives the original record and leaves its nonportable metadata intact", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const failureFlag = Symbol("synthetic-save-failure");
  const harness = createHarness((options) => {
    options.testHooks = {
      beforeSave: (staged, original) => {
        assert.notEqual(staged, original);
        if (original[failureFlag]) throw new Error("Synthetic original-record failure");
      }
    };
    return createAiSuggestionPersistenceController(options);
  });
  harness.segment[failureFlag] = true;
  assert.equal(
    await harness.controller.append(harness.segment, { suggestedTarget: "Synthetic" }, "ai-test", "Saved"),
    false
  );
  assert.equal(
    harness.calls.some(([name]) => name === "save"),
    false
  );
  assert.equal(harness.segment[failureFlag], true);
  assert.equal(harness.segment.aiSuggestions.length, 1);
  assert.match(harness.statuses.at(-1)[0], /Synthetic original-record failure/);
});

test("secondary AI suggestion activity failure keeps the durable record and reports dirty", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController, {
    activityError: new Error("activity unavailable")
  });

  const result = await harness.controller.append(
    harness.segment,
    { id: "new", suggestedTarget: "Suggested" },
    "ai-test",
    "AI suggestion created"
  );

  assert.deepEqual(result, { ok: true, activityLogged: false });
  assert.equal(harness.segment.aiSuggestions.length, 2);
  assert.ok(harness.calls.some(([name]) => name === "warn"));
  assert.ok(harness.calls.some(([name]) => name === "markActivityWarningDirty"));
  assert.ok(harness.calls.some(([name]) => name === "markDirty"));
  assert.deepEqual(harness.statuses.at(-1), ["AI suggestion created; activity log failed", "dirty"]);
});

test("activity failure injection retains original metadata after commit without copying hidden state into the record", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const activityFailure = Symbol("synthetic-activity-failure");
  const staleHistory = Symbol("synthetic-hidden-history");
  let hookInput;
  let persisted;
  const harness = createHarness((options) => {
    options.testHooks = {
      beforeActivity: (segment, originalDescriptors) => {
        hookInput = { segment, originalDescriptors };
        if (originalDescriptors?.[activityFailure]?.value) throw new Error("Synthetic activity failure");
      }
    };
    options.persistence.save = (record) => {
      persisted = structuredClone(record);
      return Promise.resolve();
    };
    return createAiSuggestionPersistenceController(options);
  });
  Object.defineProperty(harness.segment, activityFailure, { value: true, configurable: true });
  Object.defineProperty(harness.segment, staleHistory, { value: { oldTarget: "obsolete" }, configurable: true });

  const result = await harness.controller.append(harness.segment, { id: "new" }, "ai-test", "Saved suggestion");

  assert.deepEqual(result, { ok: true, activityLogged: false });
  assert.equal(hookInput.segment, harness.segment);
  assert.equal(hookInput.originalDescriptors[activityFailure].value, true);
  assert.equal(harness.segment.aiSuggestions.length, 2);
  assert.equal(persisted.aiSuggestions.length, 2);
  assert.equal(harness.segment[activityFailure], undefined);
  assert.equal(harness.segment[staleHistory], undefined);
  assert.deepEqual(Object.getOwnPropertySymbols(persisted), []);
  assert.equal(
    harness.calls.some(([name]) => name === "activity"),
    false
  );
  assert.equal(
    harness.calls.some(([name]) => name === "markActivityWarningDirty"),
    true
  );
  assert.deepEqual(harness.statuses.at(-1), ["Saved suggestion; activity log failed", "dirty"]);
});

test("AI suggestion persistence is inert for missing segment or suggestion input", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const harness = createHarness(createAiSuggestionPersistenceController);
  assert.equal(await harness.controller.append(null, {}, "type", "message"), false);
  assert.equal(await harness.controller.append(harness.segment, null, "type", "message"), false);
  assert.equal(harness.calls.length, 0);
});

test("AI suggestions remain detached until commit and canceled writes preserve intervening human edits", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const { createProjectOperationRegistry } = await import(
    pathToFileURL(path.join(root, "src/features/editor/project-operation.js")).href
  );
  let release;
  let persisted;
  const registry = createProjectOperationRegistry(() => ({ id: "p1" }));
  const operation = registry.begin();
  const harness = createHarness((options) => {
    options.persistence.save = (record, writeOptions) => {
      persisted = record;
      return new Promise((resolve, reject) => {
        release = resolve;
        writeOptions.signal.addEventListener("abort", () => reject(new DOMException("Canceled", "AbortError")), {
          once: true
        });
      });
    };
    return createAiSuggestionPersistenceController(options);
  });
  const pending = harness.controller.append(
    harness.segment,
    { id: "new", suggestedTarget: "Suggested" },
    "ai-test",
    "Saved",
    operation
  );
  await new Promise(setImmediate);
  assert.notEqual(persisted, harness.segment);
  assert.equal(harness.segment.aiSuggestions.length, 1);
  harness.segment.target = "Human edit";
  harness.segment.revision++;
  registry.beginNavigation();
  assert.equal(await pending, false);
  assert.equal(harness.segment.target, "Human edit");
  assert.equal(harness.segment.aiSuggestions.length, 1);
  assert.equal(
    harness.calls.some(([name]) => name === "renderSuggestions"),
    false
  );
  release();
  operation.finish();
});

test("a committed suggestion survives cancellation without stale presentation or a later rollback", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  const { createProjectOperationRegistry } = await import(
    pathToFileURL(path.join(root, "src/features/editor/project-operation.js")).href
  );
  let release;
  let persisted;
  const registry = createProjectOperationRegistry(() => ({ id: "p1" }));
  const operation = registry.begin();
  const harness = createHarness((options) => {
    options.persistence.save = (record) => {
      persisted = structuredClone(record);
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    return createAiSuggestionPersistenceController(options);
  });
  const pending = harness.controller.append(harness.segment, { id: "new" }, "ai-test", "Saved", operation);
  await new Promise(setImmediate);
  registry.beginNavigation();
  release();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(persisted.aiSuggestions.length, 2);
  assert.equal(harness.segment.aiSuggestions.length, 1);
  assert.equal(
    harness.calls.some(([name]) => ["renderSuggestions", "activity", "restoreInPlace"].includes(name)),
    false
  );
  operation.finish();
});

test("a committed suggestion preserves a later human edit and never downgrades an independently advanced token", async () => {
  const { createAiSuggestionPersistenceController } = await loadFactory();
  for (const liveVersion of [5, 9]) {
    let release;
    const harness = createHarness((options) => {
      options.persistence.save = (record) =>
        new Promise((resolve) => {
          release = () => {
            record.storageVersion = 6;
            resolve();
          };
        });
      return createAiSuggestionPersistenceController(options);
    });
    harness.segment.storageVersion = 5;
    const pending = harness.controller.append(harness.segment, { id: "new" }, "ai-test", "Saved");
    await new Promise(setImmediate);
    harness.segment.target = "Human edit";
    harness.segment.storageVersion = liveVersion;
    release();
    assert.equal((await pending).ok, true);
    assert.equal(harness.segment.target, "Human edit");
    assert.equal(harness.segment.storageVersion, liveVersion === 5 ? 6 : 9);
    assert.equal(harness.segment.aiSuggestions.length, 2);
    assert.equal(
      harness.calls.some(([name]) => name === "clearPending"),
      false
    );
  }
});
