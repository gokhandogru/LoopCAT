import { getSegmentContext, lengthIssue } from "../editor/segment-context.js";
import { isUntouchedTarget, nonTranslatable } from "../editor/translation-safety.js";
import { protectedRow } from "./batch.js";

function codeKey(row) {
  return [
    row.structure?.pluralIndex,
    row.structure?.pluralForm,
    row.structure?.plural,
    (row.tags || []).map((tag) => [tag.text, tag.kind, tag.type, tag.id])
  ];
}
function contextKey(row) {
  const { key, context, note } = getSegmentContext(row);
  return [key, context, note, row.contextKey, row.structure?.context, row.structure?.msgctxt];
}
export function evidence(row) {
  return JSON.stringify([row.source, row.target, codeKey(row), contextKey(row)]);
}
export function repeatedKey(row) {
  return JSON.stringify([row.source, codeKey(row)]);
}
export function exception(row) {
  return row.consistencyException?.evidence === evidence(row) && !!row.consistencyException?.reason;
}
export function groups(rows) {
  const index = new Map();
  for (const row of rows) {
    if (!row.source?.trim() || nonTranslatable(row)) continue;
    const k = repeatedKey(row);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(row);
  }
  return [...index.values()].filter((group) => group.length > 1);
}
export function inconsistent(group) {
  return new Set(group.filter((row) => row.target?.trim() && !exception(row)).map((row) => row.target)).size > 1;
}
export function candidate(seed, row, project) {
  if (
    row.id === seed.id ||
    !seed.target?.trim() ||
    seed.status !== "confirmed" ||
    repeatedKey(row) !== repeatedKey(seed)
  )
    return "Incompatible source";
  if (protectedRow(row)) return "Locked or blocked";
  if (exception(row)) return "Intentional difference";
  if (!isUntouchedTarget(row)) return "Existing translation or decision";
  if (lengthIssue({ ...row, target: seed.target }, project)) return "Length limit";
  if (JSON.stringify(contextKey(seed)) !== JSON.stringify(contextKey(row))) return "Different context";
  return "";
}

export function extendedChecks(rows, project, allRows = rows) {
  const issues = [];
  const conflicts = new Set(
    groups(allRows)
      .filter(inconsistent)
      .flat()
      .filter((row) => row.target?.trim() && !exception(row))
      .map((row) => row.id)
  );
  rows.forEach((row, index) => {
    const add = (type, message) =>
      issues.push({
        type,
        segmentId: row.id,
        documentId: row.documentId,
        label: String((row.documentIndex ?? index) + 1),
        id: "qa-" + row.id + "-" + type,
        severity: "warning",
        message,
        fixHint: "",
        messageValues: {}
      });
    if (conflicts.has(row.id)) add("consistency", "Identical sources have different translations.");
    const limit = lengthIssue(row, project);
    if (limit) add("length", limit);
  });
  return issues;
}
export function findingKey(check, row) {
  return JSON.stringify([check.type, check.message, check.messageValues, check.severity, evidence(row)]);
}
export function unresolved(checks, rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return checks.filter((check) => {
    const row = byId.get(check.segmentId);
    return (
      !row ||
      !Array.isArray(row.qaExceptions) ||
      !row.qaExceptions.some((item) => item.key === findingKey(check, row) && item.reason)
    );
  });
}

export function proposedFix(check, row) {
  if (check.type !== "punctuation" || protectedRow(row) || row.reviewState === "reviewed" || row.status === "confirmed")
    return null;
  const mark = row.source.match(/[.!?。！？؟](?=\s*$)/u)?.[0];
  if (!mark || !/[^.!?。！？؟][.!?。！？؟]\s*$/u.test(row.target)) return null;
  const target = row.target.replace(/[.!?。！？؟](?=\s*$)/u, mark);
  return target === row.target ? null : target;
}
