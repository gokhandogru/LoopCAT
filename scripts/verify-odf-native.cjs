/* Native OpenDocument acceptance test. Only synthetic local files are
 * opened, using an isolated, headless LibreOffice profile and a private pipe.
 * Set LOOPCAT_LIBREOFFICE_PROGRAM to a non-default LibreOffice program folder.
 * Linux distributions may supply their UNO-enabled Python separately through
 * LOOPCAT_UNO_PYTHON. No renderer build or pre-existing fixtures are required.
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "test-artifacts", "file-formats");
const program = process.env.LOOPCAT_LIBREOFFICE_PROGRAM || (process.platform === "win32"
  ? path.join(process.env.ProgramFiles || "C:\\Program Files", "LibreOffice", "program")
  : "/usr/lib/libreoffice/program");
const soffice = path.join(program, process.platform === "win32" ? "soffice.com" : "soffice");
const python = process.env.LOOPCAT_UNO_PYTHON || (process.platform === "win32" ? path.join(program, "python.exe") : "/usr/bin/python3");
const formats = ["odt", "ott", "ods", "ots", "odp", "otp"];

if (!process.versions.electron) {
  for (const executable of [soffice, python]) {
    if (!fs.existsSync(executable)) throw new Error("LibreOffice/UNO executable missing: " + executable);
  }
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

// Use LibreOffice's own object model both to author files and to consume
// outputs. Separate processes/profiles prevent a cached document from passing.
const nativeChecks = String.raw`
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
import uno
from com.sun.star.lang import DisposedException

mode, executable, directory = sys.argv[1:]
directory = Path(directory)
formats = {
    "odt": ("swriter", "writer8", "text"),
    "ott": ("swriter", "writer8_template", "text-template"),
    "ods": ("scalc", "calc8", "spreadsheet"),
    "ots": ("scalc", "calc8_template", "spreadsheet-template"),
    "odp": ("simpress", "impress8", "presentation"),
    "otp": ("simpress", "impress8_template", "presentation-template"),
}
colour = 0x9E1832

def options(**values):
    result = []
    for key, value in values.items():
        prop = uno.createUnoStruct("com.sun.star.beans.PropertyValue")
        prop.Name = key
        prop.Value = value
        result.append(prop)
    return tuple(result)

def equal(actual, expected, label):
    if actual != expected:
        raise AssertionError(f"{label}: {actual!r} != {expected!r}")

def heading(text, word):
    cursor = text.createTextCursor()
    cursor.gotoStart(False)
    if not cursor.goRight(len(word), True):
        raise AssertionError("Missing heading text")
    return cursor

def point(kind, a, b):
    value = uno.createUnoStruct("com.sun.star.awt." + kind)
    if kind == "Size":
        value.Width, value.Height = a, b
    else:
        value.X, value.Y = a, b
    return value

def author(doc, kind):
    doc.DocumentProperties.Title = "LoopCAT native fidelity"
    if kind == "swriter":
        doc.Text.String = "Hello garden\nKeep this paragraph"
        styled = heading(doc.Text, "Hello")
        styled.CharWeight = 150.0
        styled.CharColor = colour
        table = doc.createInstance("com.sun.star.text.TextTable")
        table.initialize(2, 2)
        doc.Text.insertTextContent(doc.Text.End, table, False)
        table.getCellByName("A1").String = "Table cell"
        table.getCellByName("B2").String = "Keep table"
    elif kind == "scalc":
        sheet = doc.Sheets.getByIndex(0)
        sheet.Name = "Labels"
        for row, text in enumerate(["Hello garden", "Second line", "Keep cell"]):
            sheet.getCellByPosition(0, row).String = text
        label = sheet.getCellByPosition(0, 0)
        label.CharWeight = 150.0
        label.CharColor = colour
        label.CellBackColor = 0xDBEAFE
        sheet.getCellByPosition(1, 0).Value = 21
        sheet.getCellByPosition(2, 0).Formula = "=B1*2"
        doc.Sheets.insertNewByName("Hidden", 1)
        hidden = doc.Sheets.getByName("Hidden")
        hidden.getCellByPosition(0, 0).String = "Keep hidden"
        hidden.IsVisible = False
    else:
        page = doc.DrawPages.getByIndex(0)
        shape = doc.createInstance("com.sun.star.drawing.TextShape")
        page.add(shape)
        shape.Name = "LoopCAT fixture"
        shape.Position = point("Point", 2100, 1850)
        shape.Size = point("Size", 16000, 5400)
        shape.String = "Hello garden\nSecond line\nKeep slide"
        styled = heading(shape, "Hello")
        styled.CharWeight = 150.0
        styled.CharColor = colour

def verify(doc, kind, edited):
    equal(doc.DocumentProperties.Title, "LoopCAT native fidelity", "Document metadata")
    word, noun = ("Merhaba", "bahçe") if edited else ("Hello", "garden")
    title = word + " " + noun
    second = "İkinci satır" if edited else "Second line"
    if kind == "swriter":
        if not doc.Text.String.startswith(title + "\nKeep this paragraph"):
            raise AssertionError("Writer paragraphs differ: " + repr(doc.Text.String))
        equal(doc.TextTables.Count, 1, "Table count")
        table = doc.TextTables.getByIndex(0)
        equal(table.getCellByName("A1").String, "Tablo hücresi" if edited else "Table cell", "Writer table text")
        equal(table.getCellByName("B2").String, "Keep table", "Writer untouched table")
        styled = heading(doc.Text, word)
    elif kind == "scalc":
        equal(tuple(doc.Sheets.ElementNames), ("Labels", "Hidden"), "Sheet names")
        sheet = doc.Sheets.getByIndex(0)
        styled = sheet.getCellByPosition(0, 0)
        equal(styled.String, title, "Calc translated cell")
        equal(styled.CellBackColor, 0xDBEAFE, "Cell shading")
        equal(sheet.getCellByPosition(0, 1).String, second, "Calc second cell")
        equal(sheet.getCellByPosition(0, 2).String, "Keep cell", "Untouched cell")
        equal(sheet.getCellByPosition(1, 0).Value, 21, "Numeric cell")
        formula = sheet.getCellByPosition(2, 0)
        equal(formula.Formula, "=B1*2", "Formula text")
        equal(formula.Value, 42, "Formula result")
        hidden = doc.Sheets.getByName("Hidden")
        equal(hidden.IsVisible, False, "Hidden worksheet")
        equal(hidden.getCellByPosition(0, 0).String, "Keep hidden", "Hidden worksheet text")
    else:
        equal(doc.DrawPages.Count, 1, "Slide count")
        page = doc.DrawPages.getByIndex(0)
        shape = next(item for item in page if item.Name == "LoopCAT fixture")
        equal(shape.String, title + "\n" + second + "\nKeep slide", "Slide content")
        equal((shape.Position.X, shape.Position.Y), (2100, 1850), "Shape location")
        styled = heading(shape, word)
    equal(styled.CharWeight, 150.0, "Bold formatting")
    equal(styled.CharColor, colour, "Font colour")

def package_check(source, path, mime, edited):
    with zipfile.ZipFile(source) as before, zipfile.ZipFile(path) as after:
        equal(after.testzip(), None, "Package CRC")
        equal(sorted(after.namelist()), sorted(before.namelist()), "Package inventory")
        entry = after.infolist()[0]
        equal(entry.filename, "mimetype", "First ZIP entry")
        equal(entry.compress_type, zipfile.ZIP_STORED, "Uncompressed mimetype")
        equal(after.read("mimetype").decode(), "application/vnd.oasis.opendocument." + mime, "MIME type")
        changed = [name for name in before.namelist() if before.read(name) != after.read(name)]
        equal(changed, ["content.xml"] if edited else [], "Changed package parts")
        if edited:
            expected = before.read("content.xml").decode()
            for old, new in [("Hello", "Merhaba"), ("garden", "bahçe"), ("Second line", "İkinci satır"), ("Table cell", "Tablo hücresi")]:
                expected = expected.replace(old, new)
            if expected.encode() != after.read("content.xml"):
                raise AssertionError("Changes outside the translated text in content.xml")
        return {"parts": len(after.namelist()), "changed": changed}

def run(desktop):
    results = []
    documents = []
    for extension, (kind, file_filter, mime) in formats.items():
        source = directory / "source" / ("fixture." + extension)
        if mode == "author":
            print("Authoring", extension, file=sys.stderr, flush=True)
            doc = desktop.loadComponentFromURL("private:factory/" + kind, "_blank", 0, options(Hidden=True))
            documents.append(doc)
            author(doc, kind)
            doc.storeToURL(source.as_uri(), options(FilterName=file_filter, Overwrite=False))
            doc.setModified(False)
        else:
            for variant in ["copy", "edited"]:
                path = directory / variant / source.name
                print("Checking", variant, extension, file=sys.stderr, flush=True)
                evidence = package_check(source, path, mime, variant == "edited")
                doc = desktop.loadComponentFromURL(path.as_uri(), "_blank", 0,
                    options(Hidden=True, ReadOnly=True, AsTemplate=False, MacroExecutionMode=0, UpdateDocMode=0))
                if not doc:
                    raise RuntimeError("LibreOffice refused " + str(path))
                documents.append(doc)
                verify(doc, kind, variant == "edited")
                results.append(dict(extension=extension, variant=variant, **evidence))
    return results

with tempfile.TemporaryDirectory(prefix="loopcat-odf-") as profile:
    pipe = "pipe,name=loopcat_" + uuid.uuid4().hex + ";urp;"
    office = subprocess.Popen([executable, "-env:UserInstallation=" + Path(profile).as_uri(),
        "--headless", "--invisible", "--nologo", "--nodefault", "--nofirststartwizard", "--norestore",
        "--accept=" + pipe + "StarOffice.ComponentContext"], stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    desktop = None
    stopped = threading.Event()
    def stop_test_process():
        if office.poll() is not None:
            return
        stopped.set()
        if sys.platform == "win32":
            # soffice.com is a launcher. Target only its private process tree.
            subprocess.run(["taskkill", "/PID", str(office.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        else:
            office.terminate()
    deadline_timer = threading.Timer(150, stop_test_process)
    deadline_timer.start()
    try:
        local = uno.getComponentContext()
        resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
        deadline = time.monotonic() + 80
        while True:
            try:
                ctx = resolver.resolve("uno:" + pipe + "StarOffice.ComponentContext")
                break
            except Exception:
                if time.monotonic() > deadline or office.poll() is not None:
                    raise
                time.sleep(0.25)
        desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
        print(json.dumps(run(desktop)), flush=True)
    finally:
        deadline_timer.cancel()
        # Some Windows builds hang closing an invisible Writer window.
        # All files are saved and all native checks are complete at this point.
        shutdown = threading.Timer(10, stop_test_process)
        shutdown.start()
        try:
            if desktop and office.poll() is None:
                try:
                    desktop.terminate()
                except DisposedException:
                    # The UNO bridge may close before the shutdown reply.
                    pass
                except Exception:
                    if not stopped.is_set():
                        raise
            office.wait(timeout=15)
        finally:
            shutdown.cancel()
`;

function runNative(mode, directory) {
  return new Promise((resolve, reject) => {
    const processHandle = spawn(python, ["-X", "utf8", "-", mode, soffice, directory], {
      stdio: ["pipe", "pipe", "inherit"],
      windowsHide: true,
      timeout: 180000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }
    });
    let output = "";
    processHandle.on("error", reject);
    processHandle.stdout.setEncoding("utf8");
    processHandle.stdout.on("data", (chunk) => { output += chunk; });
    processHandle.on("close", (status) => {
      if (status !== 0) return reject(new Error("LibreOffice " + mode + " failed"));
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
    processHandle.stdin.on("error", reject);
    processHandle.stdin.end(nativeChecks, "utf8");
  });
}

async function throughLoopCat(bytes, extension) {
  const api = window.CatHan.localization;
  const file = (data) => new File([data], "fixture." + extension);
  const input = await api.parseLocalizationFile(file(new Uint8Array(bytes)));
  if (input.segments.some((row) => row.text === "21" || row.text === "42")) {
    throw new Error("Worksheet exposed a numeric cell or a generated formula result as editable text.");
  }
  const outputs = {};
  const translate = (text) => text.replaceAll("Hello", "Merhaba").replaceAll("garden", "bahçe")
    .replaceAll("Second line", "İkinci satır").replaceAll("Table cell", "Tablo hücresi");
  for (const variant of ["copy", "edited"]) {
    const rows = structuredClone(input.segments).map((row) => ({
      ...row,
      source: row.text,
      target: variant === "copy" ? row.text : translate(row.text),
      status: "confirmed"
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
app.setPath("userData", path.join(root, "tmp", "odf-native-" + process.pid));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  fs.mkdirSync(output, { recursive: true });
  const directory = fs.mkdtempSync(path.join(output, "odf-native-"));
  for (const name of ["source", "copy", "edited"]) fs.mkdirSync(path.join(directory, name));
  const version = spawnSync(soffice, ["--version"], { windowsHide: true, encoding: "utf8" }).stdout.trim();
  console.log(version, directory);
  await runNative("author", directory);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL("about:blank");
  await win.webContents.executeJavaScript("window.CatHan = {};");
  for (const file of ["protected-tags.js", "localization.js"]) {
    await win.webContents.executeJavaScript(fs.readFileSync(path.join(root, file), "utf8"));
  }
  const counts = {};
  for (const extension of formats) {
    const filename = "fixture." + extension;
    const source = fs.readFileSync(path.join(directory, "source", filename));
    const result = await win.webContents.executeJavaScript("(" + throughLoopCat.toString() + ")(" +
      JSON.stringify(Array.from(source)) + "," + JSON.stringify(extension) + ")");
    counts[extension] = result.count;
    for (const [variant, data] of Object.entries(result.outputs)) {
      const bytes = Buffer.from(data);
      if (variant === "copy") assert.ok(bytes.equals(source), extension + " unchanged export differs");
      else assert.ok(!bytes.equals(source), extension + " translation missing");
      fs.writeFileSync(path.join(directory, variant, filename), bytes);
    }
  }
  const results = await runNative("verify", directory);
  assert.equal(results.length, formats.length * 2);
  for (const item of results) {
    item.segments = counts[item.extension];
    console.log("PASS", item.extension, item.variant, item.segments, "segments,", item.parts - item.changed.length, "unchanged package parts");
  }
  fs.writeFileSync(path.join(output, "odf-native.json"), JSON.stringify({ version, directory: path.basename(directory), results }, null, 2));
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
