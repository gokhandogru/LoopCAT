import { linguistics } from "../linguistics/core.js";

/** Preserve document order while preparing every TM context in one pass. */
export function buildTmBatchContexts(segments, project = {}) {
  const contexts = linguistics.contextsFor(segments, { preserveOrder: true });
  const positions = new Map();
  for (const segment of segments) {
    const index = positions.get(segment.documentId) || 0;
    positions.set(segment.documentId, index + 1);
    const explicit = String(segment.contextKey || "").trim();
    const documentName = String(segment.documentName || segment.documentId || "").trim();
    const stableIndex = Number.isFinite(Number(segment.index)) ? Number(segment.index) : index;
    const context = contexts.get(segment.id);
    context.documentKey =
      explicit || (documentName && stableIndex >= 0 ? documentName + "#" + stableIndex : documentName);
    context.previousSource ||= "";
    context.nextSource ||= "";
    context.domain = project.domain || "";
  }
  return contexts;
}
