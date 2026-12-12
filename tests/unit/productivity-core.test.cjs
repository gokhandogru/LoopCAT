const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const load = (file) => import("../../src/features/productivity/" + file + ".js");

test("stale, canceled and failed bulk writes cannot publish edits or Undo records", async () => {
  const { createProductivityBatch } = await load("batch");
  const { createSegmentTargetStateService } = await import("../../src/features/editor/segment-target-state-service.js");
  const { createCommandBus } = await import("../../src/commands/command-bus.js");
  const { createUndoStore } = await import("../../src/commands/undo-store.js");
  const seed = segment(0, { status: "confirmed", target: "Aç" });
  const recipient = segment(2);
  const session = { getProject: () => ({ id: "p" }), getSegments: () => [seed, recipient] };
  const state = createSegmentTargetStateService({
    getSegments: session.getSegments,
    createId: () => "history",
    nowIso: () => "now",
    nowMs: Date.now,
    clone: structuredClone,
    invalidateFilters() {}
  });
  const undoStore = createUndoStore();
  let mode = "fail";
  let writes = 0;
  const apply = createProductivityBatch({
    session,
    state,
    tags: { missing: () => [], sourceTags: () => [], targetTags: () => [] },
    bus: createCommandBus({ undoStore }),
    flush: () => Promise.resolve(),
    getMany: () => Promise.resolve([structuredClone(recipient), structuredClone(seed)]),
    save: (rows, options) => {
      writes++;
      assert.equal(options.snapshots[0].record.id, seed.id);
      assert.equal(options.expectedRows[0].id, recipient.id);
      if (mode === "fail") throw Error("Write refused");
      if (mode === "edit") seed.revision++;
      options.assertCurrent();
      return Promise.resolve(rows);
    },
    restore() {},
    activeId: () => seed.id,
    refresh() {}
  });
  const request = () => ({
    projectId: "p",
    changes: [{ id: recipient.id, expected: structuredClone(recipient), target: seed.target }],
    reason: "repetition",
    seed: structuredClone(seed)
  });
  const old = request();
  recipient.revision++;
  await assert.rejects(apply(old), /changed/);
  await assert.rejects(apply({ ...request(), signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(writes, 0);
  await assert.rejects(apply(request()), /Write refused/);
  mode = "edit";
  await assert.rejects(apply(request()), /changed/);
  assert.equal(recipient.target, "");
  assert.equal(undoStore.canUndo("p"), false);
  mode = "apply";
  await apply(request());
  assert.equal(recipient.target, "Aç");
  assert.equal(recipient.status, "draft");
  assert.equal(undoStore.canUndo("p"), true);
});
function segment(i, other = {}) {
  return {
    id: "s" + i,
    projectId: "p",
    documentId: i % 2 ? "a" : "b",
    source: "Open",
    target: "",
    revision: 0,
    status: "empty",
    ...other
  };
}

test("30 occurrences keep contextual differences, whitespace and approved translations safe", async () => {
  const { candidate, groups, inconsistent, evidence, extendedChecks, proposedFix, unresolved, findingKey } =
    await load("consistency");
  const rows = Array.from({ length: 30 }, (_, i) => segment(i));
  const seed = Object.assign(rows[0], { status: "confirmed", target: "Aç" });
  for (const s of rows.slice(-5)) s.structure = { key: "state.open" };
  assert.equal(rows.filter((r) => !candidate(seed, r, {})).length, 24);
  for (const change of [
    { targetCleared: true },
    { target: " " },
    { locked: true },
    { translatable: false },
    { structure: { translatable: false } },
    { structure: { editable: false } },
    { reviewState: "blocked" },
    { reviewState: "reviewed" },
    { status: "draft" },
    { status: "confirmed" },
    { readonly: true },
    { source: "open" },
    { source: "Open " },
    { source: "Ópen" },
    { source: "Open 1" },
    { structure: { pluralIndex: 1 } },
    { tags: [{ text: "%1" }] }
  ])
    assert.ok(candidate(seed, segment(2, change), {}));
  const status = rows.at(-1);
  status.target = "Açık";
  assert.ok(inconsistent(groups(rows)[0]));
  assert.equal(extendedChecks([seed], {}, rows).length, 1);
  status.consistencyException = { reason: "status", evidence: evidence(status) };
  assert.equal(extendedChecks(rows, {}).length, 0);
  status.structure.key = "action";
  assert.equal(extendedChecks(rows, {}).length, 2);
  const c = { type: "punctuation", severity: "info", segmentId: "s1" };
  const r = segment(1, { source: "Yes?", target: "Evet." });
  assert.equal(proposedFix(c, r), "Evet?");
  r.qaExceptions = [{ key: findingKey(c, r), reason: "style guide" }];
  assert.equal(unresolved([c], [r]).length, 0);
  r.target = "Hayır.";
  assert.equal(unresolved([c], [r]).length, 1);
});

test("approval is revision-bound and reversible, blocked state survives", async () => {
  const { createSegmentTargetStateService } = await import("../../src/features/editor/segment-target-state-service.js");
  const s = segment(3, {
    target: "Aç",
    status: "confirmed",
    reviewState: "reviewed",
    reviewedBy: "reviewer",
    reviewedRevision: 0
  });
  const state = createSegmentTargetStateService({
    getSegments: () => [s],
    createId: () => 1,
    nowIso: () => new Date().toISOString(),
    nowMs: Date.now,
    clone: structuredClone,
    invalidateFilters() {}
  });
  const before = state.capturePatch(s);
  state.setTarget(s, "Açık", "draft");
  assert.equal(s.reviewState, "needs-review");
  assert.equal(s.targetHistory[0].reviewedBy, "reviewer");
  state.applyPatch(s, before);
  assert.equal(s.reviewState, "reviewed");
  assert.equal(s.reviewedBy, "reviewer");
  s.reviewState = "blocked";
  state.setTarget(s, "Açık", "draft");
  assert.equal(s.reviewState, "blocked");
});

test("1 to 10000 affected rows retain every identity for retirement with small display receipts", async () => {
  const { createBatchTargetCommand } = await import("../../src/commands/segment-commands.js");
  const { createUndoStore } = await import("../../src/commands/undo-store.js");
  const { createCommandBus } = await import("../../src/commands/command-bus.js");
  for (const n of [1, 100, 101, 1000, 10000]) {
    const ids = Array.from({ length: n }, (_, i) => "s" + i),
      patches = ids.map((id) => ({ id }));
    const store = createUndoStore();
    const bus = createCommandBus({ undoStore: store });
    const result = await bus.execute(
      createBatchTargetCommand({
        projectId: "p",
        id: "edit",
        label: "edit",
        segmentIds: ids,
        beforePatches: patches,
        applyFirst: () => ({ patches }),
        restorePatches: () => ({ patches })
      })
    );
    assert.equal(result.receipt.affectedIds.length, Math.min(n, 100));
    store.invalidateAffected("p", [ids.at(-1)]);
    assert.equal(store.canUndo("p"), false);
  }
});

test("alignment stays ordered through omissions, split and join; only approved pairs export", async () => {
  const { align, linkRows, acceptedEntries } = await load("alignment");
  const rows = align(["Invoice 10", "Details", "Item 20"], ["Fatura 10", "Kalem 20"]);
  assert.deepEqual(
    rows.map((r) => r.target),
    ["Fatura 10", "", "Kalem 20"]
  );
  assert.throws(() => acceptedEntries(rows, {}));
  linkRows(rows, 0, "split", "source", 7);
  assert.equal(rows[1].source, " 10");
  linkRows(rows, 0, "join");
  linkRows(rows, 0, "unlink");
  assert.equal(rows[0].target, "");
  linkRows(rows, 0, "join");
  rows[0].accepted = true;
  assert.equal(acceptedEntries(rows, {}).length, 1);
  assert.deepEqual(
    align([], ["one"]).map((r) => r.source),
    [""]
  );
});

test("client templates bind identities and exclude content, AI grants and previous searches", async () => {
  const { clientTemplate, resolveLinks } = await load("clients");
  const r = { id: "r", name: "New", type: "tm", sourceLang: "en", targetLang: "tr" };
  const p = {
    ...r,
    aiSettings: { consent: true },
    documents: ["secret"],
    comments: ["secret"],
    savedViews: [{ filters: { query: "secret", status: "draft" } }],
    resourceLinks: [{ resourceId: "r", name: "Old", type: "tm", penalty: 5, secret: "secret" }]
  };
  const v = clientTemplate(p, "Client", "tr");
  assert.doesNotMatch(JSON.stringify(v), /secret|consent|aiSettings/);
  assert.equal(resolveLinks(v, [r])[0].name, "New");
  assert.equal(resolveLinks(v, [{ ...r, id: "other" }])[0].missing, true);
  assert.equal(resolveLinks(v, [{ ...r, archived: true }])[0].missing, true);
});

test("12 native outputs with colliding names round trip without any private entries", async () => {
  const { deliveryNames, deliveryZip, digest, validName } = await load("delivery");
  const names = deliveryNames(
    Array.from({ length: 12 }, (_, i) => ({ name: i % 2 ? "A.docx" : "a.docx" })),
    "tr"
  );
  assert.equal(new Set(names.map((s) => s.toLowerCase())).size, 12);
  for (const bad of ["../a.txt", "NUL.txt", "dir/a.txt", "..", " x.txt", "a:b.txt"])
    assert.equal(validName(bad), false);
  const bytes = new TextEncoder().encode("translated");
  const hash = await digest(bytes);
  const items = names.map((name) => ({ name, bytes, digest: hash, private: "client-secret" }));
  const data = await deliveryZip(items);
  assert.ok(!Buffer.from(data).includes("client-secret"));
  await assert.rejects(deliveryZip([{ ...items[0], digest: "broken" }]), /verification failed/);
  const { createVerifiedExports } = require("../../desktop/verified-export.cjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "loopcat-delivery-"));
  const writer = createVerifiedExports({
    dialog: { showOpenDialog: () => ({ filePaths: [dir] }) },
    windowFor: () => null
  });
  try {
    const result = await writer.folder(0, { files: items });
    assert.equal(result.verified, true);
    assert.deepEqual((await fs.readdir(path.join(dir, result.folder))).sort(), names.sort());
    await assert.rejects(writer.folder(0, { files: [items[0], items[0]] }), /Invalid delivery/);
    assert.equal((await fs.readdir(dir)).length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
