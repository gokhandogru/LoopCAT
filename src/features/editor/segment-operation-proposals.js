import { reconcileCommittedSegmentVersion } from "./project-operation.js";

/** Detached batch drafts with a last-moment check against current human edits. */
export function createSegmentOperationProposals(session, records) {
  const originals = new Map(
    records.map((record) => [
      record.id,
      {
        record,
        text: JSON.stringify(record),
        storageVersion: record.storageVersion
      }
    ])
  );
  const proposals = records.map((record) => structuredClone(record));
  const matches = (record) => {
    const original = originals.get(record?.id);
    return original && record === original.record && original.text === JSON.stringify(record);
  };

  function assertUnchanged(updated = proposals) {
    const live = new Map(session.getSegments().map((record) => [record.id, record]));
    if (updated.some((record) => !matches(live.get(record.id)))) {
      throw new Error("A segment changed while AI was running. Your current edits were kept; retry the operation.");
    }
  }

  function publish(updated, mutation) {
    const next = new Map(updated.map((record) => [record.id, record]));
    const live = session.getSegments();
    for (const record of live) {
      if (!next.has(record.id)) continue;
      if (!matches(record)) {
        const original = originals.get(record.id);
        reconcileCommittedSegmentVersion(record, next.get(record.id), original?.record, original?.storageVersion);
        continue;
      }
      Object.assign(record, next.get(record.id));
      mutation.clearPending(record);
    }
    session.replaceSegments([...live]);
  }

  return Object.freeze({ proposals, assertUnchanged, publish });
}
