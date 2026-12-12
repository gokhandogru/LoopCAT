const test = require("node:test");
const assert = require("node:assert/strict");
const context = import("../../src/features/editor/segment-context.js");
const preview = import("../../src/features/editor/context-window.js");
const images = import("../../src/features/editor/context-references.js");
const layouts = import("../../src/features/editor/context-layout.js");
const filter = import("../../src/features/editor/segment-filter-service.js");

test("context describes unit keys, location, comments and imported notes without mutating reconstruction data", async () => {
  const { getSegmentContext } = await context;
  const shape = Object.freeze({
    format: "xliff",
    unitId: "settings",
    segmentId: "apply",
    fileOriginal: "menu.xml",
    groupPath: ["top", "panel"]
  });
  const row = Object.freeze({
    structure: shape,
    comment: "Button",
    reviewNote: "Use imperative",
    comments: [{ body: "Short" }, { body: "Short" }]
  });
  assert.deepEqual(getSegmentContext(row), {
    key: "settings / apply",
    note: "Button",
    location: "menu.xml",
    context: "top / panel",
    reviewNotes: "Use imperative\nShort"
  });
  assert.equal(getSegmentContext({ structure: { key: "toast.ok", comment: "Save succeeded" } }).note, "Save succeeded");
  assert.equal(getSegmentContext({ structure: { msgctxt: "animal" } }).context, "animal");
  assert.match(getSegmentContext({ structure: { sourceCell: "B2", targetCell: "C2" } }).location, /B2 → C2/);
  assert.deepEqual(getSegmentContext(null), { key: "", note: "", location: "", context: "", reviewNotes: "" });
});

test("key and note searches use the filter cache and pass only the selected field to the regex worker", async () => {
  const { createSegmentFilterService } = await filter;
  const segments = [
    { id: "1", source: "OK", target: "Vale", comment: "Tooltip", structure: { key: "toast.ok" } },
    { id: "2", source: "Tooltip", target: "toast.ok", structure: { key: "settings" } },
    { id: "3", source: "OK", comments: [{ body: "Read this" }], structure: { msgctxt: "road" } }
  ];
  let settings = { scope: "keys", query: "TOAST", status: "all" };
  let input;
  const { promise, resolve, reject } = Promise.withResolvers();
  const filters = createSegmentFilterService({
    getSegments: () => segments,
    getFilters: () => settings,
    getDocumentId: () => "",
    normalizeCase: (text) => text.toLowerCase(),
    provenance: { hasAiDraft: () => false, hasAiSuggestions: () => false, aiRiskLevel: () => "" },
    evaluateRegex: ({ records }) => {
      input = records;
      return Promise.resolve(records.map(({ id, text }) => ({ id, match: /^Read this\b/.test(text) })));
    },
    onResults: resolve,
    onError: reject
  });
  assert.deepEqual(filters.visibleIndexes(), [0]);
  settings = { ...settings, query: "toast", scope: "both" };
  assert.deepEqual(filters.visibleIndexes(), [1]);
  settings = { ...settings, query: "tooltip", scope: "notes" };
  assert.deepEqual(filters.visibleIndexes(), [0]);
  settings = { ...settings, query: "", reviewState: "comments" };
  assert.deepEqual(filters.visibleIndexes(), [0, 2]);
  settings = { ...settings, regex: true, query: "^Read this", reviewState: "" };
  assert.deepEqual(filters.visibleIndexes(), []);
  await promise;
  assert.equal(input[0].text, "Tooltip");
  assert.equal(input[1].text, "");
  assert.equal(input[2].text, "Read this\nroad");
  assert.deepEqual(filters.visibleIndexes(), [2]);
});

test("counts use visible graphemes and encoded UTF-8 bytes with local and inherited limits", async () => {
  const { characterCount, measureTarget, lengthIssue, resolveLimits, displayContent } = await context;
  const row = { id: "a", structure: { format: "xliff" }, target: '<g id="2">e\u0301</g>👩🏿‍💻' };
  const project = {
    contextLimits: {
      defaults: { characters: 1, bytes: 4, font: "16px Arial" },
      bySegment: { a: { characters: 2, pixels: -1, font: "evil" } }
    }
  };
  assert.equal(characterCount("ab\r\n"), 3);
  assert.equal(characterCount(row.target.replace(/<[^>]+>/g, "")), 2);
  assert.equal(displayContent(row, row.target), "e\u0301👩🏿‍💻");
  assert.equal(displayContent(row, "<token> &amp; text"), "<token> &amp; text");
  assert.equal(displayContent({ structure: { type: "paragraph" } }, "<name> &amp;"), "<name> &amp;");
  assert.equal(displayContent({ structure: { format: "openxml" } }, "literal <foo>"), "literal <foo>");
  assert.equal(displayContent({ structure: { format: "openxml" } }, '<g id="x1">&lt;foo&gt;</g>'), "<foo>");
  assert.equal(displayContent({ structure: { format: "json" } }, "<name> {name}"), "<name> {name}");
  assert.equal(displayContent({ structure: { format: "srt" } }, "<i>a</i>"), "a");
  assert.deepEqual(measureTarget(row, project).counts, { characters: 2, bytes: 18, pixels: null });
  assert.equal(resolveLimits(row, project).font, "16px Arial");
  assert.equal(resolveLimits(row, project).pixels, 0);
  assert.equal(lengthIssue(row, project), "Target exceeds the UTF-8 byte limit.");
  assert.equal(lengthIssue({ ...row, id: "b" }, project), "Target exceeds the character limit.");
  assert.equal(lengthIssue({ ...row, target: "" }, project), "");
  assert.equal(lengthIssue({ ...row, target: "   " }, project), "Target exceeds the character limit.");
  assert.equal(lengthIssue({ ...row, target: "🇪🇸" }, {}), "");
});

test("position index supports variable height corrections and random seeks in long books", async () => {
  const { heightIndex } = await preview;
  const heights = heightIndex(200000, 40);
  heights.measure(0, 20);
  heights.measure(7, 300);
  heights.measure(0, 37);
  assert.equal(heights.locate(0), 0);
  assert.equal(heights.locate(37), 1);
  assert.equal(heights.locate(575), 7);
  assert.equal(heights.locate(577), 8);
  assert.equal(heights.offset(100000), 4000257);
  assert.equal(heights.locate(4000258), 100000);
  assert.equal(heights.locate(9000000), 199999);
  assert.equal(heightIndex(0).locate(0), -1);
});

test("restricted raster references reject remote, executable, oversized and excessive content", async () => {
  const { pin, addReference, safeReferenceUrl, boundedRaster } = await images;
  const dataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const next = Object.freeze({ id: "ref", dataUrl });
  assert.equal(safeReferenceUrl(dataUrl), true);
  for (const value of [
    "javascript:alert(1)",
    "https://example.invalid",
    "data:image/svg+xml;base64,VGVzdA==",
    "data:image/png;base64,VGVzdA==",
    null
  ]) {
    assert.equal(safeReferenceUrl(value), false);
  }
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  bytes.writeUInt32BE(5000, 16);
  bytes.writeUInt32BE(5000, 20);
  assert.equal(boundedRaster(bytes), false);
  assert.deepEqual(addReference(Object.freeze([]), next), [next]);
  assert.throws(() => addReference(Array(40).fill(next), next), /storage limit/);
  assert.throws(() => addReference([{ dataUrl: { length: 12 * 1024 * 1024 } }], next), /storage limit/);
  assert.equal(pin(-0.2), 0);
  assert.equal(pin(101), 100);
  assert.equal(pin(Infinity), 50);
  assert.equal(pin(31.227), 31.23);
});

test("layout keeps unsupported formats readable, subtitle timing uses existing live edits", async () => {
  const { structuredBlocks, blockRows, readingBlocks } = await layouts;
  const rows = [
    {
      id: "d",
      structure: { format: "srt", timing: "00:00:00,000 --> 00:00:00,800" },
      target: "Hello",
      subtitle: { timing: { startMs: 2000, endMs: 4000 } }
    }
  ];
  const output = await structuredBlocks({}, rows, {});
  assert.equal(output[0].label, "00:00:02.000 → 00:00:04.000");
  assert.equal(blockRows(output[0])[0], rows[0]);
  assert.equal(await structuredBlocks({}, [{ id: "plain" }], {}), null);
  assert.deepEqual(readingBlocks(rows).flatMap(blockRows), rows);
});
