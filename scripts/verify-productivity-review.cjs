/* Isolated renderer integration test. --native uses a new Word instance on a generated fixture only. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { chromium } = require("playwright");
const { build } = require("esbuild");
const root = path.resolve(__dirname, "..");
const native = process.argv.includes("--native");

async function makeReturn(exported) {
  if (native) {
    if (process.platform !== "win32") throw Error("Microsoft Word on Windows is required.");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-word-review-"));
    const input = path.join(dir, "fixture.docx"),
      output = path.join(dir, "returned.docx");
    fs.writeFileSync(input, exported);
    const result = spawnSync(
      process.env.LOOPCAT_POWERSHELL || "pwsh.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-File",
        path.join(root, "scripts/productivity-word-native.ps1"),
        "-Directory",
        dir
      ],
      { windowsHide: true, stdio: "inherit", timeout: 60000 }
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
    const bytes = fs.readFileSync(output);
    fs.unlinkSync(output);
    fs.unlinkSync(input);
    fs.rmdirSync(dir);
    return bytes;
  }
  const { readEntries } = await import("../src/features/import-export/archive-adapter.js");
  const { ZipWriter, BlobWriter, TextReader } = await import("@zip.js/zip.js");
  const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  for (const [name, entry] of await readEntries(new Blob([exported]))) {
    let text = new TextDecoder().decode(entry.data);
    if (name === "word/document.xml") {
      text = text.replace(
        '<w:r><w:t xml:space="preserve">First test</w:t></w:r>',
        '<w:del w:id="2" w:author="Editor"><w:r><w:delText>First</w:delText></w:r></w:del>' +
          '<w:ins w:id="3" w:author="Editor"><w:r><w:t>Revised</w:t></w:r></w:ins>' +
          '<w:r><w:t xml:space="preserve"> test</w:t><w:commentReference w:id="1"/></w:r>'
      );
    }
    if (name === "word/comments.xml") {
      text = text.replace(
        "</w:comments>",
        '<w:comment w:id="1" w:author="Client"><w:p><w:r><w:t>Word comment</w:t></w:r></w:p></w:comment></w:comments>'
      );
    }
    await zip.add(name, new TextReader(text));
  }
  return Buffer.from(await (await zip.close()).arrayBuffer());
}

async function main() {
  const bundle = await build({
    bundle: true,
    format: "iife",
    write: false,
    stdin: {
      resolveDir: root,
      contents: `
    import {installProductivityReview} from "./src/features/quality/productivity-review.js";
    import {createSegmentTargetStateService} from "./src/features/editor/segment-target-state-service.js";
    import {createProductivityBatch} from "./src/features/productivity/batch.js";
    import {createCommandBus} from "./src/commands/command-bus.js";
    import {createUndoStore} from "./src/commands/undo-store.js";
    const project={id:"p",sourceLang:"en",targetLang:"tr"};
    const segments=["First test","Çiçek & مرحبا\\t  ",""].map((target,index)=>({
      id:"s"+index,projectId:"p",documentId:"doc",documentName:"test.json",source:"Hello",target,status:target?"confirmed":"empty",revision:1,
      comments:index===1?[{body:"Open",id:"original",state:"open"}]:[]
    }));
    const session={getProject:()=>project,getSegments:()=>segments};
    const noop=()=>{};
    const state=createSegmentTargetStateService({
      getSegments:session.getSegments,createId:()=>crypto.randomUUID(),nowIso:()=>new Date().toISOString(),nowMs:Date.now,clone:structuredClone,invalidateFilters:noop
    });
    const tags={missing:()=>[],sourceTags:()=>[],targetTags:()=>[]};
    const bus=createCommandBus({undoStore:createUndoStore()});
    const apply=createProductivityBatch({session,state,tags,bus,activeId:()=>segments[0].id,flush:noop,refresh:noop,
      getMany:(_,ids)=>structuredClone(ids.map(id=>segments.find(s=>s.id===id))),
      save:(_,options)=>options.assertCurrent(),
      restore:(patches,{segmentIds})=>patches.forEach((patch,i)=>state.applyPatch(segments.find(s=>s.id===segmentIds[i]),patch))
    });
    window.test={project,segments,bus};
    installProductivityReview({document,session,apply,tags,translate:v=>v,reason:v=>v,date:v=>v,status:noop,
      active:()=>segments[0],current:session.getSegments,filtered:session.getSegments,selected:()=>["s0"],
      saveBaseline:(_,b)=>{project.wordReviews=[b]},flush:noop,choose:()=>null,
      download:(_,blob)=>{window.test.output=blob}
    });
  `
    }
  });
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.LOOPCAT_BROWSER_CHANNEL || (fs.existsSync(chromium.executablePath()) ? undefined : "chrome")
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<button id="wordReviewExport">Export</button><button id="wordReviewImport">Import</button><button id="compareRevisions">History</button>'
      })
    );
    await page.goto("https://loopcat.invalid/");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    for (const sheet of [
      "styles.css",
      "src/ui/tokens.css",
      "src/styles/productivity.css",
      "src/styles/productivity-review.css"
    ]) {
      await page.addStyleTag({ path: path.join(root, sheet) });
    }
    const button = (name) => page.getByRole("button", { name, exact: true });
    const current = () => page.evaluate(() => window.test.segments[0]);
    const noModal = async () => {
      await page.locator("dialog").waitFor({ state: "detached" });
    };
    try {
      await page.click("#wordReviewExport");
      await page.getByLabel("Include open comments and author names").check();
      await button("Export for Word review").click();
      await noModal();
      const exported = await page.evaluate(async () =>
        Array.from(new Uint8Array(await window.test.output.arrayBuffer()))
      );
      const returned = await makeReturn(Buffer.from(exported));
      async function openReturn() {
        await page.click("#wordReviewImport");
        assert.ok(await page.locator('dialog input[type="file"]').isVisible());
        await page.locator('dialog input[type="file"]').setInputFiles({
          name: "review.docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buffer: returned
        });
        await button("Compare changes").click();
        await page.locator(".review-word-card").first().waitFor();
      }
      await openReturn();
      assert.equal(await page.locator(".review-word-card").count(), 1);
      const edits = page.locator(".review-edits input");
      assert.ok((await edits.count()) >= 2);
      await edits.first().check();
      const proposal = page.locator(".review-proposal p");
      assert.notEqual(await proposal.textContent(), "Revised test");
      assert.notEqual(await proposal.textContent(), "First test");
      for (const check of await edits.all()) await check.check();
      assert.equal(await proposal.textContent(), "Revised test");
      await page.getByLabel("Add comment", { exact: true }).check();
      await page.getByLabel("Revision note", { exact: true }).fill("Client edits");
      await button("Apply selected changes").click();
      await noModal();
      const applied = await current();
      assert.equal(applied.target, "Revised test");
      assert.equal(applied.comments[0].body, "Word comment");
      assert.equal(applied.targetHistory[0].revisionNote, "Client edits");
      assert.equal(applied.status, "draft");
      await page.evaluate(() => window.test.bus.undo("p"));
      assert.equal((await current()).target, "First test");
      assert.deepEqual((await current()).comments, []);
      await page.evaluate(() => window.test.bus.redo("p"));
      assert.equal((await current()).target, "Revised test");
      await openReturn();
      assert.equal(await page.getByLabel("Add comment", { exact: true }).count(), 0);
      assert.equal(await edits.first().isDisabled(), true);
      await button("Close").click();
      await page.click("#compareRevisions");
      await page.getByLabel("Earlier revision", { exact: true }).selectOption("1");
      await page.getByLabel("Revision note", { exact: true }).first().fill("Revised note");
      await button("Save revision note").click();
      await noModal();
      assert.equal((await current()).targetHistory[0].revisionNote, "Revised note");
      await page.click("#compareRevisions");
      await button("Resolve comment").click();
      await noModal();
      assert.equal((await current()).comments[0].state, "resolved");
      await page.click("#compareRevisions");
      await button("Restore as draft").click();
      await noModal();
      assert.equal((await current()).target, "First test");
      assert.equal((await current()).targetHistory.length, 2);
      await page.evaluate(() => window.test.bus.undo("p"));
      assert.equal((await current()).target, "Revised test");
      await page.click("#compareRevisions");
      await page.evaluate(() => (window.test.segments[0].target = "New local edit"));
      await button("Restore as draft").click();
      await page.getByText("A segment changed. Review the selection again.").waitFor();
      assert.equal((await current()).target, "New local edit");
      assert.deepEqual(errors, []);
      console.log(
        "PASS Word review UI, tracked decisions, comments, notes, restore, Undo/Redo, stale preview" +
          (native ? " (Microsoft Word return)" : "")
      );
    } catch (error) {
      console.error(errors, await page.locator(".pt-error").allTextContents());
      throw error;
    }
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
