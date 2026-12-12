// Trust comes from the app. A catalogue is never needed to verify a local file.
// Pack signers carry a delegation from the catalogue root. They cannot sign a catalogue.
import { SPELLING_ROOT, SPELLING_SEED } from "./catalog-seed.js";

export const SPELLING_SOURCE = "";
export const SPELLING_PACK_LIMIT = 48 * 1024 * 1024;
export const SPELLING_CATALOG_LIMIT = 2 * 1024 * 1024;
const DATA_LIMIT = 128 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hex = /^[a-f0-9]{64}$/;
function requireValue(condition, message = "Invalid spelling dictionary metadata.") {
  if (!condition) throw new Error(message);
}
function text(value, limit = 160) {
  return (
    typeof value === "string" &&
    value.trim() &&
    value.length <= limit &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}
function size(value, limit) {
  return Number.isSafeInteger(value) && value > 0 && value <= limit;
}
function decode64(s, length) {
  requireValue(typeof s === "string" && s.length === 4 * Math.ceil(length / 3), "Malformed spelling signature.");
  const binary = atob(s);
  requireValue(binary.length === length && btoa(binary) === s, "Malformed spelling signature.");
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
export async function spellingDigest(data) {
  requireValue(globalThis.crypto?.subtle, "Signature verification is unavailable in this browser.");
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
async function authenticate(envelope, publicKey, format) {
  requireValue(globalThis.crypto?.subtle, "Signature verification is unavailable in this browser.");
  requireValue(typeof envelope?.payload === "string", "Missing signed spelling data.");
  const key = await crypto.subtle.importKey("raw", decode64(publicKey, 32), "Ed25519", false, ["verify"]);
  const ok = await crypto.subtle.verify(
    "Ed25519",
    key,
    decode64(envelope.signature, 64),
    encoder.encode(envelope.payload)
  );
  requireValue(ok, "Invalid spelling signature.");
  const body = JSON.parse(envelope.payload);
  requireValue(body?.format === format, "Unsupported spelling format.");
  return body;
}
function metadata(p) {
  requireValue(
    p &&
      text(p.id, 80) &&
      /^[a-z][a-z0-9-]*$/.test(p.id) &&
      text(p.version, 48) &&
      /^\d+\.\d+\.\d+$/.test(p.version) &&
      text(p.title) &&
      text(p.license, 320) &&
      text(p.source, 640) &&
      p.source.startsWith("https://") &&
      text(p.keyId, 64) &&
      hex.test(p.keyId) &&
      Array.isArray(p.locales) &&
      size(p.locales.length, 96) &&
      p.locales.every((locale) => text(locale, 64) && Intl.getCanonicalLocales(locale)[0] === locale) &&
      new Set(p.locales).size === p.locales.length
  );
  requireValue(p.engine === "hunspell-utf8-v1", "This dictionary needs a different spelling engine.");
  return {
    id: p.id,
    version: p.version,
    title: p.title,
    locales: [...p.locales],
    license: p.license,
    source: p.source,
    keyId: p.keyId,
    engine: p.engine
  };
}
function release(p) {
  requireValue(text(p?.sha256, 64) && hex.test(p.sha256) && size(p.bytes, SPELLING_PACK_LIMIT));
  return { ...metadata(p), sha256: p.sha256, bytes: p.bytes };
}
function binding(item) {
  return item.id + "@" + item.version;
}
export function isSpellingWithdrawn(item, checkpoint) {
  return Boolean(checkpoint?.revoked?.includes(item.sha256) || checkpoint?.revokedKeys?.includes(item.keyId));
}
function checkHistory(item, checkpoint) {
  requireValue(!isSpellingWithdrawn(item, checkpoint), "The publisher withdrew this dictionary or its signing key.");
  const prior = checkpoint?.bindings?.[binding(item)];
  requireValue(!prior || prior === item.sha256, "The same dictionary version already has a different checksum.");
}
function unionHashes(values, known = []) {
  requireValue(Array.isArray(values) && values.every((value) => text(value, 64) && hex.test(value)));
  return [...new Set([...known, ...values])];
}

async function inputBytes(input, limit) {
  const part = typeof input === "string" ? encoder.encode(input) : input;
  requireValue(size(part?.size ?? part?.byteLength, limit), "The spelling file is empty or too large.");
  if (part instanceof Blob) return new Uint8Array(await part.arrayBuffer());
  if (part instanceof Uint8Array) return new Uint8Array(part);
  requireValue(part instanceof ArrayBuffer, "Invalid spelling file.");
  return new Uint8Array(part.slice(0));
}

async function verifyCatalog(input, prior, root, seed) {
  const bytes = await inputBytes(input, SPELLING_CATALOG_LIMIT);
  const envelope = JSON.parse(decoder.decode(bytes));
  const body = await authenticate(envelope, root, "loopcat-spelling-index-v1");
  const { sequence, issuedAt, expiresAt } = body;
  requireValue(size(sequence, Number.MAX_SAFE_INTEGER) && Array.isArray(body.releases) && body.releases.length <= 2048);
  const issued = Date.parse(issuedAt),
    expires = Date.parse(expiresAt);
  requireValue(text(issuedAt, 40) && text(expiresAt, 40) && expires > issued, "Invalid spelling catalogue dates.");
  // A bundled snapshot remains useful for language matching and offline import after expiry.
  if (!seed)
    requireValue(
      issued <= Date.now() + 300000 && expires > Date.now(),
      "Spelling catalogue is expired or not yet valid."
    );
  const digest = await spellingDigest(encoder.encode(envelope.payload));
  requireValue(
    !prior || sequence > prior.sequence || (sequence === prior.sequence && digest === prior.digest),
    "This spelling catalogue is older than or conflicts with the accepted revision."
  );
  const checkpoint = {
    sequence,
    digest,
    expiresAt,
    revoked: unionHashes(body.revoked, prior?.revoked),
    revokedKeys: unionHashes(body.revokedKeys, prior?.revokedKeys),
    bindings: { ...prior?.bindings }
  };
  const ids = new Set();
  const releases = body.releases.map((entry) => {
    const item = release(entry);
    requireValue(!ids.has(item.id), "Multiple active versions for one dictionary.");
    ids.add(item.id);
    checkHistory(item, checkpoint);
    checkpoint.bindings[binding(item)] = item.sha256;
    return item;
  });
  return { sequence, issuedAt, expiresAt, releases, checkpoint };
}

export function getStarterCatalog() {
  return verifyCatalog(SPELLING_SEED, null, SPELLING_ROOT, true);
}

export function verifySpellingCatalog(input, prior = null, root = SPELLING_ROOT) {
  return verifyCatalog(input, prior, root, false);
}

async function readBounded(stream, limit, onProgress = undefined, length = 0) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      requireValue(total <= limit, "Spelling data exceeds the expected size.");
      chunks.push(value);
      onProgress?.(total, length);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Fixed layout: 4-byte big-endian envelope size, exact JSON envelope, one gzip
// stream containing the three signed byte ranges. No archive paths or scripts.
export async function verifySpellingPack(input, checkpoint = null, expectedRelease = null, root = SPELLING_ROOT) {
  const bytes = await inputBytes(input, SPELLING_PACK_LIMIT);
  const sha256 = await spellingDigest(bytes);
  if (expectedRelease)
    requireValue(
      expectedRelease.bytes === bytes.length && expectedRelease.sha256 === sha256,
      "The dictionary download does not match the selected release."
    );
  requireValue(bytes.length > 4, "Incomplete spelling file.");
  const n = new DataView(bytes.buffer).getUint32(0);
  requireValue(size(n, 32768) && n + 4 < bytes.length, "Invalid spelling manifest size.");
  const header = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(4, n + 4));
  const envelope = JSON.parse(header);
  // Changing whitespace, key order or adding unsigned fields must not produce a
  // second valid file digest that evades a withdrawal of the original bytes.
  requireValue(
    header ===
      JSON.stringify({
        payload: envelope.payload,
        signature: envelope.signature,
        certificate: { payload: envelope.certificate?.payload, signature: envelope.certificate?.signature }
      }),
    "Noncanonical spelling file."
  );
  const certificate = await authenticate(envelope.certificate, root, "loopcat-spelling-signer-v1");
  const keyId = await spellingDigest(decode64(certificate.publicKey, 32));
  const manifest = await authenticate(envelope, certificate.publicKey, "loopcat-spelling-pack-v1");
  const item = release({ ...manifest, sha256, bytes: bytes.length });
  requireValue(item.keyId === keyId, "Incorrect spelling signer.");
  checkHistory(item, checkpoint);
  if (expectedRelease)
    requireValue(
      JSON.stringify(item) === JSON.stringify(release(expectedRelease)),
      "The dictionary identity differs from its catalogue listing."
    );
  const files = [manifest.aff, manifest.dic, manifest.notices];
  requireValue(
    files.every((f) => size(f?.bytes, DATA_LIMIT) && hex.test(f?.sha256)) && files[2].bytes <= 4 * 1024 * 1024
  );
  const count = files.reduce((total, file) => total + file.bytes, 0);
  requireValue(count <= DATA_LIMIT, "Spelling data exceeds the size limit.");
  const compressed = bytes.subarray(n + 4);
  requireValue((await spellingDigest(compressed)) === manifest.gzipDigest, "Damaged spelling dictionary.");
  const unpacked = await readBounded(
    new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")),
    count
  );
  requireValue(unpacked.length === count, "Incomplete spelling dictionary.");
  let offset = 0;
  const [aff, dic, notices] = await Promise.all(
    files.map(async (file) => {
      const data = unpacked.slice(offset, offset + file.bytes);
      offset += file.bytes;
      requireValue((await spellingDigest(data)) === file.sha256, "Spelling dictionary checksum mismatch.");
      return data;
    })
  );
  requireValue(
    /^SET\s+UTF-8\s*$/im.test(new TextDecoder().decode(aff.subarray(0, 65536))),
    "Expected a UTF-8 Hunspell dictionary."
  );
  return { ...item, aff, dic, notices: new TextDecoder("utf-8", { fatal: true }).decode(notices) };
}

async function download(source, key, max, { signal = null, onProgress = undefined } = {}) {
  requireValue(source && source.endsWith("/"), "A dictionary download location has not been configured.");
  const base = new URL(source, globalThis.location?.href);
  requireValue(
    (base.protocol === "https:" || (base.protocol === "http:" && base.origin === globalThis.location?.origin)) &&
      !base.username &&
      !base.password &&
      !base.search &&
      !base.hash,
    "Unsupported spelling download location."
  );
  const timeout = AbortSignal.timeout(60000);
  const response = await fetch(new URL(key, base), {
    method: "GET",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  const length = Number(response.headers.get("content-length"));
  requireValue(response.ok && response.body && length <= max, "Spelling download failed or file is too large.");
  return readBounded(response.body, max, onProgress, key === "index.json" ? length : max);
}

export async function downloadSpellingPack(releaseEntry, checkpoint, source = SPELLING_SOURCE, options = {}) {
  requireValue(
    !checkpoint?.expiresAt || Date.parse(checkpoint.expiresAt) > Date.now(),
    "Refresh the expired spelling catalogue before downloading."
  );
  const item = release(releaseEntry);
  checkHistory(item, checkpoint);
  const bytes = await download(source, "packs/" + item.sha256 + ".spellpack", item.bytes, options);
  await verifySpellingPack(bytes, checkpoint, item);
  return bytes;
}
export async function downloadSpellingCatalog(prior = null, source = SPELLING_SOURCE, options = {}) {
  return verifySpellingCatalog(await download(source, "index.json", SPELLING_CATALOG_LIMIT, options), prior);
}
