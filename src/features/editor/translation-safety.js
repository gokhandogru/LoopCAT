export function nonTranslatable(segment) {
  return (
    segment.editable === false ||
    segment.translatable === false ||
    segment.structure?.editable === false ||
    segment.structure?.translatable === false ||
    segment.structure?.preserveLayout === true ||
    ["blank", "markup"].includes(segment.structure?.xliffPart?.kind)
  );
}

// Automatic reuse must not infer intent by trimming a translator's work.
export function isUntouchedTarget(segment) {
  return Boolean(
    segment &&
    segment.target === "" &&
    (!segment.status || segment.status === "empty") &&
    !segment.targetCleared &&
    !segment.reviewState &&
    !segment.confirmed &&
    !segment.reviewed &&
    !segment.humanEdited &&
    !segment.invalid &&
    !nonTranslatable(segment) &&
    !segment.locked &&
    !segment.isLocked &&
    !segment.readonly &&
    !segment.readOnly
  );
}

export function forbidden(item) {
  return Boolean(item?.isForbidden || item?.forbidden || item?.status === "forbidden");
}

// Structure adaptation is trusted only when produced by the protected-code
// matcher. A numeric repair is a distinct, review-only proposal.
export function reusableTarget(match, { automatic = false } = {}) {
  if (!match || match.safeToApply === false || forbidden(match) || match.adaptation?.safe === false) return "";
  if (
    automatic &&
    (match.searchComplete !== true ||
      match.matchKind === "subsegment" ||
      match.requiresReview ||
      match.substitution ||
      match.numericMismatch ||
      match.id === "previous-source-version")
  )
    return "";
  const value = match.adaptedTarget ?? match.target;
  return typeof value === "string" && value.trim() ? value : "";
}

export function suggestionContext(project, segment) {
  return JSON.stringify([
    project?.id,
    project?.sourceLang,
    project?.targetLang,
    segment?.id,
    segment?.source,
    segment?.sourceDescriptor,
    segment?.documentId,
    project?.resourceLinks?.map((link) => [link.resourceId, link.name, link.lookup, link.priority, link.penalty])
  ]);
}

// Keep serialized codes, attribute names, and format placeholders out of
// fragment completion even when the enclosing TM is structurally compatible.
export function plainSuggestion(value) {
  return typeof value === "string" && !/[<>\[\]{}\u0000]|%(?:\d+\$)?[a-z]|&(?:#\d+|#x[0-9a-f]+|\w+);/iu.test(value);
}

// Check every source of suggestions against the currently applicable
// forbidden designations. Do not mask an ordinary substring inside a word.
export function forbiddenTargetFilter(terms, locale) {
  const normalize = (text) => {
    const value = String(text || "")
      .normalize("NFKC")
      .trim()
      .replace(/\s+/gu, " ");
    try {
      return value.toLocaleLowerCase(locale || undefined);
    } catch {
      return value.toLowerCase();
    }
  };
  const rejected = new Set(
    terms
      .filter(forbidden)
      .map((term) => normalize(term.targetTerm))
      .filter(Boolean)
  );
  if (!rejected.size) return () => false;
  const patterns = Array.from(rejected, (value) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = /[\p{Script=Han}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value);
    return new RegExp(boundary ? escaped : "(?<![\\p{L}\\p{M}\\p{N}_])" + escaped + "(?![\\p{L}\\p{M}\\p{N}_])", "u");
  });
  return (value) => {
    const text = normalize(value);
    return patterns.some((pattern) => pattern.test(text));
  };
}
