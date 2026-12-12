// Author actual review files independently of the original-format reconstruction path.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "test-artifacts", "file-formats", "generated");
fs.mkdirSync(output, { recursive: true });
const context = vm.createContext({ window: { CatHan: {} }, TextEncoder, TextDecoder, Uint8Array, btoa, atob });
for (const name of ["protected-tags", "docx", "xliff"]) {
  const filename = path.join(root, name + ".js");
  vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
}
const { docx, xliff } = context.window.CatHan;
const project = { name: "Synthetic review", sourceLang: "en", targetLang: "tr" };
const rows = [
  {
    id: "first",
    documentId: "a",
    source: "Same",
    target: "Çiçek & ay",
    status: "confirmed",
    comments: [{ body: "Review A", state: "open" }]
  },
  { id: "second", documentId: "b", source: "Same", target: "مرحبا", status: "draft", reviewNote: "Review B" },
  { id: "third", documentId: "b", source: "Keep empty", target: "", status: "empty", targetCleared: true },
  { id: "fourth", documentId: "b", source: "Spacing", target: "  İğde  ", status: "draft" }
];
const review = docx.buildBilingualDocx(project, rows, {
  qaChecks: [{ segmentId: "second", severity: "warning", message: "Check B" }]
});
fs.writeFileSync(path.join(output, "review.docx"), Buffer.from(review));
for (const [file, build] of [
  ["generated-12.xlf", xliff.buildXliff],
  ["generated-22.xlf", xliff.buildXliff22]
]) {
  fs.writeFileSync(path.join(output, file), build(project, rows));
}
const python = String.raw`
import sys,zipfile
from pathlib import Path
import xml.etree.ElementTree as ET
from translate.storage import factory,xliff2
root=Path(sys.argv[1])
before=["Same","Same","Keep empty","Spacing"]
after=["Çiçek & ay","مرحبا","","  İğde  "]
with zipfile.ZipFile(root / "review.docx") as archive:
    assert archive.testzip() is None
    doc=ET.fromstring(archive.read("word/document.xml"))
    rows=[["".join(t.text or "" for t in cell.findall(".//{*}t")) for cell in row.findall("{*}tc")] for row in doc.findall(".//{*}tr")]
    assert len(rows)==5 and all(len(row)==4 for row in rows),rows
    assert [r[0] for r in rows[1:]]==[f"{i}. {s}" for i,s in enumerate(before,1)],rows
    assert [r[1] for r in rows[1:]]==after,rows
    assert [r[2] for r in rows[1:]]==["confirmed","draft","empty","draft"],rows
    assert "Review A" in rows[1][3] and "Review B" in rows[2][3] and "Check B" in rows[2][3] and not rows[3][3],rows
print("PASS bilingual DOCX content, ordering, QA, notes, empty targets and spaces")
for num in ("12","22"):
    path=root / ("generated-"+num+".xlf")
    xml=ET.parse(path)
    assert xml.getroot().get("version")==num[0]+"."+num[1]
    units=xml.findall(".//{*}trans-unit" if num=="12" else ".//{*}unit")
    ids=[u.get("id" if num=="12" else "name") for u in units]
    assert ids==["first","second","third","fourth"],ids
    with path.open("rb") as f:
        store=factory.getobject(str(path)) if num=="12" else xliff2.Xliff2File(f)
        sources=[str(u.source) for u in store.units]
        targets=[str(u.target) for u in store.units]
        assert sources==before and targets==after,(sources,targets)
    print("PASS generated XLIFF "+num+" in Translate Toolkit")
`;
const check = spawnSync(
  process.env.LOOPCAT_PYTHON || (process.platform === "win32" ? "python" : "python3"),
  ["-c", python, output],
  { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONOPTIMIZE: "0" } }
);
if (check.error) throw check.error;
process.stdout.write(check.stdout);
assert.equal(check.status, 0, check.stderr);
