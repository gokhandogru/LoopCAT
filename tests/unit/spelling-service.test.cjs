const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const { IDBFactory } = require("fake-indexeddb");

async function fixture(t, { factory = new IDBFactory(), count = 2 } = {}) {
  const { createEngine } = await import("../../src/features/spelling/engine.js");
  const { createPackRepository } = await import("../../src/features/spelling/repository.js");
  const { createSpellingService } = await import("../../src/features/spelling/service.js");
  const { makeSignedSpellingPack, spellingPublicKey } = await import("../../scripts/spelling-publish.mjs");
  const key = () => generateKeyPairSync("ed25519").privateKey;
  const root = key(),
    signer = key();
  const pack = (locale, word) =>
    makeSignedSpellingPack(
      {
        id: locale.toLowerCase(),
        version: "1.0.0",
        locales: [locale],
        title: locale,
        source: "https://example.org/dictionary",
        license: "test"
      },
      {
        aff: Buffer.from("SET UTF-8\nTRY abcdefghijklmnopqrstuvwxyz\n"),
        dic: Buffer.from("3\nhello\nworld\n" + word + "\n"),
        notices: Buffer.from("Fixture")
      },
      root,
      signer
    );
  const us = await pack("en-US", "color"),
    gb = await pack("en-GB", "colour");
  const seed = {
    sequence: 1,
    releases: [us.release, gb.release],
    checkpoint: { sequence: 1, digest: "seed", bindings: {}, revoked: [], revokedKeys: [] }
  };
  const segments = Array.from({ length: count }, (_, i) => ({
    id: "s" + i,
    documentName: i < count / 2 ? "a.txt" : "b.txt",
    target: "hello world"
  }));
  const project = { id: "a", targetLang: "en" },
    other = { id: "b", targetLang: "en" };
  let current = project;
  const options = {
    session: { getProject: () => current, getSegments: () => segments },
    saveProject: (p) => {
      Object.assign(current, p);
    },
    trustedRoot: spellingPublicKey(root),
    targetTags: ({ target }) => (target.includes("{name}") ? [{ text: "{name}" }] : []),
    createClient: () => {
      let engine;
      return {
        load: async ({ aff, dic }) => {
          engine = await createEngine(aff, dic);
        },
        check: (words) => Promise.resolve(words.map(engine.check)),
        suggest: (word) => Promise.resolve(engine.suggest(word)),
        stop: () => engine?.dispose()
      };
    },
    notify: () => {}
  };
  async function launch() {
    const repository = await createPackRepository({ factory, seed });
    const service = createSpellingService({ ...options, repository, notify: () => options.notify() });
    t.after(() => service.destroy());
    await service.ready;
    return service;
  }
  const service = await launch();
  return {
    service,
    segments,
    us,
    gb,
    other,
    project,
    launch,
    options,
    switchTo: (p) => {
      current = p;
      return service.sync();
    }
  };
}

test("Project variants survive restart, removal and failed replacement without changing the target code", async (t) => {
  const { service, us, gb, segments, project, other, launch, switchTo } = await fixture(t);
  segments[0].target = "colour color";
  assert.equal(service.view().status, "choose");
  await service.choose(gb.release);
  assert.equal(service.view().status, "missing");
  assert.equal((await service.scan()).status, "unchecked");
  await service.install(us.bytes);
  assert.equal(service.view().status, "missing");
  await service.install(gb.bytes);
  assert.deepEqual(
    (await service.scan()).findings.map((i) => i.word),
    ["color"]
  );
  const bad = Buffer.from(gb.bytes);
  bad[bad.length - 1] ^= 1;
  await assert.rejects(service.install(bad));
  assert.equal(service.view().current, "en-GB");
  await switchTo(other);
  assert.equal(service.view().status, "choose");
  await service.choose(us.release);
  assert.deepEqual(
    (await service.scan()).findings.map((i) => i.word),
    ["colour"]
  );
  await switchTo(project);
  assert.equal(service.view().current, "en-GB");
  await service.remove(gb.release.id);
  assert.equal(service.view().status, "missing");
  assert.equal(project.spelling.packId, gb.release.id);
  assert.equal(project.targetLang, "en");
  const restarted = await launch();
  assert.equal(restarted.view().status, "missing");
  await restarted.install(gb.bytes);
  assert.equal(restarted.view().current, "en-GB");
  assert.deepEqual(Buffer.from(await restarted.download(gb.release)), gb.bytes);
  const reopened = await launch();
  assert.equal(reopened.view().current, "en-GB");
});

test("Editor and QA share occurrence, project and language exceptions on real WebAssembly Hunspell", async (t) => {
  const { service, us, segments, project, other, switchTo, launch } = await fixture(t);
  await service.choose(us.release);
  await service.install(us.bytes);
  const text = "😄 worldd {name} worldd";
  segments[0].target = text;
  const check = () => service.check({ text, index: 0 });
  assert.deepEqual(
    (await check()).map((i) => i.start),
    [3, 17]
  );
  assert.ok((await service.suggest({ word: "worldd" })).includes("world"));
  service.ignoreOnce({ text, index: 0, start: 3 });
  assert.deepEqual(
    (await service.scan()).findings.map((i) => i.start),
    [17]
  );
  service.change(0);
  assert.equal((await check()).length, 2);
  await service.word("project", "worldd");
  assert.deepEqual(await check(), []);
  assert.equal((await service.scan()).findings.length, 0);
  await switchTo(other);
  await service.choose(us.release);
  assert.equal((await check()).length, 2);
  await service.word("personal", "worldd");
  assert.deepEqual(other.spelling.words, []);
  assert.deepEqual(await check(), []);
  await switchTo(project);
  await service.word("project", "worldd", true);
  assert.deepEqual(await check(), []);
  const reopened = await launch();
  assert.deepEqual(reopened.view().personal, ["worldd"]);
  await reopened.word("personal", "worldd", true);
  assert.equal((await reopened.scan()).findings.length, 2);
  await switchTo({ id: "tr", targetLang: "tr-TR" });
  assert.deepEqual(service.view().personal, []);
});

test("Denied spelling storage uses a verified temporary pack and forgets it on restart", async (t) => {
  const { service, us, launch } = await fixture(t, {
    factory: {
      open() {
        throw new DOMException("Test", "SecurityError");
      }
    }
  });
  await service.choose(us.release);
  assert.equal((await service.install(us.bytes)).persistent, false);
  assert.equal(service.view().selection.active.temporary, true);
  assert.equal((await service.scan()).status, "complete");
  assert.equal(await service.word("personal", "LoopCAT"), false);
  const reopened = await launch();
  assert.equal(reopened.view().status, "missing");
  assert.deepEqual(reopened.view().personal, []);
});

test("Quota errors keep session-only words and packs usable without overwriting persisted data", async (t) => {
  const { IDBObjectStore } = require("fake-indexeddb");
  const { service, us, launch } = await fixture(t);
  await service.choose(us.release);
  const write = t.mock.method(IDBObjectStore.prototype, "put", () => {
    throw new DOMException("Test quota", "QuotaExceededError");
  });
  assert.equal((await service.install(us.bytes)).persistent, false);
  assert.equal(await service.word("personal", "LoopCAT"), false);
  assert.deepEqual(service.view().personal, ["LoopCAT"]);
  assert.equal((await service.scan()).status, "complete");
  write.mock.restore();
  const next = await launch();
  assert.equal(next.view().status, "missing");
  assert.deepEqual(next.view().personal, []);
});

test("A stale window cannot reinstall a withdrawn dictionary over a newer catalogue", async (t) => {
  const { createPackRepository } = await import("../../src/features/spelling/repository.js");
  const { resolveDictionary } = await import("../../src/features/spelling/rules.js");
  const { us, service } = await fixture(t);
  const factory = new IDBFactory(),
    seed = service.view().catalog;
  const a = await createPackRepository({ factory, seed }),
    b = await createPackRepository({ factory, seed });
  t.after(() => {
    a.close();
    b.close();
  });
  const replacement = { ...us.release, version: "2.0.0", sha256: "a".repeat(64) };
  const catalog = {
    ...seed,
    sequence: 2,
    releases: [replacement],
    checkpoint: { ...seed.checkpoint, sequence: 2, digest: "next", revoked: [us.release.sha256] }
  };
  await a.update(catalog);
  await assert.rejects(b.install(us.release, us.bytes), /withdrawn/);
  const selection = resolveDictionary("en-US", {}, catalog, [us.release]);
  assert.equal(selection.status, "missing");
  assert.equal(selection.selected.version, "2.0.0");
});

test("Project scan crosses files, discards changed runs, cancels and reaches warning 101", async (t) => {
  const { service, segments, us, options } = await fixture(t, { count: 2400 });
  for (let i = 0; i < 100; i++) segments[i].target = "worldd";
  segments[2399].target = "worldd";
  await service.choose(us.release);
  await service.install(us.bytes);
  options.notify = () => {
    if (service.view().scan.done === 32) service.cancel();
  };
  await service.scan();
  assert.equal(service.view().scan.status, "cancelled");
  options.notify = () => {
    if (service.view().scan.done === 32) service.change(32);
  };
  await service.scan();
  assert.equal(service.view().scan.status, "changed");
  options.notify = () => {};
  const start = performance.now();
  const result = await service.scan();
  t.diagnostic("2,400 targets checked in " + Math.round(performance.now() - start) + " ms");
  assert.equal(result.done, 2400);
  assert.equal(result.findings.length, 101);
  const last = result.findings[100];
  assert.equal(last.documentName, "b.txt");
  assert.equal(last.index, 2399);
  service.change(last.index);
  segments[last.index].target = "world";
  assert.equal((await service.scan()).findings.length, 100);
});

test("Original UTF-16 offsets preserve punctuation, combining marks, tags, addresses and regional codes", async () => {
  const { spellingTokens, resolveDictionary } = await import("../../src/features/spelling/rules.js");
  const text = "🙂 l’home col·legi e\u0301 كِتَابٌ {name} a@b.test https://example.org/teh";
  const start = text.indexOf("{");
  const parts = spellingTokens(text, "ca", [{ start, end: start + 6 }]);
  assert.deepEqual(
    parts.map(({ start, end }) => text.slice(start, end)),
    ["l’home", "col·legi", "e\u0301", "كِتَابٌ"]
  );
  const us = { id: "en-us", locales: ["en-US"] };
  assert.equal(resolveDictionary("en_GB", {}, { releases: [us] }, [us]).status, "unavailable");
});

test("Desktop spelling downloads accept only named data files from the build-time directory", () => {
  const { isSpellingDownload } = require("../../desktop/main.cjs");
  const source = "https://example.org/spelling/";
  const allowed = (url, method = "GET") => isSpellingDownload({ url, method }, source);
  assert.ok(allowed(source + "index.json"));
  assert.ok(allowed(source + "packs/" + "f".repeat(64) + ".spellpack"));
  for (const name of ["../index.json", "index.json?project=text", "packs/unknown.spellpack", "index.json#fragment"])
    assert.equal(allowed(source + name), false);
  assert.equal(allowed("https://example.org/index.json"), false);
  assert.equal(allowed(source + "index.json", "POST"), false);
});
