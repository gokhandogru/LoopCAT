"""Read the synthetic LoopCAT outputs with independent localization libraries.

Run node scripts/verify-document-fidelity.cjs first. In a separate environment
install translate-toolkit==3.21.3 phply==1.2.6 srt==3.5.3, then run this file.
"""

import hashlib
import json
from importlib.metadata import version
from pathlib import Path

import srt
from translate.storage import aresource, dtd, factory, php, properties, resx, xliff2

OUTPUT = Path(__file__).resolve().parents[1] / "test-artifacts" / "file-formats"
SAMPLES = OUTPUT / "documents"
BILINGUAL = ("po", "pot", "qt", "xlf", "sdlxliff", "xliff", "tmx")
READERS = {
    "xliff": xliff2.Xliff2File,
    "php": php.LaravelPHPFile,
    "android": aresource.AndroidResourceFile,
    "resx": resx.RESXFile,
    "dtd": dtd.dtdfile,
    "strings": properties.stringsutf8file,
    "properties": properties.javafile,
}


def check(condition, path, detail):
    if not condition:
        raise ValueError(f"{path.name} failed comparison. {detail!r}")


def read(path, mode, wanted):
    if mode == "srt":
        cues = list(srt.parse(path.read_text(encoding="utf-8")))
        times = [(c.index, c.start.total_seconds(), c.end.total_seconds()) for c in cues]
        check(times == [(1, 1, 2), (2, 3, 4)], path, times)
        texts = [c.content for c in cues]
        check(texts == wanted, path, texts)
        return "srt.parse", texts
    with path.open("rb") as stream:
        store = READERS[mode](stream) if mode in READERS else factory.getobject(str(path))
        if mode == "tmx":
            store.settargetlanguage("tr")
            french = [str(u.gettarget("fr")) for u in store.units]
            check(french == ["Fixe", "Fixe"], path, french)
        sources = [str(u.source) for u in store.units]
        if mode in BILINGUAL:
            check(sources == ["Hello", "Keep"], path, sources)
            texts = [str(u.target) for u in store.units]
        else:
            texts = sources
        if mode == "android":
            wanted = [wanted[0], "Skip", wanted[1]]
        check(texts == wanted, path, texts)
        return type(store).__name__, texts


def main():
    report = {
        "versions": {key: version(key) for key in ["translate-toolkit", "phply", "srt"]},
        "checks": [],
    }
    for mode in dict.fromkeys([*BILINGUAL, *READERS, "srt"]):
        before = ["Old", "Stay"] if mode in BILINGUAL else ["Hello", "Keep"]
        for variant, values in [
            ("original", before),
            ("one", ["İğde", before[1]]),
            ("both", ["İğde", "مَرْحَبًا e\u0301 🪐"]),
        ]:
            path, = SAMPLES.glob(f"{mode}-{variant}.*")
            reader, texts = read(path, mode, values)
            report["checks"].append({
                "file": path.name,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "reader": reader,
                "texts": texts,
            })
        print(f"PASS {mode} ({reader})")
    (OUTPUT / "localization-consumers.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Checked {len(report['checks'])} localization and subtitle files.")


if __name__ == "__main__":
    main()
