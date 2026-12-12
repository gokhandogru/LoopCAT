const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const rootPath = path.resolve(__dirname, "../..");

function loadFactory() {
  return import(pathToFileURL(path.join(rootPath, "src/features/editor/tm-matches-controller.js")).href);
}

function createNode(tagName, calls) {
  const classes = new Set();
  return {
    tagName,
    type: "",
    className: "",
    textContent: "",
    children: [],
    listeners: new Map(),
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    classes,
    classList: {
      add(name) {
        calls.push(["classAdd", tagName, name]);
        classes.add(name);
      },
      toggle(name, force) {
        calls.push(["classToggle", tagName, name, force]);
        if (force) classes.add(name);
        else classes.delete(name);
      }
    },
    addEventListener(type, listener) {
      calls.push(["listen", tagName, type]);
      this.listeners.set(type, listener);
    },
    append(...children) {
      calls.push(["append", tagName, ...children.map((child) => child.tagName)]);
      this.children.push(...children);
    },
    replaceChildren(...children) {
      calls.push(["replaceChildren", tagName, ...children.map((child) => child.tagName)]);
      this.children = children;
    }
  };
}

function createHarness(createTmMatchesController, overrides = {}) {
  const calls = [];
  let project = Object.hasOwn(overrides, "project")
    ? overrides.project
    : { id: "p1", sourceLang: "en", targetLang: "tr" };
  let segment = Object.hasOwn(overrides, "segment") ? overrides.segment : { id: "s1", source: "  Source text  " };
  const root = createNode("root", calls);
  const created = [];
  const insertionResult = overrides.insertionResult || { inserted: true };
  const controller = createTmMatchesController({
    root,
    session: {
      getProject() {
        calls.push(["getProject", project?.id]);
        return project;
      },
      getActiveSegment() {
        calls.push(["getActiveSegment", segment?.id]);
        return segment;
      }
    },
    tm: {
      findFragments: overrides.findFragments,
      getNames() {
        calls.push(["getNames"]);
        if (overrides.namesError) throw overrides.namesError;
        return overrides.names || ["Primary", "Reference"];
      },
      findMatches(options) {
        calls.push(["findMatches", structuredClone(options)]);
        if (overrides.lookupError) throw overrides.lookupError;
        return overrides.lookupPromise || Promise.resolve(overrides.matches || []);
      }
    },
    localization: {
      source(value) {
        calls.push(["source", value]);
        if (overrides.sourceError) throw overrides.sourceError;
        return `S:${value}`;
      },
      label(key) {
        calls.push(["label", key]);
        if (overrides.labelError) throw overrides.labelError;
        return `L:${key}`;
      },
      labelHtml(key, values) {
        calls.push(["labelHtml", key, structuredClone(values)]);
        if (overrides.labelHtmlError) throw overrides.labelHtmlError;
        return `H:${key}:${JSON.stringify(values)}`;
      }
    },
    text: {
      escapeHtml(value) {
        calls.push(["escapeHtml", value]);
        if (overrides.escapeError) throw overrides.escapeError;
        return `E[${String(value)}]`;
      }
    },
    safeHtml: {
      replace(element, html) {
        calls.push(["replaceSafeHtml", element.tagName, html]);
        if (overrides.safeHtmlError) throw overrides.safeHtmlError;
        element.safeHtml = html;
      }
    },
    target: {
      insert(value, provenance) {
        calls.push(["insert", value, structuredClone(provenance)]);
        if (overrides.insertError) throw overrides.insertError;
        return insertionResult;
      }
    },
    dom: {
      createElement(tagName) {
        calls.push(["createElement", tagName]);
        if (overrides.domError) throw overrides.domError;
        const node = createNode(tagName, calls);
        created.push(node);
        return node;
      },
      createFragment() {
        calls.push(["createFragment"]);
        if (overrides.fragmentError) throw overrides.fragmentError;
        const node = createNode("fragment", calls);
        created.push(node);
        return node;
      }
    }
  });

  function cards() {
    return root.children[0]?.children || [];
  }

  return {
    calls,
    cards,
    controller,
    created,
    insertionResult,
    root,
    setProject(value) {
      project = value;
    },
    setSegment(value) {
      segment = value;
    }
  };
}

test("TmMatchesController preserves active-segment and project guards with the localized muted state", async () => {
  const { createTmMatchesController } = await loadFactory();
  const missingSegment = createHarness(createTmMatchesController, { segment: null });
  assert.equal(await missingSegment.controller.refresh(), undefined);
  assert.equal(missingSegment.root.textContent, "S:No active segment.");
  assert.equal(missingSegment.root.classes.has("muted"), true);
  assert.deepEqual(
    missingSegment.calls.filter(([name]) => ["getActiveSegment", "getProject", "findMatches"].includes(name)),
    [["getActiveSegment", undefined]]
  );

  const missingProject = createHarness(createTmMatchesController, { project: null });
  assert.equal(await missingProject.controller.refresh(), undefined);
  assert.equal(missingProject.root.textContent, "S:No active segment.");
  assert.equal(missingProject.root.classes.has("muted"), true);
  assert.equal(
    missingProject.calls.some(([name]) => name === "findMatches"),
    false
  );
  assert.equal(
    missingProject.calls.some(([name]) => name === "replaceChildren"),
    false
  );
});

test("TmMatchesController preserves exact lookup inputs, context reads, and the empty-match presentation", async () => {
  const { createTmMatchesController } = await loadFactory();
  const harness = createHarness(createTmMatchesController);
  assert.equal(await harness.controller.refresh(), undefined);
  assert.deepEqual(
    harness.calls.find(([name]) => name === "findMatches"),
    [
      "findMatches",
      {
        source: "  Source text  ",
        sourceLang: "en",
        targetLang: "tr",
        tmNames: ["Primary", "Reference"]
      }
    ]
  );
  assert.equal(harness.calls.filter(([name]) => name === "getProject").length, 5);
  assert.equal(harness.calls.filter(([name]) => name === "getActiveSegment").length, 2);
  assert.equal(harness.root.textContent, "S:No TM matches.");
  assert.equal(harness.root.classes.has("muted"), true);
  assert.equal(
    harness.calls.some(([name]) => name === "createFragment"),
    false
  );
});

test("TmMatchesController preserves stale project and segment result suppression", async () => {
  const { createTmMatchesController } = await loadFactory();
  let resolveProjectLookup;
  const staleProject = createHarness(createTmMatchesController, {
    lookupPromise: new Promise((resolve) => {
      resolveProjectLookup = resolve;
    })
  });
  const projectRefresh = staleProject.controller.refresh();
  staleProject.setProject({ id: "p2", sourceLang: "en", targetLang: "tr" });
  resolveProjectLookup([{ id: "m1", source: "Source", target: "Target" }]);
  assert.equal(await projectRefresh, undefined);
  assert.equal(
    staleProject.calls.some(([name]) => name === "classToggle"),
    false
  );
  assert.equal(
    staleProject.calls.some(([name]) => name === "createFragment"),
    false
  );

  let resolveSegmentLookup;
  const staleSegment = createHarness(createTmMatchesController, {
    lookupPromise: new Promise((resolve) => {
      resolveSegmentLookup = resolve;
    })
  });
  const segmentRefresh = staleSegment.controller.refresh();
  staleSegment.setSegment({ id: "s2", source: "New source" });
  resolveSegmentLookup([{ id: "m1", source: "Source", target: "Target" }]);
  assert.equal(await segmentRefresh, undefined);
  assert.equal(
    staleSegment.calls.some(([name]) => name === "classToggle"),
    false
  );
  assert.equal(
    staleSegment.calls.some(([name]) => name === "replaceChildren"),
    false
  );
});

test("TmMatchesController preserves lookup rejection timing before presentation effects", async () => {
  const { createTmMatchesController } = await loadFactory();
  const lookupError = new Error("TM unavailable");
  const harness = createHarness(createTmMatchesController, { lookupError });
  await assert.rejects(harness.controller.refresh(), lookupError);
  assert.equal(
    harness.calls.some(([name]) => name === "classToggle"),
    false
  );
  assert.equal(
    harness.calls.some(([name]) => name === "createFragment"),
    false
  );
});

test("TmMatchesController preserves ordered safe match cards, fallbacks, and one fragment replacement", async () => {
  const { createTmMatchesController } = await loadFactory();
  const harness = createHarness(createTmMatchesController, {
    matches: [
      {
        id: "m1",
        score: 97,
        tmName: "Main <TM>",
        source: "Source <one>",
        target: "Target & one",
        projectName: "Project > one"
      },
      { score: 82, source: "Second", target: "İkinci" }
    ]
  });
  assert.equal(await harness.controller.refresh(), undefined);
  assert.equal(harness.root.classes.has("muted"), false);
  assert.equal(harness.cards().length, 2);
  assert.match(harness.cards()[0].safeHtml, /class="match-score">97%/);
  assert.match(harness.cards()[0].safeHtml, /E\[Main <TM>\]/);
  assert.match(harness.cards()[0].safeHtml, /E\[Source \]/);
  assert.match(harness.cards()[0].safeHtml, /match-diff-removed/);
  assert.match(harness.cards()[0].safeHtml, /E\[<one>\]/);
  assert.match(harness.cards()[0].safeHtml, /match-diff-added/);
  assert.match(harness.cards()[0].safeHtml, /E\[Target & one\]/);
  assert.doesNotMatch(harness.cards()[0].safeHtml, /Project > one/);
  assert.match(harness.cards()[1].safeHtml, /82%/);
  assert.deepEqual(
    harness.cards().map((card) => card.children.length),
    [0, 0]
  );
  assert.deepEqual(
    harness.cards().map((card) => card.tabIndex),
    [0, 0]
  );
  assert.equal(harness.calls.filter(([name]) => name === "replaceChildren").length, 1);
  assert.deepEqual(harness.controller.getResults(), [
    {
      id: "m1",
      score: 97,
      tmName: "Main <TM>",
      source: "Source <one>",
      target: "Target & one",
      projectName: "Project > one"
    },
    { score: 82, source: "Second", target: "İkinci" }
  ]);
});

test("TmMatchesController preserves synchronous target insertion provenance, ID fallback, and failures", async () => {
  const { createTmMatchesController } = await loadFactory();
  const matches = [
    { id: "m1", score: 100, source: "One", target: "Bir" },
    { score: 90, source: "Two", target: "İki" }
  ];
  const harness = createHarness(createTmMatchesController, { matches });
  await harness.controller.refresh();
  assert.equal(harness.cards()[0].listeners.get("dblclick")(), harness.insertionResult);
  assert.equal(harness.cards()[1].listeners.get("dblclick")(), harness.insertionResult);
  assert.deepEqual(
    harness.calls.filter(([name]) => name === "insert"),
    [
      ["insert", "Bir", { channel: "match", resourceId: "m1" }],
      ["insert", "İki", { channel: "match", resourceId: "" }]
    ]
  );

  const insertError = new Error("insert failed");
  const failing = createHarness(createTmMatchesController, { matches: [matches[0]], insertError });
  await failing.controller.refresh();
  assert.throws(() => failing.cards()[0].listeners.get("dblclick")(), insertError);
});

test("TmMatchesController validates boundaries, propagates rendering failures, and exposes an immutable API", async () => {
  const { createTmMatchesController } = await loadFactory();
  assert.throws(() => createTmMatchesController({}), /requires a results root and session boundaries/);
  const base = {
    root: createNode("root", []),
    session: { getProject: () => null, getActiveSegment: () => null },
    tm: { getNames: () => [], findMatches: () => Promise.resolve([]) },
    localization: { source: (value) => value, label: (value) => value, labelHtml: (value) => value },
    text: { escapeHtml: (value) => String(value) },
    safeHtml: { replace: () => undefined },
    target: { insert: () => undefined },
    dom: { createElement: () => createNode("node", []), createFragment: () => createNode("fragment", []) }
  };
  assert.throws(() => createTmMatchesController({ ...base, tm: null }), /requires TM selection and lookup boundaries/);
  assert.throws(
    () => createTmMatchesController({ ...base, localization: null }),
    /requires presentation and target-insertion boundaries/
  );
  assert.throws(() => createTmMatchesController({ ...base, dom: null }), /requires browser DOM boundaries/);
  assert.equal(Object.isFrozen(createHarness(createTmMatchesController).controller), true);

  const safeHtmlError = new Error("safe HTML failed");
  const failing = createHarness(createTmMatchesController, {
    matches: [{ score: 100, source: "One", target: "Bir" }],
    safeHtmlError
  });
  await assert.rejects(failing.controller.refresh(), safeHtmlError);
  assert.equal(
    failing.calls.some(([name]) => name === "replaceChildren"),
    false
  );
});

test("TmMatchesController keyboard insertion uses the displayed adaptation and blocks unsafe or stale matches", async () => {
  const { createTmMatchesController } = await loadFactory();
  const harness = createHarness(createTmMatchesController, {
    matches: [
      { id: "m1", source: "One", target: "Old", adaptedTarget: "New", score: 90 },
      { id: "m2", source: "Unsafe", target: "Blocked", safeToApply: false, score: 99 }
    ]
  });
  await harness.controller.refresh();
  assert.match(harness.cards()[0].safeHtml, /E\[New\]/);
  assert.doesNotMatch(harness.cards()[0].safeHtml, /E\[Old\]/);
  let prevented = 0;
  const keydown = harness.cards()[0].listeners.get("keydown");
  keydown({
    key: "Enter",
    preventDefault() {
      prevented++;
    }
  });
  keydown({
    key: "Enter",
    repeat: true,
    preventDefault() {
      prevented++;
    }
  });
  assert.equal(prevented, 1);
  assert.deepEqual(
    harness.calls.filter(([name]) => name === "insert"),
    [["insert", "New", { channel: "match", resourceId: "m1", adapted: true }]]
  );
  harness.cards()[1].listeners.get("dblclick")();
  assert.equal(harness.cards()[1].attributes["aria-disabled"], "true");
  harness.setSegment({ id: "another" });
  harness.cards()[0].listeners.get("dblclick")();
  assert.equal(harness.calls.filter(([name]) => name === "insert").length, 1);
});

test("TmMatchesController labels incomplete results and keeps manual review available", async () => {
  const { createTmMatchesController } = await loadFactory();
  const harness = createHarness(createTmMatchesController, {
    matches: [
      { id: "partial", score: 100, source: "Source text", target: "Target", searchComplete: false, safeToApply: true }
    ]
  });
  await harness.controller.refresh();
  const card = harness.cards()[0];
  assert.equal(card.attributes["data-exact-match"], "false");
  assert.match(card.safeHtml, /TM search is incomplete. Review suggestions before applying them/);
  assert.equal(card.attributes["aria-disabled"], "false");
  card.listeners.get("dblclick")();
  assert.ok(harness.calls.some(([name, value]) => name === "insert" && value === "Target"));
});

test("TM repair preview and whole-unit phrases require explicit current-segment actions", async () => {
  const { createTmMatchesController } = await loadFactory();
  const segment = { id: "s", source: "Ship 12 boxes to the billing address." };
  const harness = createHarness(createTmMatchesController, {
    segment,
    matches: [
      {
        id: "repair",
        source: "Ship 10 boxes to the billing address.",
        target: "10 kutu",
        score: 91,
        numericMismatch: true,
        substitution: { safe: true, requiresReview: true, changes: [{ from: "10", to: "12" }], target: "12 kutu" }
      }
    ],
    findFragments: () => [{ id: "phrase", source: "billing address", target: "fatura adresi", tmName: "Main" }]
  });
  await harness.controller.refresh();
  const [repair, phrase] = harness.cards().filter((node) => node.tagName === "button");
  assert.match(repair.textContent, /10 → 12.*12 kutu/u);
  assert.match(phrase.textContent, /billing address.*fatura adresi.*Main/);
  assert.equal(
    harness.calls.some(([name]) => name === "insert"),
    false
  );
  repair.listeners.get("click")();
  phrase.listeners.get("click")();
  segment.source = "Changed but same segment.";
  repair.listeners.get("click")();
  phrase.listeners.get("click")();
  assert.deepEqual(
    harness.calls.filter(([name]) => name === "insert"),
    [
      ["insert", "12 kutu", { channel: "match", resourceId: "repair", repaired: true }],
      ["insert", "fatura adresi", { channel: "match", resourceId: "phrase", atCaret: true }]
    ]
  );
});
