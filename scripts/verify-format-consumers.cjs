// Read the synthetic originals and outputs produced by verify-document-fidelity.cjs.
// Use no application parsers. Never execute the generated TypeScript, PHP or HTML.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const root = path.resolve(__dirname, "..");
const folder = path.join(root, "test-artifacts", "file-formats", "documents");
const reportPath = path.join(folder, "..", "consumers.json");
const runtime = path.join(os.homedir(), ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies");
const stages = ["original", "one", "both"];
const bilingual = new Set("csv tsv tmx po pot qt ttx txml xlf sdlxliff xliff".split(" "));
const extensions = { qt: "ts", android: "xml" };
const edited = ["İğde", "مَرْحَبًا e\u0301 🪐"];
const source = ["Hello", "Keep"];
const results = [];
const engines = { node: process.version };
const decoder = new TextDecoder("utf-8", { fatal: true });

function samples(id) {
  return stages.map((stage, index) => {
    const filename = id + "-" + stage + "." + (extensions[id] || id);
    const file = path.join(folder, filename);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Missing or oversized synthetic file " + filename);
    const data = fs.readFileSync(file);
    const base = bilingual.has(id) ? ["Old", "Stay"] : source;
    return {
      stage,
      file,
      text: id === "idml" ? null : decoder.decode(data),
      base64: data.toString("base64"),
      expected: [...edited.slice(0, index), ...base.slice(index)]
    };
  });
}
async function check(id, consumer, kind, run, skipReason = "") {
  const result = { id, consumer, kind, status: skipReason ? "skipped" : "passed", files: 0 };
  try {
    const rows = samples(id);
    if (skipReason) result.reason = skipReason;
    else {
      await run(rows);
      result.files = rows.length;
    }
  } catch (error) {
    result.status = "failed";
    result.reason = String(error?.message || error).slice(0, 1200);
  }
  results.push(result);
  console.log(result.status.toUpperCase(), id, consumer, result.reason || "");
}
function invoke(program, args, input = "") {
  const proc = spawnSync(program, args, {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
    input,
    timeout: 60000,
    maxBuffer: 1024 * 1024
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0)
    throw new Error(path.basename(program) + " failed: " + (proc.stderr || proc.stdout || proc.status));
  return proc.stdout.trim();
}
function executable(names) {
  for (const name of names.filter(Boolean)) {
    const folders = path.isAbsolute(name) ? [""] : (process.env.PATH || "").split(path.delimiter);
    for (const dir of folders) {
      if (/WindowsApps$/i.test(dir)) continue;
      const filename = path.join(dir, process.platform === "win32" && !name.endsWith(".exe") ? name + ".exe" : name);
      if (fs.existsSync(filename) && fs.statSync(filename).isFile()) return filename;
    }
  }
  return "";
}

async function checkData() {
  await check("json", "JSON.parse", "reader", (rows) => {
    for (const {
      text,
      expected: [a, b]
    } of rows)
      assert.deepEqual(JSON.parse(text), { a, b, n: 100000, x: null });
  });
  const yaml = require(require.resolve("js-yaml", { paths: [path.dirname(require.resolve("eslint"))] }));
  for (const id of ["yaml", "yml"])
    await check(id, "js-yaml safe scalar loader", "reader", (rows) => {
      for (const {
        text,
        expected: [a, b]
      } of rows)
        assert.deepEqual(yaml.load(text, { schema: yaml.JSON_SCHEMA }), { a, b });
    });
  await check("txt", "fatal UTF-8 decoder and paragraph boundaries", "reader", (rows) => {
    for (const { text, expected } of rows) assert.deepEqual(text.trimEnd().split(/\r?\n\r?\n/), expected);
  });
  const markedPackage = [root, path.join(runtime, "node")]
    .map((base) => path.join(base, "node_modules", "marked", "lib", "marked.esm.js"))
    .find((f) => fs.existsSync(f));
  for (const id of ["md", "markdown"])
    await check(
      id,
      "Marked token stream",
      "reader",
      async (rows) => {
        const { marked } = await import(pathToFileURL(markedPackage).href);
        for (const { text, expected } of rows) {
          const tokens = marked.lexer(text);
          assert.deepEqual(
            tokens.filter((t) => t.type === "paragraph").map((t) => t.text),
            expected
          );
          assert.deepEqual(
            tokens.filter((t) => t.type === "code").map((t) => t.text),
            ["var fixed = 1"]
          );
        }
      },
      markedPackage ? "" : "Marked is unavailable."
    );
  await check("ts", "TypeScript compiler --noEmit and literal values", "compiler", (rows) => {
    const pkg = require("typescript/package.json");
    engines.typescript = pkg.version;
    for (const { text, expected } of rows) {
      const match = text.match(/^export const labels = \{ a: ("[^"]*"), b: ("[^"]*") \};\s*$/);
      assert.ok(match, "Unexpected TypeScript synthetic fixture");
      assert.deepEqual(
        match.slice(1).map((s) => JSON.parse(s)),
        expected
      );
    }
    const tsc = path.resolve(path.dirname(require.resolve("typescript/package.json")), pkg.bin.tsc);
    invoke(process.execPath, [
      tsc,
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--noResolve",
      "--target",
      "es2024",
      ...rows.map((r) => r.file)
    ]);
  });
  const php = executable(["php"]);
  await check(
    "php",
    php ? "PHP syntax lint and fixture scalar check" : "PHP fixture scalar check",
    php ? "compiler" : "fixture",
    (rows) => {
      for (const { text, file, expected } of rows) {
        const match = text.match(/^<\?php return \['a' => '([^']*)', 'b' => '([^']*)'\];\s*$/);
        assert.ok(match);
        assert.deepEqual(match.slice(1), expected);
        if (php) invoke(php, ["-n", "-l", file]);
      }
    }
  );
  await check("strings", "Apple strings fixture literals", "fixture", (rows) => {
    for (const { text, expected } of rows) {
      const lines = text
        .trimEnd()
        .split(/\r?\n/)
        .map((line) => line.match(/^("[ab]") = ("[^"]*");$/));
      assert.deepEqual(
        lines.map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]),
        [
          ["a", expected[0]],
          ["b", expected[1]]
        ]
      );
    }
  });
  await check("mif", "FrameMaker fixture string records", "fixture", (rows) => {
    for (const { text, expected } of rows) {
      const [version, ...paras] = text.trimEnd().split(/\r?\n/);
      assert.equal(version, "<MIFFile 2020>");
      assert.deepEqual(
        paras.map((p) => p.match(/^<Para <String \x60([^']*)'> >$/)[1]),
        expected
      );
    }
  });
}

function java8Shell() {
  const homes = [process.env.JAVA_HOME];
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean)) {
    const folder = path.join(base, "Java");
    if (fs.existsSync(folder)) for (const dir of fs.readdirSync(folder)) homes.push(path.join(folder, dir));
  }
  return executable(["jjs", ...homes.filter(Boolean).map((home) => path.join(home, "bin", "jjs"))]);
}
async function checkJava() {
  const jjs = java8Shell();
  const java = executable(["java"]);
  let sourceMode = false;
  if (!jjs && java) {
    const info = spawnSync(java, ["-version"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    sourceMode = Number((info.stderr || "").match(/version "(\d+)/)?.[1]) >= 11;
  }
  await check(
    "properties",
    "java.util.Properties.load",
    "reader",
    (rows) => {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-properties-"));
      const script = path.join(temp, jjs ? "check.js" : "Check.java");
      // Run only this fixed adapter. The three fixture payloads are passed as Base64 arguments.
      const adapter = jjs
        ? 'for(var i=0;i<arguments.length;i++){var p=new java.util.Properties();p.load(new java.io.ByteArrayInputStream(java.util.Base64.getDecoder().decode(arguments[i])));if(p.size()!==2)throw "Wrong property count";["a","b"].forEach(function(k){print(java.util.Base64.getEncoder().encodeToString(new java.lang.String(p.getProperty(k)).getBytes("UTF-8")));});}'
        : 'import java.io.*;import java.util.*;class Check{public static void main(String[] args)throws Exception{for(String s:args){Properties p=new Properties();p.load(new ByteArrayInputStream(Base64.getDecoder().decode(s)));if(p.size()!=2)throw new Exception();for(String k:new String[]{"a","b"})System.out.println(Base64.getEncoder().encodeToString(p.getProperty(k).getBytes("UTF-8")));}}}';
      try {
        fs.writeFileSync(script, adapter, { flag: "wx" });
        const values = invoke(jjs || java, [script, ...(jjs ? ["--"] : []), ...rows.map((r) => r.base64)]);
        assert.deepEqual(
          values.split(/\r?\n/).map((s) => Buffer.from(s, "base64").toString("utf8")),
          rows.flatMap((r) => r.expected)
        );
      } finally {
        fs.rmSync(script, { force: true });
        fs.rmdirSync(temp);
      }
    },
    jjs || sourceMode ? "" : "A Java source runner or JDK 8 Nashorn is required."
  );
}

// The PO fixtures have exactly two single-line messages. Where msgfmt isn't
// installed, adapt this small subset to a binary catalog for a real gettext lookup.
const pythonReader = String.raw`
import base64,csv,gettext,io,json,re,struct,sys,zipfile
import xml.etree.ElementTree as ET
def mo(entries):
    entries[""]="Content-Type: text/plain; charset=UTF-8\n"
    keys=sorted(entries.keys())
    data=b""
    offsets=b""
    n=len(keys)
    for table in (keys,[entries[k] for k in keys]):
        for item in table:
            raw=item.encode("utf8")
            offsets+=struct.pack("<II",len(raw),28+16*n+len(data))
            data+=raw+b"\0"
    return struct.pack("<7I",0x950412de,0,n,28,28+8*n,0,0)+offsets+data
def consume(kind,r):
    text=r["text"]
    if kind in ["csv","tsv"]:
        records=list(csv.reader(io.StringIO(text,newline=""),delimiter="\t" if kind=="tsv" else ",",strict=True))
        if records[0]!=["id","source","target","other"] or [[*row[:2],*row[3:]] for row in records[1:]]!=[["01","Hello","fixed"],["02","Keep","fixed"]]:
            raise ValueError("CSV headers, identifiers, sources or fixed values changed")
        return [row[2] for row in records[1:]]
    if kind=="dtd":
        if not re.fullmatch(r'<!ENTITY a "[^"<&]*">\s+<!ENTITY b "[^"<&]*">\s*',text):
            raise ValueError("Unexpected non-fixture DTD")
        root=ET.fromstring('<!DOCTYPE root ['+text+']><root><a>&a;</a><b>&b;</b></root>')
        return [elem.text for elem in root]
    if kind=="idml":
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(r["base64"]))) as z:
            if len(z.infolist())>16 or sum(i.file_size for i in z.infolist())>1024*1024 or z.testzip() is not None:
                raise ValueError("Invalid fixture archive")
            if z.read("mimetype")!=b"application/vnd.adobe.indesign-idml-package" or z.read("Extra/evidence.bin")!=b"preserve \0  %  02":
                raise ValueError("IDML evidence changed")
            design=ET.fromstring(z.read("designmap.xml"))
            story=design.find("{http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging}Story")
            if story.attrib["src"]!="Stories/Story_s.xml":raise ValueError("Missing Story relationship")
            return [item.text for item in ET.fromstring(z.read(story.attrib["src"])).iter("Content")]
    if kind in ["po","pot"]:
        records={}
        for i,block in enumerate(re.split(r"\r?\n\r?\n",text.strip())):
            comment,source,target=block.splitlines()
            if comment!="#. fixed "+str(i+1) or not source.startswith("msgid ") or not target.startswith("msgstr "):
                raise ValueError("Unexpected synthetic gettext syntax")
            records[json.loads(source[6:])]=json.loads(target[7:])
        if sorted(records)!=["Hello","Keep"]:raise ValueError("Incorrect gettext keys")
        catalog=gettext.GNUTranslations(io.BytesIO(mo(records)))
        return [catalog.gettext(k) for k in ("Hello","Keep")]
    raise ValueError(kind)
request=json.loads(sys.stdin.buffer.read().decode("utf8"))
print(json.dumps([consume(request["kind"],row) for row in request["rows"]]))
`;
async function checkPython() {
  const python = executable([process.env.LOOPCAT_PYTHON, path.join(runtime, "python", "python"), "python3", "python"]);
  const msgfmt = executable(["msgfmt"]);
  if (python) engines.python = invoke(python, ["--version"]);
  for (const [id, consumer] of Object.entries({
    csv: "csv.reader",
    tsv: "csv.reader",
    dtd: "ElementTree internal entity expansion",
    idml: "zipfile CRC, design map and ElementTree Story",
    po: "gettext.GNUTranslations",
    pot: "gettext.GNUTranslations"
  })) {
    const isPo = id === "po" || id === "pot";
    const adapter = isPo && !msgfmt;
    await check(
      id,
      (isPo ? (adapter ? "Fixture PO to MO adapter + " : "msgfmt + ") : "") + "Python " + consumer,
      adapter ? "adapter" : "reader",
      (rows) => {
        if (isPo && msgfmt) for (const { file } of rows) invoke(msgfmt, ["-o", os.devNull, file]);
        const values = JSON.parse(invoke(python, ["-I", "-c", pythonReader], JSON.stringify({ kind: id, rows })));
        assert.deepEqual(
          values,
          rows.map((r) => r.expected)
        );
      },
      python ? "" : "No Python runtime."
    );
  }
}

const xmlSelectors = {
  android: "resources > string:not([translatable=false])",
  dita: "topic > body > p",
  icml: "Story Content",
  qt: "TS message > translation",
  resx: "data > value",
  tmx: "tu > tuv > seg",
  ttx: 'Tu > Tuv[Lang="tr"]',
  txml: "segment > target",
  wix: "WixLocalization > String",
  xhtml: "body > p",
  xini: "Field > Seg",
  xml: "root > p",
  xlf: "trans-unit > target",
  sdlxliff: "trans-unit > target",
  xliff: "segment > target",
  html: "body > p",
  htm: "body > p"
};
function readDom({ id, selector, content }) {
  const html = id === "htm" || id === "html";
  // Never attach parsed fixture nodes to the active document.
  const parsed = new DOMParser().parseFromString(content, html ? "text/html" : "application/xml");
  if (parsed.getElementsByTagNameNS("*", "parsererror").length) throw new Error("Malformed XML");
  const values = (q) => Array.from(parsed.querySelectorAll(q), (n) => n.textContent);
  const invariant = (test, label) => {
    if (!test) throw new Error(label);
  };
  if (id === "android")
    invariant(values('string[translatable="false"]').join() === "Skip", "Fixed Android resource changed");
  if (id === "resx") invariant(values("data > comment").join() === "fixed,fixed", "Resource comments changed");
  if (id === "qt") invariant(parsed.documentElement.getAttribute("language") === "tr", "Wrong Qt translation locale");
  if (["xliff", "sdlxliff", "xlf", "txml", "qt"].includes(id))
    invariant(values("source").join() === "Hello,Keep", "Source changed");
  if (["xliff", "sdlxliff", "xlf"].includes(id)) {
    const version = id === "xliff" ? "2.0" : "1.2";
    invariant(
      parsed.documentElement.namespaceURI === "urn:oasis:names:tc:xliff:document:" + version,
      "Wrong XLIFF namespace"
    );
    invariant(parsed.documentElement.getAttribute("version") === version, "Wrong XLIFF version");
    invariant(
      Array.from(parsed.querySelectorAll(id === "xliff" ? "unit" : "trans-unit"), (n) =>
        n.getAttribute("id")
      ).join() === "1,2",
      "Wrong XLIFF IDs"
    );
  }
  if (id === "ttx") invariant(values('Tuv[Lang="en"]').join() === "Hello,Keep", "TTX source changed");
  if (id === "tmx") {
    const localized = (lang) =>
      Array.from(parsed.querySelectorAll(selector))
        .filter((n) => n.parentNode.getAttribute("xml:lang") === lang)
        .map((n) => n.textContent);
    invariant(
      localized("en").join() === "Hello,Keep" && localized("fr").join() === "Fixe,Fixe",
      "TMX other language changed"
    );
    return localized("tr");
  }
  return values(selector);
}

function asVtt(id, text) {
  if (id === "vtt") return text;
  const blocks = text.replace(/\r\n/g, "\n").trimEnd().split("\n\n");
  const cues = blocks.map((block, i) => {
    const rows = block.split("\n");
    if (id === "srt") assert.equal(rows.shift(), String(i + 1));
    const time = rows.shift();
    const match =
      id === "srt"
        ? time.match(/^(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})$/)
        : time.match(/^(\d+:\d\d:\d\d\.\d{3}),(\d+:\d\d:\d\d\.\d{3})$/);
    assert.ok(match, "Incorrect cue timestamp syntax");
    const timing = match
      .slice(1)
      .map((s) => s.replace(",", ".").padStart(12, "0"))
      .join(" --> ");
    return timing + "\n" + rows.join("\n");
  });
  return "WEBVTT\n\n" + cues.join("\n\n") + "\n";
}

async function nativeCues(text) {
  const video = document.createElement("video"),
    track = document.createElement("track");
  const url = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Native text track timeout")), 5000);
      track.onload = resolve;
      track.onerror = () => reject(new Error("Native text track failed"));
      track.kind = "subtitles";
      track.src = url;
      video.appendChild(track);
      track.track.mode = "hidden";
    });
    return Array.from(track.track.cues, (cue) => [cue.startTime, cue.endTime, cue.text]);
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
}

async function checkBrowser() {
  const { chromium, firefox, webkit } = require("playwright");
  let browser, engine;
  for (const [label, runner, channel] of [
    ["Chromium", chromium],
    ["Chrome", chromium, "chrome"],
    ["Edge", chromium, "msedge"],
    ["Firefox", firefox],
    ["WebKit", webkit]
  ]) {
    try {
      browser = await runner.launch({ headless: true, channel });
      engine = label;
      engines.browser = engine + " " + browser.version();
      break;
    } catch {
      /* Try the next installed engine. */
    }
  }
  const unavailable = browser ? "" : "No supported browser is installed.";
  try {
    const page = browser ? await browser.newPage({ offline: true }) : null;
    if (page) await page.route("**/*", (route) => route.abort());
    for (const [id, selector] of Object.entries(xmlSelectors)) {
      await check(
        id,
        (engine || "Browser") + " DOMParser",
        "reader",
        async (rows) => {
          for (const row of rows)
            assert.deepEqual(await page.evaluate(readDom, { id, selector, content: row.text }), row.expected);
        },
        unavailable
      );
    }
    for (const id of ["vtt", "srt", "sbv"])
      await check(
        id,
        (id === "vtt" ? "" : id.toUpperCase() + " timing adapter + ") + (engine || "Browser") + " native WebVTT",
        id === "vtt" ? "reader" : "adapter",
        async (rows) => {
          for (const { text, expected } of rows)
            assert.deepEqual(await page.evaluate(nativeCues, asVtt(id, text)), [
              [1, 2, expected[0]],
              [3, 4, expected[1]]
            ]);
        },
        unavailable
      );
  } finally {
    if (browser) await browser.close();
  }
}

async function main() {
  if (!fs.existsSync(folder)) throw new Error("Run scripts/verify-document-fidelity.cjs first.");
  await checkData();
  await checkJava();
  await checkPython();
  await checkBrowser();
  const passed = results.filter((item) => item.status === "passed");
  const summary = {
    formats: results.length,
    files: passed.reduce((sum, r) => sum + r.files, 0),
    direct: passed.filter((r) => ["reader", "compiler"].includes(r.kind)).length,
    adapters: passed.filter((r) => r.kind === "adapter").length,
    fixtureOnly: passed.filter((r) => r.kind === "fixture").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    failed: results.filter((r) => r.status === "failed").length
  };
  const scope = [
    "Three synthetic files per format. Direct readers verify selected values and structure, not full vendor compatibility.",
    "XML and HTML use DOMParser. IDML uses ZIP and XML checks, not Adobe software.",
    "Adapters test decoded messages or cue timing through a downstream consumer. They do not prove native parsing of the source format.",
    "Fixture-only checks validate the generated example syntax and values. They are not product or compiler checks."
  ];
  fs.writeFileSync(reportPath, JSON.stringify({ scope, engines, summary, results }, null, 2) + "\n");
  console.log("Format consumer checks", summary, reportPath);
  if (summary.failed || (process.argv.includes("--require-all") && summary.skipped)) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
