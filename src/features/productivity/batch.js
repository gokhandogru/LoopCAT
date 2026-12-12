import { createBatchTargetCommand } from "../../commands/segment-commands.js";
import { reconcileCommittedSegmentVersion, runProjectOperation } from "../editor/project-operation.js";
import { isUntouchedTarget, nonTranslatable } from "../editor/translation-safety.js";

export function protectedRow(row) {
  return !!(
    row.locked ||
    row.isLocked ||
    row.readOnly ||
    row.readonly ||
    row.invalid ||
    nonTranslatable(row) ||
    row.status === "locked" ||
    row.status === "blocked" ||
    row.reviewState === "blocked"
  );
}

// Stored rows contain writer/timestamp metadata that the editor never loads.
function identity(row) {
  return (
    row &&
    JSON.stringify([
      row.id,
      row.documentId,
      row.source,
      row.target,
      row.targetCleared,
      row.status,
      row.reviewState,
      row.revision || 0,
      row.comments,
      row.reviewNote,
      row.comment,
      row.tags,
      row.structure,
      row.sourceVersionId,
      row.sourceDescriptor,
      row.contextKey,
      row.consistencyException,
      row.qaExceptions,
      protectedRow(row)
    ])
  );
}

export function createProductivityBatch({
  session,
  state,
  tags,
  bus,
  flush,
  getMany,
  save,
  restore,
  activeId,
  refresh
}) {
  return async function apply({ projectId, changes, reason, seed, signal }) {
    if (!changes?.length || new Set(changes.map((c) => c.id)).size !== changes.length)
      throw Error("Select distinct segments.");
    const result = await runProjectOperation(session, async (operation) => {
      const expected = [...changes.map((c) => c.expected), ...(seed ? [seed] : [])];
      const keys = expected.map(identity);
      const stale = () => {
        throw Error("A segment changed. Review the selection again.");
      };
      if (
        projectId !== session.getProject()?.id ||
        expected.some((row) => !row) ||
        (seed && seed.status !== "confirmed")
      )
        stale();
      await operation.wait(flush(projectId));
      function check() {
        operation.assertCurrent();
        signal?.throwIfAborted();
        const rows = new Map(session.getSegments().map((row) => [row.id, row]));
        const current = expected.map((row) => rows.get(row.id));
        if (session.getProject()?.id !== projectId || current.some((row, i) => !row || identity(row) !== keys[i]))
          stale();
        return current;
      }
      const originals = check().slice(0, changes.length);
      const persisted = await operation.wait(
        getMany(
          "segments",
          expected.map((row) => row.id)
        )
      );
      if (persisted.some((row, i) => !row || identity(row) !== keys[i])) stale();
      const versions = originals.map((row) => row.storageVersion);
      const discussion = changes.some((c) => "comments" in c || "reviewNote" in c);
      function capture(row) {
        const patch = state.capturePatch(row);
        if (discussion)
          patch.discussion = Object.fromEntries(
            ["comments", "reviewNote"].map((key) => [
              key,
              { present: Object.hasOwn(row, key), value: structuredClone(row[key]) }
            ])
          );
        return patch;
      }
      const updated = originals.map((row, i) => {
        const c = changes[i];
        if (
          row.id !== c.id ||
          protectedRow(row) ||
          (seed && (!isUntouchedTarget(row) || row.source !== seed.source || c.target !== seed.target))
        )
          stale();
        const copy = structuredClone(row);
        if (Object.hasOwn(c, "target") && (c.target !== copy.target || c.forceDraft)) {
          if (typeof c.target !== "string") stale();
          state.setTarget(copy, c.target, c.target ? "draft" : "empty", c.reason || reason);
          if (!c.target) copy.targetCleared = true;
          if (c.target && tags.missing(copy).length) throw Error("Required tags are missing.");
          const codes = tags.sourceTags(copy).map((tag) => tag.text);
          for (const tag of tags.targetTags(copy)) {
            const index = codes.indexOf(tag.text);
            if (index < 0) throw Error("Unexpected protected code.");
            codes.splice(index, 1);
          }
          copy.reviewState = "needs-review";
          if (c.revisionNote && copy.targetHistory?.length) copy.targetHistory.at(-1).revisionNote = c.revisionNote;
          copy.reuseOrigin = {
            reason: c.reason || reason,
            ...(seed ? { seedId: seed.id, revision: seed.revision || 0 } : {})
          };
        }
        for (const key of ["comments", "reviewNote", "consistencyException", "qaExceptions"]) {
          if (Object.hasOwn(c, key)) copy[key] = structuredClone(c[key]);
        }
        if (c.historyNotes)
          for (const item of copy.targetHistory || []) {
            if (Object.hasOwn(c.historyNotes, item.id)) item.revisionNote = c.historyNotes[item.id];
          }
        state.touch(copy, { invalidateFilters: false });
        return copy;
      });
      const activeSegmentId = activeId();
      const command = createBatchTargetCommand({
        id: "reviewed-batch",
        label: reason,
        undoLabel: "Undo " + reason,
        projectId,
        segmentIds: changes.map((c) => c.id),
        beforePatches: originals.map(capture),
        restorePatches: (patches, options) => restore(patches, { ...options, activeSegmentId }),
        provenance: { origin: "user", producer: reason },
        async applyFirst() {
          check();
          await operation.commit((options) =>
            save(updated, {
              ...options,
              assertCurrent: check,
              expectedRows: persisted.slice(0, changes.length),
              snapshots: seed ? [{ store: "segments", key: seed.id, record: persisted.at(-1) }] : []
            })
          );
          if (operation.isCurrent()) {
            const live = new Map(session.getSegments().map((row) => [row.id, row]));
            updated.forEach((row, i) => {
              const current = live.get(row.id);
              if (identity(current) !== keys[i]) {
                reconcileCommittedSegmentVersion(current, row, originals[i], versions[i]);
                return;
              }
              state.applyPatch(current, capture(row));
              current.storageVersion = row.storageVersion;
            });
          }
          return { patches: updated.map(capture), activeSegmentId, affectedCount: changes.length };
        }
      });
      const execution = await bus.execute(command);
      if (operation.isCurrent()) refresh(projectId);
      return execution;
    });
    if (result === false) throw new DOMException("Operation canceled.", "AbortError");
    return result;
  };
}
