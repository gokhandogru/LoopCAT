// Exchange only project vocabulary. The installed pack, user dictionary and
// ignored occurrences belong to the local profile.
export function spellingWords(words = []) {
  if (!Array.isArray(words) || words.length > 50000)
    throw new Error("Project spelling requires a list of at most 50,000 words.");
  const result = new Set();
  for (const word of words) {
    if (typeof word !== "string" || /\p{Cc}/u.test(word)) throw new Error("Invalid project spelling word.");
    const normalized = word.trim().normalize("NFC");
    if (!normalized || normalized.length > 256)
      throw new Error("Project spelling words must contain 1 to 256 characters.");
    result.add(normalized);
  }
  return [...result];
}

/** @param {{ locale?: string, packId?: string, words?: string[] }} [value] */
export function spellingSnapshot(value = {}, strict = false) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (strict && Object.keys(value).some((key) => !["locale", "packId", "words"].includes(key)))
  )
    throw new Error("Invalid project spelling settings.");
  const { locale, packId, words } = value;
  if (
    locale !== undefined &&
    (typeof locale !== "string" || locale.length > 80 || !/^[a-z]{2,8}(?:-[a-z0-9]{2,8})*$/i.test(locale))
  )
    throw new Error("Invalid project spelling locale.");
  if (
    packId !== undefined &&
    (typeof packId !== "string" || !packId.trim() || packId.length > 256 || /\p{Cc}/u.test(packId))
  )
    throw new Error("Invalid project spelling pack ID.");
  return { ...(locale ? { locale } : {}), ...(packId ? { packId } : {}), words: spellingWords(words) };
}

export function spellingAdditions(baseline, words) {
  if (!baseline) return [];
  const supplied = new Set(spellingWords(baseline.words));
  return spellingWords(words).filter((word) => !supplied.has(word));
}

// Two accepted files can independently contribute the same word. Undo removes
// that word only after the last active receipt for it has been undone.
export function activeSpellingClaims(records, exceptId = undefined) {
  const claims = new Set();
  for (const record of records) {
    if (record.kind !== "merge-receipt" || record.status !== "accepted" || record.undoneAt || record.id === exceptId)
      continue;
    for (const word of spellingWords(record.spellingClaims)) claims.add(word);
  }
  return claims;
}
