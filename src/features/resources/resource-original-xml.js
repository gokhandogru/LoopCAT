import { applyReplacements } from "./resource-file-codec.js";

function ambiguous() {
  throw new Error("An original occurrence is missing or ambiguous.");
}

// These offsets refer to the unmodified source. DOM serialization would alter
// namespace prefixes, entities, CDATA boundaries, attributes and whitespace.
const xmlToken = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
const localName = (name) => name.split(":").at(-1).toLowerCase();

export function* blocks(text, names, parent = null) {
  const pattern = new RegExp(xmlToken);
  pattern.lastIndex = parent?.openEnd || 0;
  let active;
  for (let match; (match = pattern.exec(text)) && match.index < (parent?.closeStart ?? text.length);) {
    const raw = match[0];
    const tag = raw.match(/^<(\/?)([\w.:-]+)(?=\s|\/?>)/);
    if (!tag || !names.includes(localName(tag[2]))) continue;
    if (tag[1]) {
      if (!active || active.name !== tag[2]) ambiguous();
      yield { ...active, closeStart: match.index, end: pattern.lastIndex };
      active = null;
    } else if (!raw.endsWith("/>")) {
      if (active) ambiguous();
      active = { name: tag[2], raw, start: match.index, openEnd: pattern.lastIndex };
    }
  }
  if (active) ambiguous();
}

const decode = (value) =>
  value.replace(/&(lt|gt|amp|apos|quot|#x[\da-f]+|#\d+);/gi, (_, code) => {
    if (code.startsWith("#"))
      return String.fromCodePoint(code[1] === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    return { lt: "<", gt: ">", amp: "&", apos: "'", quot: '"' }[code];
  });

export function xmlEscape(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function only(items) {
  const list = [...items];
  if (list.length !== 1) ambiguous();
  return list[0];
}

function replaceText(text, block, value, original = undefined) {
  const chunks = [];
  let pos = block.openEnd,
    protectedDepth = 0;
  function collect(end, cdata = false) {
    if (pos === end && !cdata) return;
    const raw = text.slice(pos, end);
    chunks.push({ start: pos, end, content: cdata ? raw : decode(raw), cdata, locked: protectedDepth > 0 });
  }
  const matcher = new RegExp(xmlToken);
  matcher.lastIndex = pos;
  for (let match; (match = matcher.exec(text)) && match.index < block.closeStart;) {
    collect(match.index);
    const raw = match[0];
    if (raw.startsWith("<![CDATA[")) {
      pos = match.index + 9;
      collect(matcher.lastIndex - 3, true);
    } else if (/^<\/?(?:[\w.-]+:)?(?:bpt|ept|it|ph|ut|x)\b/i.test(raw) && !raw.endsWith("/>")) {
      protectedDepth += raw[1] === "/" ? -1 : 1;
    }
    pos = matcher.lastIndex;
  }
  collect(block.closeStart);
  if (!chunks.length && block.closeStart === block.openEnd) return { start: pos, end: pos, value: xmlEscape(value) };
  const before = chunks.map((c) => c.content).join("");
  if (original !== undefined && before.trim() !== original) ambiguous();
  const after = before.trim() ? before.match(/^\s*/)[0] + value + before.match(/\s*$/)[0] : value;
  const candidates = [];
  let start = 0;
  for (const chunk of chunks) {
    const prefix = before.slice(0, start);
    start += chunk.content.length;
    const suffix = before.slice(start);
    if (
      chunk.locked ||
      after.length < prefix.length + suffix.length ||
      !after.startsWith(prefix) ||
      !after.endsWith(suffix)
    )
      continue;
    const changed = after.slice(prefix.length, after.length - suffix.length);
    candidates.push({
      start: chunk.start,
      end: chunk.end,
      value: chunk.cdata ? changed.replaceAll("]]>", "]]]]><![CDATA[>") : xmlEscape(changed)
    });
  }
  return only(candidates);
}

function designation(text, variant, index) {
  const sections = [...blocks(text, ["tig", "ntig", "termsec"], variant)].filter((section) => {
    const term = blocks(text, ["term"], section).next().value;
    return term && text.slice(term.openEnd, term.closeStart).trim();
  });
  return sections.length ? sections[index] || ambiguous() : variant;
}

const metadataNames = {
  status: ["administrativestatus", "termstatus", "status"],
  notes: ["xloopcatnotes", "note", "explanation", "usagenote", "context"],
  definition: ["definition"],
  domain: ["domain"],
  subject: ["subject", "subjectfield"],
  partOfSpeech: ["partofspeech"],
  usageExample: ["usageexample", "context"],
  caseSensitivity: ["casesensitivity"],
  matchMode: ["matchmode"],
  fuzzyThreshold: ["fuzzythreshold"],
  projectName: ["origin"]
};
const metadataType = (block) =>
  (block.raw.match(/\stype\s*=\s*["']([^"']+)['"]/i)?.[1] || localName(block.name))
    .replace(/[-_\s]/g, "")
    .toLowerCase();

function metadataPatch(text, unit, variants, target, key, value) {
  const names = metadataNames[key];
  if (!names) ambiguous();
  const matches = [...blocks(text, ["termnote", "descrip", "note", "prop"], unit)].filter((item) =>
    names.includes(metadataType(item))
  );
  const scoped = matches.filter((item) => item.start > target.start && item.end < target.end);
  const common = matches.filter(
    (item) => !variants.some((variant) => item.start > variant.start && item.end < variant.end)
  );
  const group = scoped.length ? scoped : common;
  const explicitNotes = group.filter((item) => metadataType(item) === "xloopcatnotes");
  if (key === "status" && !group.length && ["tig", "ntig", "termsec"].includes(localName(target.name))) {
    const prefix = target.name.slice(0, target.name.lastIndexOf(":") + 1);
    const tag = prefix + "termNote";
    return {
      start: target.closeStart,
      end: target.closeStart,
      value: "<" + tag + ' type="administrativeStatus">' + administrativeValue(value) + "</" + tag + ">"
    };
  }
  const item = only(key === "notes" && explicitNotes.length ? explicitNotes : group);
  const content =
    key === "status" && metadataType(item) === "administrativestatus" ? administrativeValue(value) : value;
  return replaceText(text, item, content);
}

function administrativeValue(value) {
  return (
    { forbidden: "deprecatedTerm-admn-sts", admitted: "admittedTerm-admn-sts", preferred: "preferredTerm-admn-sts" }[
      value
    ] || ambiguous()
  );
}

export function editResourceXml(text, format, edits) {
  if (/<!ENTITY\b|<!DOCTYPE[^>]*\[|<(?:[\w.-]+:)?Signature\b/i.test(text)) ambiguous();
  const isTm = format === "tmx";
  const byUnit = new Map();
  for (const edit of edits) {
    const index = edit.row.originalLocation?.unit;
    if (!byUnit.has(index)) byUnit.set(index, []);
    byUnit.get(index).push(edit);
  }
  const changes = [];
  let index = 0;
  for (const unit of blocks(text, isTm ? ["tu"] : ["termentry", "conceptentry"])) {
    const records = byUnit.get(index++);
    if (!records) continue;
    const variants = [...blocks(text, isTm ? ["tuv"] : ["langset", "langsec"], unit)];
    for (const { row, fields } of records) {
      const location = row.originalLocation;
      for (const [key, value] of Object.entries(fields)) {
        const source = key === "source";
        const variant = variants[source ? location.sourceIndex : location.targetIndex] || ambiguous();
        const section = isTm
          ? variant
          : designation(text, variant, source ? location.sourceTermIndex : location.targetTermIndex);
        if (key === "source" || key === "target") {
          const content = only(blocks(text, isTm ? ["seg"] : ["term"], section));
          changes.push(replaceText(text, content, value, row[isTm ? key : key + "Term"]));
        } else changes.push(metadataPatch(text, unit, variants, section, key, value));
      }
    }
    byUnit.delete(index - 1);
  }
  if (byUnit.size) ambiguous();
  return applyReplacements(text, changes);
}
