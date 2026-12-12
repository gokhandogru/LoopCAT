import { adjustSubtitleBoundaries } from "./subtitle-model.js";

const SEGMENT_HISTORY_LIMIT = 25;
const SEGMENT_TYPING_HISTORY_WINDOW_MS = 30000;
const EDIT_FIELDS = [
  "reviewedBy",
  "reviewedAt",
  "reviewedRevision",
  "qaExceptions",
  "consistencyException",
  "reuseOrigin"
];

/**
 * Owns target-history, reversible patch, revision, and filter-invalidating
 * segment mutation policy. Commands, persistence, autosave, and rendering
 * remain behind injected boundaries.
 *
 * @param {{
 *   getSegments: () => any[],
 *   createId: (prefix: string) => string,
 *   nowIso: () => string,
 *   nowMs: () => number,
 *   clone: (value: any) => any,
 *   invalidateFilters: () => void
 * }} options
 */
export function createSegmentTargetStateService(options) {
  const getSegments = options?.getSegments;
  const createId = options?.createId;
  const nowIso = options?.nowIso;
  const nowMs = options?.nowMs;
  const clone = options?.clone;
  const invalidateFilters = options?.invalidateFilters;
  if (
    typeof getSegments !== "function" ||
    typeof createId !== "function" ||
    typeof nowIso !== "function" ||
    typeof nowMs !== "function" ||
    typeof clone !== "function" ||
    typeof invalidateFilters !== "function"
  ) {
    throw new TypeError("SegmentTargetStateService requires segment, ID, clock, clone, and filter boundaries.");
  }

  function setHiddenField(record, field, value) {
    if (!record) return;
    Object.defineProperty(record, field, {
      value,
      writable: true,
      configurable: true,
      enumerable: false
    });
  }

  function prepareHistory(segment) {
    if (!segment) return segment;
    segment.targetHistory = Array.isArray(segment.targetHistory) ? segment.targetHistory : [];
    if (!Object.prototype.hasOwnProperty.call(segment, "__historyTarget")) {
      setHiddenField(segment, "__historyTarget", segment.target || "");
    }
    if (!Object.prototype.hasOwnProperty.call(segment, "__historyStatus")) {
      setHiddenField(segment, "__historyStatus", segment.status || "empty");
    }
    return segment;
  }

  function prepareHistories(segments = getSegments()) {
    (segments || []).forEach(prepareHistory);
    return segments;
  }

  function recordHistory(segment, nextTarget, nextStatus, reason = "edit") {
    prepareHistory(segment);
    const fromTarget = segment.__historyTarget || "";
    const fromStatus = segment.__historyStatus || "empty";
    const toTarget = String(nextTarget || "");
    const toStatus = nextStatus || (toTarget.trim() ? "draft" : "empty");
    if (fromTarget === toTarget && fromStatus === toStatus) return;

    const now = nowIso();
    const history = Array.isArray(segment.targetHistory) ? [...segment.targetHistory] : [];
    const last = history[history.length - 1];
    const canCoalesceTyping =
      reason === "edit" &&
      segment.reviewState !== "reviewed" &&
      last?.reason === "edit" &&
      last.toTarget === fromTarget &&
      last.toStatus === fromStatus &&
      nowMs() - Date.parse(last.updatedAt || last.createdAt || 0) <= SEGMENT_TYPING_HISTORY_WINDOW_MS;

    if (canCoalesceTyping) {
      last.toTarget = toTarget;
      last.toStatus = toStatus;
      last.updatedAt = now;
    } else {
      history.push({
        id: createId("target-history"),
        reason,
        fromTarget,
        toTarget,
        fromStatus,
        toStatus,
        ...(segment.reviewState === "reviewed"
          ? { fromReviewState: "reviewed", reviewedBy: segment.reviewedBy || "", reviewedAt: segment.reviewedAt || "" }
          : {}),
        revisionBefore: Number(segment.revision || 0),
        createdAt: now,
        updatedAt: now
      });
    }
    segment.targetHistory = history.slice(-SEGMENT_HISTORY_LIMIT);
    segment.__historyTarget = toTarget;
    segment.__historyStatus = toStatus;
  }

  function setTarget(segment, target, status, reason = "edit") {
    if (!segment) return;
    const nextTarget = String(target || "");
    const nextStatus = status || (nextTarget.trim() ? "draft" : "empty");
    recordHistory(segment, nextTarget, nextStatus, reason);
    if (segment.target !== nextTarget) {
      if (segment.reviewState === "reviewed") segment.reviewState = "needs-review";
      for (const key of EDIT_FIELDS) delete segment[key];
    }
    adjustSubtitleBoundaries(segment, String(segment.target || ""), nextTarget);
    if (nextTarget) delete segment.targetCleared;
    else if (segment.target && reason === "edit") segment.targetCleared = true;
    segment.target = nextTarget;
    segment.status = nextStatus;
    if (segment.assignmentProvenance && segment.assignmentProvenance.ownerReviewedTarget !== nextTarget) {
      segment.assignmentProvenance = { ...segment.assignmentProvenance };
      delete segment.assignmentProvenance.ownerReviewedAt;
      delete segment.assignmentProvenance.ownerReviewedTarget;
      if (segment.reviewState !== "blocked") segment.reviewState = "needs-review";
    }
    if (reason !== "pretranslate") delete segment.tmPretranslation;
  }

  function optionalField(segment, field) {
    const present = Object.prototype.hasOwnProperty.call(segment, field);
    return { present, value: present ? clone(segment[field]) : null };
  }

  function capturePatch(segment) {
    return {
      target: String(segment?.target || ""),
      ...(segment?.targetCleared ? { targetCleared: true } : {}),
      status: segment?.status || "empty",
      targetHistory: clone(Array.isArray(segment?.targetHistory) ? segment.targetHistory : []),
      revision: Number(segment?.revision || 0),
      updatedAt: segment?.updatedAt || "",
      tmPretranslation: optionalField(segment, "tmPretranslation"),
      aiPretranslation: optionalField(segment, "aiPretranslation"),
      reviewState: optionalField(segment, "reviewState"),
      ...(EDIT_FIELDS.some((key) => Object.hasOwn(segment, key))
        ? { editFields: Object.fromEntries(EDIT_FIELDS.map((key) => [key, optionalField(segment, key)])) }
        : {}),
      ...(segment?.assignmentProvenance
        ? { assignmentProvenance: optionalField(segment, "assignmentProvenance") }
        : {}),
      aiApplication: optionalField(segment, "aiApplication"),
      ...(segment?.subtitle ? { subtitle: optionalField(segment, "subtitle") } : {})
    };
  }

  function applyOptionalField(segment, field, patch) {
    if (patch?.present) segment[field] = clone(patch.value);
    else Reflect.deleteProperty(segment, field);
  }

  function applyPatch(segment, patch) {
    segment.target = String(patch?.target || "");
    if (!segment.target && patch?.targetCleared) segment.targetCleared = true;
    else delete segment.targetCleared;
    segment.status = patch?.status || (segment.target.trim() ? "draft" : "empty");
    segment.targetHistory = clone(Array.isArray(patch?.targetHistory) ? patch.targetHistory : []);
    segment.revision = Number(patch?.revision || 0);
    segment.updatedAt = patch?.updatedAt || nowIso();
    applyOptionalField(segment, "tmPretranslation", patch?.tmPretranslation);
    applyOptionalField(segment, "aiPretranslation", patch?.aiPretranslation);
    applyOptionalField(segment, "reviewState", patch?.reviewState);
    for (const key of EDIT_FIELDS) applyOptionalField(segment, key, patch?.editFields?.[key]);
    if (patch?.discussion)
      for (const key of ["comments", "reviewNote"]) applyOptionalField(segment, key, patch.discussion[key]);
    if (patch?.assignmentProvenance || segment.assignmentProvenance)
      applyOptionalField(segment, "assignmentProvenance", patch?.assignmentProvenance);
    applyOptionalField(segment, "aiApplication", patch?.aiApplication);
    if (
      patch?.subtitle?.present &&
      segment.subtitle?.cues &&
      patch.subtitle.value?.cues?.length === segment.subtitle.cues.length
    ) {
      segment.subtitle = {
        ...segment.subtitle,
        needsBoundaries: patch.subtitle.value.needsBoundaries,
        cues: segment.subtitle.cues.map((cue, index) => ({
          ...cue,
          from: patch.subtitle.value.cues[index].from,
          to: patch.subtitle.value.cues[index].to
        }))
      };
    }
    setHiddenField(segment, "__historyTarget", segment.target);
    setHiddenField(segment, "__historyStatus", segment.status);
    return segment;
  }

  function touch(segment, options = {}) {
    if (!segment) return segment;
    const revision = Number(segment.revision || 0);
    segment.revision = (Number.isFinite(revision) ? revision : 0) + 1;
    segment.updatedAt = nowIso();
    if (options.invalidateFilters !== false) invalidateFilters();
    return segment;
  }

  return Object.freeze({
    setHiddenField,
    prepareHistory,
    prepareHistories,
    recordHistory,
    setTarget,
    capturePatch,
    applyPatch,
    touch
  });
}
