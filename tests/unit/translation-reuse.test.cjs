const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

function runtime(files) {
  const context = vm.createContext({
    window: Object.assign(new EventTarget(), { CatHan: {} }),
    Intl,
    console,
    crypto,
    structuredClone,
    setInterval,
    clearInterval,
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    CustomEvent,
    Blob,
    TextEncoder
  });
  for (const file of files) {
    vm.runInContext(readFileSync(resolve(__dirname, "../..", file), "utf8"), context, { filename: file });
  }
  return context;
}

test("TM and AI default to exactly empty, untouched targets and preserve deliberate blanks on overwrite", async () => {
  const { isUntouchedTarget } = await import("../../src/features/editor/translation-safety.js");
  const service = runtime(["ai.js"]).window.CatHan.ai.preTranslationService;
  const empty = { id: "s1", source: "Source", target: "", status: "empty" };
  assert.equal(isUntouchedTarget(empty), true);
  assert.equal(service.segmentSkipReason(empty), "");
  for (const patch of [
    { target: " " },
    { target: "\u00a0" },
    { target: "\t" },
    { targetCleared: true },
    { status: "confirmed" },
    { status: "locked" },
    { reviewState: "reviewed" },
    { reviewState: "blocked" },
    { readOnly: true },
    { isLocked: true },
    { editable: false },
    { translatable: false },
    { structure: { translatable: false } },
    { structure: { preserveLayout: true } },
    { confirmed: true },
    { reviewed: true },
    { invalid: true }
  ]) {
    const row = { ...empty, ...patch };
    assert.equal(isUntouchedTarget(row), false);
    assert.ok(service.segmentSkipReason(row));
    assert.ok(service.segmentSkipReason(row, { overwriteExisting: true }));
  }
  for (const patch of [{ target: undefined }, { status: "draft" }, { humanEdited: true }, { target: "Human" }]) {
    assert.equal(isUntouchedTarget({ ...empty, ...patch }), false);
    assert.ok(service.segmentSkipReason({ ...empty, ...patch }));
  }
  const draft = { ...empty, target: "Human", status: "draft" };
  assert.equal(service.segmentSkipReason(draft, { overwriteExisting: true }), "");
  assert.throws(() => service.applyAiPretranslation(draft, { translatedText: " " }), /empty target/);
  assert.equal(draft.target, "Human");
});

test("AI checked scope and visible scope never expand when empty and preserve protected rows", () => {
  const service = runtime(["ai.js"]).window.CatHan.ai.preTranslationService;
  const segments = ["a", "b", "c", "d"].map((id) => ({ id, source: id, target: "", status: "empty" }));
  segments[2].targetCleared = true;
  segments[3].locked = true;
  for (const mode of ["selection", "visible"]) {
    const field = mode === "selection" ? "selectedSegmentIds" : "visibleSegmentIds";
    assert.equal(service.selectSegments(segments, { mode, [field]: [] }).candidates.length, 0);
    const picked = service.selectSegments(segments, { mode, [field]: ["b", "c", "d"] });
    assert.deepEqual(
      Array.from(picked.candidates, (row) => row.id),
      ["b"]
    );
  }
});

test("number, measurement and ISO date changes create review-only proposals with no change to the original", async () => {
  const { reusableTarget } = await import("../../src/features/editor/translation-safety.js");
  const core = runtime(["linguistic-core.js"]).LoopCATLinguistics;
  for (const [stored, source, target, expected, kind] of [
    ["Ship 10 boxes today.", "Ship 12 boxes today.", "Bugün 10 kutu gönderin.", "Bugün 12 kutu gönderin.", "number"],
    ["Weight: 10 kg", "Weight: 12 kg", "Ağırlık: 10 kg", "Ağırlık: 12 kg", "measurement"],
    ["Expires 2026-03-31", "Expires 2026-04-30", "Fin 2026-03-31", "Fin 2026-04-30", "date"],
    ["<b>10 kg</b>", "<b>120 kg</b>", "<b>10 kg</b>", "<b>120 kg</b>", "measurement"]
  ]) {
    const entry = { id: "tm", source: stored, target };
    const result = core.scoreEntries([entry], { source, minimumScore: 0 })[0];
    assert.equal(result.substitution.target, expected);
    assert.equal(result.substitution.changes[0].kind, kind);
    assert.equal(result.substitution.requiresReview, true);
    assert.equal(result.numericMismatch, true);
    assert.equal(entry.target, target);
    assert.equal(result.target, target);
    assert.equal(reusableTarget(result, { automatic: true }), "");
  }
});

test("reviewed repair maps verified DOCX codes first and leaves mismatched descriptors untouched", () => {
  const core = runtime(["linguistic-core.js"]).LoopCATLinguistics;
  const stored = {
    source: '<b id="fmt10">10 kg</b>',
    structure: { inlineTags: [{ id: "fmt10", rPrXml: "bold-style" }] }
  };
  const active = {
    source: '<b id="fmt8">12 kg</b>',
    structure: { inlineTags: [{ id: "fmt8", rPrXml: "bold-style" }] }
  };
  const entry = { source: stored.source, target: stored.source, sourceDescriptor: core.descriptorFor(stored) };
  const result = () => core.scoreEntries([entry], { source: active.source, segment: active, minimumScore: 0 })[0];
  assert.equal(result().substitution.target, active.source);
  assert.equal(result().substitution.changes.length, 1);
  entry.target = '<b id="fmt999">10 kg</b>';
  assert.equal(result().substitution, undefined);
  entry.target = stored.source;
  active.structure.inlineTags[0].rPrXml = "other-style";
  assert.equal(result().substitution, undefined);
});

test("repair fails closed on repeated values, changed wording, identifiers, localized dates and conversions", () => {
  const core = runtime(["linguistic-core.js"]).LoopCATLinguistics;
  for (const [source, active, target] of [
    ["10 or 10", "10 or 12", "10 veya 10"],
    ["10 boxes", "12 boxes", "10 + 10"],
    ["10 boxes", "12 bags", "10 kutu"],
    ["10 kg", "12 kg", "10 lb"],
    ["Buy 10", "Buy 12", "110 adet"],
    ["SKU123", "SKU124", "SKU123"],
    ["04/10/2025", "04/12/2025", "04/10/2025"],
    ["2026-03-31", "2026-02-31", "2026-03-31"],
    ["10", "12", '<ph id="10"/>'],
    ["<b>10</b>", "<i>12</i>", "<b>10</b>"]
  ]) {
    const result = core.reviewedSubstitution({ source, target }, active);
    assert.equal(result.numericMismatch, true);
    assert.equal(result.substitution, undefined, active);
  }
});

test("IndexedDB phrase search and paged concordance isolate linked TMs and stop on cancellation", async (t) => {
  const context = runtime(["storage.js", "linguistic-core.js", "tm.js"]);
  const { tm, storage } = context.window.CatHan;
  const db = await storage.openDatabase();
  t.after(() => db.close());
  const query = {
    sourceLang: "en",
    targetLang: "tr",
    resourceLinks: [
      { type: "tm", resourceId: "main", cachedName: "Main" },
      { type: "tm", resourceId: "off", lookup: false }
    ]
  };
  const base = { sourceLang: "en", targetLang: "tr", languagePair: "en::tr", tmName: "Main", resourceId: "main" };
  const entries = [
    { id: "a", source: "billing address", target: "fatura adresi" },
    { id: "b", source: "billing address", target: "başka adres", resourceId: "off" },
    { id: "c", source: "billing address", target: "farklı adres", resourceId: "same-name" },
    { id: "d", source: "shipping address", target: "teslimat adresi" },
    { id: "e", source: "postal address", target: "posta adresi" },
    { id: "f", source: "home address", target: "ev adresi" },
    { id: "g", source: "A billing address appears here", target: "larger unit" },
    { id: "h", source: "your billing address", target: '<ph id="9"/>' }
  ];
  await tm.importTmEntries(entries.map((entry) => ({ ...base, ...entry })));
  const source =
    "Please make sure that your billing address matches the one on your credit card before you save the form.";
  const fragments = await tm.findTmFragments({ ...query, source });
  assert.equal(fragments.length, 1);
  assert.equal(fragments[0].target, "fatura adresi");
  const position = fragments[0].positions[0];
  assert.equal(source.slice(position.start, position.end), "billing address");
  const options = { ...query, query: "adres", side: "target", limit: 2 };
  const first = await tm.searchTmEntries(options);
  assert.deepEqual(
    Array.from(first.items, (item) => item.target),
    ["fatura adresi", "teslimat adresi"]
  );
  assert.ok(first.next);
  const second = await tm.searchTmEntries({ ...options, cursor: first.next });
  assert.deepEqual(
    Array.from(second.items, (item) => item.target),
    ["posta adresi", "ev adresi"]
  );
  assert.equal(second.next, undefined);
  assert.equal((await tm.searchTmEntries({ ...options, side: "source" })).items.length, 0);
  assert.equal((await tm.searchTmEntries({ ...options, resourceId: "off" })).items.length, 0);
  const signal = AbortSignal.abort();
  assert.equal((await tm.searchTmEntries({ ...options, signal })).items.length, 0);
  assert.equal((await tm.findTmFragments({ ...query, source, signal })).length, 0);
});

test("concordance windows preserve key order across sparse resources, cancellation, cached queries and edits", async (t) => {
  const context = runtime(["storage.js", "linguistic-core.js", "tm.js"]);
  const { tm, storage } = context.window.CatHan;
  const db = await storage.openDatabase();
  t.after(() => db.close());
  const options = {
    sourceLang: "en",
    targetLang: "tr",
    query: "target",
    side: "target",
    limit: 65,
    resourceLinks: [{ type: "tm", resourceId: "main" }]
  };
  const ids = [];
  const seed = db.transaction("tmEntries", "readwrite");
  const store = seed.objectStore("tmEntries");
  for (let i = 0; i < 1800; i++) {
    const id = "k" + String(i).padStart(4, "0");
    const resourceId = i < 175 || i > 1450 ? "main" : "other";
    if (resourceId === "main") ids.push(id);
    store.add({
      id,
      resourceId,
      tmName: "Same name",
      sourceLang: "en",
      targetLang: "tr",
      languagePair: "en::tr",
      source: "Original " + id,
      target: "Target " + id
    });
  }
  await new Promise((resolve, reject) => {
    seed.oncomplete = resolve;
    seed.onabort = () => reject(seed.error);
  });
  async function allPages() {
    const found = [];
    let cursor;
    do {
      const page = await tm.searchTmEntries({ ...options, cursor });
      assert.ok(page.items.length > 0 && page.items.length <= options.limit);
      found.push(...page.items.map((row) => row.id));
      cursor = page.next;
      assert.ok(found.length <= ids.length);
    } while (cursor);
    return found;
  }
  assert.deepEqual(await allPages(), ids);
  const controller = new AbortController();
  const visited = [];
  await storage.visitTmRows({ resourceId: "main", signal: controller.signal }, (row) => {
    visited.push(row.id);
    if (visited.length === 195) controller.abort();
  });
  assert.deepEqual(visited, ids.slice(0, 195));
  const rare = { ...options, query: "k1799" };
  assert.equal((await tm.searchTmEntries(rare)).items[0].id, "k1799");
  const visit = storage.visitTmRows;
  storage.visitTmRows = () => assert.fail("Completed scope should be queried from compact projections");
  assert.deepEqual(await allPages(), ids);
  assert.equal((await tm.searchTmEntries({ ...rare, side: "source", query: "Original k1799" })).items.length, 1);
  let visits = 0;
  storage.visitTmRows = (...args) => {
    visits++;
    return visit(...args);
  };
  for (const event of [
    new CustomEvent("loopcat-resources-changed"),
    new CustomEvent("loopcat-committed", { detail: { checkpointNow: true } }),
    new CustomEvent("pagehide")
  ]) {
    const previous = visits;
    context.window.dispatchEvent(event);
    assert.equal((await tm.searchTmEntries(rare)).items[0].id, "k1799");
    assert.equal(visits, previous + 1);
  }
  const beforeSwitch = visits;
  assert.equal(
    (await tm.searchTmEntries({ ...rare, resourceLinks: [{ type: "tm", resourceId: "other" }] })).items.length,
    0
  );
  assert.equal((await tm.searchTmEntries(rare)).items[0].id, "k1799");
  assert.equal(visits, beforeSwitch + 2);
  const before = await storage.get("tmEntries", "k1799");
  await storage.put("tmEntries", { ...before, target: "Edited" });
  assert.equal((await tm.searchTmEntries(rare)).items.length, 0);
  assert.equal((await tm.searchTmEntries({ ...options, query: "Edited" })).items[0].id, "k1799");
  assert.equal((await tm.searchTmEntries({ ...options, query: "k1200" })).items.length, 0);
});
