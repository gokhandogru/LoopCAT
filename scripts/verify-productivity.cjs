/* Productivity regression in a hidden, isolated production renderer. */
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
setTimeout(() => {
  console.error("Productivity workflow timed out");
  app.exit(1);
}, 180000).unref();
app.setPath("userData", path.join(root, "tmp", `productivity-profile-${process.pid}`));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
let server, win;
const evaluate = (source) => win.webContents.executeJavaScript(source, true);
async function capture(name) {
  // capturePage can return the previous frame in a hidden window.
  await win.webContents.capturePage();
  await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  await new Promise((resolve) => setTimeout(resolve, 300));
  const dir = path.join(root, "test-artifacts", "productivity-ui");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name + ".png"), (await win.webContents.capturePage()).toPNG());
}
const run = (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`);
async function wait(expression, label) {
  console.log("Checking:", label);
  const until = Date.now() + (label === "startup" ? 55000 : 16000);
  while (Date.now() < until) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error("Timed out: " + label);
}

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  try {
    const production = path.join(root, ".cache/renderer/production");
    server = http.createServer((req, res) => {
      const relative = decodeURIComponent(req.url.split("?")[0]).replace(/^\//, "") || "index.html";
      const resolved = path.resolve(root, relative);
      if (!resolved.startsWith(root + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      const generated = path.join(production, relative);
      try {
        res.setHeader(
          "Content-Type",
          {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".svg": "image/svg+xml",
            ".png": "image/png"
          }[path.extname(relative)] || "application/octet-stream"
        );
        res.end(fs.readFileSync(fs.existsSync(generated) ? generated : resolved));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    win = new BrowserWindow({
      show: false,
      width: 1360,
      height: 960,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
    });
    console.log("Loading isolated renderer");
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") console.error(event.message);
    });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
    await wait("!!document.querySelector('#statisticsBtn')", "startup");

    await evaluate("document.querySelector('#newProjectBtn').click()");
    await wait("document.querySelector('#projectDialog').open", "project dialog");
    await evaluate(
      "document.querySelector('#projectNameInput').value='Productivity pilot'; document.querySelector('#sourceLangInput').value='en'; document.querySelector('#targetLangInput').value='de'; document.querySelector('#projectForm').requestSubmit()"
    );
    await wait(
      "!document.querySelector('#projectDialog').open && !document.querySelector('#projectHomeView').classList.contains('hidden')",
      "project created"
    );
    await evaluate(`window.confirm=()=>true;
      window.$pt=(text)=>[...document.querySelectorAll('dialog.pt-dialog[open] button')].find(b=>b.textContent.startsWith(text));
      window.$field=label=>document.querySelector('dialog.pt-dialog [aria-label="'+label+'"]');
      window.$rows=()=>window.CatHan.storage.getAll("segments");
      window.$upload=(input,files)=>{
        const transfer=new DataTransfer();
        files.forEach(([text,name])=>transfer.items.add(new File([text],name)));
        input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      };
      $upload(document.querySelector("#projectFileImportInput"),[["Open.\\n\\nOpen.\\n\\nOpen.","first.txt"],["Open.\\n\\nClose.","second.txt"]]);`);
    await wait(
      "[...document.querySelectorAll('#batchImportDialog button')].some(b=>b.textContent==='Import ready files' && !b.disabled)",
      "batch review"
    );
    await evaluate(
      "[...document.querySelectorAll('#batchImportDialog button')].find(b=>b.textContent==='Import ready files').click()"
    );
    await wait(
      "document.querySelector('#batchImportDialog [role=status]').textContent.includes('2 imported')",
      "import finished"
    );
    await evaluate(
      "[...document.querySelectorAll('#batchImportDialog button')].find(b=>b.textContent==='Close').click()"
    );
    console.log("Sources", await evaluate("$rows().then(rows=>rows.map(s=>s.source))"));
    await evaluate("document.querySelector('.file-open').click()");
    await wait("document.querySelector('.target-editor')", "editor");
    await evaluate(
      `{const target=document.querySelector('.target-editor');target.focus();target.value="Öffnen.";target.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:"Öffnen."}));document.querySelector('#confirmBtn').click();}`
    );
    await evaluate("document.querySelector('#wordReviewImport').click()");
    await wait("$field('Returned Word review')?.getBoundingClientRect().width > 100", "visible Word return picker");
    await evaluate("$pt('Close').click()");
    await wait("!!document.querySelector('#reviewRepetitions')", "repetition invitation");
    await evaluate("document.querySelector('#reviewRepetitions').click()");
    await wait("$pt('Apply as drafts') && !$pt('Apply as drafts').disabled", "repetition review");
    await capture("repetitions");
    await evaluate("$pt('Apply as drafts').click()");
    await wait(
      "$rows().then(rows=>rows.some(s=>s.reuseOrigin?.reason==='repetition' && s.status==='draft'))",
      "repetitions persisted"
    );
    await wait(
      "!document.querySelector('#undoBtn').disabled && !document.querySelector('.pt-dialog[open]')",
      "undo enabled"
    );
    await evaluate("document.querySelector('#undoBtn').click()");
    await wait("$rows().then(rows=>rows.filter(s=>s.target).length===1)", "draft undo preserves seed");
    await wait("!document.querySelector('#redoBtn').disabled", "redo enabled");
    await evaluate("document.querySelector('#redoBtn').click()");
    await wait("$rows().then(rows=>rows.filter(s=>s.target).length>1)", "draft redo");
    await evaluate("document.querySelector('#productivityQA').click(); $pt('Run QA checks').click()");
    await wait("document.querySelector('.pt-body .pt-item')", "QA results");
    await capture("qa");
    await evaluate("$field('View name').value='Unfinished';$pt('Save view').click()");
    await wait(
      "window.CatHan.storage.getAll('projects').then(rows=>rows[0].savedViews?.[0]?.name==='Unfinished')",
      "saved QA view"
    );
    await wait("$field('Saved views')?.options.length===2", "view refreshed");
    await evaluate(
      "document.querySelector('.pt-dialog[open]').close();document.querySelector('#projectFilesBtn').click()"
    );
    await wait("!document.querySelector('#projectHomeView').classList.contains('hidden')", "back to files");
    await evaluate("document.querySelector('#exportTranslatedFiles').click();$pt('Check files').click()");
    await wait("$pt('Save ZIP')", "two native files staged");
    await wait(
      "[...document.querySelectorAll('.pt-dialog[open] details')].some(d=>d.textContent.includes('export source text'))",
      "staged fallback warning"
    );
    await capture("delivery");
    await evaluate(`window.showSaveFilePicker = async () => ({
      createWritable: async () => new WritableStream({write(bytes){window.savedDelivery = new Blob([bytes]);}}),
      getFile: async ()=>window.savedDelivery
    });
    $pt("Save ZIP").click();`);
    await wait("window.savedDelivery?.size>0 && !document.querySelector('.pt-dialog[open]')", "archive verified");
    await evaluate("document.querySelector('#alignDocumentsBtn').click()");
    await wait(
      "['Source document','Translated document'].every(label=>$field(label)?.getBoundingClientRect().width > 100)",
      "visible alignment pickers"
    );
    await evaluate(
      "$upload($field('Source document'),[['Invoice 14.\\n\\nPay now.','source.txt']]);$upload($field('Translated document'),[['Rechnung 14.\\n\\nJetzt bezahlen.','target.txt']]);$pt('Align documents').click()"
    );
    await wait("$pt('Approve visible pairs')", "alignment");
    await capture("alignment");
    await evaluate("$pt('Approve visible pairs').click();$pt('Create reference TM').click()");
    await wait(
      "window.CatHan.storage.getAll('resources').then(rows=>rows.some(s=>s.type==='tm' && s.originalFiles?.length))",
      "created reference TMX"
    );
    await wait("!document.querySelector('.pt-dialog[open]')", "reference linked");
    await evaluate(
      "[...document.querySelectorAll('#projectHomeView button')].find(b=>b.textContent==='Client templates').click();$field('Template name').value='Pilot client';$pt('Save client template').click()"
    );
    await wait("document.querySelector('.pt-dialog select')?.options.length===2", "template stored");
    await evaluate(
      "$field('Client template').value='0';$field('Client template').dispatchEvent(new Event('change'));$field('New project name').value='Repeat project'"
    );
    await wait("!$pt('Create project').disabled", "resource resolution");
    await evaluate("$pt('Create project').click()");
    await wait(
      "window.CatHan.storage.getAll('projects').then(rows=>rows.length===2 && rows.every(p=>p.resourceLinks.some(l=>l.role==='reference')))",
      "template project"
    );
    console.log("Productivity workflows passed.");
    app.exit(0);
  } catch (error) {
    console.error(error.stack);
    if (win) console.error(await evaluate("document.body.innerText.slice(-1300)").catch(() => ""));
    app.exit(1);
  } finally {
    server?.close();
  }
});
