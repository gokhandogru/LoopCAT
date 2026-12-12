/* Synthetic concordance and phrase lookup on the installed Chromium IndexedDB.
   Runs the same storage, linguistic and TM modules as translation-reuse.test.cjs.
   "Cold" means first call in a fresh renderer over an already indexed TM. No OS
   cache flushing. "Warm" repeats the same query on the same connection.
   The default fixture writes the exact phrase keys used by findTmFragments.
   Pass --full-import to time the same reads against all fuzzy-match indexes.
   Pass --reuse-fixture to retain the synthetic profile for later runs. */
const path = require("node:path");
const fs = require("node:fs");
const root = path.resolve(__dirname, "..");
const parent = path.join(root, "test-artifacts", "productivity-scale");
const count = 100000;
const fullImport = process.argv.includes("--full-import");
const reuse = process.argv.includes("--reuse-fixture");
const profilePath = (run) =>
  reuse ? path.join(parent, fullImport ? "full-v1" : "exact-v1") : path.join(run, "profile");
if (!process.versions.electron) {
  fs.mkdirSync(parent, { recursive: true });
  const run = fs.mkdtempSync(path.join(parent, "run-"));
  const profile = profilePath(run);
  fs.mkdirSync(profile, { recursive: true });
  if (fs.realpathSync(profile) !== profile) throw Error("Profile must be local to the test folder.");
  console.log("Evidence " + run);
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(
    require("electron"),
    [__filename, ...(fullImport ? ["--full-import"] : []), ...(reuse ? ["--reuse-fixture"] : []), run],
    {
      cwd: root,
      stdio: "inherit",
      timeout: 3600000,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
    }
  );
  if (result.error) console.error(result.error);
  const file = path.join(run, "results.json");
  if (result.status !== 0 && fs.existsSync(file)) {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    if (report.status === "running") {
      report.status = "interrupted";
      report.error = String(result.error || result.signal || result.status);
      fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
    }
  }
  // Only this script's newly created, isolated Chromium profile. Results survive.
  if (
    !reuse &&
    path.dirname(run) === parent &&
    path.dirname(profile) === run &&
    /^run-[a-zA-Z0-9]+$/.test(path.basename(run))
  ) {
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
    } catch (error) {
      console.warn("Disposable profile could not be removed:", error.message);
    }
  }
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
const run = path.resolve(process.argv.at(-1));
if (path.dirname(run) !== parent || !/^run-[a-zA-Z0-9]+$/.test(path.basename(run)))
  throw Error("Run this check through Node.");
const profile = profilePath(run);
app.setPath("userData", profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
const report = {
  status: "running",
  engine: { electron: process.versions.electron, chromium: process.versions.chrome, platform: process.platform },
  entries: count,
  fixture: fullImport
    ? "tm.importTmEntries with every retrieval token"
    : "Direct IndexedDB seed with an exact phrase index for every entry, excluding unrelated fuzzy tokens. The final row and metadata use tm.importTmEntries.",
  startedAt: new Date().toISOString(),
  methodology:
    "100,000 synthetic English/Turkish entries. Cold is the first read in a fresh renderer with an existing on-disk index. OS caches are retained. Three warm repetitions use the same renderer. Times exclude process startup and index construction.",
  queries: {}
};
function record(message) {
  if (message) console.log(message);
  fs.writeFileSync(path.join(run, "results.json"), JSON.stringify(report, null, 2) + "\n");
}
const page = path.join(profile, "fixture.html");
fs.writeFileSync(
  page,
  '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">'
);
async function isolated(action, argument) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      backgroundThrottling: false
    }
  });
  try {
    win.webContents.on("console-message", (details) => {
      if (details.message?.startsWith("Indexed ")) record(details.message);
    });
    await win.loadFile(page);
    await win.webContents.executeJavaScript("window.CatHan={};");
    for (const name of ["storage.js", "linguistic-core.js", "tm.js"]) {
      await win.webContents.executeJavaScript(fs.readFileSync(path.join(root, name), "utf8"));
    }
    return await win.webContents.executeJavaScript("(" + action.toString() + ")(" + JSON.stringify(argument) + ")");
  } finally {
    win.destroy();
  }
}
app
  .whenReady()
  .then(async () => {
    record("Preparing synthetic indexed TM");
    report.seed = await isolated(seed, { count, fullImport, reuse });
    record(JSON.stringify(report.seed));
    for (const kind of ["fragments", "concordancePage", "concordanceRareTarget", "concordanceNoMatch"]) {
      report.queries[kind] = await isolated(measure, { kind, count });
      record(kind + " " + JSON.stringify(report.queries[kind]));
    }
    report.status = "passed";
    report.finishedAt = new Date().toISOString();
    record("PASS scale and correctness checks. " + path.join(run, "results.json"));
    app.exit(0);
  })
  .catch((error) => {
    report.status = "failed";
    report.error = String(error.stack || error);
    record(report.error);
    app.exit(1);
  });

async function seed({ count, fullImport, reuse }) {
  const { tm, storage } = window.CatHan;
  const start = performance.now();
  const db = await storage.openDatabase();
  const existing = await storage.countByIndex("tmEntries", "languagePair", "en::tr");
  if (existing) {
    const tokens = await storage.countByIndex("tmTokenIndex", "languagePair", "en::tr");
    db.close();
    if (!reuse || existing !== count || tokens < count)
      throw Error("Incomplete synthetic fixture. Omit --reuse-fixture to run in a fresh profile.");
    return { rows: existing, tokens, reused: true };
  }
  const size = 2000;
  let inserted = 0;
  const tail = {
    id: "s" + String(count - 1).padStart(6, "0"),
    resourceId: "main",
    tmName: "Synthetic",
    sourceLang: "en",
    targetLang: "tr",
    source: "billing address",
    target: "fatura adresi",
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
  // Follow tests/resources-workspace/fixtures.cjs for synthetic large TM
  // creation, using the native IndexedDB schema instead of mock query data.
  // Keep the entire "=" index consumed by findTmFragments. A real imported
  // sentinel supplies the metadata and the entry shape for the entire corpus.
  let template;
  if (!fullImport) {
    inserted += await tm.importTmEntries([tail]);
    template = await storage.get("tmEntries", tail.id);
  }
  const syntheticCount = count - inserted;
  for (let offset = 0; offset < syntheticCount; offset += size) {
    const rows = Array.from({ length: Math.min(size, syntheticCount - offset) }, (_, index) => {
      const value = offset + index;
      const number = String(value).padStart(6, "0");
      if (value === count - 1) return tail;
      return {
        id: "s" + number,
        resourceId: "main",
        tmName: "Synthetic",
        sourceLang: "en",
        targetLang: "tr",
        source: "Row " + number,
        target: "Kayıt " + number,
        updatedAt: "2026-01-01T00:00:00.000Z"
      };
    });
    if (fullImport) inserted += await tm.importTmEntries(rows, { chunkSize: size });
    else {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["tmEntries", "tmTokenIndex"], "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error("Synthetic seed transaction stopped"));
        const entries = tx.objectStore("tmEntries"),
          tokens = tx.objectStore("tmTokenIndex");
        for (const row of rows) {
          entries.add({
            ...template,
            ...row,
            normalizedSource: tm.normalizeText(row.source),
            normalizedTarget: tm.normalizeText(row.target),
            signature: tm.tokenSignature(row.source)
          });
          const token = "=" + globalThis.LoopCATLinguistics.lexicalKey(row.source);
          tokens.add({
            id: row.id + "::" + token,
            tmEntryId: row.id,
            tmName: row.tmName,
            resourceId: row.resourceId,
            token,
            languagePair: "en::tr",
            updatedAt: row.updatedAt
          });
        }
      });
      inserted += rows.length;
    }
    if ((offset + size) % 10000 === 0 || offset === 0)
      console.log("Indexed " + inserted + " of " + count + " in " + Math.round(performance.now() - start) + " ms");
  }
  await storage.flushMutations();
  const rows = await storage.countByIndex("tmEntries", "languagePair", "en::tr");
  const tokens = await storage.countByIndex("tmTokenIndex", "languagePair", "en::tr");
  if (rows !== count || inserted !== count || tokens < count)
    throw Error("Incomplete preload " + JSON.stringify({ rows, tokens, inserted }));
  db.close();
  return { rows, tokens, seedAndIndexMs: Math.round(performance.now() - start) };
}

async function measure({ kind, count }) {
  const { tm, storage } = window.CatHan;
  const query = {
    sourceLang: "en",
    targetLang: "tr",
    resourceLinks: [{ type: "tm", resourceId: "main", cachedName: "Synthetic" }]
  };
  const source = "Please check your billing address before continuing.";
  const options =
    kind === "concordancePage"
      ? { ...query, query: "row", side: "source", limit: 50 }
      : kind === "concordanceRareTarget"
        ? { ...query, query: "FATURA", side: "target", limit: 50 }
        : { ...query, query: "No concordance match", side: "both", limit: 50 };
  const action =
    kind === "fragments" ? () => tm.findTmFragments({ ...query, source }) : () => tm.searchTmEntries(options);
  const round = (value) => Math.round(value * 100) / 100;
  let maximumTimerGap = 0;
  let last = performance.now();
  const sample = () => {
    const now = performance.now();
    maximumTimerGap = Math.max(maximumTimerGap, now - last);
    last = now;
  };
  const timer = setInterval(sample, 16);
  try {
    const timings = [];
    const lastId = "s" + String(count - 1).padStart(6, "0");
    let result, matchCount;
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      result = await action();
      timings.push(round(performance.now() - start));
      sample();
      const items = kind === "fragments" ? result : result.items;
      matchCount = items.length;
      const expected = kind === "concordancePage" ? 50 : kind === "concordanceNoMatch" ? 0 : 1;
      if (
        items.length !== expected ||
        (expected === 1 && (items[0].id !== lastId || items[0].target !== "fatura adresi"))
      ) {
        throw Error(
          kind +
            " incorrect result count or tail match: " +
            JSON.stringify({ matched: items.length, expected, id: items[0]?.id })
        );
      }
      if (kind === "fragments") {
        const { start, end } = items[0].positions[0];
        if (source.slice(start, end) !== "billing address") throw Error("Incorrect subsegment alignment");
      }
    }
    const warmMs = timings.slice(1);
    const output = { coldMs: timings[0], warmMs, medianWarmMs: [...warmMs].sort((a, b) => a - b)[1], matchCount };
    if (kind === "concordancePage") {
      const start = performance.now();
      const next = await tm.searchTmEntries({ ...options, cursor: result.next });
      output.nextPageMs = round(performance.now() - start);
      if (
        !result.next ||
        result.items[0]?.id !== "s000000" ||
        next.items.length !== 50 ||
        next.items[0]?.id !== "s000050" ||
        next.items.at(-1)?.id !== "s000099"
      )
        throw Error("Concordance paging skipped or repeated rows");
    }
    if (kind === "concordanceNoMatch") {
      const controller = new AbortController();
      const start = performance.now();
      const abort = setTimeout(() => controller.abort(), 10);
      const canceled = await tm.searchTmEntries({ ...options, signal: controller.signal });
      output.cancellationMs = round(performance.now() - start);
      clearTimeout(abort);
      if (!controller.signal.aborted || canceled.items.length) throw Error("In-flight cancellation failed");
    }
    sample();
    output.maxTimerGapMs = round(maximumTimerGap);
    return output;
  } finally {
    clearInterval(timer);
    (await storage.openDatabase()).close();
  }
}
