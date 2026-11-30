import {
  canonicalStringify,
  documentSourceVersion,
  editableSegmentState,
  fileSourceFingerprint,
  fingerprintSegments,
  sha256,
  validateFileBaseline,
  validateReturnedFile
} from "./assignment-contract.js";

const same = (left, right) => canonicalStringify(left ?? null) === canonicalStringify(right ?? null);
const clone = (value) => structuredClone(value);
const targetUnit = (segment) => ({
  target: segment.target || "",
  tags: segment.tags || [],
  status: segment.status || "empty"
});

function choose(base, local, returned) {
  if (same(returned, base) || same(local, returned)) return { value: local, incoming: false };
  if (same(local, base)) return { value: returned, incoming: true };
  return { conflict: true };
}

/** Per-file three-way merge. A file with any unresolved conflict emits no changes. */
export async function mergeReturnedFile({
  baseline,
  currentSegments,
  returnedFile,
  reviewPolicy = "needs-review",
  choices = {},
  projectId = "",
  currentDocument,
  currentSourceStructure
}) {
  const blocked = [];
  const conflicts = [];
  const changes = [];
  const unchangedIds = [];
  const incomingIds = [];
  const manuallyEditedIds = [];
  const validation = await validateFileBaseline(baseline);
  blocked.push(...validation.errors, ...validateReturnedFile(returnedFile, validation.ok ? baseline : null).errors);
  if (!["needs-review", "trusted"].includes(reviewPolicy)) blocked.push("Unknown owner review policy.");
  if (!Array.isArray(currentSegments)) blocked.push("Current file segments are required.");
  if (blocked.length)
    return { ok: false, blocked, conflicts, changes: [], unchangedIds, incomingIds, manuallyEditedIds };
  const current = new Map(currentSegments.map((segment) => [segment.id, segment]));
  if (current.size !== currentSegments.length || current.size !== baseline.segments.length)
    blocked.push("Current file segment identities no longer match the dispatch.");
  if (
    currentDocument &&
    (currentDocument.id !== baseline.documentId ||
      documentSourceVersion(projectId || currentSegments[0]?.projectId, currentDocument) !== baseline.sourceVersionId)
  )
    blocked.push("The source file version changed after dispatch.");
  const fingerprints = await fingerprintSegments(currentSegments);
  if (currentSourceStructure !== undefined) {
    if ((await sha256(currentSourceStructure)) !== baseline.sourceStructureFingerprint)
      blocked.push("The source reconstruction structure changed after dispatch.");
    if (
      currentDocument &&
      (await fileSourceFingerprint({
        projectId: projectId || currentSegments[0]?.projectId,
        document: currentDocument,
        segments: currentSegments,
        sourceStructure: currentSourceStructure,
        fingerprints
      })) !== baseline.sourceFingerprint
    )
      blocked.push("The source file fingerprint changed after dispatch.");
  }
  for (const original of baseline.segments) {
    const local = current.get(original.id);
    if (
      !local ||
      local.documentId !== baseline.documentId ||
      (projectId && local.projectId !== projectId) ||
      fingerprints.get(local) !== original.sourceFingerprint
    )
      blocked.push(`Segment ${original.id} source or identity changed after dispatch.`);
  }
  if (blocked.length)
    return { ok: false, blocked, conflicts, changes: [], unchangedIds, incomingIds, manuallyEditedIds };
  const returned = new Map(returnedFile.segments.map((segment) => [segment.id, segment]));
  for (const original of baseline.segments) {
    const local = current.get(original.id);
    const remote = returned.get(original.id);
    const next = clone(local);
    const decision = choose(targetUnit(original), targetUnit(local), targetUnit(remote));
    let incomingTarget = decision.incoming;
    let manual = false;
    let unit = decision.value;
    if (decision.conflict) {
      const choice = choices[original.id];
      if (choice === "local") unit = targetUnit(local);
      else if (choice === "returned") {
        unit = targetUnit(remote);
        incomingTarget = true;
      } else if (choice && typeof choice === "object" && typeof choice.target === "string") {
        unit = {
          target: choice.target,
          tags: clone(choice.tags ?? local.tags ?? []),
          status: choice.target.trim() ? "draft" : "empty"
        };
        incomingTarget = true;
        manual = true;
      } else
        conflicts.push({
          key: original.id,
          segmentId: original.id,
          kind: "target",
          base: targetUnit(original),
          local: targetUnit(local),
          returned: targetUnit(remote)
        });
    }
    if (unit) Object.assign(next, clone(unit));
    let incomingMetadata = false;
    for (const field of ["comment", "reviewNote"]) {
      const result = choose(original[field] || "", local[field] || "", remote[field] || "");
      if (result.conflict) {
        const key = `${original.id}:${field}`;
        if (choices[key] === "local") next[field] = local[field] || "";
        else if (choices[key] === "returned") {
          next[field] = remote[field] || "";
          incomingMetadata = true;
        } else
          conflicts.push({
            key,
            segmentId: original.id,
            kind: field,
            base: original[field] || "",
            local: local[field] || "",
            returned: remote[field] || ""
          });
      } else {
        next[field] = result.value;
        incomingMetadata ||= result.incoming;
      }
    }
    const baseComments = new Map((original.comments || []).map((comment) => [comment.id, comment]));
    const localComments = new Map((local.comments || []).map((comment) => [comment.id, comment]));
    const remoteComments = new Map((remote.comments || []).map((comment) => [comment.id, comment]));
    const commentIds = new Set([...localComments.keys(), ...remoteComments.keys(), ...baseComments.keys()]);
    const mergedComments = [];
    for (const id of commentIds) {
      const before = baseComments.get(id) ?? null;
      const here = localComments.get(id) ?? null;
      const there = remoteComments.get(id) ?? null;
      const result = choose(before, here, there);
      let value = result.value;
      if (result.conflict) {
        const key = `${original.id}:comment:${id}`;
        if (choices[key] === "local") value = here;
        else if (choices[key] === "returned") {
          value = there;
          incomingMetadata = true;
        } else
          conflicts.push({
            key,
            segmentId: original.id,
            kind: "comment-entry",
            commentId: id,
            base: before,
            local: here,
            returned: there
          });
      } else incomingMetadata ||= result.incoming;
      if (value) mergedComments.push(clone(value));
    }
    next.comments = mergedComments;
    if (incomingTarget) {
      // Imported review flags never confer owner review. Preserve existing hard blocks.
      next.reviewState =
        local.reviewState === "blocked" || remote.reviewState === "blocked"
          ? "blocked"
          : manual ||
              reviewPolicy === "needs-review" ||
              remote.reviewState === "needs-review" ||
              (local.reviewState === "needs-review" && local.reviewState !== original.reviewState)
            ? "needs-review"
            : "";
      delete next.tmPretranslation;
      delete next.aiPretranslation;
      incomingIds.push(original.id);
      if (manual) manuallyEditedIds.push(original.id);
    }
    if (remote.reviewState !== original.reviewState && ["blocked", "needs-review"].includes(remote.reviewState)) {
      next.reviewState = local.reviewState === "blocked" ? "blocked" : remote.reviewState;
    }
    if (same(editableSegmentState(next), editableSegmentState(local))) unchangedIds.push(original.id);
    else {
      next.revision = (Number(local.revision) || 0) + 1;
      changes.push(next);
      if (!incomingTarget && incomingMetadata) incomingIds.push(original.id);
    }
  }
  return {
    ok: conflicts.length === 0,
    blocked,
    conflicts,
    changes: conflicts.length ? [] : changes,
    unchangedIds,
    incomingIds,
    manuallyEditedIds
  };
}
