// Isolate each dictionary in its own short-lived child. A failed parse, timeout
// or crash fails qualification and cannot leak a prior pack into the next test.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createEngine } from "../src/features/spelling/engine.js";
const file = fileURLToPath(import.meta.url);
const review = JSON.parse(readFileSync(process.argv[2], "utf8"));
const samples = {
  "en-us": ["computer", "computerr"],
  "en-gb": ["colour", "colouur"],
  "tr-tr": ["bilgisayar", "bilgisayarr"],
  "es-es": ["traductor", "traductorr"],
  ca: ["gràcies", "gràciess"],
  ar: ["كتاب", "كتااب"]
};
if (process.argv[3] === "--one") {
  const entry = review.packs[Number(process.argv[4])];
  const files = {};
  for (const key of ["aff", "dic", "notices"]) {
    const data = readFileSync(entry.paths[key]);
    if (createHash("sha256").update(data).digest("hex") !== entry.checksums[key])
      throw new Error("Checksum changed: " + key);
    new TextDecoder("utf8", { fatal: true }).decode(data);
    files[key] = data;
  }
  const engine = await createEngine(files.aff, files.dic);
  try {
    const candidates = files.dic
      .subarray(0, 512 * 1024)
      .toString()
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.split(/[\s/]/, 1)[0]);
    const word = candidates.find((w) => /^[\p{Letter}\p{Mark}]{2,24}$/u.test(w) && engine.check(w));
    // Both dictionaries deliberately ignore or accept unrelated Latin text.
    // Check an impossible form in the language's own script instead.
    const invalid = { "ko-kr": "가고가하다가라가너", "uk-ua": "абабабббббб" }[entry.id] || "qzxvqzxxvqx";
    if (!word || engine.check(invalid)) throw new Error("No recognized sample or gibberish accepted");
    const sample = samples[entry.id];
    if (sample) {
      const [correct, typo] = sample;
      if (!engine.check(correct) || engine.check(typo) || !engine.suggest(typo).includes(correct))
        throw new Error("Suggestion test failed: " + typo + " -> " + engine.suggest(typo).join(", "));
    }
    console.log("OK", entry.id);
  } finally {
    engine.dispose();
  }
} else {
  const results = [];
  let next = 0;
  async function run() {
    while (next < review.packs.length) {
      const index = next++;
      const pack = review.packs[index];
      const child = spawn(process.execPath, [file, process.argv[2], "--one", String(index)], {
        windowsHide: true,
        timeout: 60000
      });
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => {
          output = (output + chunk).slice(-1800);
        });
      const ok = await new Promise((resolve) => {
        child.on("exit", (status) => resolve(status === 0));
        child.on("error", () => resolve(false));
      });
      if (!ok) {
        console.error(pack.id, output);
        process.exitCode = 1;
      }
      results.push({
        id: pack.id,
        ok,
        checksums: pack.checksums,
        linguisticSample: samples[pack.id] || null,
        ...(!ok && { error: output })
      });
    }
  }
  await Promise.all([run(), run(), run()]);
  writeFileSync(
    process.argv[2] + ".checks.json",
    JSON.stringify(
      results.sort((a, b) => a.id.localeCompare(b.id)),
      null,
      2
    )
  );
  console.log(results.filter((x) => x.ok).length, "of", results.length, "qualified.");
}
