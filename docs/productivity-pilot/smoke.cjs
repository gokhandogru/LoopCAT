// Optional developer check from this checkout. Running the kit needs only a browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
async function main() {
  const { readEntries } = await import("../../src/features/import-export/archive-adapter.js");
  const browser = await chromium.launch({
    channel: process.env.LOOPCAT_BROWSER_CHANNEL || (fs.existsSync(chromium.executablePath()) ? undefined : "chrome")
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push("Network access attempted");
    });
    page.setDefaultTimeout(4000);
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.join(__dirname, "index.html")).href);
    assert.ok(await page.isDisabled("#begin"));
    const parser = await browser.newPage();
    await parser.evaluate(() => {
      window.CatHan = { storage: { makeId: () => String(Math.random()) } };
    });
    for (const name of ["xliff.js", "qa.js", "tmx.js"])
      await parser.addScriptTag({ path: path.resolve(__dirname, "../..", name) });
    for (let task = 0; task < 7; task++)
      for (const set of ["A", "B"]) {
        const bytes = await page.evaluate(
          async ([task, set]) => Array.from(new Uint8Array(await fixtureZip(kit.files(task, set)).arrayBuffer())),
          [task, set]
        );
        const entries = await readEntries(new Blob([Uint8Array.from(bytes)]));
        assert.ok(entries.size > 1);
        const xml = [...entries]
          .filter(([key]) => key.endsWith(".xlf"))
          .map(([key, { data }]) => [key, new TextDecoder().decode(data)]);
        const rows = await parser.evaluate(
          (files) => files.flatMap(([key, data]) => window.CatHan.xliff.parseXliffText(data, key).segments),
          xml
        );
        assert.equal(rows.length, [31, 20, 25, 150, 4, 0, 0][task]);
        if (task === 0) assert.equal(rows.filter((row) => row.comment.startsWith("Status")).length, 5);
        if (task === 1) assert.equal(entries.get("interface.png").data[0], 137);
        if (task === 2 || task === 5) {
          const tmx = new TextDecoder().decode(entries.get("reference.tmx").data);
          assert.equal(
            await parser.evaluate(
              (text) =>
                window.CatHan.tmx.parseTmx(text, { sourceLang: "en", targetLang: "tr", tmName: "Pilot" }).length,
              tmx
            ),
            task === 2 ? 25 : 1
          );
        }
        if (task === 3) {
          assert.equal(xml.length, 12);
          const types = await parser.evaluate(
            (rows) =>
              window.CatHan.qa.runQaChecks(rows.map((s) => ({ ...s, source: s.text ?? s.source }))).map((c) => c.type),
            rows
          );
          assert.equal(types.length, 150);
          for (const type of ["number", "punctuation", "copy"])
            assert.equal(types.filter((t) => t === type).length, 50);
        }
        if (task === 6)
          assert.equal(new TextDecoder().decode(entries.get("scoring-key.tsv").data).split("\n").length, 12);
      }
    await page.check("#consent");
    await page.click("#begin");
    await page.evaluate(() => {
      for (let i = 0; i < 14; i++) {
        el("start").click();
        el("start").click();
        el("start").click();
        el("stop").click();
        for (const [id, , limit] of fields)
          el("count-" + id).value = String(id === "extra" || id === "errors" ? 0 : limit || 1);
        if (i === 0) {
          el("count-exceptions").value = "0";
          el("quality").value = "pass";
          el("score").requestSubmit();
          if (trials.length) throw Error("Blocking failure marked successful");
          el("count-exceptions").value = "5";
        }
        el("quality").value = i === 13 ? "blocked" : "pass";
        el("score").requestSubmit();
      }
    });
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
    const data = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    assert.equal(data.trials.length, 14);
    assert.ok(data.complete);
    assert.equal(data.trials[13].outcome, "blocked");
    for (let i = 0; i < 14; i += 2) {
      const [a, b] = data.trials.slice(i);
      assert.equal(a.task, b.task);
      assert.notEqual(a.variant, b.variant);
      assert.notEqual(a.build, b.build);
      assert.equal(typeof a.elapsedMs, "number");
    }
    assert.ok(!/Maple|Cedar|Hello|timestamp|userAgent/.test(JSON.stringify(data)));
    const summarize = require("./summarize.cjs");
    const stats = summarize([data]);
    assert.equal(stats.length, 7);
    assert.equal(stats[0].pairs, 1);
    assert.equal(stats[6].decision, "BLOCK");
    assert.equal(summarize([{ ...data, trials: data.trials.slice(0, 1) }])[0].decision, "HOLD");
    assert.throws(() => summarize([{ ...data, group: "unsafe" }]));
    page.once("dialog", (dialog) => dialog.accept());
    await page.click("#reset");
    assert.ok(await page.isDisabled("#begin"));
    assert.equal(await page.evaluate(() => trials.length), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS offline pilot: 14 fixture archives, XLIFF, TMX, 2 × 150 QA findings, consent, matched trials, timer, blocker gate, local export and erase."
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
