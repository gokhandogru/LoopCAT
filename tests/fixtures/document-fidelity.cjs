// Deliberately small author-defined examples. The expected rows never come from the reader.
const { writeExcelEntries } = require("./multilingual-excel.cjs");

async function documentFixtures() {
  const fixtures = [];
  const pair = (fn) => ["Hello", "Keep"].map(fn).join("");
  const add = (extensions, content, bilingual = false, mode = "") => {
    for (const ext of extensions.split(" "))
      fixtures.push({
        id: mode || ext,
        ext,
        bilingual,
        packaged: typeof content !== "string",
        original: Buffer.from(content).toString("base64")
      });
  };
  const zip = (entries) => writeExcelEntries({ ...entries, "Extra/evidence.bin": "preserve \0  %  02" });
  const word =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    pair((s) => "<w:p><w:r><w:t>" + s + "</w:t></w:r></w:p>") +
    "</w:body></w:document>";
  add("docx docm dotx dotm", await zip({ "word/document.xml": word, "word/styles.xml": "<styles/>" }));
  add(
    "xlsx xlsm xltx xltm",
    await zip({
      "xl/workbook.xml": "<workbook/>",
      "xl/worksheets/sheet1.xml":
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Hello</t></is></c><c r="B1" t="inlineStr"><is><t>Keep</t></is></c><c r="C1"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>'
    })
  );
  add(
    "pptx pptm ppsx ppsm potx potm",
    await zip({
      "ppt/presentation.xml": "<presentation/>",
      "ppt/slides/slide1.xml":
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody>' +
        pair((s) => "<a:p><a:r><a:t>" + s + "</a:t></a:r></a:p>") +
        "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
    })
  );
  for (const [extensions, kind] of [
    ["odt ott", "text"],
    ["odp otp", "presentation"],
    ["ods ots", "spreadsheet"]
  ]) {
    for (const ext of extensions.split(" "))
      add(
        ext,
        await zip({
          mimetype: "application/vnd.oasis.opendocument." + kind + (ext.startsWith("ot") ? "-template" : ""),
          "content.xml":
            '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:' +
            kind +
            ">" +
            pair((s) => "<text:p>" + s + "</text:p>") +
            "</office:" +
            kind +
            "></office:body></office:document-content>",
          "styles.xml": "<styles/>"
        })
      );
  }
  const paragraphs = pair((s) => "<p>" + s + "</p>");
  add("html htm", "<!doctype html><html><body>" + paragraphs + "<!--fixed--></body></html>");
  add("xhtml", '<html xmlns="http://www.w3.org/1999/xhtml"><body>' + paragraphs + "</body></html>");
  add("md markdown", "Hello\r\n\r\nKeep\r\n\r\n" + "~~~\r\nvar fixed = 1\r\n~~~\r\n");
  add("txt", "Hello\r\n\r\nKeep\r\n");
  add("xml", '<root id="fixed">' + paragraphs + "</root>");
  add(
    "xml",
    '<resources><string name="a">Hello</string><string translatable="false" name="fixed">Skip</string><string name="b">Keep</string></resources>',
    false,
    "android"
  );
  add("dita", '<topic id="fixed"><body>' + paragraphs + "</body></topic>");
  add(
    "xini",
    "<Xini><Elements><Element><Fields>" +
      pair((s, i) => '<Field FieldID="' + i + '"><Seg>' + s + "</Seg></Field>") +
      "</Fields></Element></Elements></Xini>"
  );
  add(
    "wix",
    '<WixLocalization Culture="en-US">' +
      pair((s, i) => '<String Id="s' + i + '">' + s + "</String>") +
      "</WixLocalization>"
  );
  add(
    "resx",
    "<root>" +
      pair((s, i) => '<data name="s' + i + '"><value>' + s + "</value><comment>fixed</comment></data>") +
      "</root>"
  );
  add("dtd", '<!ENTITY a "Hello">\n<!ENTITY b "Keep">');
  add("mif", "<MIFFile 2020>\n<Para <String \x60Hello'> >\n<Para <String \x60Keep'> >");
  const story =
    '<Story Self="s">' +
    pair(
      (s) =>
        "<ParagraphStyleRange><CharacterStyleRange><Content>" +
        s +
        "</Content></CharacterStyleRange></ParagraphStyleRange>"
    ) +
    "</Story>";
  add("icml", "<Document>" + story + "</Document>");
  add(
    "idml",
    await zip({
      mimetype: "application/vnd.adobe.indesign-idml-package",
      "designmap.xml":
        '<Document xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><idPkg:Story src="Stories/Story_s.xml"/></Document>',
      "Stories/Story_s.xml": story
    })
  );
  add("json", '{"a":"Hello",  "b":"Ke\\u0065p","n":1.00e+05,"x":null}');
  add("yaml yml", "# fixed\r\na: 'Hello'\r\nb: Keep\r\n");
  add("ts", 'export const labels = { a: "Hello", b: "Keep" };');
  add("php", "<?php return ['a' => 'Hello', 'b' => 'Keep'];");
  add("properties", "# fixed\r\na=Hello\r\nb=Keep\r\n");
  add("strings", '"a" = "Hello";\n"b" = "Keep";\n');
  add("srt", "1\r\n00:00:01,000 --> 00:00:02,000\r\nHello\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nKeep\r\n");
  add("vtt", "WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n\n00:03.000 --> 00:04.000\nKeep\n");
  add("sbv", "0:00:01.000,0:00:02.000\nHello\n\n0:00:03.000,0:00:04.000\nKeep\n");
  for (const ext of ["csv", "tsv"])
    add(
      ext,
      "id,source,target,other\r\n01,Hello,Old,fixed\r\n02,Keep,Stay,fixed\r\n".replaceAll(
        ",",
        ext === "csv" ? "," : "\t"
      ),
      true
    );
  const bilingual = (fn) => pair((s, i) => fn(s, i === 0 ? "Old" : "Stay", i + 1));
  add(
    "tmx",
    '<tmx version="1.4"><header srclang="en"/><body>' +
      bilingual(
        (s, t, i) =>
          '<tu tuid="' +
          i +
          '"><tuv xml:lang="en"><seg>' +
          s +
          '</seg></tuv><tuv xml:lang="fr"><seg>Fixe</seg></tuv><tuv xml:lang="tr"><seg>' +
          t +
          "</seg></tuv></tu>"
      ) +
      "</body></tmx>",
    true
  );
  add(
    "xlf sdlxliff",
    '<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" version="1.2"><file original="sample" source-language="en" target-language="tr" datatype="plaintext"><body>' +
      bilingual(
        (s, t, i) => '<trans-unit id="' + i + '"><source>' + s + "</source><target>" + t + "</target></trans-unit>"
      ) +
      "</body></file></xliff>",
    true
  );
  add(
    "xliff",
    '<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="tr"><file id="f">' +
      bilingual(
        (s, t, i) =>
          '<unit id="' + i + '"><segment><source>' + s + "</source><target>" + t + "</target></segment></unit>"
      ) +
      "</file></xliff>",
    true
  );
  add(
    "ttx",
    '<TRADOStag><FrontMatter><UserSettings SourceLanguage="en" TargetLanguage="tr"/></FrontMatter><Body><Raw>' +
      bilingual((s, t, i) => '<Tu id="' + i + '"><Tuv Lang="en">' + s + '</Tuv><Tuv Lang="tr">' + t + "</Tuv></Tu>") +
      "</Raw></Body></TRADOStag>",
    true
  );
  add(
    "txml",
    '<txml locale="en" targetlocale="tr"><translatable>' +
      bilingual((s, t, i) => '<segment id="' + i + '"><source>' + s + "</source><target>" + t + "</target></segment>") +
      "</translatable></txml>",
    true
  );
  add(
    "ts",
    '<TS language="tr"><context><name>Test</name>' +
      bilingual((s, t) => "<message><source>" + s + "</source><translation>" + t + "</translation></message>") +
      "</context></TS>",
    true,
    "qt"
  );
  add(
    "po pot",
    bilingual((s, t, i) => "#. fixed " + i + '\r\nmsgid "' + s + '"\r\nmsgstr "' + t + '"\r\n\r\n'),
    true
  );
  return fixtures;
}
module.exports = { documentFixtures };
