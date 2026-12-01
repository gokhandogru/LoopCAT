const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const test = require("node:test");

const moduleUrl = pathToFileURL(path.join(__dirname, "../../src/features/workspace/workspace-archive-store.js")).href;
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function memoryFolder() {
  const files = new Map(),
    directories = new Set([""]);
  const stats = { reads: 0, deletes: 0, failDeleteAfter: Infinity, failProof: false, onProof: null };
  function write(name, value) {
    files.set(name, new Blob([typeof value === "string" ? value : JSON.stringify(value)]));
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join("/"));
  }
  const missing = () => Object.assign(new Error("Missing"), { name: "NotFoundError" });
  function directory(prefix) {
    const joined = (name) => [prefix, name].filter(Boolean).join("/");
    return {
      kind: "directory",
      name: prefix.split("/").at(-1),
      async getDirectoryHandle(name, { create = false } = {}) {
        await Promise.resolve();
        const key = joined(name);
        if (!directories.has(key) && !create) throw missing();
        directories.add(key);
        return directory(key);
      },
      async getFileHandle(name, { create = false } = {}) {
        await Promise.resolve();
        const key = joined(name);
        if (!files.has(key) && !create) throw missing();
        return {
          kind: "file",
          name,
          getFile() {
            stats.reads++;
            if (!files.has(key)) return Promise.reject(missing());
            return Promise.resolve(files.get(key));
          },
          createWritable() {
            let bytes;
            return Promise.resolve({
              write(value) {
                bytes = value;
                return Promise.resolve();
              },
              close() {
                if (key.endsWith("ancestry.json") && stats.failProof)
                  return Promise.reject(new Error("Publication failed"));
                files.set(key, new Blob([bytes]));
                if (key.endsWith("ancestry.json")) stats.onProof?.();
                return Promise.resolve();
              },
              abort() {
                return Promise.resolve();
              }
            });
          }
        };
      },
      async *entries() {
        const base = prefix + "/";
        for (const key of files.keys())
          if (key.startsWith(base) && !key.slice(base.length).includes("/"))
            yield [key.slice(base.length), { kind: "file" }];
      },
      removeEntry(name) {
        if (stats.deletes >= stats.failDeleteAfter) return Promise.reject(new Error("Cleanup interrupted"));
        stats.deletes++;
        files.delete(joined(name));
        return Promise.resolve();
      }
    };
  }
  return { root: directory(""), files, write, stats };
}
function appendHistory(folder, count, previous = null, backups = []) {
  let latest = previous;
  for (let i = 0; i < count; i++) {
    const generation = (latest?.generation || 0) + 1;
    latest = {
      version: 1,
      id: generation.toString(16),
      parentId: latest?.id || null,
      generation,
      createdAt: "2026-12-01T10:00:00Z",
      projects: [],
      backups
    };
    folder.write(`loopcat-v2/generations/${latest.id}.json`, latest);
  }
  folder.write("loopcat-v2/current.json", { version: 1, id: latest.id, digest: digest(latest) });
  return latest;
}

const archiveCodec = {
  async write(value, writable) {
    await writable.write(new TextEncoder().encode(JSON.stringify(value)));
    await writable.close();
    return { digest: digest(value) };
  },
  async read(blob) {
    const value = JSON.parse(await blob.text());
    return { value, digest: digest(value) };
  }
};

test("project lineage stays bounded through compaction and cached readers observe remote advances", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  const writer = createWorkspaceArchiveStore(folder.root, archiveCodec);
  const pkg = { project: { id: "project", name: "Project" }, segments: [] };
  const first = await writer.saveProjectPackage(pkg, { expectedReference: null });
  const reader = createWorkspaceArchiveStore(folder.root, archiveCodec);
  assert.equal((await reader.load()).projects[0].digest, first.digest);
  let previous = first;
  for (let i = 1; i <= 65; i++) {
    previous = await writer.saveProjectPackage(
      { ...pkg, segments: [{ id: "s", target: `${i}` }] },
      { expectedReference: previous }
    );
    assert.ok(previous.ancestors.length <= 64);
    assert.equal(previous.ancestors[0].workspaceId, first.workspaceId);
  }
  const refreshed = (await reader.load({ refresh: true })).projects[0];
  assert.equal(refreshed.digest, previous.digest);
  assert.equal(refreshed.lineageVerified, true);
  assert.equal(refreshed.ancestors.length, 64);
  assert.equal(
    refreshed.ancestors.some((item) => item.packagePath === first.packagePath),
    false
  );
  assert.ok([...folder.files.keys()].filter((name) => name.includes("/generations/")).length <= 64);
  await assert.rejects(reader.saveProjectPackage(pkg, { expectedReference: first }), /folder package changed/);
  const final = (await reader.load({ refresh: true })).projects[0];
  assert.equal(final.digest, previous.digest);
});

test("divergent archive heads cannot advertise lineage proof or accept a save", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder(),
    writer = createWorkspaceArchiveStore(folder.root, archiveCodec);
  const first = await writer.saveProjectPackage({ project: { id: "a" }, segments: [] });
  const original = first.manifest;
  const branch = { ...original, id: "bbbb", parentId: original.id };
  folder.write("loopcat-v2/generations/bbbb.json", branch);
  const other = { ...original, id: "cccc", parentId: original.id };
  folder.write("loopcat-v2/generations/cccc.json", other);
  folder.write("loopcat-v2/current.json", { version: 1, id: other.id, digest: digest(other) });
  const head = await writer.load({ refresh: true });
  assert.equal(head.projects[0].historyDiverged, true);
  assert.equal(head.projects[0].lineageVerified, false);
  await assert.rejects(
    writer.saveProjectPackage({ project: { id: "a" }, segments: [] }, { expectedReference: first }),
    /diverged/
  );
});

test("a valid history above 50,000 opens, migrates once, and bounds subsequent discovery", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  const latest = appendHistory(folder, 50001);
  assert.equal((await createWorkspaceArchiveStore(folder.root).load()).id, latest.id);
  assert.equal([...folder.files.keys()].filter((name) => name.includes("/generations/")).length, 1);
  folder.stats.reads = 0;
  assert.equal((await createWorkspaceArchiveStore(folder.root).load()).id, latest.id);
  assert.ok(folder.stats.reads <= 8, `healthy discovery read ${folder.stats.reads} files`);
  const proof = JSON.parse(await folder.files.get("loopcat-v2/history/ancestry.json").text());
  assert.equal(proof.proof.ancestorCount, 50000);
});

test("legacy writers can append after compaction and repeat compaction retains every recovery class", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  const backups = ["recent", "daily", "rollback", "unverified"].map((id, i) => ({
    id,
    path: `loopcat-v2/backups/${id}.zip`,
    verified: i !== 3,
    rollback: i === 2,
    createdAt: "2026-12-01T10:00:00Z"
  }));
  let latest = appendHistory(folder, 70, null, backups);
  await createWorkspaceArchiveStore(folder.root).load();
  latest = appendHistory(folder, 70, latest, backups); // Exact v1 writer shape, no new fields required.
  const reopened = createWorkspaceArchiveStore(folder.root);
  assert.equal((await reopened.load()).id, latest.id);
  assert.deepEqual(
    (await reopened.discoverBackups()).map((row) => row.id),
    backups.map((row) => row.id)
  );
  assert.equal([...folder.files.keys()].filter((name) => name.includes("/generations/")).length, 1);
});

test("failed proof publication deletes nothing; interrupted deletion leaves a readable suffix", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  const latest = appendHistory(folder, 80);
  folder.stats.failProof = true;
  await assert.rejects(createWorkspaceArchiveStore(folder.root).load(), /Publication failed/);
  assert.equal(folder.stats.deletes, 0);
  folder.stats.failProof = false;
  folder.stats.failDeleteAfter = 20;
  await createWorkspaceArchiveStore(folder.root).load();
  assert.equal(folder.stats.deletes, 20);
  assert.equal((await createWorkspaceArchiveStore(folder.root).load()).id, latest.id);
});

test("pointer changes abort cleanup and real divergence retains both branches", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  const latest = appendHistory(folder, 80);
  let next;
  folder.stats.onProof = () => {
    next = appendHistory(folder, 1, latest);
    folder.stats.failProof = true;
  };
  await assert.rejects(createWorkspaceArchiveStore(folder.root).load(), /Publication failed/);
  assert.equal(folder.stats.deletes, 0);
  folder.stats.onProof = null;
  folder.stats.failProof = false;
  folder.write("loopcat-v2/generations/abcdef.json", { ...next, id: "abcdef", parentId: latest.parentId });
  const divergent = await createWorkspaceArchiveStore(folder.root).load();
  assert.match(divergent.recoveryWarning, /diverged/);
  assert.equal(folder.stats.deletes, 0);
});

test("missing ancestry after compaction or a corrupt proof protects existing metadata", async () => {
  const { createWorkspaceArchiveStore } = await import(moduleUrl);
  const folder = memoryFolder();
  appendHistory(folder, 80);
  await createWorkspaceArchiveStore(folder.root).load();
  const originalProof = folder.files.get("loopcat-v2/history/ancestry.json");
  folder.files.delete("loopcat-v2/history/ancestry.json");
  await assert.rejects(createWorkspaceArchiveStore(folder.root).load(), /ancestry is incomplete/);
  folder.files.set("loopcat-v2/history/ancestry.json", originalProof);
  const corrupted = JSON.parse(await originalProof.text());
  corrupted.proof.headId = "bad";
  folder.write("loopcat-v2/history/ancestry.json", corrupted);
  await assert.rejects(createWorkspaceArchiveStore(folder.root).load(), /checkpoint is damaged/);
  assert.equal([...folder.files.keys()].filter((name) => name.includes("/generations/")).length, 1);
});

test("retention keeps ten recent, seven daily, protected rollback and unverified backups", async () => {
  const { retainedGenerations } = await import(moduleUrl);
  const now = Date.parse("2026-12-01T12:00:00Z");
  const recent = Array.from({ length: 10 }, (_, i) => ({
    id: `recent-${i}`,
    verified: true,
    createdAt: new Date(now - i * 1000).toISOString()
  }));
  const daily = Array.from({ length: 7 }, (_, i) => ({
    id: `daily-${i}`,
    verified: true,
    createdAt: new Date(now - (i + 1) * 86400000).toISOString()
  }));
  const protectedRows = [
    { id: "rollback", verified: true, rollback: true, createdAt: "2025-01-01" },
    { id: "unverified", verified: false }
  ];
  const kept = retainedGenerations(
    [...recent, ...daily, ...protectedRows, { id: "obsolete", verified: true, createdAt: "2024-01-01" }],
    now
  );
  assert.deepEqual(
    new Set(kept.map((row) => row.id)),
    new Set([...recent, ...daily, ...protectedRows].map((row) => row.id))
  );
});
