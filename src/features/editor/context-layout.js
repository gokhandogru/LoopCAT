import { SUBTITLE_FORMATS, subtitleCues, formatSubtitleTime } from "./subtitle-model.js";

// Read-only structural projection. Package data stays local. Only text,
// semantic roles and bounded numeric geometry leave these detached XML trees.
const elements = (node, name) => Array.from(node?.getElementsByTagNameNS("*", name) || []);
const direct = (node, name) => Array.from(node?.children || []).filter((item) => item.localName === name);
const attr = (node, name) => Array.from(node?.attributes || []).find((item) => item.localName === name)?.value || "";
function parent(node, name) {
  for (let cursor = node?.parentElement; cursor; cursor = cursor.parentElement) {
    if (cursor.localName === name) return cursor;
  }
  return null;
}

function xml(source, trust) {
  if (!source || /<!DOCTYPE/i.test(source)) return null;
  const parsed = new DOMParser().parseFromString(trust(source), "application/xml");
  return parsed.querySelector("parsererror") ? null : parsed;
}

function base64Bytes(source) {
  const decoded = atob(source);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}

export function readingBlocks(rows) {
  return rows.map((row) => ({ kind: "text", rows: [row] }));
}

function wordBlocks(rows, load) {
  const parts = new Map(),
    paragraphs = new Map(),
    lines = new Map();
  const output = [];
  for (const row of rows) {
    const shape = row.structure || {};
    const path = shape.partPath || shape.path || "word/document.xml";
    if (!parts.has(path)) parts.set(path, elements(load(path), "p"));
    const p = parts.get(path)[shape.paragraphIndex ?? shape.itemIndex];
    if (!p) continue;
    if (paragraphs.has(p)) {
      paragraphs.get(p).push(row);
      continue;
    }
    const group = [row];
    paragraphs.set(p, group);
    const cell = parent(p, "tc");
    const tr = parent(cell, "tr");
    if (tr) {
      if (!lines.has(tr)) {
        const line = { kind: "table", cells: direct(tr, "tc").map(() => ({ groups: [] })) };
        lines.set(tr, line);
        output.push(line);
      }
      const col = direct(tr, "tc").indexOf(cell);
      lines.get(tr).cells[col]?.groups.push(group);
      continue;
    }
    const style = direct(p, "pPr")[0];
    const title = attr(direct(style, "pStyle")[0], "val");
    const level = attr(direct(style, "outlineLvl")[0], "val");
    const heading = /^(?:heading|title|subtitle|başlık|titre|título)/i.test(title) || (level && Number(level) < 9);
    output.push({ kind: heading ? "heading" : "paragraph", rows: group, label: heading ? title : "" });
  }
  return output;
}

const cellContent = (node) =>
  elements(node, "t")
    .filter((part) => !parent(part, "rPh"))
    .map((part) => part.textContent)
    .join("");
function sheetBlocks(rows, load, paths, structure) {
  const result = [];
  const keyed = new Map(),
    shared = new Map(),
    columns = new Map();
  for (const row of rows) {
    const { sourceCell, targetCell, path, itemIndex } = row.structure;
    if (sourceCell) {
      columns.set(sourceCell, { row, side: "source" });
      columns.set(targetCell, { row, side: "target" });
    } else if (path === "xl/sharedStrings.xml") shared.set(itemIndex, row);
    else keyed.set(path + "#" + itemIndex, row);
  }
  const strings = elements(load("xl/sharedStrings.xml"), "si").map(cellContent);
  const rels = elements(load("xl/_rels/workbook.xml.rels"), "Relationship");
  const names = new Map();
  for (const sheet of elements(load("xl/workbook.xml"), "sheet")) {
    const id = attr(sheet, "id");
    const path = attr(
      rels.find((rel) => attr(rel, "Id") === id),
      "Target"
    );
    if (path) names.set(path.startsWith("/") ? path.slice(1) : "xl/" + path.replace(/^\.\//, ""), attr(sheet, "name"));
  }
  const selected = structure.multilingualExcel?.sheetPath;
  for (const path of paths) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/i.test(path) || (selected && path !== selected)) continue;
    const sheet = load(path);
    const inline = elements(sheet, "is");
    const literal = elements(sheet, "c")
      .filter((cell) => attr(cell, "t") === "str" && !direct(cell, "f").length)
      .flatMap((cell) => direct(cell, "v"));
    const indexes = new Map([...inline, ...literal].map((node, index) => [node, index]));
    for (const line of elements(sheet, "row")) {
      const cells = direct(line, "c").map((cell) => {
        const address = attr(cell, "r");
        const plain = direct(cell, "v")[0];
        const rich = direct(cell, "is")[0];
        const value = plain?.textContent || "";
        const fromShared = attr(cell, "t") === "s" && /^\d+$/.test(value);
        const mapped = columns.get(address);
        const row =
          mapped?.row || (fromShared ? shared.get(Number(value)) : keyed.get(path + "#" + indexes.get(rich || plain)));
        const literal = fromShared ? strings[Number(value)] : rich ? cellContent(rich) : value;
        return { label: address, groups: row ? [[row]] : [], side: mapped?.side, literal };
      });
      if (cells.some((cell) => cell.groups.length)) {
        result.push({ kind: "table", label: names.get(path) || path, cells });
      }
    }
  }
  return result;
}

function slideBlocks(rows, load) {
  const slides = new Map();
  for (const row of rows) {
    const path = row.structure?.path;
    if (!/^ppt\/slides\/slide\d+\.xml$/i.test(path)) continue;
    if (!slides.has(path)) slides.set(path, new Map());
    slides.get(path).set(row.structure.itemIndex, row);
  }
  const size = elements(load("ppt/presentation.xml"), "sldSz")[0];
  const width = Number(attr(size, "cx")),
    height = Number(attr(size, "cy"));
  if (!(width > 0 && height > 0)) return [];
  const result = [];
  for (const [path, indexes] of slides) {
    const slide = load(path);
    const groups = new Map();
    const paragraphs = elements(slide, "p");
    for (const [index, row] of indexes) {
      const shape = parent(paragraphs[index], "sp");
      if (!shape || parent(shape, "grpSp")) continue;
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape).push(row);
    }
    const boxes = [];
    for (const [shape, content] of groups) {
      const transform = direct(direct(shape, "spPr")[0], "xfrm")[0];
      const origin = direct(transform, "off")[0],
        extent = direct(transform, "ext")[0];
      const x = Number(attr(origin, "x")) / width,
        y = Number(attr(origin, "y")) / height;
      const w = Number(attr(extent, "cx")) / width,
        h = Number(attr(extent, "cy")) / height;
      if (
        !origin ||
        !extent ||
        ![x, y, w, h].every(Number.isFinite) ||
        w <= 0 ||
        h <= 0 ||
        x < 0 ||
        y < 0 ||
        x >= 1 ||
        y >= 1
      )
        continue;
      boxes.push({ x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y), rows: content });
    }
    if (boxes.length) result.push({ kind: "slide", label: path, ratio: width / height, boxes });
  }
  return result;
}

export function blockRows(block) {
  if (block.cells) return block.cells.flatMap((cell) => cell.groups.flat());
  if (block.boxes) return block.boxes.flatMap((box) => box.rows);
  return block.rows || [];
}

export async function structuredBlocks(project, rows, { readEntries, trust = (input) => input }) {
  const documentId = rows[0]?.documentId;
  const structure =
    project.localizationStructures?.[documentId] ||
    project.docxStructures?.[documentId] ||
    (project.legacyDocxDocumentId === documentId ? project.docxStructure : null);
  if (SUBTITLE_FORMATS.has(rows[0]?.structure?.format)) {
    return rows.map((row) => {
      try {
        const cues = subtitleCues(row, structure);
        const label = formatSubtitleTime(cues[0].startMs) + " → " + formatSubtitleTime(cues.at(-1).endMs);
        return { kind: "subtitle", rows: [row], label };
      } catch {
        return { kind: "text", rows: [row] };
      }
    });
  }
  if (!structure) return null;
  let blocks;
  if (structure.format === "html") {
    blocks = rows.map((row) => ({ kind: "html", rows: [row], label: row.structure?.selector || "" }));
  } else if (structure.textParts || structure.documentXml) {
    blocks = wordBlocks(rows, (path) =>
      xml(structure.textParts?.[path] || (path === "word/document.xml" ? structure.documentXml : ""), trust)
    );
  } else if (structure.format === "openxml" && structure.packageBase64 && readEntries) {
    const entries = await readEntries(base64Bytes(structure.packageBase64));
    const load = (path) => {
      const data = entries.get(path)?.data;
      return data ? xml(new TextDecoder().decode(data), trust) : null;
    };
    if (structure.kind === "spreadsheet") blocks = sheetBlocks(rows, load, entries.keys(), structure);
    else if (structure.kind === "presentation") blocks = slideBlocks(rows, load);
    else if (structure.kind === "word") blocks = wordBlocks(rows, load);
  }
  if (!blocks?.length) return null;
  // Never lose notes, unsupported shapes, or shared strings with no live cell.
  const covered = new Set(blocks.flatMap(blockRows));
  return [...blocks, ...readingBlocks(rows.filter((row) => !covered.has(row)))];
}

// No innerHTML, iframe, DOMParser("text/html") or external attributes. Rebuild
// an inert semantic subset from the filter's editable fragments. Unsupported
// elements can contribute plain text only. No URLs, custom elements or CSS
// from the document are copied to the application DOM.
const semantic = new Set(
  "b strong i em u s small sup sub mark code span br p h1 h2 h3 h4 h5 h6 ul ol li blockquote".split(" ")
);
export function appendHtmlFragment(host, text, selector = "") {
  const doc = host.ownerDocument;
  const root = doc.createElement(semantic.has(selector) ? selector : "span");
  host.append(root);
  let current = root;
  const tokens = /<!--[\s\S]*?-->|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;
  const decode = (value) =>
    value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (raw, name) => {
      if (name.startsWith("#")) {
        const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
      }
      return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" }[name] || raw;
    });
  let depth = 0,
    skip = "";
  for (const token of text.matchAll(tokens)) {
    const name = token[2]?.toLowerCase();
    if (skip) {
      if (token[1] && name === skip) skip = "";
      continue;
    }
    if (!name) {
      if (!token[0].startsWith("<!--")) current.append(doc.createTextNode(decode(token[0])));
      continue;
    }
    if (["style", "script", "template", "iframe", "object"].includes(name) && !token[1]) {
      skip = name;
      continue;
    }
    if (!semantic.has(name)) continue;
    if (token[1]) {
      if (current !== root && current.localName === name) {
        current = current.parentElement;
        depth--;
      }
    } else if (depth < 32) {
      const element = doc.createElement(name);
      current.append(element);
      if (name !== "br" && !token[0].endsWith("/>")) {
        current = element;
        depth++;
      }
    }
  }
}
