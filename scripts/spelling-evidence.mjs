// Write an operator evidence record tied to a specific verified release.
// The app consumes only the signed catalogue and signed pack files.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SPELLING_ROOT } from "../src/features/spelling/catalog-seed.js";
import { spellingDigest, verifySpellingCatalog, verifySpellingPack } from "../src/features/spelling/distribution.js";
import { sources } from "./spelling-inventory.mjs";

const [reviewPath, directory, trust = SPELLING_ROOT] = process.argv.slice(2);
if (!reviewPath || !directory) throw new Error("Specify review.json and a staged release directory.");
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const review = await json(reviewPath);
const checks = await json(reviewPath + ".checks.json");
const excluded = await json(path.join(path.dirname(reviewPath), "excluded.json"));
const index = await readFile(path.join(directory, "index.json"));
const catalog = await verifySpellingCatalog(index, review.prior, trust);
if (catalog.releases.length !== review.packs.length || catalog.sequence !== review.sequence)
  throw new Error("Unexpected inventory size or sequence.");
const included = [];
for (const release of catalog.releases) {
  const identity = review.packs.find((p) => p.id === release.id);
  const check = checks.find((c) => c.id === release.id && c.ok);
  if (
    !identity ||
    !check ||
    ["version", "title", "license", "source", "locales"].some(
      (key) => JSON.stringify(identity[key]) !== JSON.stringify(release[key])
    )
  )
    throw new Error("Unreviewed release " + release.id);
  const data = await readFile(path.join(directory, "packs", release.sha256 + ".spellpack"));
  const verified = await verifySpellingPack(data, catalog.checkpoint, release, trust);
  const notices = await readFile(identity.paths.notices);
  if (new TextDecoder().decode(notices) !== verified.notices) throw new Error("Notice mismatch " + release.id);
  for (const [key, bytes] of Object.entries({ aff: verified.aff, dic: verified.dic, notices })) {
    const hash = await spellingDigest(bytes);
    if (check.checksums[key] !== hash || identity.checksums[key] !== hash)
      throw new Error("Unqualified dictionary bytes " + release.id);
  }
  included.push({
    ...release,
    checksums: check.checksums,
    engineChecked: true,
    linguisticSample: check.linguisticSample
  });
}
const record = {
  sequence: catalog.sequence,
  issuedAt: catalog.issuedAt,
  expiresAt: catalog.expiresAt,
  indexSha256: await spellingDigest(index),
  sources,
  debianLockSha256: await spellingDigest(await readFile(new URL("./spelling-debian-lock.json", import.meta.url))),
  included,
  excluded
};
await writeFile(path.join(directory, "qualification.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
console.log(included.length, "qualified releases and", excluded.length, "source dispositions verified.");
