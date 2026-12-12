const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");

async function fixture() {
  const security = await import("../../src/features/spelling/distribution.js");
  const publisher = await import("../../scripts/spelling-publish.mjs");
  const key = () => generateKeyPairSync("ed25519").privateKey;
  const root = key();
  const trust = publisher.spellingPublicKey(root);
  const signer = key();
  const pack = (word) =>
    publisher.makeSignedSpellingPack(
      {
        id: "en-gb",
        version: "1.0.0",
        locales: ["en-GB"],
        title: "English",
        source: "https://example.org/en",
        license: "test"
      },
      { aff: Buffer.from("SET UTF-8\n"), dic: Buffer.from("1\n" + word + "\n"), notices: Buffer.from("Notices") },
      root,
      signer
    );
  const { bytes, release } = await pack("colour");
  const catalogue = (overrides) =>
    JSON.stringify(
      publisher.signSpellingData(
        {
          format: "loopcat-spelling-index-v1",
          sequence: 1,
          issuedAt: new Date(Date.now() - 10000).toISOString(),
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          releases: [release],
          revoked: [],
          revokedKeys: [],
          ...overrides
        },
        root
      )
    );
  const read = (index, prior = null) => security.verifySpellingCatalog(index, prior, trust);
  const open = (data, checkpoint = null, expected = null) =>
    security.verifySpellingPack(data, checkpoint, expected, trust);
  return { security, publisher, trust, signer, root, bytes, release, pack, catalogue, read, open };
}

test("offline packs remain verifiable independently of an expired listing", async () => {
  const { bytes, release, catalogue, read, open } = await fixture();
  const { checkpoint } = await read(catalogue());
  await assert.rejects(read(catalogue({ expiresAt: new Date(Date.now() - 1000).toISOString() })), /expired/);
  const verified = await open(bytes);
  assert.equal(verified.notices, "Notices");
  assert.equal(new TextDecoder().decode(verified.dic), "1\ncolour\n");
  assert.equal((await open(bytes, checkpoint, release)).sha256, release.sha256);
});

test("reject damaged compressed data, unsigned header additions and untrusted roots", async () => {
  const { bytes, open, security, release } = await fixture();
  const tampered = Buffer.from(bytes);
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(open(tampered), /Damaged/);
  await assert.rejects(open(bytes, null, { ...release, id: "fr" }), /identity/);
  await assert.rejects(security.verifySpellingPack(bytes), /signature/);
  const end = bytes.readUInt32BE() + 4;
  const original = JSON.parse(bytes.subarray(4, end).toString());
  const replaceHeader = (header) => {
    const encoded = Buffer.from(JSON.stringify(header));
    const data = Buffer.concat([Buffer.alloc(4), encoded, bytes.subarray(end)]);
    data.writeUInt32BE(encoded.length);
    return data;
  };
  await assert.rejects(open(replaceHeader({ ...original, extra: true })), /Noncanonical/);
  await assert.rejects(
    open(replaceHeader({ ...original, payload: original.payload.replace("English", "Other") })),
    /signature/
  );
  await assert.rejects(open(bytes.subarray(0, 3)), /Incomplete/);
});

test("catalogue history prevents rollback, version reuse and withdrawal reversal", async () => {
  const { bytes, release, pack, catalogue, read, open, security } = await fixture();
  const index = catalogue();
  const { checkpoint: known } = await read(index);
  await read(index, known);
  await assert.rejects(read(catalogue({ releases: [] }), known), /conflicts/);
  await assert.rejects(read(catalogue({ releases: [release, release] })), /Multiple/);
  const other = await pack("color");
  await assert.rejects(read(catalogue({ sequence: 2, releases: [other.release] }), known), /checksum/);
  await assert.rejects(open(other.bytes, known), /checksum/);
  for (const revoked of [{ revoked: [release.sha256] }, { revokedKeys: [release.keyId] }]) {
    const { checkpoint } = await read(catalogue({ sequence: 2, releases: [], ...revoked }), known);
    assert.ok(security.isSpellingWithdrawn(release, checkpoint));
    await assert.rejects(read(index, checkpoint), /older/);
    const later = await read(catalogue({ sequence: 3, releases: [] }), checkpoint);
    await assert.rejects(open(bytes, later.checkpoint), /withdrew/);
    await assert.rejects(read(catalogue({ sequence: 4 }), later.checkpoint), /withdrew/);
  }
});

test("download paths are fixed and credential-free, bounded, and cancellable", async (t) => {
  const { security, release } = await fixture();
  const source = "https://packs.example.org/library/";
  const progress = [];
  const request = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(url.href, source + "packs/" + release.sha256 + ".spellpack");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.referrerPolicy, "no-referrer");
    options.signal.throwIfAborted();
    return new Response(new Uint8Array(4));
  });
  const download = (options) => security.downloadSpellingPack(release, null, source, options);
  const expired = { expiresAt: new Date(Date.now() - 60000).toISOString() };
  await assert.rejects(security.downloadSpellingPack(release, expired, source), /expired/);
  await assert.rejects(download({ onProgress: (loaded, total) => progress.push([loaded, total]) }), /match/);
  assert.deepEqual(progress, [[4, release.bytes]]);
  await assert.rejects(download({ signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(security.downloadSpellingPack(release, null, "https://user:pass@example.com/"), /Unsupported/);
  assert.equal(request.mock.callCount(), 2);
  request.mock.mockImplementation(() => new Response(new Uint8Array(release.bytes + 1)));
  await assert.rejects(download(), /expected size/);
});

test("bundled signed catalogue maps the initial language test set and contains public metadata only", async () => {
  const { getStarterCatalog } = await import("../../src/features/spelling/distribution.js");
  const { releases } = await getStarterCatalog();
  for (const id of ["ar", "ca", "en-us", "en-gb", "tr-tr", "es-es"])
    assert.ok(
      releases.some((item) => item.id === id),
      id
    );
  for (const release of releases) {
    assert.ok(release.license && release.source && release.sha256);
    assert.ok(!release.paths && !release.aff && !release.dic);
  }
});

test("the optional language page escapes upstream labels and downloads by verified digest", async () => {
  const { spellingPage } = await import("../../scripts/spelling-page.mjs");
  const { release } = await fixture();
  const html = spellingPage({
    sequence: 8,
    expiresAt: "2030-01-01T00:00:00Z",
    releases: [{ ...release, title: "<script>unsafe</script>", source: 'https://example.org/" onclick="bad' }]
  });
  assert.ok(html.includes('href="packs/' + release.sha256 + '.spellpack" download="en-gb-1.0.0.spellpack"'));
  assert.ok(html.includes("&lt;script&gt;unsafe&lt;/script&gt;"));
  assert.doesNotMatch(html, /<script|onclick="bad/);
});
