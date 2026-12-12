// Independent readers for synthetic resource exports, without Office or renderer builds.
// Requires Python with openpyxl and XlsxWriter, plus a Playwright Chromium installation.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
const bundled = path.join(
  os.homedir(),
  ".cache",
  "codex-runtimes",
  "codex-primary-runtime",
  "dependencies",
  "python",
  process.platform === "win32" ? "python.exe" : "python"
);
const python =
  process.env.LOOPCAT_PYTHON ||
  (fs.existsSync(bundled) ? bundled : process.platform === "win32" ? "python" : "python3");

const adapter = String.raw`
# Author and verify known bilingual values independently of LoopCAT.
import base64,csv,io,json,sys,zipfile
import xml.etree.ElementTree as ET
import openpyxl,xlsxwriter

source=["Hello","Keep"]
baseline=["Eski","Koru"]
revision='İğde, "ışık" & <yeni> | مرحبًا e\u0301 🪐'
notes=['first, "note"\nnext','second']
status=["admitted","forbidden"]
headers=["source","target","status","notes","definition","comment"]
languages=["en","tr"]
def table(i):
    return [source[i],baseline[i],status[i],notes[i],"definition-"+str(i),"stable-"+str(i)]
def author():
    files={}
    for ext,delimiter in [("csv",","),("tsv","\t"),("txt","|")]:
        text=io.StringIO(newline="")
        writer=csv.writer(text,delimiter=delimiter,lineterminator="\r\n")
        writer.writerows([headers,table(0),table(1)])
        files[ext]=text.getvalue().encode("utf-16" if ext=="txt" else "utf-8-sig")
    out=io.BytesIO()
    with xlsxwriter.Workbook(out,{"in_memory":True}) as book:
        words=book.add_worksheet("Words")
        words.write_row(0,0,headers)
        words.write_row(1,0,table(0))
        words.write_row(2,0,table(1))
        words.write(1,1,baseline[0],book.add_format({"bold":True,"font_color":"#C00037"}))
        words.write_formula(1,6,"=LEN(B2)")
        words.freeze_panes(1,0)
        spare=book.add_worksheet("Reference")
        spare.write(0,0,baseline[0])
        spare.hide()
    files["xlsx"]=out.getvalue()
    tmx=ET.Element("tmx",version="1.4")
    ET.SubElement(tmx,"header",srclang="en")
    body=ET.SubElement(tmx,"body")
    tbx=ET.Element("martif",type="TBX")
    terms=ET.SubElement(ET.SubElement(tbx,"text"),"body")
    for i in range(2):
        unit=ET.SubElement(body,"tu",tuid="TM-"+str(i),creationdate="20251215T101112Z")
        for key,value in [("origin","Catalog"),("domain","UI"),("vendor","retain")]:
            ET.SubElement(unit,"prop",type=key).text=value
        concept=ET.SubElement(terms,"termEntry",id="TB-"+str(i))
        ET.SubElement(concept,"descrip",type="x-loopcat-notes").text=notes[i]
        ET.SubElement(concept,"descrip",type="definition").text="definition-"+str(i)
        for locale,text in [("en",source[i]),("fr","Fixe"),("tr",baseline[i])]:
            ET.SubElement(ET.SubElement(unit,"tuv",{"xml:lang":locale}),"seg").text=text
            tig=ET.SubElement(ET.SubElement(concept,"langSet",{"xml:lang":locale}),"tig",id=locale+"-"+str(i))
            ET.SubElement(tig,"term").text=text
            if locale=="tr":
                ET.SubElement(tig,"termNote",type="administrativeStatus").text=["admittedTerm-admn-sts","deprecatedTerm-admn-sts"][i]
    for ext,doc in [("tmx",tmx),("tbx",tbx)]:
        files[ext]=ET.tostring(doc,encoding="utf-8",xml_declaration=True)
    return {key:base64.b64encode(value).decode("ascii") for key,value in files.items()}

def eq(got,want,label):
    if got!=want:
        raise ValueError(f"{label}: expected {want!r}, found {got!r}")

def check_xml(data,ext,targets,fresh):
    doc=ET.fromstring(data)
    memory=ext=="tmx"
    eq(doc.tag,"tmx" if memory else "martif","root")
    entries=doc.findall("./body/tu" if memory else "./text/body/termEntry")
    eq(len(entries),2,"units")
    for i,entry in enumerate(entries):
        variants=entry.findall("tuv" if memory else "langSet")
        terms={node.attrib["{http://www.w3.org/XML/1998/namespace}lang"]:node.findtext("seg" if memory else "tig/term") for node in variants}
        locales={"en":source[i],"tr":targets[i]}
        if not fresh:locales["fr"]="Fixe"
        eq(terms,locales,"language mapping")
        eq(len(variants),len(locales),"locale count")
        metadata={node.attrib["type"]:node.text for node in entry.findall("prop" if memory else "descrip")}
        if memory:
            eq(metadata.get("domain"),"UI","TM domain")
            eq(metadata.get("origin"),"Catalog","TM provenance")
            eq(entry.get("creationdate"),"20251215T101112Z","TM creation time")
            if not fresh:
                eq(metadata.get("vendor"),"retain","vendor property")
                eq(entry.get("tuid"),"TM-"+str(i),"TM unit identity")
        else:
            eq(metadata.get("x-loopcat-notes"),notes[i],"term notes")
            eq(metadata.get("definition"),"definition-"+str(i),"definition")
            if fresh:
                eq(metadata.get("termStatus"),status[i],"exchange term status")
            else:
                eq(entry.get("id"),"TB-"+str(i),"concept identity")
                eq([node.find("tig").get("id") for node in variants],[lang+"-"+str(i) for lang in ["en","fr","tr"]],"term identities")
                eq(entry.findtext(".//termNote"),["admittedTerm-admn-sts","deprecatedTerm-admn-sts"][i],"designation status")

def check_workbook(data,targets):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        eq(archive.testzip(),None,"ZIP CRC")
    book=openpyxl.load_workbook(io.BytesIO(data),data_only=False)
    try:
        eq(book.sheetnames,["Words","Reference"],"sheet names and order")
        eq(book["Reference"].sheet_state,"hidden","hidden sheet")
        eq(book["Reference"]["A1"].value,baseline[0],"shared string elsewhere")
        words=book["Words"]
        eq(words.freeze_panes,"A2","frozen rows")
        eq(words["B2"].font.bold,True,"cell formatting")
        eq(words["B2"].font.color.rgb,"FFC00037","font color")
        eq(words["G2"].value,"=LEN(B2)","formula")
        eq([cell.value for cell in words[1][:6]],headers,"column labels")
        eq(words.max_row,3,"worksheet row count")
        for i in range(2):
            expected=table(i)
            expected[1]=targets[i]
            eq([cell.value for cell in words[i+2][:6]],expected,"workbook cells")
    finally: book.close()

def check_delimited(data,ext,targets,fresh,memory):
    decoded=data.decode("utf-16" if ext=="txt" else "utf-8-sig")
    rows=list(csv.reader(io.StringIO(decoded,newline=""),delimiter={"csv":",","tsv":"\t","txt":"|"}[ext],strict=True))
    eq(len(rows),3,"table row count")
    if not fresh:
        eq(rows[0],headers,"column order")
        for i in range(2):
            expected=table(i)
            expected[1]=targets[i]
            eq(rows[1+i],expected,"delimited row")
    else:
        eq(len(set(rows[0])),len(rows[0]),"unique headings")
        for i in range(2):
            eq(len(rows[i+1]),len(rows[0]),"column count")
            record=dict(zip(rows[0],rows[i+1]))
            keys=["source","target"] if memory else ["sourceTerm","targetTerm"]
            eq([record[key] for key in keys],[source[i],targets[i]],"fresh source and target")
            eq([record["sourceLang"],record["targetLang"]],languages,"language codes")
            if memory:
                eq([record["projectName"],record["domain"]],["Catalog","UI"],"TM metadata")
            else:
                eq([record["notes"],record["status"],record["definition"]],[notes[i],status[i],"definition-"+str(i)],"term status, definition and notes")

def verify(artifacts):
    counts={}
    eq(sorted(artifacts),sorted(["tmx","tbx","xlsx","csv","tsv","txt"]),"input modes")
    for mode,copies in artifacts.items():
        memory=mode=="tmx"
        canonical="tmx" if memory else "tbx"
        stages={"input":mode,"unchanged":mode,"edited":mode,"exchange":canonical,"csv":"csv","tsv":"tsv"}
        eq(sorted(copies),sorted(stages),"output set")
        eq(copies["unchanged"],copies["input"],"no-edit bytes")
        for stage,ext in stages.items():
            data=base64.b64decode(copies[stage],validate=True)
            targets=baseline if stage in ("input","unchanged") else [revision,baseline[1]]
            fresh=stage in ("exchange","csv","tsv")
            try:
                if ext in ("tbx","tmx"): check_xml(data,ext,targets,fresh)
                elif ext=="xlsx": check_workbook(data,targets)
                else: check_delimited(data,ext,targets,fresh,memory)
            except Exception as error:
                raise RuntimeError(f"{mode}/{stage} ({ext}): {error}") from error
        counts[mode]=list(stages)
    return {"modes":counts,"openpyxl":openpyxl.__version__,"xlsxwriter":xlsxwriter.__version__}

if sys.argv[1]=="fixtures":output={"fixtures":author(),"revision":revision}
else:output=verify(json.loads(sys.stdin.buffer.read().decode("utf8")))
print(json.dumps(output))
`;

function runPython(action, input) {
  const proc = spawnSync(python, ["-I", "-c", adapter, action], {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
    timeout: 30000,
    input: input ? JSON.stringify(input) : ""
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error(proc.stderr || "Python reader failed.");
  return JSON.parse(proc.stdout);
}

async function generate({ fixtures, revision }) {
  const outputs = {};
  const modules = window.CatHan;
  const encode = (data) => {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    return btoa(String.fromCharCode(...bytes));
  };
  for (const [mode, base64] of Object.entries(fixtures)) {
    const type = mode === "tmx" ? "tm" : "tb";
    const records = new Map(),
      entries = [];
    const save = (rows) => {
      entries.push(...structuredClone(rows));
      return rows.length;
    };
    // Persist isolated copies of the service's records for this scenario. Only
    // repositories are substituted. Decoders, parsers and exporters are real.
    const service = window.Resources.createResourceTransferService({
      ...modules,
      project: {
        createResource(input) {
          const value = { ...input, id: "fixture-" + mode };
          records.set(value.id, structuredClone(value));
          return value;
        }
      },
      storage: {
        ...modules.storage,
        get: (store, id) => structuredClone(records.get(id)),
        put: (store, value) => records.set(value.id, structuredClone(value)),
        getAllByIndex: () => structuredClone(entries)
      },
      tm: { ...modules.tm, importTmEntries: save },
      termbase: { ...modules.termbase, importTerms: save }
    });
    const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const file = new File([data], "fixture." + mode);
    const { resource, imported, skipped, invalid } = await service.importFile(file, {
      type,
      sourceLang: "en",
      targetLang: "tr"
    });
    const original = resource.originalFiles[0];
    if (imported !== 2 || skipped || invalid || !original.complete || original.format !== mode)
      throw new Error("Bad import: " + mode);
    const update = async (count) => {
      const output = await service.exportOriginal(type, resource, entries, original.id);
      if (output.updated !== count || !output.filename.endsWith("." + mode))
        throw new Error("Incorrect update: " + mode);
      return encode(output.content);
    };
    const unchanged = await update(0);
    entries[0][type === "tm" ? "target" : "targetTerm"] = revision;
    const edited = await update(1);
    const fresh = (format) => encode(service.exportEntries(type, resource, entries, format).content);
    outputs[mode] = { input: base64, unchanged, edited, exchange: fresh(), csv: fresh("csv"), tsv: fresh("tsv") };
  }
  return outputs;
}

async function main() {
  const initial = runPython("fixtures");
  const compiled = await build({
    entryPoints: [path.join(root, "src/features/resources/resource-transfer-service.js")],
    platform: "browser",
    bundle: true,
    write: false,
    format: "iife",
    globalName: "Resources"
  });
  const channel =
    process.env.LOOPCAT_BROWSER_CHANNEL || (fs.existsSync(chromium.executablePath()) ? undefined : "chrome");
  const browser = await chromium.launch({ headless: true, channel });
  let outputs;
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.request().url() === "https://loopcat.test/"
        ? route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Resource consumers</title>" })
        : route.abort()
    );
    await page.goto("https://loopcat.test/");
    await page.addScriptTag({
      content: "window.CatHan={storage:{makeId:()=>crypto.randomUUID()},tm:{normalizeText:s=>s}};"
    });
    for (const name of ["encoding.js", "tmx.js", "tbx.js", "termbase.js"])
      await page.addScriptTag({ path: path.join(root, name) });
    await page.addScriptTag({ content: compiled.outputFiles[0].text });
    outputs = await page.evaluate(generate, initial);
  } finally {
    await browser.close();
  }
  const report = runPython("verify", outputs);
  for (const [mode, checks] of Object.entries(report.modes)) console.log("Passed", mode, checks.join(", "));
  console.log("Independent reader checks passed for 6 inputs and 30 LoopCAT exports.", {
    openpyxl: report.openpyxl,
    xlsxwriter: report.xlsxwriter
  });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
