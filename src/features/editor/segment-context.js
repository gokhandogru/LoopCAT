import { asTrustedHtml } from "../../security/safe-html.js";
import { SUBTITLE_FORMATS, subtitlePlainText } from "./subtitle-model.js";

// Read-only editor projections. Never mutate the reconstruction data or use
// a visible key (which can repeat) as a navigation or persistence identity.
const text = (value) => (typeof value === "string" ? value.trim() : "");
const list = (items, separator = " · ") => [...new Set(items.map(text).filter(Boolean))].join(separator);

export function getSegmentContext(segment = {}) {
  const shape = segment?.structure || {};
  const identity = list([shape.unitId, shape.segmentId || shape.segmentMid], " / ");
  const key =
    text(shape.key) ||
    identity ||
    text(segment?.key) ||
    text(segment?.contextKey) ||
    text(shape.cueId) ||
    text(shape.cueIndex);
  const position = Number.isInteger(shape.rowIndex)
    ? shape.rowIndex + 1
    : Number.isInteger(shape.paragraphIndex)
      ? shape.paragraphIndex + 1
      : Number.isInteger(shape.lineIndex)
        ? shape.lineIndex + 1
        : Number.isInteger(shape.lineStart)
          ? shape.lineStart + 1
          : 0;
  const cells = list([shape.sourceCell, shape.targetCell], " → ");
  const location = list([
    shape.fileOriginal || shape.fileId,
    shape.partLabel || shape.partPath,
    shape.path,
    cells,
    shape.timing,
    position ? "#" + position : "",
    shape.attrName
  ]);
  const note = list([segment?.comment, shape.note, shape.comment, shape.description, shape.translatorComment], "\n");
  const context = list(
    [
      shape.msgctxt,
      shape.context,
      segment?.contextKey,
      shape.quantity,
      shape.selector,
      Array.isArray(shape.groupPath) ? shape.groupPath.join(" / ") : ""
    ],
    "\n"
  );
  const comments = Array.isArray(segment?.comments) ? segment.comments : [];
  const reviewNotes = list([segment?.reviewNote, ...comments.map((comment) => comment?.body)], "\n");
  return { key, note, location, context, reviewNotes };
}

export function searchSegmentText(segment, scope) {
  if (scope === "source") return segment.source || "";
  if (scope === "target") return segment.target || "";
  if (scope === "keys" || scope === "notes") {
    const { key, note, location, context, reviewNotes } = getSegmentContext(segment);
    return scope === "keys"
      ? list([key, location, context, segment.documentName], "\n")
      : list([note, reviewNotes, context], "\n");
  }
  return (segment.source || "") + " " + (segment.target || "");
}

const scalar = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return 0;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 100000000 ? number : 0;
};

const imported = new WeakMap();
function xliffLimit(structure, shape) {
  if (
    !structure?.source ||
    shape.format !== "xliff" ||
    shape.xliffPart ||
    shape.segmentMid ||
    typeof DOMParser === "undefined"
  )
    return null;
  let record = imported.get(structure);
  if (!record || record.source !== structure.source) {
    const source = structure.source;
    const limits = new Map();
    record = { source, limits };
    imported.set(structure, record);
    if (!/maxwidth\s*=|sizeRestriction\s*=/.test(source) || /<!DOCTYPE/i.test(source)) return null;
    const doc = new DOMParser().parseFromString(asTrustedHtml(source), "application/xml");
    if (doc.querySelector("parsererror")) return null;
    const v2 = String(structure.version || "").startsWith("2");
    const units = doc.getElementsByTagNameNS(doc.documentElement.namespaceURI, v2 ? "unit" : "trans-unit");
    Array.from(units).forEach((unit, index) => {
      // A unit-wide restriction cannot be applied independently to split rows.
      if (
        v2 &&
        Array.from(unit.children).filter((child) => child.localName === "segment" || child.localName === "ignorable")
          .length !== 1
      )
        return;
      const restriction = Array.from(unit.attributes).find(
        (attribute) =>
          attribute.localName === "sizeRestriction" &&
          /^urn:oasis:names:tc:xliff:sizerestriction:\d+\.\d+$/.test(attribute.namespaceURI || "")
      );
      if (v2 && !restriction) return;
      const max = scalar(v2 ? restriction.value : unit.getAttribute("maxwidth"));
      const measure = v2 ? "char" : (unit.getAttribute("size-unit") || "pixel").toLowerCase();
      const metric = { char: "characters", byte: "bytes", pixel: "pixels" }[measure];
      if (max && metric) limits.set(index, { id: unit.getAttribute("id"), value: { [metric]: max } });
    });
  }
  const item = record.limits.get(shape.unitIndex);
  return item && (!shape.unitId || shape.unitId === item.id) ? item.value : null;
}

export const metrics = ["characters", "bytes", "pixels"];
export const fonts = ["16px system-ui", "14px Arial", "16px Arial", "16px monospace"];

export function resolveLimits(segment, project) {
  const config = project?.contextLimits || {};
  const defaults = config.defaults || {};
  const local = Object.hasOwn(config.bySegment || {}, segment.id) ? config.bySegment[segment.id] || {} : {};
  const shape = segment.structure || {};
  const native = xliffLimit(project?.localizationStructures?.[segment.documentId], shape) || {};
  const effective = { characters: 0, bytes: 0, pixels: 0 };
  for (const metric of metrics) {
    const selected = scalar(local[metric]) || scalar(defaults[metric]);
    const original = scalar(native[metric]);
    effective[metric] = original && selected ? Math.min(original, selected) : original || selected;
  }
  const font = [local.font, defaults.font].find((candidate) => fonts.includes(candidate)) || fonts[0];
  return { ...effective, font, native };
}

let graphemes;
let canvas;
const encoder = new TextEncoder();
export function characterCount(value) {
  if (!/[^\x00-\x7f]/.test(value)) return value.replace(/\r\n/g, "\n").length;
  if (!globalThis.Intl?.Segmenter) return Array.from(value).length;
  graphemes ||= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let count = 0;
  for (const _part of graphemes.segment(value)) count++;
  return count;
}

function estimatedWidth(value, font) {
  if (!globalThis.document?.createElement) return null;
  canvas ||= document.createElement("canvas").getContext("2d");
  if (!canvas) return null;
  canvas.font = font;
  let width = 0;
  for (const line of value.split(/\r\n?|\n/)) width = Math.max(width, canvas.measureText(line).width);
  return Math.ceil(width);
}

// Counts refer to the displayed target, before file-specific escaping.
// Keep runtime placeholders (e.g. %s and {name}) in the budget.
export function displayContent(segment, value) {
  const shape = segment.structure || {};
  const content = String(value ?? "");
  if (SUBTITLE_FORMATS.has(shape.format)) return subtitlePlainText(content);
  // The XML readers already decoded text nodes. Only remove the protected
  // inline codes they emit. Literal angle brackets in plain Office runs and
  // arbitrary placeholder names are meaningful content.
  if (shape.format === "xliff") {
    return content.replace(
      /<\/?(?:g|b|i|u|s|sub|sup|strong|em|ph|x|bx|ex|bpt|ept|it|pc|sc|ec|cp|mrk|sm)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*\/?>/gi,
      ""
    );
  }
  if (shape.type === "paragraph" && !shape.inlineTags?.length && shape.fidelityVersion !== 2) return content;
  if (shape.format === "openxml" && !/<[gx]\s+id\s*=/i.test(content)) return content;
  if (
    shape.format === "openxml" ||
    shape.type === "paragraph" ||
    shape.format === "opendocument" ||
    (shape.format === "html" && shape.kind === "element")
  ) {
    return content
      .replace(/<(?:br|text:line-break)\s*\/?>/gi, "\n")
      .replace(/<text:tab\s*\/?>/gi, "\t")
      .replace(/<\/?(?:[a-z][\w:.-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*\/?>/gi, "")
      .replace(
        /&(amp|quot|apos|lt|gt|nbsp);/g,
        (_, entity) => ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " })[entity]
      );
  }
  return content;
}

export function measureTarget(segment, project, includeWidth = false) {
  const limits = resolveLimits(segment, project);
  const text = displayContent(segment, segment.target);
  const counts = {
    characters: characterCount(text),
    bytes: encoder.encode(text).byteLength,
    pixels: limits.pixels || includeWidth ? estimatedWidth(text, limits.font) : null
  };
  return { counts, limits, exceeded: metrics.filter((key) => limits[key] && counts[key] > limits[key]) };
}

export function lengthIssue(segment, project) {
  const shape = segment?.structure;
  if (!segment?.target || (!project?.contextLimits && shape?.format !== "xliff")) return "";
  const limits = resolveLimits(segment, project);
  if (!metrics.some((metric) => limits[metric])) return "";
  const { exceeded } = measureTarget(segment, project);
  return (
    {
      characters: "Target exceeds the character limit.",
      bytes: "Target exceeds the UTF-8 byte limit.",
      pixels: "Target exceeds the estimated width."
    }[exceeded[0]] || ""
  );
}
