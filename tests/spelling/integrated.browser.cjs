// Real renderer smoke test. Build the renderer and stage signed dictionaries first.
// node tests/spelling/integrated.browser.cjs [catalogue directory] [offline turkish hosted temporary]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");
const playwright = require("playwright");
const root = path.resolve(__dirname, "../..");
const renderer = path.join(root, ".cache", "renderer", "production");
let stage;
const published = path.join(root, "artifacts", "spelling");
const defaultPacks = fs.existsSync(path.join(published, "index.json"))
  ? published
  : path.join(root, ".cache", "spelling-staged");

function packPath(packs, id) {
  const catalog = path.join(packs, "index.json");
  const release = JSON.parse(JSON.parse(fs.readFileSync(catalog)).payload).releases.find((x) => x.id === id);
  assert(release, "Missing " + id + " spelling pack");
  const pack = path.join(packs, "packs", release.sha256 + ".spellpack");
  assert(fs.existsSync(pack));
  return pack;
}

function prepare(packs) {
  stage = fs.mkdtempSync(path.join(root, ".cache", "integrated-spelling-"));
  // Use the same files as scripts/build-web.cjs without changing any existing distributions.
  const { webDistributionAssets } = require(path.join(renderer, "config", "production-assets.js"));
  const generated = new Set([
    "index.html",
    "config/production-assets.js",
    ...JSON.parse(fs.readFileSync(path.join(renderer, "assets.json")))
  ]);
  const files = new Map();
  for (const name of webDistributionAssets) {
    const file = path.join(stage, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(generated.has(name) ? renderer : root, name), file);
    files.set("/" + name, file);
  }
  const pack = packPath(packs, "en-us");
  files.set("/", files.get("/index.html"));
  files.set("/spelling/index.json", path.join(packs, "index.json"));
  files.set("/spelling/packs/" + path.basename(pack), pack);
  return { files, pack };
}

function serve(files) {
  const types = {
    ".js": "application/javascript",
    ".html": "text/html",
    ".css": "text/css",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png"
  };
  return http.createServer((req, res) => {
    const file = files.get(decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Content-Length": fs.statSync(file).size
    });
    fs.createReadStream(file).pipe(res);
  });
}

async function exercise(browser, url, pack, mode, desktopPage) {
  const temporary = mode === "temporary";
  const local = mode !== "hosted";
  const turkish = mode === "turkish";
  const multiple = mode === "offline";
  const mistake = turkish ? "bilgisayarr" : "worldd";
  const correct = turkish ? "bilgisayar" : "world";
  const translation = turkish ? "{{kullanıcı.bilgisayarr}} bilgisayarr." : "Hello worldd.";
  const context =
    desktopPage?.context() ||
    (await browser.newContext({ locale: "en-US", viewport: { width: 1512, height: 960 }, offline: local }));
  const page = desktopPage || (await context.newPage());
  const errors = [];
  const requests = [];
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(mode, msg.text().slice(0, 320));
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  if (temporary)
    await page.addInitScript(() => {
      // Keep LoopCAT project storage intact while simulating a browser that denies pack storage.
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...args) {
        if (name === "loopcat-spelling-v1") throw new DOMException("Test restriction", "SecurityError");
        return open.call(this, name, ...args);
      };
    });
  const manager = page.locator("#spellingManager");
  const prompt = page.locator("#spellingPrompt");
  const caption = page.locator("#spellingQa [role=status]");
  const editor = page.locator("#segmentBody .target-editor").first();
  const highlights = (word) =>
    page.waitForFunction(
      (value) => [...CSS.highlights.get("loopcat-spelling")].map((r) => r.toString()).join("|") === value,
      word
    );
  const button = (container, name) => container.getByRole("button", { name, exact: true });
  try {
    console.log(mode, "creating project");
    if (!desktopPage) await page.goto(url);
    await page.waitForFunction(() => window.CatHan?.storage && document.querySelector("#spellingPacksBtn"));
    await page.locator("#newProjectBtn").click();
    await page.locator("#projectDialog[open]").waitFor();
    await page.locator("#projectNameInput").fill("Offline spelling regression");
    await page.evaluate((turkish) => {
      document.querySelector("#sourceLangInput").value = turkish ? "en" : "tr";
      document.querySelector("#targetLangInput").value = turkish ? "tr" : "en";
      document.querySelector("#projectForm").requestSubmit();
    }, turkish);
    await page.locator("#projectHomeView").waitFor();
    await prompt.getByRole("button", { name: /^Choose a dictionary$|^Language packs$/ }).click();
    await manager.waitFor();
    await page.locator("#spellingSearch").fill(turkish ? "tr-tr" : "en-us");
    const card = manager
      .locator("article")
      .filter({ hasText: turkish ? "tr-TR" : "en-US" })
      .first();
    await card.waitFor();
    if (!turkish || (await button(card, "Use for this project").count()))
      await button(card, "Use for this project").click();
    await manager.locator(".spell-target").filter({ hasText: "Dictionary missing" }).waitFor();
    console.log(mode, "installing pack");
    if (local) {
      const chooser = page.waitForEvent("filechooser");
      await button(manager, "Install from file").click();
      await (await chooser).setFiles(pack);
    } else {
      await button(card, "Download and install").click();
    }
    await manager.locator(".spell-target").filter({ hasText: "Active" }).waitFor();
    if (temporary) await manager.locator(".spell-target").filter({ hasText: "Available for this session" }).waitFor();
    await button(manager, "Close").click();
    await prompt.waitFor({ state: "hidden" });
    console.log(mode, "importing source and editing");
    const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
    const sources = [file("source.txt", turkish ? "{{kullanıcı.bilgisayarr}} computer." : "Merhaba dünya.")];
    if (multiple) sources.push(file("two.txt", "Teşekkürler."));
    await page.locator("#projectFileImportInput").setInputFiles(sources);
    const batch = page.locator("#batchImportDialog");
    await batch.locator(".statistics-controls button").first().click();
    await page
      .locator(".file-card .file-open")
      .nth(sources.length - 1)
      .waitFor({ state: "attached" });
    await batch.evaluate((dialog) => dialog.close());
    await page.locator(".file-card .file-open").first().click();
    await editor.waitFor();
    assert.equal(await editor.evaluate((el) => el.spellcheck), false);
    const saved = (text) =>
      page.waitForFunction(
        async (value) => (await window.CatHan.storage.getAll("segments")).some((s) => s.target === value),
        text
      );
    await editor.fill(translation);
    await highlights(mistake);
    await saved(translation);
    if (multiple) {
      await page.locator("#shellFilesBtn").click();
      await page.locator(".file-card .file-open").nth(1).click();
      await editor.fill("Thanks.");
      await saved("Thanks.");
      await highlights("");
    }
    console.log(mode, "checking project spelling");
    await page.locator("#inspectorTabQuality").click();
    await page.locator(multiple ? "#refreshQualityRiskBtn" : "#scanProjectSpelling").click();
    await caption.filter({ hasText: "Spelling warnings · 1" }).waitFor();
    await page.locator("#spellingQa .spell-findings button").filter({ hasText: mistake }).click();
    const menu = page.locator(".spelling-live-menu");
    await menu.waitFor();
    await menu.getByRole("menuitem", { name: correct, exact: true }).click();
    await highlights("");
    const replacement = translation.slice(0, translation.lastIndexOf(mistake)) + correct + ".";
    await saved(replacement);
    if (turkish)
      assert.equal(await editor.locator(".target-protected-tag").getAttribute("title"), "{{kullanıcı.bilgisayarr}}");
    await page.keyboard.press("Control+z");
    await highlights(mistake);
    await saved(translation);
    console.log(mode, "reopening project");
    if (!local) {
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      assert(await page.evaluate(async () => Boolean(await caches.match("./spelling-worker.js"))));
      await context.setOffline(true);
    }
    const reloaded = await page.reload();
    if (!local)
      assert.equal(reloaded.fromServiceWorker(), true, "Offline PWA navigation must use the installed service worker");
    await page.waitForFunction(() => window.CatHan?.storage && document.querySelector("#spellingPacksBtn"));
    await page.locator(".project-tile .primary").first().click();
    await page.locator("#projectHomeView").waitFor();
    if (temporary) {
      await prompt.filter({ hasText: "Dictionary missing" }).waitFor();
    } else {
      await page.locator(".file-card .file-open").first().click();
      await editor.waitFor();
      await highlights(mistake);
      assert.equal(await prompt.isVisible(), false);
      if (multiple) {
        for (const scope of ["project", "personal", "ignore"]) {
          console.log(mode, "checking", scope);
          await page.locator("#inspectorTabQuality").click();
          await page.locator("#scanProjectSpelling").click();
          await page.locator("#spellingQa .spell-findings button").filter({ hasText: mistake }).click();
          await menu.locator('[data-action="' + scope + '"]').click();
          await highlights("");
          await page.locator("#scanProjectSpelling").click();
          await caption.filter({ hasText: "No spelling warnings" }).waitFor();
          if (scope === "ignore") break;
          await button(page.locator("#spellingQa"), "Language packs").click();
          await button(manager, scope === "project" ? "Project dictionary" : "Personal dictionary").click();
          await manager.locator(".spell-word button").click();
          await manager.locator(".spell-empty").waitFor();
          await button(manager, "Close").click();
          await highlights(mistake);
        }
        console.log(mode, "checking pagination and repeated words");
        const repeated = (mistake + " ").repeat(100);
        await editor.fill(repeated + mistake + ".");
        await saved(repeated + mistake + ".");
        await page.locator("#scanProjectSpelling").click();
        await caption.filter({ hasText: "Spelling warnings · 101" }).waitFor();
        const results = page.locator("#spellingQa");
        for (let i = 0; i < 5; i++) await button(results, "Next").click();
        await results.locator(".spell-findings button").click();
        await menu.getByRole("menuitem", { name: correct, exact: true }).click();
        await saved(repeated + correct + ".");
      }
    }
    if (local) assert.deepEqual(requests, []);
    else assert.equal(requests.filter((url) => url.endsWith(".spellpack")).length, 1);
    assert.deepEqual(errors, []);
    console.log(mode, "passed");
  } catch (error) {
    console.error(
      mode,
      errors,
      await page.evaluate(() => ({
        dialogs: [...document.querySelectorAll("dialog[open]")].map((d) => d.id),
        status: ["#spellingPrompt", ".spell-target", ".spell-status", "#spellingQa", "#statusText"].map((key) => [
          key,
          document.querySelector(key)?.innerText.slice(0, 240)
        ]),
        target: document.querySelector(".target-editor")?.value,
        highlights: [...(CSS.highlights.get("loopcat-spelling") || [])].map((r) => r.toString())
      }))
    );
    const screenshot = path.join(root, ".cache", mode + "-spelling.png");
    await page.screenshot({ path: screenshot });
    console.error("Screenshot", screenshot);
    throw error;
  } finally {
    if (!desktopPage) await context.close();
  }
}

async function testDesktop(app, packs = defaultPacks) {
  await exercise(null, null, packPath(packs, "en-us"), "desktop", await app.firstWindow());
}

async function main() {
  const packs = path.resolve(process.argv[2] || defaultPacks);
  const { files, pack } = prepare(packs);
  const engine = playwright[process.env.LOOPCAT_TEST_BROWSER || "chromium"];
  const browser = await engine.launch({
    headless: true,
    channel:
      process.env.LOOPCAT_BROWSER_CHANNEL ||
      (engine === playwright.chromium && !fs.existsSync(engine.executablePath()) ? "chrome" : undefined)
  });
  const server = serve(files);
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    // A release test can point at an extracted artifact. Hosted assets still
    // use the generated manifest because they need a loopback pack server.
    const extracted = process.env.LOOPCAT_SPELLING_EXTRACTED || stage;
    const file = pathToFileURL(path.resolve(extracted, "index.html")).href;
    const hosted = "http://127.0.0.1:" + server.address().port + "/index.html";
    const all = ["offline", "turkish", "hosted", "temporary"];
    const modes = process.argv.length > 3 ? process.argv.slice(3) : all;
    for (const mode of modes) assert(all.includes(mode), "Unknown spelling test mode");
    for (const mode of modes)
      await exercise(
        browser,
        mode === "hosted" ? hosted : file,
        mode === "turkish" ? packPath(packs, "tr-tr") : pack,
        mode
      );
  } finally {
    server.close();
    await browser.close();
    const temp = fs.realpathSync(stage);
    assert.equal(path.dirname(temp), fs.realpathSync(path.join(root, ".cache")));
    assert.match(path.basename(temp), /^integrated-spelling-[A-Za-z0-9]{6}$/);
    fs.rmSync(temp, { recursive: true });
  }
}
module.exports = { testDesktop };
if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
