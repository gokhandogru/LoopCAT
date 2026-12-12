import { linguistics } from "../linguistics/core.js";
import { protectedTokenRanges } from "../editor/protected-token-edit-guard.js";
import { isSpellingWithdrawn } from "./distribution.js";

export function canonical(value) {
  try {
    // LoopCAT's legacy project code for Catalan (Valencia).
    if (/^cav[-_]ES$/i.test(value)) return "ca-ES-valencia";
    return Intl.getCanonicalLocales(String(value || "").replaceAll("_", "-"))[0] || "";
  } catch {
    return "";
  }
}
export function resolveDictionary(target, choice, catalog, installed) {
  const locale = canonical(target);
  // A withdrawn installed pack must not hide a valid replacement.
  const known = new Map(
    [...catalog.releases, ...installed]
      .filter((item) => !isSpellingWithdrawn(item, catalog.checkpoint))
      .map((item) => [item.id, item])
  );
  const valid = [...known.values()];
  const options = valid.filter((item) => item.locales.some((code) => code.split("-")[0] === locale.split("-")[0]));
  const compatible = options.filter(
    (item) =>
      item.locales.includes(locale) ||
      (!locale.includes("-") && item.locales.some((code) => code.startsWith(locale + "-")))
  );
  const saved = choice?.packId && (!choice.locale || canonical(choice.locale).split("-")[0] === locale.split("-")[0]);
  const selected = saved
    ? compatible.find((item) => item.id === choice.packId)
    : compatible.length === 1
      ? compatible[0]
      : null;
  const active = selected && installed.find((item) => item.id === selected.id && item.sha256 === selected.sha256);
  const status = active ? "ready" : selected || saved ? "missing" : compatible.length ? "choose" : "unavailable";
  return { locale, options: compatible, selected, active, status };
}

export function protectedRanges(text, segment, targetTags) {
  return protectedTokenRanges(text, targetTags({ ...segment, target: text }));
}

export function spellingTokens(text, locale, ranges = []) {
  const skip = [...ranges];
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/giu))
    skip.push({ start: match.index, end: match.index + match[0].length });
  skip.sort((a, b) => a.start - b.start);
  const tokens = [];
  let i = 0;
  for (const { text: word, start, end } of linguistics.resourceWords(text, locale)) {
    while (i < skip.length && skip[i].end <= start) i++;
    if (skip[i]?.start < end || word.length > 256 || !/[\p{L}]/u.test(word)) continue;
    tokens.push({ start, end, word });
  }
  return tokens;
}

export function acceptedWords(personal, project) {
  return new Set([...personal, ...project].map((word) => word.normalize("NFC")));
}
export async function findMisspellings(rows, context) {
  const { client, locale, accepted, ignored, targetTags } = context;
  const groups = rows.map(({ segment, text }) => {
    const ranges = protectedRanges(text, segment, targetTags);
    const ignoredHere = ignored.get(segment.id);
    return spellingTokens(text, locale, ranges).filter(
      ({ word, start }) =>
        !accepted.has(word.normalize("NFC")) && !(ignoredHere?.text === text && ignoredHere.positions.has(start))
    );
  });
  const distinct = [...new Set(groups.flat().map((t) => t.word))],
    missed = new Set();
  for (let i = 0; i < distinct.length; i += 512) {
    const batch = distinct.slice(i, i + 512);
    const answers = await client.check(batch);
    batch.forEach((word, index) => {
      if (!answers[index]) missed.add(word);
    });
  }
  return groups.map((words) => words.filter((t) => missed.has(t.word)));
}
