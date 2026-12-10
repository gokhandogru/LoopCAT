const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function memoryEntry(index, patch = {}) {
  return {
    id: String(index).padStart(5, "0"),
    source: "Save",
    target: "Kaydet",
    sourceLang: "en",
    targetLang: "tr",
    languagePair: "en::tr",
    tmName: "Main",
    resourceId: "tm",
    documentKey: `file#${index}`,
    ...patch
  };
}

function repository(entries) {
  let tokenRows = [];
  const reads = [];
  const scope = vm.createContext({ window: { CatHan: {} }, Intl, console, performance });
  vm.runInContext(read("linguistic-core.js"), scope);
  const linguistics = scope.LoopCATLinguistics;
  // The fake index faithfully stores every lexical and canonical posting.
  // Repository retrieval and scoring are the actual production implementations.
  for (const entry of entries) {
    const projection = linguistics.projectionFor(entry);
    const tokens = [
      ...(projection.known ? [`@${projection.canonical}`] : []),
      ...linguistics.retrievalTokens(entry.source)
    ].slice(0, 96);
    tokenRows.push(...tokens.map((token) => ({ ...entry, token, tmEntryId: entry.id })));
  }
  const storage = {
    get: () => Promise.resolve({ dirty: false, matchingVersion: linguistics.MATCHING_VERSION, retrievalVersion: 1 }),
    countByIndex: () => Promise.resolve(entries.length),
    getAllByIndex: (store, _index, key) => {
      reads.push([store, key]);
      return Promise.resolve(store === "tmEntries" ? entries : tokenRows.filter((row) => row.token === key[1]));
    },
    getMany: (_store, ids) => Promise.resolve(ids.map((id) => entries.find((entry) => entry.id === id)))
  };
  storage.getAllByIndexMany = (store, index, keys) =>
    Promise.all(keys.map((key) => storage.getAllByIndex(store, index, key)));
  scope.window.CatHan.storage = storage;
  vm.runInContext(read("tm.js"), scope);
  return {
    tm: scope.window.CatHan.tm,
    linguistics,
    reads,
    scope,
    clearIndex: () => {
      tokenRows = [];
    }
  };
}

const request = { source: "Save", sourceLang: "en", targetLang: "tr", limit: 6 };

test("single and batched TM retrieval preserve ambiguity beyond 600 exact units", async () => {
  const entries = Array.from({ length: 601 }, (_, i) => memoryEntry(i, { target: i === 600 ? "Sakla" : "Kaydet" }));
  const { tm } = repository(entries);
  const single = await tm.getTmMatchCandidates(request);
  const [batch] = await tm.getTmMatchCandidateBatches([request]);
  for (const candidates of [single, batch]) {
    assert.equal(candidates.length, 601);
    const matches = tm.scoreTmEntries(candidates, request);
    assert.equal(matches.length, 2);
    assert.ok(matches.every((match) => match.score === 99 && match.searchComplete));
  }
});

test("all exact context and resource-priority contenders survive the fuzzy cap", async () => {
  const entries = Array.from({ length: 602 }, (_, i) => memoryEntry(i));
  Object.assign(entries[600], { documentKey: "active", previousBoundary: true, nextBoundary: true });
  Object.assign(entries[601], { resourceId: "preferred", tmName: "Preferred" });
  const { tm } = repository(entries);
  const contextRequest = { ...request, context: { documentKey: "active", previousBoundary: true, nextBoundary: true } };
  const priorityRequest = {
    ...request,
    resourceLinks: [
      { type: "tm", resourceId: "tm", priority: 2 },
      { type: "tm", resourceId: "preferred", priority: 1 }
    ]
  };
  const [context, priority] = await tm.findTmMatchesBatch([contextRequest, priorityRequest]);
  assert.equal(context[0].id, entries[600].id);
  assert.equal(context[0].matchKind, "context-exact");
  assert.equal(priority[0].id, entries[601].id);
  assert.equal(priority[0].resourceId, "preferred");
});

test("canonical projection retrieval includes encoded exact sources and their raw-source alternatives", async () => {
  const entries = Array.from({ length: 601 }, (_, i) => memoryEntry(i));
  entries.push(memoryEntry(601, { source: "S&#97;ve", target: "Sakla", sourceDescriptor: { encoded: true } }));
  entries.push(memoryEntry(602, { source: "S&#97;ve", target: "Depola", sourceDescriptor: { literal: true } }));
  const { tm } = repository(entries);
  const candidates = await tm.getTmMatchCandidates(request);
  assert.ok(candidates.some((entry) => entry.id === "00601"));
  assert.ok(candidates.some((entry) => entry.id === "00602"));
  const matches = tm.scoreTmEntries(candidates, request);
  assert.equal(matches.find((match) => match.id === "00601").score, 99);
});

test("bounded fuzzy candidates report incomplete search while complete exact winners remain certified", async () => {
  const entries = Array.from({ length: 700 }, (_, i) => memoryEntry(i, { source: `Save item ${i}` }));
  const { tm } = repository(entries);
  const candidates = await tm.getTmMatchCandidates({ ...request, source: "Save item" });
  assert.equal(candidates.length, 600);
  const fuzzy = tm.scoreTmEntries(candidates, { ...request, source: "Save item" });
  assert.ok(fuzzy.length);
  assert.ok(fuzzy.every((match) => match.searchComplete === false));
  const exact = await tm.findTmMatches({ ...request, source: "Save item 699" });
  assert.equal(exact[0].id, "00699");
  assert.equal(exact[0].score, 100);
  assert.equal(exact[0].searchComplete, true);
  assert.equal(exact[0].retrievalComplete, false);
});

test("bounded fallback retains all exact units and does not certify discarded fuzzy work", async () => {
  const entries = Array.from({ length: 601 }, (_, i) => memoryEntry(i, { target: i === 600 ? "Sakla" : "Kaydet" }));
  const fixture = repository(entries);
  fixture.clearIndex();
  const candidates = await fixture.tm.getTmMatchCandidates(request);
  assert.equal(candidates.length, 601);
  assert.ok(fixture.tm.scoreTmEntries(candidates, request).every((match) => match.score === 99));
});

test("worker single and deduplicated batch transports retain candidate completeness", async () => {
  const { tm, scope } = repository(Array.from({ length: 700 }, (_, i) => memoryEntry(i, { source: `Save item ${i}` })));
  const options = { ...request, source: "Save item" };
  const candidates = await tm.getTmMatchCandidates(options);
  let workerListener;
  let active;
  const workerScope = vm.createContext({
    console,
    Intl,
    performance,
    importScripts() {},
    self: {
      addEventListener(_type, listener) {
        workerListener = listener;
      },
      postMessage(data) {
        queueMicrotask(() => active.listeners.message({ data: structuredClone(data) }));
      }
    }
  });
  vm.runInContext(read("linguistic-core.js"), workerScope);
  vm.runInContext(read("cat-worker.js"), workerScope);
  class Worker {
    constructor() {
      this.listeners = {};
      active = this;
    }
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    }
    postMessage(data) {
      workerListener({ data: structuredClone(data) });
    }
    terminate() {}
  }
  Object.assign(scope, { Worker, DOMException, setTimeout, clearTimeout });
  scope.window.location = { protocol: "https:" };
  vm.runInContext(read("worker-client.js"), scope);
  const client = scope.window.CatHan.workerClient;
  const fallback = () => assert.fail("The production worker path must be used");
  const single = await client.findTmMatches({ entries: candidates, options, fallback });
  const batches = await client.findTmMatchesBatch({
    entries: [candidates, candidates],
    options: [options, options],
    fallback
  });
  for (const matches of [single, ...batches]) assert.ok(matches.every((match) => match.searchComplete === false));
});

test("importing into a legacy clean index rebuilds canonical postings for existing units", async (t) => {
  const scope = vm.createContext({
    window: {},
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    crypto,
    structuredClone,
    setInterval,
    clearInterval,
    console,
    CustomEvent,
    Blob,
    TextEncoder
  });
  vm.runInContext(read("storage.js"), scope);
  const storage = scope.window.CatHan.storage;
  const db = await storage.openDatabase();
  t.after(() => db.close());
  vm.runInContext(read("linguistic-core.js"), scope);
  vm.runInContext(read("tm.js"), scope);
  const existing = memoryEntry(1, { source: "S&#97;ve", sourceDescriptor: { encoded: true } });
  await storage.put("tmEntries", existing);
  await storage.put("appMeta", {
    key: "tm-token-index:en::tr",
    dirty: false,
    matchingVersion: scope.LoopCATLinguistics.MATCHING_VERSION
  });
  await scope.window.CatHan.tm.importTmEntries([memoryEntry(2, { source: "Another source" })]);
  const postings = await storage.getAllByIndex("tmTokenIndex", "tmEntryId", existing.id);
  assert.ok(
    postings.some((posting) => posting.token === `@${scope.LoopCATLinguistics.projectionFor(existing).canonical}`)
  );
  assert.equal((await storage.get("appMeta", "tm-token-index:en::tr")).retrievalVersion, 1);
  const matches = await scope.window.CatHan.tm.findTmMatches(request);
  assert.equal(matches[0].id, existing.id);
  assert.equal(matches[0].score, 100);
  assert.equal(matches[0].searchComplete, true);
});

test("small memories retain exhaustive fuzzy search even when token retrieval would omit records", async () => {
  const { tm } = repository([memoryEntry(1, { source: "Save item" }), memoryEntry(2, { source: "Apply change" })]);
  const options = { ...request, source: "Save new item" };
  const candidates = await tm.getTmMatchCandidates(options);
  assert.equal(candidates.length, 2);
  const matches = tm.scoreTmEntries(candidates, options);
  assert.ok(matches.some((match) => match.score > 0 && match.score < 100));
  assert.ok(matches.every((match) => match.searchComplete === true && match.retrievalComplete === true));
});

test("mixed resource IDs and legacy name-only links preserve every allowed ambiguity contender", async () => {
  const entries = Array.from({ length: 601 }, (_, i) => memoryEntry(i));
  Object.assign(entries[600], { target: "Sakla", resourceId: "", tmName: "Legacy" });
  const { tm } = repository(entries);
  const options = {
    ...request,
    resourceLinks: [
      { type: "tm", resourceId: "tm" },
      { type: "tm", name: "Legacy" }
    ]
  };
  const matches = await tm.findTmMatches(options);
  assert.equal(matches.length, 2);
  assert.ok(matches.every((match) => match.score === 99 && match.searchComplete === true));
});
