const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const asFile = (name, bytes) => new File([bytes], name);
const decode = (bytes) => new TextDecoder().decode(bytes);

async function fixture() {
  const { createResourceTransferService } = await import("../../src/features/resources/resource-transfer-service.js");
  const stores = { resources: new Map(), terms: new Map(), tmEntries: new Map() };
  let next = 0;
  const storage = {
    makeId: (prefix) => prefix + "-" + ++next,
    get: (store, id) => structuredClone(stores[store].get(id)),
    getAll: (store) => structuredClone([...stores[store].values()]),
    getAllByIndex: (store, key, id) =>
      structuredClone([...stores[store].values()].filter((record) => record[key] === id)),
    commitMutation: (_version, _token, { changes }) => {
      for (const { store, value, assertValue } of changes) {
        assert.deepEqual(stores[store].get(value.id), assertValue);
        stores[store].set(value.id, structuredClone(value));
      }
    }
  };
  const save = (store) => (rows) => {
    for (const row of rows) {
      const resource = stores.resources.get(row.resourceId);
      assert.equal(resource.originalFiles.at(-1).complete, false);
      assert.ok(resource.originalFiles.at(-1).occurrences.some((item) => item.entryId === row.id));
      assert.ok(!stores[store].has(row.id));
      stores[store].set(row.id, structuredClone(row));
    }
    return rows.length;
  };
  const project = {
    createResource(input) {
      const row = { ...input, id: storage.makeId("resource") };
      stores.resources.set(row.id, structuredClone(row));
      return row;
    }
  };
  const tm = { importTmEntries: save("tmEntries"), normalizeText: (value) => String(value).trim().toLowerCase() };
  const context = { window: { CatHan: { storage, tm } }, TextEncoder, TextDecoder, setTimeout };
  for (const file of ["encoding.js", "tmx.js", "tbx.js", "termbase.js"])
    vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  const modules = context.window.CatHan;
  const service = createResourceTransferService({
    ...modules,
    termbase: { ...modules.termbase, importTerms: save("terms") },
    project
  });
  async function load(name, source, options = {}) {
    const type = name.endsWith(".tmx") ? "tm" : "tb";
    const result = await service.importFile(asFile(name, source), {
      type,
      sourceLang: "en",
      targetLang: "tr",
      ...options
    });
    const { resource } = result;
    const entries = storage.getAllByIndex(type === "tm" ? "tmEntries" : "terms", "resourceId", resource.id);
    const original = resource.originalFiles.at(-1);
    const output = (choice) => service.exportOriginal(type, resource, entries, original.id, choice);
    return { result, resource, entries, original, output };
  }
  return { service, stores, storage, load, modules };
}

for (const [ext, delimiter] of [
  ["csv", ";"],
  ["tsv", "\t"],
  ["txt", "|"]
]) {
  test(ext + " preserves BOM, blank lines, skipped rows, status, unknown fields and quote dialect", async () => {
    const { load } = await fixture();
    const text =
      '\uFEFFtarget|source|status|notes|extra\r\n\r\n"  bir  "|one|admitted|"two\nlines"|Unknown\r\n|skip|||Unchanged\niki|two|preferred||unused\r\n'.replaceAll(
        "|",
        delimiter
      );
    const { entries, original, result, output } = await load("terms." + ext, text);
    assert.equal(result.invalid, 1);
    assert.equal(original.format, ext);
    assert.equal(entries.length, 2);
    assert.deepEqual((await output()).content, new TextEncoder().encode(text));
    entries[0].targetTerm = "yeni" + delimiter + ' "b"\nson';
    entries[0].status = "forbidden";
    entries[0].isForbidden = true;
    const updated = await output();
    assert.deepEqual(
      updated.content,
      new TextEncoder().encode(text.replace("bir", "yeni" + delimiter + ' ""b""\nson').replace("admitted", "forbidden"))
    );
    assert.equal(updated.updated, 1);
    assert.deepEqual(Buffer.from(original.bytesBase64, "base64"), Buffer.from(text));
  });
}

test("UTF-16LE and UTF-16BE preserve byte order and CR-only rows", async () => {
  for (const big of [false, true]) {
    const { load } = await fixture();
    const bytes = Buffer.from("\uFEFFsource,target\ra,b\rc,d\r", "utf16le");
    if (big) bytes.swap16();
    const { output, entries } = await load("words.csv", bytes);
    assert.deepEqual((await output()).content, new Uint8Array(bytes));
    entries[1].targetTerm = "renk 🎨";
    const changed = Buffer.from((await output()).content);
    if (big) changed.swap16();
    assert.equal(changed.toString("utf16le"), "\uFEFFsource,target\ra,b\rc,renk 🎨\r");
  }
});

test("TMX updates only the selected locale, preserves inline code, XML entities, comments and CDATA", async () => {
  const { load } = await fixture();
  const xml =
    '<?xml version="1.0"?>\n<x:tmx xmlns:x="urn:tmx"><x:header srclang="en"/><x:body><!-- <tu><tuv xml:lang="de"><seg>fake</seg></tuv></tu> -->' +
    '<x:tu tuid="007"><x:prop type="custom"> &#x20; </x:prop><x:tuv xml:lang="en"><x:seg><![CDATA[term <tu>]]></x:seg></x:tuv>' +
    '<x:tuv xml:lang="fr"><x:seg>bonjour</x:seg></x:tuv><x:tuv xml:lang="tr"><x:seg><x:bpt i="1">&lt;b&gt;</x:bpt>renk<x:ept i="1">&lt;/b&gt;</x:ept></x:seg></x:tuv></x:tu>' +
    '<x:tu><x:tuv xml:lang="en"><x:seg>red</x:seg></x:tuv><x:tuv xml:lang="tr"><x:seg><![CDATA[kırmızı]]></x:seg></x:tuv></x:tu></x:body></x:tmx>';
  const { entries, output } = await load("memory.tmx", xml);
  assert.equal(entries[0].source, "term <tu>");
  assert.equal(entries[0].target, "<b>renk</b>");
  assert.equal(decode((await output()).content), xml);
  entries[0].target = "<b>yeni & iyi</b>";
  entries[1].target = "kapalı ]]> an";
  assert.equal(
    decode((await output()).content),
    xml.replace("renk", "yeni &amp; iyi").replace("kırmızı", "kapalı ]]]]><![CDATA[> an")
  );
  entries[0].target = "removed tags";
  await assert.rejects(output(), /ambiguous/);
});

test("TBX preserves concept identifiers, all designations, third languages and per-designation administrative status", async () => {
  const { load } = await fixture();
  const xml =
    '<tbx><text><body><conceptEntry id="C1"><descrip type="domain">book</descrip>' +
    '<langSec xml:lang="en"><termSec id="s"><term>book</term></termSec></langSec>' +
    '<langSec xml:lang="tr"><termSec id="t"><term>kitap</term><termNote type="administrativeStatus">preferredTerm-admn-sts</termNote></termSec>' +
    '<termSec id="u"><term>cilt</term><termNote type="administrativeStatus">admittedTerm-admn-sts</termNote></termSec></langSec>' +
    '<langSec xml:lang="fr"><termSec id="f"><term>livre</term></termSec></langSec></conceptEntry></body></text></tbx>';
  const { entries, output } = await load("terms.tbx", xml);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].conceptId, entries[1].conceptId);
  assert.equal(entries[1].status, "admitted");
  assert.equal(decode((await output()).content), xml);
  entries[1].targetTerm = "eser";
  entries[1].status = "forbidden";
  entries[1].isForbidden = true;
  assert.equal(decode((await output()).content), xml.replace("cilt", "eser").replace("admittedTerm", "deprecatedTerm"));
  entries[0].sourceTerm = "different";
  await assert.rejects(output(), /ambiguous/);
});

test("TBX can add a missing designation status without rewriting other languages", async () => {
  const { load } = await fixture();
  const xml =
    '<martif><termEntry id="abc"><langSet xml:lang="en"><tig><term>one</term></tig></langSet><langSet xml:lang="tr"><tig><term>bir</term></tig></langSet></termEntry></martif>';
  const { entries, output } = await load("terms.tbx", xml);
  entries[0].status = "admitted";
  assert.equal(
    decode((await output()).content),
    xml.replace("bir</term>", 'bir</term><termNote type="administrativeStatus">admittedTerm-admn-sts</termNote>')
  );
});

test("a shared library entry requires explicit occurrence choices to edit identical source rows", async () => {
  const { load } = await fixture();
  const text = "source,target,other\na,b,one\na,b,two\n";
  const { entries, original, output } = await load("terms.csv", text);
  assert.equal(entries.length, 1);
  assert.equal(original.occurrences[0].entryId, original.occurrences[1].entryId);
  assert.equal(decode((await output()).content), text);
  entries[0].targetTerm = "B";
  await assert.rejects(output(), /ambiguous/);
  assert.equal(await output({ chooseOccurrences: () => null }), null);
  await assert.rejects(output({ chooseOccurrences: () => [9] }), /ambiguous/);
  assert.equal(decode((await output({ chooseOccurrences: () => [1] })).content), text.replace("a,b,two", "a,B,two"));
  assert.equal(
    decode((await output({ chooseOccurrences: ({ indices }) => indices })).content),
    text.replaceAll("a,b", "a,B")
  );
});

test("missing, corrupt or incompatible mappings fail safely and JSON recovery retains all saved fields", async () => {
  const { load, service } = await fixture();
  const { entries, resource, original, output } = await load("terms.csv", "source,target\na,b\n");
  entries[0].definition = "metadata without a column";
  await assert.rejects(output(), /ambiguous/);
  assert.deepEqual(JSON.parse(service.recoveryFile("tb", resource, entries, "failure").content).entries, entries);
  original.occurrences[0].entryId = "missing";
  await assert.rejects(output(), /ambiguous/);
  original.sha256 = "0".repeat(64);
  await assert.rejects(output(), /checksum/);
});

test("cancelled imports keep an original and retry only unsaved occurrences", async () => {
  const { load } = await fixture();
  const controller = new AbortController();
  const text = ["source,target", ...Array.from({ length: 127 }, (_, i) => "word " + i + ",term " + i)].join("\n");
  const first = await load("many.csv", text, { signal: controller.signal, onProgress: () => controller.abort() });
  assert.equal(first.entries.length, 100);
  assert.equal(first.original.complete, false);
  assert.equal(decode((await first.output()).content), text);
  const retry = await load("many.csv", text, { resourceId: first.resource.id });
  assert.equal(retry.entries.length, 127);
  assert.equal(retry.result.imported, 27);
  assert.equal(retry.original.complete, true);
  assert.equal(retry.original.id, first.original.id);
  assert.equal(retry.resource.originalFiles.length, 1);
  assert.equal(decode((await retry.output()).content), text);
});

test("manually located originals are only attached after source identity and edited output verification", async () => {
  const { service, load, stores } = await fixture();
  const { resource, entries } = await load("legacy.csv", "source,target\none,bir");
  resource.originalFiles = [];
  stores.resources.set(resource.id, structuredClone(resource));
  const locate = (source) => service.exportLocatedOriginal("tb", resource, entries, asFile("original.csv", source));
  await assert.rejects(locate("source,target\ntwo,iki"), /ambiguous/);
  await assert.rejects(locate("source,target\none,bir\none,tek"), /ambiguous/);
  assert.equal(stores.resources.get(resource.id).originalFiles.length, 0);
  entries[0].targetTerm = "tek";
  assert.equal(decode((await locate("source,target\none,bir")).content), "source,target\none,tek");
  assert.equal(stores.resources.get(resource.id).originalFiles.length, 1);
});

test("an original storage failure cannot leave unlinked imported entries", async () => {
  const { storage, load, stores } = await fixture();
  storage.commitMutation = () => {
    throw new Error("quota");
  };
  await assert.rejects(load("terms.tsv", "source\ttarget\na\tb\n"), /quota/);
  assert.equal(stores.terms.size, 0);
});

test("legacy bilingual resource imports retain explicit regional and unlabelled pairs using the selected project languages", async () => {
  const { load } = await fixture();
  for (const [name, xml] of [
    [
      "memory.tmx",
      '<tmx><body><tu><tuv xml:lang="en-US"><seg>Hello</seg></tuv><tuv xml:lang="tr-TR"><seg>Merhaba</seg></tuv></tu><tu><tuv><seg>world</seg></tuv><tuv><seg>dunya</seg></tuv></tu></body></tmx>'
    ],
    [
      "terms.tbx",
      '<tbx><termEntry><langSet xml:lang="en-GB"><tig><term>Hello</term></tig></langSet><langSet xml:lang="tr-TR"><tig><term>Merhaba</term></tig></langSet></termEntry><termEntry><langSet><tig><term>world</term></tig></langSet><langSet><tig><term>dunya</term></tig></langSet></termEntry></tbx>'
    ]
  ]) {
    const { entries, output } = await load(name, xml, { encoding: "auto", projectResource: true });
    assert.equal(entries.length, 2);
    assert.equal(entries[0].sourceLang, "en");
    assert.equal(entries[1].targetLang, "tr");
    assert.equal(entries[1].target || entries[1].targetTerm, "dunya");
    assert.equal(decode((await output()).content), xml);
  }
});

test("manual Windows-1254 input round-trips Turkish text and rejects unrepresentable edits", async () => {
  const { load, modules } = await fixture();
  const prior = globalThis.CatHan;
  globalThis.CatHan = modules;
  try {
    const encode = (text) => modules.encoding.encodeText(text, "windows-1254").content;
    const input = encode("source,target\nlight,ışık\n");
    const { entries, original, output } = await load("terms.csv", input, { encoding: "windows-1254" });
    assert.equal(entries[0].targetTerm, "ışık");
    assert.equal(original.encoding, "windows-1254");
    entries[0].targetTerm = "ışıldama";
    assert.deepEqual([...(await output()).content], [...encode("source,target\nlight,ışıldama\n")]);
    entries[0].targetTerm = "🌟";
    await assert.rejects(output());
  } finally {
    if (prior === undefined) delete globalThis.CatHan;
    else globalThis.CatHan = prior;
  }
});

test("TMX keeps property metadata and timestamps while ignoring empty units, nonstandard whitespace and nested properties", async () => {
  const { load, modules } = await fixture();
  const xml =
    '<tmx><body><tu/><tu creationdate="20260102T111213Z" changedate="20260103T010203Z"><prop type="domain">legal</prop><prop type="origin">Corpus</prop><tuv xml:lang="en"><seg>law</seg></tuv><tuv xml:lang="tr"><prop type="domain">unrelated</prop><seg x="a > b">yasa</seg></tuv></tu ></body></tmx>';
  const { entries, output } = await load("memory.tmx", xml);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].projectName, "Corpus");
  assert.equal(entries[0].domain, "legal");
  assert.equal(entries[0].createdAt, "2026-01-02T11:12:13.000Z");
  assert.equal(entries[0].updatedAt, "2026-01-03T01:02:03.000Z");
  entries[0].target = "kanun";
  assert.equal(decode((await output()).content), xml.replace("yasa", "kanun"));
  const opts = { sourceLang: "en", targetLang: "tr", tmName: "Main" };
  const [record] = modules.tmx.parseTmx(modules.tmx.buildTmx(entries, opts), opts);
  assert.equal(record.domain, "legal");
  assert.equal(record.projectName, "Corpus");
});

test("TBX excludes third-language metadata and keeps notes separate from examples in fresh exports", async () => {
  const { load, modules } = await fixture();
  const xml =
    '<tbx><text><body><conceptEntry><langSec xml:lang="en"><termSec><term>one</term></termSec></langSec><langSec xml:lang="tr"><termSec><term>bir</term><note>first</note></termSec><termSec><term>tek</term><note>second</note></termSec></langSec><langSec xml:lang="fr"><termSec><term>un</term><note>foreign</note></termSec></langSec></conceptEntry></body></text></tbx>';
  const { entries, output } = await load("terms.tbx", xml);
  assert.equal(entries[0].notes, "first");
  assert.equal(entries[0].conceptId, entries[1].conceptId);
  assert.equal(entries[1].notes, "second");
  entries[1].notes = "revised";
  assert.equal(decode((await output()).content), xml.replace("second", "revised"));
  const opts = { sourceLang: "en", targetLang: "tr", termBaseName: "Terms" };
  entries[1].usageExample = "A single item.";
  entries[1].notes = "";
  const [one, two] = modules.tbx.parseTbx(modules.tbx.buildTbx(entries, opts), opts);
  assert.equal(one.notes, "first");
  assert.equal(one.usageExample, "");
  assert.equal(two.notes, "");
  assert.equal(two.usageExample, "A single item.");
});
