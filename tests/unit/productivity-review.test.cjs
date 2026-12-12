const { test } = require("node:test");
const assert = require("node:assert/strict");

async function scenario() {
  const api = await import("../../src/features/quality/review-decisions.js");
  const project = { id: "p", sourceLang: "en", targetLang: "tr" };
  const segments = ["First test", "Second\r\ntest"].map((target, index) => ({
    id: "s" + index,
    projectId: "p",
    documentId: "doc",
    source: "Hello",
    target,
    status: "confirmed",
    structure: { key: "key" + index, format: "json" },
    comments: [{ id: "original", body: "Existing comment", state: "open", author: "Editor" }]
  }));
  const baseline = await api.createReviewBaseline(project, segments, true);
  project.wordReviews = [baseline];
  const returned = {
    id: baseline.id,
    rows: [
      { index: 1, source: "Hello", parts: [{ kind: "text", text: "Second\ntest" }], comments: [] },
      {
        index: 0,
        source: "Hello",
        parts: [
          { kind: "del", text: "First" },
          { kind: "ins", text: "Updated" },
          { kind: "text", text: " test" }
        ],
        comments: [
          { wordId: "12", body: "Existing comment", author: "Editor", resolved: true },
          { wordId: "42", body: "Review <this>", author: "Client" }
        ]
      }
    ]
  };
  const plan = () => api.planWordReview(project, segments, returned);
  const changes = (rows) => api.reviewChanges(rows, () => false, "Customer corrections");
  return { project, segments, returned, api, plan, changes };
}
test("Word edits bind by exported cell identity, support independent decisions and preserve original rows", async () => {
  const { segments, api, plan, changes } = await scenario();
  const prior = structuredClone(segments);
  const rows = await plan();
  assert.equal(rows.length, 1);
  assert.deepEqual(changes(rows), []);
  rows[0].parts[1].accept = true;
  assert.equal(changes(rows)[0].target, "FirstUpdated test");
  rows[0].parts[0].accept = true;
  rows[0].comments.forEach((c) => (c.accept = true));
  const [change] = changes(rows);
  assert.equal(change.id, "s0");
  assert.equal(change.target, "Updated test");
  assert.equal(change.revisionNote, "Customer corrections");
  assert.equal(change.comments[0].state, "resolved");
  assert.equal(change.comments[1].body, "Review <this>");
  assert.equal(change.comments[1].author, "Client");
  assert.throws(() => api.reviewChanges(rows, () => true), /Protected/);
  assert.deepEqual(segments, prior);
  segments[0].comments = change.comments;
  assert.equal((await plan())[0].comments.length, 0);
});
test("Word comments can be taken independently of conflicting, cleared, untracked and locked targets", async () => {
  const { segments, returned, plan, changes } = await scenario();
  Object.assign(segments[0], { target: "", targetCleared: true });
  const rows = await plan();
  assert.ok(rows[0].conflict);
  rows[0].parts.forEach((p) => (p.accept = true));
  rows[0].comments[0].accept = true;
  assert.equal(Object.hasOwn(changes(rows)[0], "target"), false);
  rows[0].useWord = true;
  assert.equal(changes(rows)[0].target, "Updated test");
  returned.rows[0].parts[0].text = "New\ntext";
  const untracked = await plan();
  assert.ok(untracked[0].untracked);
  assert.equal(changes(untracked)[0], undefined);
  untracked[0].useWord = true;
  assert.equal(changes(untracked)[0].target, "New\r\ntext");
  segments[0].locked = true;
  const locked = await plan();
  locked[1].useWord = true;
  locked[1].comments[0].accept = true;
  assert.deepEqual(changes(locked), []);
});
test("Word review rejects missing or duplicated rows, wrong projects, source revisions and ambiguous baselines", async () => {
  for (const mutate of [
    ({ returned }) => returned.rows.pop(),
    ({ returned }) => (returned.rows[0].index = 0),
    ({ returned }) => (returned.rows[0].source = "Changed"),
    ({ returned }) => (returned.id = "another"),
    ({ project }) => (project.id = "another"),
    ({ project }) => project.wordReviews.push(project.wordReviews[0]),
    ({ project }) => (project.targetLang = "de"),
    ({ segments }) => (segments[0].source = "Changed"),
    ({ segments }) => (segments[0].structure.key = "another"),
    ({ segments }) => segments.pop()
  ]) {
    const fixture = await scenario();
    mutate(fixture);
    await assert.rejects(fixture.plan(), /Word review|source segment/);
  }
});
test("Revision comparison reconstructs both sides for mixed scripts, whitespace, empty and very long translations", async () => {
  const { api } = await scenario();
  for (const [from, to] of [
    ["", ""],
    ["old", ""],
    ["", "new"],
    ["  Hello 🍏", "Hello 🍊 "],
    ["مرحبا Çiçek", "مرحبا\tçilek"],
    ["old ".repeat(1200), "new ".repeat(1200)]
  ]) {
    const parts = api.compareRevisions(from, to);
    assert.equal(
      api.wordTarget(parts, () => false),
      from
    );
    assert.equal(
      api.wordTarget(parts, () => true),
      to
    );
  }
});
