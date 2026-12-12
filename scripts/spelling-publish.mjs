// Operator tooling only. The runtime has no access to the private keys.
import { createPrivateKey, createPublicKey, sign, createHash } from "node:crypto";
import { readFile, writeFile, mkdir, readdir, realpath, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import path from "node:path";
import {
  SPELLING_PACK_LIMIT,
  verifySpellingCatalog,
  verifySpellingPack
} from "../src/features/spelling/distribution.js";

const hash = (data) => createHash("sha256").update(data).digest("hex");
export function spellingPublicKey(key) {
  return Buffer.from(createPublicKey(key).export({ format: "jwk" }).x, "base64url").toString("base64");
}
export function signSpellingData(data, key) {
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Use an Ed25519 signing key.");
  const payload = JSON.stringify(data);
  return { payload, signature: sign(null, Buffer.from(payload), key).toString("base64") };
}

export async function makeSignedSpellingPack(identity, files, rootKey, packKey) {
  const trust = spellingPublicKey(rootKey);
  const publicKey = spellingPublicKey(packKey);
  if (publicKey === trust) throw new Error("Pack and catalogue keys must be distinct.");
  const certificate = signSpellingData({ format: "loopcat-spelling-signer-v1", publicKey }, rootKey);
  const keyId = hash(Buffer.from(publicKey, "base64"));
  const fileInfo = (file) => ({ bytes: file.length, sha256: hash(file) });
  const { aff, dic, notices } = files;
  const compressed = gzipSync(Buffer.concat([aff, dic, notices]), { level: 6 });
  const manifest = {
    ...identity,
    format: "loopcat-spelling-pack-v1",
    engine: "hunspell-utf8-v1",
    keyId,
    aff: fileInfo(aff),
    dic: fileInfo(dic),
    notices: fileInfo(notices),
    gzipDigest: hash(compressed)
  };
  const envelope = Buffer.from(JSON.stringify({ ...signSpellingData(manifest, packKey), certificate }));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(envelope.length);
  const bytes = Buffer.concat([prefix, envelope, compressed]);
  const pack = await verifySpellingPack(bytes, null, null, trust);
  const { aff: _aff, dic: _dic, notices: _notices, ...release } = pack;
  return { bytes, release };
}

const readData = async (file, limit = 128 * 1024 * 1024) => {
  if ((await stat(file)).size > limit) throw new Error("Input exceeds the size limit: " + file);
  return readFile(file);
};
const readKey = async (file) => createPrivateKey(await readData(file, 32768));
const uniqueWrite = (file, data) => writeFile(file, data, { flag: "wx" });
function inside(parent, child) {
  const rel = path.relative(parent, child);
  return !rel || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel));
}
export async function stageSpellingRelease(review, rootKey, packKey, output, prior = null) {
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) throw new Error("Choose an empty staging directory.");
  const packs = path.join(output, "packs");
  await mkdir(packs);
  const releases = [];
  const root = spellingPublicKey(rootKey);
  for (const entry of review.packs) {
    const { paths, checksums, ...identity } = entry;
    const files = {};
    for (const key of ["aff", "dic", "notices"]) {
      const bytes = await readData(paths[key]);
      if (hash(bytes) !== checksums[key]) throw new Error("Reviewed bytes differ for " + entry.id + " " + key);
      if (bytes.includes(0)) throw new Error("Unexpected null byte in " + entry.id + " " + key);
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      files[key] = bytes;
    }
    const { release, bytes } = await makeSignedSpellingPack(identity, files, rootKey, packKey);
    await uniqueWrite(path.join(packs, release.sha256 + ".spellpack"), bytes);
    releases.push(release);
  }
  const { sequence, issuedAt, expiresAt, revoked, revokedKeys } = review;
  const index = JSON.stringify(
    signSpellingData(
      { format: "loopcat-spelling-index-v1", sequence, issuedAt, expiresAt, revoked, revokedKeys, releases },
      rootKey
    )
  );
  const checked = await verifySpellingCatalog(index, prior, root);
  // Publish the index last. A failed stage is never a release.
  await uniqueWrite(path.join(output, "index.json"), index);
  return { index, root, checked };
}

export async function verifyStagedSpellingRelease(output, root, prior = null) {
  const index = await readData(path.join(output, "index.json"), 2 * 1024 * 1024);
  const catalog = await verifySpellingCatalog(index, prior, root);
  for (const release of catalog.releases) {
    const bytes = await readData(path.join(output, "packs", release.sha256 + ".spellpack"), SPELLING_PACK_LIMIT);
    await verifySpellingPack(bytes, catalog.checkpoint, release, root);
  }
  return catalog;
}
export async function publishSpellingCli(args) {
  if (args[0] === "verify" && args.length === 3) {
    const checked = await verifyStagedSpellingRelease(args[1], args[2]);
    return "Verified " + checked.releases.length + " dictionary packs.";
  }
  if (args[0] !== "stage" || (args.length !== 5 && args.length !== 6))
    throw new Error(
      "Use stage review.json root.pem signer.pem fresh-output-dir [new-seed.js] or verify output-dir trusted-public-key-base64"
    );
  const [, reviewPath, rootPath, signerPath, out, seed] = args;
  await mkdir(out, { recursive: true });
  const dir = await realpath(out);
  const workspace = await realpath(process.cwd());
  for (const file of [rootPath, signerPath]) {
    const real = await realpath(file);
    if (inside(dir, real) || inside(workspace, real))
      throw new Error("Keep private keys outside both the repository and release directory.");
  }
  const review = JSON.parse(await readFile(reviewPath, "utf8"));
  const checks = JSON.parse(await readFile(reviewPath + ".checks.json", "utf8"));
  if (
    !review.packs.length ||
    !review.packs.every((p) =>
      checks.some(
        (c) =>
          c.id === p.id &&
          c.ok === true &&
          ["aff", "dic", "notices"].every((key) => p.checksums[key] === c.checksums[key])
      )
    )
  )
    throw new Error("Run scripts/spelling-check.mjs for every reviewed dictionary before staging.");
  const rootKey = await readKey(rootPath);
  const packKey = await readKey(signerPath);
  const { index, root, checked } = await stageSpellingRelease(review, rootKey, packKey, dir, review.prior ?? null);
  if (seed)
    await uniqueWrite(
      seed,
      "// Generated with scripts/spelling-publish.mjs. Public verification data only.\nexport const SPELLING_ROOT = " +
        JSON.stringify(root) +
        ";\nexport const SPELLING_SEED = " +
        JSON.stringify(index) +
        ";\n"
    );
  return "Verified and staged " + checked.releases.length + " packs. Catalogue public key: " + root;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  publishSpellingCli(process.argv.slice(2)).then(console.log, (e) => {
    console.error(e);
    process.exitCode = 1;
  });
