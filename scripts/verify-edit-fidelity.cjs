/* Surgical edit checks in a real XML DOM. Synthetic documents, no user data. */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");

if (!process.versions.electron) {
  const result = spawnSync(require("electron"), [__filename], {
    cwd: root,
    stdio: "inherit",
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ELECTRON_RUN_AS_NODE"))
  });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require("electron");
app.setPath("userData", path.join(root, "tmp", "edit-fidelity-" + process.pid));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("in-process-gpu");
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL("about:blank");
  await win.webContents.executeJavaScript("window.CatHan = {};");
  for (const filename of ["encoding.js", "protected-tags.js", "localization.js", "xliff.js"]) {
    await win.webContents.executeJavaScript(fs.readFileSync(path.join(root, filename), "utf8"));
  }
  const results = await win.webContents.executeJavaScript("(" + checks.toString() + ")()");
  for (const row of results) console.log((row.error ? "FAIL " : "PASS ") + row.name + (row.error ? " " + row.error : ""));
  app.exit(results.some((row) => row.error) ? 1 : 0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

async function checks() {
  const { localization, xliff, encoding } = window.CatHan;
  const project = { sourceLang: "en", targetLang: "tr" };
  const results = [];
  const test = async (name, action) => {
    try {
      await action();
      results.push({ name });
    } catch (error) {
      results.push({ name, error: String(error.message || error) });
    }
  };
  const equal = (actual, expected) => {
    if (actual !== expected) throw new Error(JSON.stringify({ actual, expected }));
  };
  const rejects = (action) => {
    try { action(); } catch { return; }
    throw new Error("Ambiguous mapping allowed");
  };
  const parse = (format, source) => localization.parseLocalizationFile(new File([source], "fixture." + format), project);
  const build = (parsed) => localization.buildLocalizationFile(parsed.documentType, parsed.segments, structuredClone(parsed.structure));
  const declaration = "<?xml version='1.0' encoding='utf-8'?>\r\n<!--header-->\r\n";
  const footer = "\r\n<?after file?>\r\n";
  for (const format of ["html", "htm"]) {
    await test(format + " preserves HTML case, quote style, comments, raw script contents, entities and physical separators", async () => {
      const source = "<!DOCTYPE HTML>\r\n<!--authored-->\n<HTML><HEAD><meta CHARSET='UTF-8'><script>const s = '<b>literal</b>';</script></HEAD>\r\n" +
        "<BODY>Intro<P data-x='1 > 0'>  Hello &#x21; <B TITLE = 'Tip'>world</B>  </P>\r\n<IMG src='keep.png' ALT=Caption>" +
        "<P translate='no'>Brand &copy;</P></BODY></HTML>\r\n<!--footer-->";
      const parsed = await parse(format, source);
      for (const segment of parsed.segments) segment.target = segment.text;
      equal(build(parsed), source);
      for (const row of parsed.segments) {
        row.target = row.text === "Tip" ? "A & B's <tip>" : row.text === "Caption" ? 'A "quote" & text'
          : row.text.replace("Intro", "İlk").replace("Hello", "Merhaba").replace("world", "dünya");
      }
      const expected = source.replace("Intro", "İlk").replace("Hello", "Merhaba").replace("world", "dünya")
        .replace("'Tip'", "'A &amp; B&#39;s &lt;tip&gt;'").replace("ALT=Caption", 'ALT="A &quot;quote&quot; &amp; text"');
      equal(build(parsed), expected);
      parsed.segments.push(structuredClone(parsed.segments[0]));
      rejects(() => build(parsed));
    });
    await test(format + " protects fragments and revalidates browser-corrected structure", async () => {
      const source = "<DIV class='x'>Hello</DIV>\r\n<TABLE><TR><TD>Word</TD></TR></TABLE>";
      const parsed = await parse(format, source);
      for (const row of parsed.segments) row.target = row.text.replace("Word", "Söz");
      equal(build(parsed), source.replace("Word", "Söz"));
      parsed.segments[0].target = "";
      equal(build(parsed), source.replace("Word", "Söz").replace("Hello", ""));
      parsed.segments[0].target = "<script>alert(1)</script>";
      rejects(() => build(parsed));
      const reordered = await parse(format, "<p><b>One</b> <i>Two</i></p>");
      reordered.segments[0].target = "<i>İki</i> <b>Bir</b>";
      const doc = new DOMParser().parseFromString(build(reordered), "text/html");
      equal(doc.querySelector("p").innerHTML, reordered.segments[0].target);
    });
  }
  const cases = [
    ["xml", "<resources><string name='x'><![CDATA[Old]]></string>\r\n<string name='keep'>A&#x20;B</string></resources>"],
    ["xml", "<root xmlns:p='urn:test'><p:a title='Keep'>Old</p:a>\r\n<x>A&#32;B</x></root>"],
    ["resx", "<root><data name='a'><value><![CDATA[Old]]></value></data><data name='b'><value>&#66;</value></data></root>"],
    ["ts", "<!DOCTYPE TS>\r\n<TS><context><message><source>A</source><translation>Old</translation></message><message><source>B</source><translation type='unfinished'>Keep</translation></message></context></TS>"],
    ["txml", "<txml><translatable><segment id='u'><source>A&#32;B</source><target>Old</target></segment></translatable></txml>"],
    ["tmx", "<tmx version='1.4'><body><tu tuid='a'><tuv xml:lang='en'><seg>A&#32;B</seg></tuv><tuv xml:lang='tr'><seg><![CDATA[Old]]></seg></tuv></tu></body></tmx>"],
    ["icml", "<Document><Story><ParagraphStyleRange><CharacterStyleRange><Content>Old</Content><Content>Keep&#33;</Content></CharacterStyleRange></ParagraphStyleRange></Story></Document>"]
  ];
  for (const [format, body] of cases) {
    await test(format + " preserves original declarations, entities, CDATA, metadata and line endings", async () => {
      const input = declaration + body + footer;
      const parsed = await parse(format, input);
      for (const segment of parsed.segments) segment.target ??= segment.text;
      equal(build(parsed), input);
      const changed = parsed.segments.find((row) => row.target === "Old");
      changed.target = "Yeni";
      equal(build(parsed), input.replace("Old", "Yeni"));
      parsed.segments.push(structuredClone(changed));
      rejects(() => build(parsed));
    });
  }
  await test("TTX never overwrites unrelated languages when creating a missing target", async () => {
    const source = "<TRADOStag><UserSettings SourceLanguage='EN' TargetLanguage='TR'/><Tu id='a'><Tuv Lang='EN'>Hi</Tuv><Tuv Lang='FR'>Bonjour&#33;</Tuv></Tu></TRADOStag>";
    const parsed = await parse("ttx", source);
    equal(parsed.segments[0].target, "");
    parsed.segments[0].target = "Merhaba";
    equal(build(parsed), source.replace("</Tuv>", '</Tuv><Tuv Lang="TR">Merhaba</Tuv>'));
  });
  await test("TMX detects changed language mappings before writing", async () => {
    const source = "<tmx><body><tu><tuv xml:lang='en'><seg>Hi</seg></tuv><tuv xml:lang='fr'><seg>Bonjour</seg></tuv></tu></body></tmx>";
    const parsed = await parse("tmx", source);
    parsed.segments[0].target = "Merhaba";
    parsed.segments[0].structure.targetVariantIndex = 1;
    rejects(() => build(parsed));
  });
  await test("UTF-16 XML keeps its byte order, BOM and declaration", async () => {
    const source = "<?xml version='1.0' encoding='UTF-16'?><root><x>Old</x></root>";
    for (const name of ["utf-16le", "utf-16be"]) {
      const bytes = encoding.encodeText(source, { encoding: name, bom: true }).content;
      const parsed = await parse("xml", bytes);
      parsed.segments[0].target = "Türkçe";
      const result = encoding.decodeTextBytes(build(parsed));
      equal(result.bom, true);
      equal(result.encoding, name);
      equal(result.text, source.replace("Old", "Türkçe"));
    }
  });
  for (const version of ["1.2", "2.0", "2.1", "2.2"]) {
    const v1 = version === "1.2";
    const namespace = v1 || version === "2.2" ? version : "2.0";
    const opening = "<xliff version='" + version + "' xmlns='urn:oasis:names:tc:xliff:document:" + namespace + "' " +
      (v1 ? "><file original='x'><body><trans-unit id='u'>" : "srcLang='en' trgLang='tr'><file id='f'><unit id='u'><segment id='s' state='initial'>");
    const closing = v1 ? "</trans-unit></body></file></xliff>" : "</segment></unit></file></xliff>";
    await test("XLIFF " + version + " marks translated edge spaces for independent consumers", () => {
      const input = declaration + opening + "<source>Do&#x20;this</source><target>Old</target>" + closing + footer;
      const parsed = xliff.parseXliffText(input);
      parsed.segments[0].target = "  İğde  ";
      const output = xliff.buildTargetXliff(project, parsed.segments, parsed.structure);
      equal(output.includes('xml:space="preserve"'), true);
      equal(output.includes("<source>Do&#x20;this</source>"), true);
      equal(xliff.parseXliffText(output).segments[0].target, "  İğde  ");
    });
    for (const target of ["", "<target/>", "<target>Old</target>"]) {
      await test("XLIFF " + version + " state edit and " + (target || "missing target"), () => {
        const input = declaration + opening + "<source>Do&#x20;this</source>" + target + "\r\n<!--keep-->" + closing + footer;
        const parsed = xliff.parseXliffText(input);
        const row = parsed.segments[0];
        row.target = "Yeni";
        row.status = "confirmed";
        const render = () => xliff.buildTargetXliff(project, parsed.segments, parsed.structure, { output: "bytes" });
        const output = new TextDecoder().decode(render());
        equal(output.startsWith(declaration), true);
        equal(output.endsWith("\r\n<!--keep-->" + closing + footer), true);
        equal(output.includes("<source>Do&#x20;this</source>"), true);
        const roundtrip = xliff.parseXliffText(output).segments[0];
        equal(roundtrip.target, "Yeni");
        equal(roundtrip.status, "confirmed");
        parsed.segments.push(structuredClone(row));
        rejects(render);
        parsed.segments.pop();
        row.structure.unitId = "wrong";
        rejects(render);
      });
    }
  }
  return results;
}
