/* Synthetic native template, slideshow and macro-capable container checks.
 * Requires Windows, PowerShell 7 and Microsoft Office. No VBA is created or run.
 * All fixtures live in a unique evidence directory. Existing Office sessions
 * cause an explicit stop before interacting with that application.
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "test-artifacts", "file-formats");
const formats = {
  docm: "ms-word.document.macroEnabled.main",
  dotx: "openxmlformats-officedocument.wordprocessingml.template.main",
  dotm: "ms-word.template.macroEnabledTemplate.main",
  xlsm: "ms-excel.sheet.macroEnabled.main",
  xltx: "openxmlformats-officedocument.spreadsheetml.template.main",
  xltm: "ms-excel.template.macroEnabled.main",
  pptm: "ms-powerpoint.presentation.macroEnabled.main",
  ppsx: "openxmlformats-officedocument.presentationml.slideshow.main",
  ppsm: "ms-powerpoint.slideshow.macroEnabled.main",
  potx: "openxmlformats-officedocument.presentationml.template.main",
  potm: "ms-powerpoint.template.macroEnabled.main"
};

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(path.basename(command) + " native variant check failed");
}

if (!process.versions.electron) {
  if (process.platform !== "win32") throw new Error("Windows with Microsoft Office is required.");
  fs.mkdirSync(output, { recursive: true });
  const directory = fs.mkdtempSync(path.join(output, "office-variants-"));
  console.log("Evidence", directory);
  for (const variant of ["source", "copy", "edited"]) fs.mkdirSync(path.join(directory, variant));
  const bundled = path.join(os.homedir(), ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "native", "powershell", "pwsh.exe");
  const shell = process.env.LOOPCAT_POWERSHELL || (fs.existsSync(bundled) ? bundled : "pwsh.exe");
  const office = (mode) => run(shell, ["-NoProfile", "-NonInteractive", "-STA", "-File", "scripts/office-variants-native.ps1", "-Mode", mode, "-Directory", directory]);
  office("author");
  run(require("electron"), [__filename, directory]);
  office("verify");
  const load = (name) => JSON.parse(fs.readFileSync(path.join(directory, name + ".json"), "utf8"));
  const checks = load("verify");
  const files = load("packages");
  for (const extension of Object.keys(formats)) {
    for (const variant of ["copy", "edited"]) {
      assert.ok(checks.some((entry) => entry.extension === extension && entry.variant === variant));
    }
  }
  fs.writeFileSync(path.join(output, "office-variants-native.json"), JSON.stringify({
    directory: path.basename(directory), checks, files
  }, null, 2));
  console.log("PASS", checks.length, "native Microsoft Office reopen checks");
  process.exit(0);
}

async function throughLoopCat(bytes, extension) {
  const api = window.CatHan.localization;
  const file = (data) => new File([data], "fixture." + extension);
  const input = await api.parseLocalizationFile(file(new Uint8Array(bytes)));
  const outputs = {};
  const translate = (text) => text.replaceAll("Hello", "Merhaba").replaceAll("garden", "bahçe")
    .replaceAll("Header label", "Üstbilgi").replaceAll("Notes label", "Sunum notu").replaceAll("Table label", "Tablo hücresi");
  for (const variant of ["copy", "edited"]) {
    const rows = structuredClone(input.segments).map((row) => ({
      ...row, source: row.text, target: variant === "copy" ? row.text : translate(row.text), status: "confirmed"
    }));
    const data = await api.buildLocalizationFile(extension, [...rows].reverse(), structuredClone(input.structure));
    const reopened = await api.parseLocalizationFile(file(data));
    if (reopened.segments.length !== rows.length || rows.some((row, i) => row.target !== reopened.segments[i].text)) {
      throw new Error("LoopCAT " + variant + " reimport differs for " + extension);
    }
    outputs[variant] = Array.from(data);
  }
  return { outputs, count: input.segments.length };
}

const { app, BrowserWindow } = require("electron");
app.setPath("userData", path.join(root, "tmp", "office-variants-" + process.pid));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const directory = process.argv[2];
  const { readEntries } = await import("../src/features/import-export/archive-adapter.js");
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL("about:blank");
  await win.webContents.executeJavaScript("window.CatHan = {};");
  for (const script of ["protected-tags.js", "localization.js"]) {
    await win.webContents.executeJavaScript(fs.readFileSync(path.join(root, script), "utf8"));
  }
  const packages = [];
  for (const [extension, type] of Object.entries(formats)) {
    const filename = "fixture." + extension;
    const source = fs.readFileSync(path.join(directory, "source", filename));
    const before = await readEntries(source);
    const types = new TextDecoder().decode(before.get("[Content_Types].xml").data);
    assert.ok(types.includes("application/vnd." + type + "+xml"), extension + " has the wrong native content type");
    assert.ok(![...before.keys()].some((name) => /vbaProject|macrosheets/i.test(name)), "Synthetic package unexpectedly contains macros");
    const result = await win.webContents.executeJavaScript("(" + throughLoopCat.toString() + ")(" +
      JSON.stringify(Array.from(source)) + "," + JSON.stringify(extension) + ")");
    for (const [variant, data] of Object.entries(result.outputs)) {
      const bytes = Buffer.from(data);
      const after = await readEntries(bytes);
      assert.deepEqual([...before.keys()].sort(), [...after.keys()].sort(), extension + " package inventory");
      const changed = [...after.keys()].filter((name) => Buffer.compare(before.get(name).data, after.get(name).data));
      if (variant === "copy") assert.ok(bytes.equals(source), extension + " unchanged export differs");
      else {
        assert.ok(changed.length, extension + " translation missing");
        for (const part of changed) {
          assert.match(part, /^(word\/(document|header\d+)|xl\/sharedStrings|ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+))\.xml$/);
        }
      }
      fs.writeFileSync(path.join(directory, variant, filename), bytes);
      packages.push({ extension, variant, segments: result.count, parts: before.size, changed, identical: bytes.equals(source) });
      console.log("PASS", extension, variant, result.count, "segments,", before.size - changed.length, "unchanged package parts");
    }
  }
  fs.writeFileSync(path.join(directory, "packages.json"), JSON.stringify(packages, null, 2));
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
