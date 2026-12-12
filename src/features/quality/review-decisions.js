// The Word file identifies a previously saved export. Only the local baseline
// can authorize a row, and changes still carry the *current* preview snapshot.
export const INVALID_REVIEW = "This Word review is incomplete, damaged or contains unsupported changes.";
export const WRONG_REVIEW = "This Word review does not match an export from this project.";
export const STALE_REVIEW = "A source segment changed or disappeared. Export a new Word review.";
export const UNSAFE_TARGET = "Protected content changed. Check the selected edits.";

export function check(condition, message = INVALID_REVIEW) {
  if (!condition) throw new Error(message);
}

export async function digest(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
}

const shape = (segment) =>
  digest(
    JSON.stringify([segment.sourceVersionId, segment.structure, segment.tags, segment.sourceDescriptor], (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]])
          )
        : value
    )
  );
const lines = (text) => text.replace(/\r\n?/g, "\n");

export async function createReviewBaseline(project, segments, includeComments = false) {
  check(segments.length && new Set(segments.map((s) => s.id)).size === segments.length, "No segments to review.");
  const rows = [];
  let commentId = 0;
  for (const segment of segments) {
    check(segment.projectId === project.id && segment.id && typeof segment.source === "string", WRONG_REVIEW);
    const comments = includeComments
      ? (segment.comments || [])
          .filter((c) => c.state !== "resolved" && c.body)
          .map((c) => ({
            id: c.id,
            wordId: String(commentId++),
            body: c.body,
            author: c.author || c.createdByName || "LoopCAT"
          }))
      : [];
    rows.push({
      id: segment.id,
      documentId: segment.documentId,
      source: segment.source,
      target: segment.target || "",
      targetCleared: Boolean(segment.targetCleared),
      structureHash: await shape(segment),
      comments
    });
  }
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    sourceLang: project.sourceLang,
    targetLang: project.targetLang,
    createdAt: new Date().toISOString(),
    rows
  };
}

// A tracked deletion is still present until accepted. An insertion is absent
// until accepted. Rejecting every change must reconstruct the exported text.
export function wordTarget(parts, accept = (part) => part.accept) {
  return parts
    .filter((part) => part.kind === "text" || Boolean(accept(part)) === (part.kind === "ins"))
    .map((part) => part.text)
    .join("");
}

function restoreLines(value, original) {
  if (value === lines(original)) return original;
  const separators = new Set(original.match(/\r\n?|\n/g) || []);
  if (separators.size === 1) return value.replaceAll("\n", [...separators][0]);
  return value;
}

export async function planWordReview(project, segments, returned, isLocked = (row) => Boolean(row.locked)) {
  const matches = (project.wordReviews || []).filter((b) => b.id === returned.id);
  const baseline = matches[0];
  check(
    matches.length === 1 &&
      baseline.projectId === project.id &&
      project.sourceLang === baseline.sourceLang &&
      project.targetLang === baseline.targetLang,
    WRONG_REVIEW
  );
  const current = new Map(segments.map((s) => [s.id, s]));
  const seen = new Set();
  check(baseline.rows.length === returned.rows.length);
  const changes = [];
  for (const row of returned.rows) {
    const base = baseline.rows[row.index];
    check(base && !seen.has(base.id));
    seen.add(base.id);
    check(row.source === lines(base.source), STALE_REVIEW);
    const live = current.get(base.id);
    check(
      live &&
        live.projectId === project.id &&
        live.documentId === base.documentId &&
        live.source === base.source &&
        (await shape(live)) === base.structureHash,
      STALE_REVIEW
    );
    const prior = wordTarget(row.parts, () => false);
    const final = wordTarget(row.parts, () => true);
    const untracked = prior !== lines(base.target);
    const tracked = row.parts.some((part) => part.kind !== "text");
    const conflict = (live.target || "") !== base.target || Boolean(live.targetCleared) !== Boolean(base.targetCleared);
    const comments = [];
    for (const comment of row.comments) {
      // Word renumbers comments when revisions are added or removed. Never
      // resolve a local discussion using Word's numeric id or an ambiguous body.
      const originals = (base.comments || []).filter(
        (c) => lines(c.body) === comment.body && c.author === comment.author
      );
      if (originals.length && !comment.resolved) continue;
      const original = originals.length === 1 && originals[0].id ? originals[0] : null;
      const id =
        "word-" + (await digest(JSON.stringify([baseline.id, row.index, comment.author, comment.date, comment.body])));
      const local = original && live.comments?.find((c) => c.id === original.id && c.body === original.body);
      if (original && (!local || local.state === "resolved")) continue;
      if (live.comments?.some((c) => c.id === id) || comments.some((c) => c.id === id)) continue;
      comments.push({ ...comment, id, resolveId: local?.id, accept: false });
    }
    if (!tracked && !untracked && !comments.length) continue;
    changes.push({
      ...row,
      comments,
      base,
      expected: structuredClone(live),
      conflict,
      tracked,
      untracked,
      locked: Boolean(isLocked(live)),
      useWord: false,
      final: restoreLines(final, base.target)
    });
  }
  return changes;
}

export function proposedTarget(row) {
  if (row.locked || (!row.tracked && !row.untracked)) return row.expected.target || "";
  if ((row.conflict || row.untracked) && !row.useWord) return row.expected.target || "";
  return restoreLines(wordTarget(row.parts), row.base.target);
}

export function reviewChanges(rows, unsafe, revisionNote = "") {
  const changes = [];
  const now = new Date().toISOString();
  for (const row of rows) {
    if (row.locked) continue;
    const target = proposedTarget(row);
    const changed = target !== (row.expected.target || "");
    const selected = row.comments.filter((c) => c.accept);
    if (!changed && !selected.length) continue;
    check(!changed || !target || !unsafe(row.expected, target), UNSAFE_TARGET);
    const change = { id: row.expected.id, expected: row.expected, reason: "word-review" };
    if (changed) Object.assign(change, { target, revisionNote });
    if (selected.length) {
      const comments = structuredClone(row.expected.comments || []);
      for (const c of selected) {
        if (c.resolveId) {
          const local = comments.find((comment) => comment.id === c.resolveId);
          check(local);
          Object.assign(local, { state: "resolved", updatedAt: now });
        } else {
          comments.push({
            id: c.id,
            body: c.body,
            author: c.author,
            state: c.resolved ? "resolved" : "open",
            createdAt: c.date && Number.isFinite(Date.parse(c.date)) ? new Date(c.date).toISOString() : now,
            updatedAt: now
          });
        }
      }
      Object.assign(change, { comments });
    }
    changes.push(change);
  }
  return changes;
}

// Token-level LCS. Keep a bounded fallback for very long paragraphs.
export function compareRevisions(from, to) {
  const tokens = (text) => text.match(/[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu) || [];
  const a = tokens(from),
    b = tokens(to),
    parts = [];
  function push(kind, text) {
    if (!text) return;
    if (parts.at(-1)?.kind === kind) parts.at(-1).text += text;
    else parts.push({ kind, text });
  }
  let i = 0,
    j = 0,
    m = a.length,
    n = b.length;
  while (i < m && j < n && a[i] === b[j]) {
    push("text", a[i++]);
    j++;
  }
  while (m > i && n > j && a[m - 1] === b[n - 1]) {
    m--;
    n--;
  }
  if ((m - i + 1) * (n - j + 1) > 250000) {
    push("del", a.slice(i, m).join(""));
    push("ins", b.slice(j, n).join(""));
  } else {
    const start = i,
      offset = j,
      width = n - j + 1;
    const lengths = new Uint32Array((m - start + 1) * width);
    const at = (x, y) => (x - start) * width + y - offset;
    for (let x = m - 1; x >= i; --x)
      for (let y = n - 1; y >= j; --y)
        lengths[at(x, y)] =
          a[x] === b[y] ? lengths[at(x + 1, y + 1)] + 1 : Math.max(lengths[at(x + 1, y)], lengths[at(x, y + 1)]);
    while (i < m || j < n) {
      if (i < m && j < n && a[i] === b[j]) {
        push("text", a[i++]);
        j++;
      } else if (i < m && (j === n || lengths[at(i + 1, j)] >= lengths[at(i, j + 1)])) push("del", a[i++]);
      else push("ins", b[j++]);
    }
  }
  push("text", a.slice(m).join(""));
  return parts;
}
