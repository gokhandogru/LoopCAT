// Separate process per sample so high water marks include exactly one corpus.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const MiB = 1024 * 1024;

async function measure(n) {
  const { retainDocumentOriginal, unchangedDocumentBytes } =
    await import("../src/features/import-export/document-fidelity.js");
  const { writePackage, readPackage } = await import("../src/features/import-export/archive-adapter.js");
  const context = vm.createContext({ window: { CatHan: {} }, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, "localization.js"), "utf8"), context);
  const api = context.window.CatHan.localization;
  const rows = n === "boundary" ? 2 : Number(n);
  const prefix = JSON.stringify(Array.from({ length: rows }, (_, i) => "Line " + i));
  // A padded file probes the byte limit independently of the row count.
  const source = n === "boundary" ? prefix.padEnd(100 * MiB) : prefix;
  const file = new File([source], "sample.json");
  const start = performance.now();
  const parsed = await api.parseLocalizationFile(file);
  const parsedAt = performance.now();
  assert.equal(parsed.segments.length, rows);
  assert.ok(parsed.segments.every((s, i) => s.text === "Line " + i));
  await retainDocumentOriginal(file, parsed);
  const retainedAt = performance.now();
  const copy = await unchangedDocumentBytes(parsed.structure, parsed.segments, "json");
  assert.equal(copy.byteLength, file.size);
  assert.ok(Buffer.from(copy.buffer).equals(Buffer.from(source)));
  const copyAt = performance.now();
  const index = Math.floor(rows / 2);
  const edited = parsed.segments.map((row, i) => ({
    id: "s" + i,
    documentIndex: i,
    documentId: "d",
    source: row.text,
    target: i === index ? "İğde" : row.text,
    structure: row.structure
  }));
  const project = {
    id: "p",
    documents: [{ id: "d", type: "json", name: file.name }],
    localizationStructures: { d: parsed.structure }
  };
  const pkg = await writePackage({ app: "LoopCAT", schemaVersion: 10, project, segments: edited });
  const storedAt = performance.now();
  const { value } = await readPackage(pkg.data);
  const structure = value.project.localizationStructures.d;
  const restoredAt = performance.now();
  assert.equal(await unchangedDocumentBytes(structure, value.segments, "json"), null);
  const translated = await api.buildLocalizationFile("json", value.segments, structure);
  assert.equal(translated, source.replace('"Line ' + index + '"', '"İğde"'));
  const finished = performance.now();
  return {
    rows,
    bytes: file.size,
    archiveBytes: pkg.data.size,
    peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    parseMs: Math.round(parsedAt - start),
    retainMs: Math.round(retainedAt - parsedAt),
    unchangedMs: Math.round(copyAt - retainedAt),
    archiveMs: Math.round(storedAt - copyAt),
    reopenMs: Math.round(restoredAt - storedAt),
    editedMs: Math.round(finished - restoredAt)
  };
}

async function main() {
  if (process.argv[2] === "--sample") {
    process.stdout.write(JSON.stringify(await measure(process.argv[3])));
    return;
  }
  const { createFileImportService } = await import("../src/features/import-export/file-import-service.js");
  const noop = () => {};
  const service = createFileImportService({
    encoding: { decodingOptions: noop },
    limits: { portableJsonBytes: 50 * MiB },
    task: { get: noop, set: noop },
    text: { lower: noop },
    presentation: { renderBusy: noop, renderValidation: noop },
    status: { set: noop },
    durability: { refresh: noop }
  });
  for (const size of [50 * MiB, 100 * MiB]) {
    for (const delta of [-1, 0]) service.assertSize({ size: size + delta }, "File", size);
    assert.throws(() => service.assertSize({ size: size + 1 }, "File", size), /large/);
  }
  const out = path.join(root, "test-artifacts", "file-formats", "scale.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const samples = [];
  for (const n of ["10", "10000", "100000", ...(process.argv.includes("--near-limit") ? ["boundary"] : [])]) {
    const run = spawnSync(process.execPath, [__filename, "--sample", n], {
      cwd: root,
      encoding: "utf8",
      timeout: 360000,
      windowsHide: true
    });
    if (run.error || run.status !== 0) throw run.error || Error("Sample " + n + " failed: " + run.stderr.slice(-1700));
    const data = JSON.parse(run.stdout);
    samples.push(data);
    console.log(JSON.stringify(data));
    fs.writeFileSync(
      out,
      JSON.stringify({ platform: process.platform, node: process.version, samples }, null, 2) + "\n"
    );
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
