const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const window = { CatHan: {} };
  const context = vm.createContext({ window, TextDecoder, TextEncoder });
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../../localization.js"), "utf8"), context);
  return window.CatHan.localization;
}

async function fixture(format, original) {
  const api = load();
  const file = await api.parseLocalizationFile({ name: "strings." + format, text: () => Promise.resolve(original) });
  const { segments, structure } = JSON.parse(JSON.stringify(file));
  for (const segment of segments) segment.target ??= segment.text;
  const build = () => api.buildLocalizationFile(format, segments, structure);
  return { segments, structure, build };
}

test("JSON edits keep original escapes, ordering, numeric spelling, precision and line endings", async () => {
  const original =
    '{\r\n "a.b" : [ -0, 900719925474099312345, 3.400e+002, "\\u0061\\/", {"1":"Hi"} ],\n' +
    ' "__proto__": {"": "Keep" }, "0" : false, "items" : [ {"a" : "one"}, {"a":"two"} ] }\r\n';
  const { segments, build } = await fixture("json", original);
  assert.equal(build(), original);
  segments.find((segment) => segment.text === "Hi").target = 'İyi\n"günler"';
  segments.find((segment) => segment.text === "two").target = "";
  segments.reverse();
  assert.equal(build(), original.replace('"Hi"', '"İyi\\n\\"günler\\""').replace('"two"', '""'));
  const root = await fixture("json", '  "value"  \r\n');
  root.segments[0].target = "😀";
  assert.equal(root.build(), '  "😀"  \r\n');
});

test("JSON rejects duplicate decoded keys and invalid paths, and retains legacy project support", async () => {
  await assert.rejects(fixture("json", '{"a":1,"\\u0061":2}'), /duplicate JSON key/i);
  await assert.rejects(fixture("json", '[{"k":"old","k":null}]'), /duplicate JSON key/i);
  const { segments, structure, build } = await fixture("json", '{"x":"X", "y":1}');
  delete structure.source;
  segments[0].target = "新";
  assert.deepEqual(JSON.parse(build()), { x: "新", y: 1 });
  segments[0].structure.path = ["y"];
  assert.throws(build, /path/);
});

for (const format of ["csv", "tsv"]) {
  test(format + " preserves original field quoting, empty rows and mixed line endings", async () => {
    const sep = format === "csv" ? ";" : "\t";
    const original =
      'key;source;target;notes\r\n"001";"Hello\r\nworld";"Old";"Keep"\n\r\n002;Other;;\r\n003;Short'.replaceAll(
        ";",
        sep
      );
    const { segments, build } = await fixture(format, original);
    assert.equal(build(), original);
    segments[0].target = 'Quoted "text"';
    segments[2].target = "新";
    assert.equal(build(), original.replace('"Old"', '"Quoted ""text"""') + sep + "新");
    segments[0].structure.rowIndex = 0;
    assert.throws(build, /mapping/);
  });
}

for (const format of ["po", "pot"]) {
  test(format + " preserves untouched multiline translations, comments, context and physical separators", async () => {
    const original =
      'msgctxt "menu"\r\nmsgid "A"\r\nmsgstr ""\r\n"Line 1\\n"\n"Line 2"\r\n\r\n#, qt-format\r\nmsgid\t"B"\r\nmsgstr\t""\r\n';
    const { segments, build } = await fixture(format, original);
    assert.equal(segments[0].structure.msgctxt, "menu");
    assert.equal(build(), original);
    segments[1].target = "Giriş";
    assert.equal(build(), original.replace('msgstr\t""', 'msgstr\t"Giriş"'));
  });
}

for (const [type, source, after] of [
  ["txt", "  Hello    \r\n\r\n  Other\n", "  Hi    \r\n\r\n  Other\n"],
  ["properties", "title=Hello\r\nx = \\u0041\\\n  bc\r\n", "title=Hi\r\nx = \\u0041\\\n  bc\r\n"],
  ["yaml", "name: 'Hello'    # abc\r\nx: Plain   \r\n", "name: 'Hi'    # abc\r\nx: Plain   \r\n"],
  ["yml", "name: Hello\rx: 'yes'\r", "name: Hi\rx: 'yes'\r"],
  ["md", "  Hello  \r\n\r\n# Title\r\n", "  Hi  \r\n\r\n# Title\r\n"],
  [
    "markdown",
    "![Hello](img.png)\r\n| Test | B |\n| --- | --- |\r\n",
    "![Hi](img.png)\r\n| Test | B |\n| --- | --- |\r\n"
  ]
]) {
  test(type + " changes only the intended value, preserving spacing and original separators", async () => {
    const { segments, build } = await fixture(type, source);
    assert.equal(build(), source);
    segments[0].target = "Hi";
    assert.equal(build(), after);
  });
}

test("Markdown table edits preserve escaped pipes and reject broken columns", async () => {
  const { segments, build } = await fixture("md", "| Action | Label |\r\n| --- | ---- |\r\n| Next | A \\| B |");
  assert.equal(segments.length, 2);
  segments[1].target = "| Sonraki | A \\| B |";
  assert.match(build(), /Sonraki/);
  segments[1].target = "| Sonraki | A | B |";
  assert.throws(build, /column/);
});

for (const [format, source] of [
  ["strings", '"a" = "\\U0041bc"; /* Keep */ "b" = "Hello";\r\n'],
  ["php", '<?php return ["a" => "\\x41bc", "b" => "Hello"];'],
  ["ts", 'import { x } from "lib"; const lazy = import("lazy"); const messages = {first: "\\u0041bc", last: "Hello"};'],
  ["dtd", '<!ENTITY foo "&#x41;bc">\r\n<!ENTITY bar "Hello">\r\n'],
  ["mif", "<MIFFile 7.00>\r\n<String `\\x41bc'>\n<String `Hello'>\r\n"]
]) {
  test(format + " preserves original escapes and rejects changed string ranges", async () => {
    const { segments, build } = await fixture(format, source);
    assert.equal(segments.length, 2);
    segments[1].target = "Çeviri";
    assert.equal(build(), source.replace("Hello", "Çeviri"));
    segments[1].structure.start++;
    assert.throws(build, /mapping/);
  });
}

for (const [format, source] of [
  ["srt", "00:00:00,000 --> 00:00:01,000\r\nHello\r\n \n\r\n006\r\n00:00:02,000 --> 00:00:03,000 X1:10\r\nOther  "],
  [
    "vtt",
    "WEBVTT\r\n\r\nNOTE Metadata\n\n\ncustom-id\r\n00:00.000 --> 00:02.000 align:start\r\nHello\r\n\r\n00:02.100 --> 00:03.000\nOther  \n"
  ],
  ["sbv", "0:00:00.000,0:00:01.000\r\nHello\r\n  \r\n\n0:00:02.000,0:00:03.000\nOther  \r\n"]
]) {
  test(format + " edits retain optional IDs, settings, cue separators and original EOF", async () => {
    const { segments, build } = await fixture(format, source);
    assert.equal(build(), source);
    segments[0].target = "Çeviri\nDünya";
    segments.reverse();
    assert.equal(build(), source.replace("Hello", "Çeviri\r\nDünya"));
    segments[0].structure.blockIndex = 99;
    assert.throws(build, /mapping|block/);
  });
}
