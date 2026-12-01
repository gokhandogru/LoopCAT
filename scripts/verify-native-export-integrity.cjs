/* Synthetic native exports in a sandboxed renderer; never opens user projects. */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  if (process.argv.includes("--edge")) {
    runEdge().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
    return;
  }
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
app.setPath("userData", path.join(root, "tmp", `native-export-integrity-${process.pid}`));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  let win;
  try {
    win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    await win.loadURL("about:blank");
    const requests = [];
    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      if (/^https?:/.test(details.url)) requests.push(details.url);
      callback({ cancel: /^https?:/.test(details.url) });
    });
    await win.webContents.executeJavaScript("window.CatHan = {};");
    for (const file of ["encoding.js", "protected-tags.js", "localization.js", "xliff.js"]) {
      await win.webContents.executeJavaScript(fs.readFileSync(path.join(root, file), "utf8"));
    }
    const safeHtml = require("esbuild").buildSync({
      entryPoints: [path.join(root, "src/security/safe-html.js")],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "productionSafeHtml"
    }).outputFiles[0].text;
    await win.webContents.executeJavaScript(
      safeHtml +
        ";window.CatHan.appRuntime={safeHtml:{trusted:productionSafeHtml.asTrustedHtml,fragment:productionSafeHtml.sanitizedFragment}};void 0;"
    );
    const results = await win.webContents.executeJavaScript(`(${checks.toString()})()`);
    results.push({
      name: "HTML import/export never requests original or translated external resources",
      ...(requests.length ? { error: JSON.stringify(requests) } : {})
    });
    for (const result of results)
      console.log(
        `${result.error ? "FAIL" : "PASS"} ${result.name}${result.error ? ": " + result.error : ""}${result.detail ? ": " + JSON.stringify(result.detail) : ""}`
      );
    const directory = path.join(root, "test-artifacts", "file-formats");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "native-export-integrity.json"), JSON.stringify(results, null, 2));
    app.exit(results.some((result) => result.error) ? 1 : 0);
  } catch (error) {
    console.error(error);
    if (win) win.destroy();
    app.exit(1);
  }
});

async function runEdge() {
  const browser = await require("playwright").chromium.launch({ headless: true, channel: "msedge" });
  try {
    const page = await browser.newPage();
    const requests = [];
    await page.route("**/*", (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.goto("about:blank");
    await page.evaluate(() => {
      window.CatHan = {};
    });
    for (const file of ["encoding.js", "protected-tags.js", "localization.js", "xliff.js"])
      await page.addScriptTag({ content: fs.readFileSync(path.join(root, file), "utf8") });
    const safeHtml = require("esbuild").buildSync({
      entryPoints: [path.join(root, "src/security/safe-html.js")],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "productionSafeHtml"
    }).outputFiles[0].text;
    await page.addScriptTag({
      content:
        safeHtml +
        ";window.CatHan.appRuntime={safeHtml:{trusted:productionSafeHtml.asTrustedHtml,fragment:productionSafeHtml.sanitizedFragment}};"
    });
    const results = await page.evaluate(checks);
    results.push({
      name: "HTML import/export never requests original or translated external resources",
      ...(requests.length ? { error: JSON.stringify(requests) } : {})
    });
    for (const result of results)
      console.log(
        `${result.error ? "FAIL" : "PASS"} ${result.name}${result.error ? ": " + result.error : ""}${result.detail ? ": " + JSON.stringify(result.detail) : ""}`
      );
    const directory = path.join(root, "test-artifacts", "file-formats");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "native-export-integrity.json"), JSON.stringify(results, null, 2));
    if (results.some((result) => result.error)) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

async function checks() {
  const { localization, xliff, encoding } = window.CatHan;
  const results = [];
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const test = async (name, action) => {
    try {
      results.push({ name, detail: await action() });
    } catch (error) {
      results.push({ name, error: error.message });
    }
  };
  const parseHtml = (source) => localization.parseLocalizationFile(new File([source], "page.html"));
  const project = { sourceLang: "en", targetLang: "tr" };
  const fixture = (version, declaration = "UTF-8") =>
    `<?xml version="1.0" encoding="${declaration}"?>` +
    (version === "1.2"
      ? '<xliff version="1.2"><file original="a" source-language="en" target-language="tr"><body><trans-unit id="u"><source>Hello</source><target state="translated">Original</target></trans-unit></body></file></xliff>'
      : `<xliff xmlns="urn:oasis:names:tc:xliff:document:${version === "2.2" ? "2.2" : "2.0"}" version="${version}" srcLang="en" trgLang="tr"><file id="f"><unit id="u"><segment id="s" state="translated"><source>Hello</source><target>Original</target></segment></unit></file></xliff>`);

  await test("HTML production export preserves original attributes and nested markup", async () => {
    const source =
      '<html lang="en"><head><title>Document</title></head><body><p>Click <a href="http://example.invalid/link" target="_blank" style="color:red">here <b>now</b></a><span lang="fr" style="font-weight:bold">Bonjour</span><img src="https://example.invalid/image" width="100" height="50" alt="Logo"></p></body></html>';
    for (const translated of [false, true]) {
      const parsed = await parseHtml(source);
      parsed.segments.forEach((segment) => {
        segment.target = translated
          ? segment.text.replaceAll("Click", "Visit").replaceAll("Bonjour", "Merhaba").replaceAll("Logo", "Brand")
          : segment.text;
      });
      const output = await localization.buildLocalizationFile("html", parsed.segments, parsed.structure);
      const doc = new DOMParser().parseFromString(output, "text/html");
      for (const [selector, name, value] of [
        ["a", "href", "http://example.invalid/link"],
        ["a", "target", "_blank"],
        ["a", "style", "color:red"],
        ["span", "lang", "fr"],
        ["span", "style", "font-weight:bold"],
        ["img", "src", "https://example.invalid/image"],
        ["img", "width", "100"],
        ["img", "height", "50"]
      ])
        assert(doc.querySelector(selector)?.getAttribute(name) === value, `${selector}[${name}] changed`);
      assert(doc.querySelector("a b")?.textContent === "now", "Nested inline structure changed");
      assert(doc.querySelector("span").textContent === (translated ? "Merhaba" : "Bonjour"), "Translated text missing");
      assert(
        doc.querySelector("img").getAttribute("alt") === (translated ? "Brand" : "Logo"),
        "Translated attribute missing"
      );
    }
  });
  await test("HTML rejects injected or altered protected markup and keeps UI sanitization strict", async () => {
    for (const target of [
      "Hello <script>window.nativeExportExecuted=true</script>",
      'Hello <img src="https://example.invalid/injected" onerror="window.nativeExportExecuted=true">',
      'Hello <a href="javascript:alert(1)">link</a>',
      'Hello <a href="/keep" onclick="alert(1)">link</a>',
      'Hello <a href="/changed">link</a>',
      "Hello link"
    ]) {
      const parsed = await parseHtml('<p>Hello <a href="/keep">link</a></p>');
      parsed.segments[0].target = target;
      let failed = false;
      try {
        await localization.buildLocalizationFile("html", parsed.segments, parsed.structure);
      } catch {
        failed = true;
      }
      assert(failed, `Accepted altered protected markup: ${target}`);
    }
    assert(!window.nativeExportExecuted, "Translated code executed");
    const fragment = window.CatHan.appRuntime.safeHtml.fragment(
      '<span style="color:red" onclick="alert(1)">text</span><script>alert(1)</script>'
    );
    assert(
      !fragment.querySelector("script") &&
        !fragment.querySelector("span").hasAttribute("style") &&
        !fragment.querySelector("span").hasAttribute("onclick"),
      "UI sanitizer weakened"
    );
  });
  await test("Native XLIFF downloads preserve encoding, BOM, Unicode and states", async () => {
    let cases = 0;
    for (const version of ["1.2", "2.0", "2.1", "2.2"])
      for (const name of ["utf-8", "utf-16le", "utf-16be"])
        for (const bom of [false, true])
          for (const changed of [false, true]) {
            const source = encoding.encodeText(fixture(version, name.toUpperCase()), { encoding: name, bom }).content;
            const parsed = await xliff.parseXliffFile(new File([source], "source.xlf"));
            if (changed) parsed.segments[0].target = "Günaydın 日本語 😀";
            const content = xliff.buildTargetXliff(project, parsed.segments, parsed.structure, { output: "bytes" });
            assert(content instanceof Uint8Array, "Native download must contain encoded bytes");
            const downloaded = new File([content], "download.xlf");
            const decoded = encoding.decodeTextBytes(new Uint8Array(await downloaded.arrayBuffer()));
            assert(decoded.encoding === name && decoded.bom === bom, `${name}/${bom}: byte encoding or BOM changed`);
            assert(
              decoded.text.match(/^<\?xml[^?]*encoding=["']([^"']+)/i)?.[1].toLowerCase() === name,
              "Declaration differs from bytes"
            );
            const reopened = await xliff.parseXliffFile(downloaded);
            assert(
              reopened.segments[0].target === (changed ? "Günaydın 日本語 😀" : "Original"),
              "Downloaded translation changed"
            );
            assert(reopened.segments[0].status === parsed.segments[0].status, "Existing status changed");
            cases++;
          }
    return { cases };
  });
  await test("Native XLIFF Unicode fallback updates legacy declaration", async () => {
    const bytes = encoding.encodeText(fixture("1.2", "windows-1252"), "windows-1252").content;
    const parsed = await xliff.parseXliffFile(new File([bytes], "legacy.xlf"));
    parsed.segments[0].target = "日本語 😀";
    const output = xliff.buildTargetXliff(project, parsed.segments, parsed.structure, { output: "bytes" });
    const decoded = encoding.decodeTextBytes(output);
    assert(
      decoded.encoding === "utf-8" && /encoding="UTF-8"/.test(decoded.text),
      "Fallback declaration or bytes incorrect"
    );
    assert(
      (await xliff.parseXliffFile(new File([output], "fallback.xlf"))).segments[0].target === "日本語 😀",
      "Fallback translation lost"
    );
  });
  await test("Native XLIFF identity distinguishes repeated unit and marker IDs across files", () => {
    const source =
      '<xliff version="1.2">' +
      ["a", "b"]
        .map(
          (name) =>
            `<file original="${name}"><body><trans-unit id="same"><source>First Second</source><seg-source><mrk mtype="seg" mid="1">First</mrk><mrk mtype="seg" mid="2">Second</mrk></seg-source><target><mrk mtype="seg" mid="1">One</mrk><mrk mtype="seg" mid="2">Two</mrk></target></trans-unit></body></file>`
        )
        .join("") +
      "</xliff>";
    const parsed = xliff.parseXliffText(source, "multi.xlf", { splitBilingualBlocks: false });
    parsed.segments.forEach((segment, index) => {
      segment.target = `Target ${index}`;
    });
    const output = xliff.buildTargetXliff(project, [...parsed.segments].reverse(), parsed.structure);
    assert(
      xliff
        .parseXliffText(output, "out.xlf", { splitBilingualBlocks: false })
        .segments.every((segment, index) => segment.target === `Target ${index}`),
      "Repeated native IDs collapsed"
    );
    const legacy = xliff.parseXliffText(
      '<xliff version="1.2"><file original="a"><body><trans-unit id="u"><source>Hello</source><target>Old</target></trans-unit></body></file></xliff>'
    );
    delete legacy.segments[0].structure.unitIndex;
    legacy.segments[0].target = "Legacy translated";
    assert(
      xliff.parseXliffText(xliff.buildTargetXliff(project, legacy.segments, legacy.structure)).segments[0].target ===
        "Legacy translated",
      "Legacy unit-ID fallback changed"
    );
    const two = xliff.parseXliffText(
      '<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="tr">' +
        ["a", "b"]
          .map(
            (id) =>
              `<file id="${id}"><unit id="same"><segment id="same"><source>Hello</source><target>Original</target></segment></unit></file>`
          )
          .join("") +
        "</xliff>"
    );
    two.segments.forEach((segment, index) => {
      segment.target = `File ${index}`;
    });
    for (const nativeIndexes of [true, false]) {
      const rows = structuredClone(two.segments).reverse();
      if (!nativeIndexes)
        rows.forEach((row) => {
          delete row.structure.unitIndex;
          delete row.structure.segmentIndex;
        });
      const result = xliff.parseXliffText(xliff.buildTargetXliff(project, rows, two.structure));
      assert(
        result.segments.every((segment, index) => segment.target === `File ${index}`),
        "XLIFF 2 repeated IDs or legacy identity collapsed"
      );
    }
  });
  await test("Native XLIFF lookup work grows linearly", async () => {
    const measurements = [];
    for (const count of [2000, 8000, 16000]) {
      const source =
        '<xliff version="1.2"><file original="a"><body>' +
        Array.from(
          { length: count },
          (_, index) => `<trans-unit id="${index}"><source>Hello</source><target>Old</target></trans-unit>`
        ).join("") +
        "</body></file></xliff>";
      const parsed = xliff.parseXliffText(source, "scale.xlf", { splitBilingualBlocks: false });
      let reads = 0;
      parsed.segments.forEach((segment) => {
        const index = segment.structure.unitIndex;
        Object.defineProperty(segment.structure, "unitIndex", {
          get() {
            reads++;
            return index;
          }
        });
      });
      const samples = [];
      const eventLoopSamples = [];
      for (let repeat = 0; repeat < 3; repeat++) {
        const started = performance.now();
        const nextTurn = new Promise((resolve) => {
          setTimeout(() => resolve(Math.round(performance.now() - started)), 0);
        });
        xliff.buildTargetXliff(project, parsed.segments, parsed.structure);
        samples.push(Math.round(performance.now() - started));
        eventLoopSamples.push(await nextTurn);
      }
      measurements.push({
        count,
        reads,
        medianMilliseconds: [...samples].sort((a, b) => a - b)[1],
        samples,
        medianEventLoopMilliseconds: [...eventLoopSamples].sort((a, b) => a - b)[1],
        eventLoopSamples
      });
      assert(reads <= count * 12, `Lookup scanned ${reads} unit indexes for ${count} rows`);
    }
    return measurements;
  });
  return results;
}
