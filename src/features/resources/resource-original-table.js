import {
  applyReplacements,
  decodeResource,
  encodeEditedResource,
  MAX_RESOURCE_FILE_BYTES as MAX_FILE_BYTES
} from "./resource-file-codec.js";
import { blocks, xmlEscape } from "./resource-original-xml.js";

const clean = (value) => String(value ?? "").trim();

function delimiterFrom(text, fileName) {
  if (/\.tsv$/i.test(fileName)) return "\t";
  const scores = new Map([
    ["\t", 0],
    [",", 0],
    [";", 0],
    ["|", 0]
  ]);
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && /[\r\n]/.test(char) && [...scores.values()].some(Boolean)) break;
    else if (!quoted && scores.has(char)) scores.set(char, scores.get(char) + 1);
  }
  if (scores.get("\t")) return "\t";
  return [...scores].sort((a, b) => b[1] - a[1])[0][0] || ",";
}

export function parseDelimitedTable(text, fileName) {
  const delimiter = delimiterFrom(text, fileName);
  let row = [],
    spans = [],
    quoted = false,
    start = 0,
    value = "";
  const rows = [],
    locations = [];
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted || !value.length) quoted = !quoted;
      else value += char;
    } else if (!quoted && (i === text.length || char === delimiter || char === "\r" || char === "\n")) {
      row.push(value);
      spans.push({ start, end: i, quoted: text[start] === '"' });
      if (char !== delimiter) {
        if (row.some(clean)) {
          rows.push(row);
          locations.push(spans);
        }
        row = [];
        spans = [];
        if (char === "\r" && text[i + 1] === "\n") i++;
      }
      value = "";
      start = i + 1;
    } else value += char;
  }
  if (quoted) throw new Error("The term list contains an unclosed quoted field.");
  if (rows[0]?.[0]) rows[0][0] = rows[0][0].replace(/^\uFEFF/, "");
  return { rows, locations, delimiter };
}

function changedCells(table, mapping, edits) {
  const changes = [];
  for (const { row, fields } of edits) {
    for (const [key, change] of Object.entries(fields)) {
      const column = mapping?.[key],
        rowIndex = row.originalLocation?.row;
      const location = table.locations[rowIndex]?.[column];
      if (!location || !Number.isInteger(column) || column < 0)
        throw new Error("An original occurrence is missing or ambiguous.");
      const previous = String(table.rows[rowIndex][column] ?? "");
      let value = String(change);
      if (key === "status" && /^(?:true|false|1|0|yes|no)$/i.test(previous.trim()) && change !== "admitted") {
        const pair = /^(?:true|false)$/i.test(previous.trim())
          ? ["true", "false"]
          : /^(?:yes|no)$/i.test(previous.trim())
            ? ["yes", "no"]
            : ["1", "0"];
        value = pair[change === "forbidden" ? 0 : 1];
      }
      if (previous.trim()) value = previous.match(/^\s*/)[0] + value + previous.match(/\s*$/)[0];
      changes.push({ location, value });
    }
  }
  return changes;
}

export function editDelimitedTable(text, fileName, mapping, edits) {
  const table = parseDelimitedTable(text, fileName);
  const patches = changedCells(table, mapping, edits).map(({ location, value }) => ({
    ...location,
    value:
      location.quoted || /["\r\n]/.test(value) || value.includes(table.delimiter)
        ? '"' + value.replaceAll('"', '""') + '"'
        : value
  }));
  return applyReplacements(text, patches);
}

function xmlDocument(text, label) {
  if (/<!DOCTYPE/i.test(text)) throw new Error(`${label} must not contain a document type declaration.`);
  const host = /** @type {any} */ (globalThis);
  const trusted = host.CatHan?.appRuntime?.safeHtml?.trusted?.(text) || text;
  const document = new DOMParser().parseFromString(trusted, "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error(`Could not parse ${label}.`);
  return document;
}

function decodeWorkbookText(value) {
  return String(value || "").replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function workbookStringText(element) {
  const children = Array.from(element?.children || []);
  const text =
    children
      .filter((child) => child.localName === "t")
      .map((child) => child.textContent || "")
      .join("") ||
    children
      .filter((child) => child.localName === "r")
      .map((run) =>
        Array.from(run.children)
          .filter((child) => child.localName === "t")
          .map((child) => child.textContent || "")
          .join("")
      )
      .join("");
  return decodeWorkbookText(text);
}

function workbookPartPath(target) {
  if (!target || target.includes("\\") || target.split("/").includes(".."))
    throw new Error("The worksheet path is invalid.");
  return target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : `xl/${target}`;
}

export async function readWorkbookRows(bytes, sheetName = "") {
  const { readEntries } = await import("../import-export/archive-adapter.js");
  const entries = await readEntries(bytes, { maxBytes: MAX_FILE_BYTES });

  const content = (path) => (entries.has(path) ? decodeResource(entries.get(path).data, path).text : "");
  const workbook = xmlDocument(content("xl/workbook.xml"), "Excel workbook");
  const relationships = xmlDocument(content("xl/_rels/workbook.xml.rels"), "Excel workbook relationships");
  const visible = Array.from(workbook.getElementsByTagNameNS("*", "sheet")).filter(
    (sheet) => !["hidden", "veryHidden"].includes(sheet.getAttribute("state"))
  );
  const first = sheetName ? visible.find((sheet) => sheet.getAttribute("name") === sheetName) : visible[0];
  if (!first) throw new Error("No worksheet was found in the Excel workbook.");
  const relationId = Array.from(first.attributes).find((attribute) => attribute.localName === "id")?.value;
  const relation = Array.from(relationships.getElementsByTagNameNS("*", "Relationship")).find(
    (item) => item.getAttribute("Id") === relationId
  );
  if (!relation || relation.getAttribute("TargetMode") === "External")
    throw new Error("The first worksheet is not stored in the workbook.");
  const target = relation.getAttribute("Target") || "";
  const path = workbookPartPath(target);
  if (!entries.has(path)) throw new Error("The first worksheet could not be read.");
  const sharedRelation = Array.from(relationships.getElementsByTagNameNS("*", "Relationship")).find(
    (item) => item.getAttribute("TargetMode") !== "External" && /\/sharedStrings$/.test(item.getAttribute("Type") || "")
  );
  const sharedPath = sharedRelation ? workbookPartPath(sharedRelation.getAttribute("Target")) : "xl/sharedStrings.xml";
  const sharedText = content(sharedPath);
  const shared = sharedText
    ? Array.from(xmlDocument(sharedText, "Excel shared strings").getElementsByTagNameNS("*", "si"), workbookStringText)
    : [];
  const sheet = xmlDocument(content(path), "Excel worksheet");
  const rows = [],
    locations = [];
  let ordinal = 0;
  for (const rowElement of Array.from(sheet.getElementsByTagNameNS("*", "row"))) {
    const row = [],
      cells = [];
    for (const cell of Array.from(rowElement.getElementsByTagNameNS("*", "c"))) {
      const letters = cell.getAttribute("r")?.match(/^[A-Z]+/i)?.[0];
      const index = letters
        ? Array.from(letters.toUpperCase()).reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0) - 1
        : row.length;
      if (index > 16383) throw new Error("The worksheet contains an invalid column reference.");
      if (cells[index]) throw new Error("The worksheet contains a duplicate cell.");
      cells[index] = { ordinal: ordinal++, cell };
      if (cell.getElementsByTagNameNS("*", "f").length) {
        row[index] = "";
        continue;
      }
      const value = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
      if (cell.getAttribute("t") === "s" && (!/^\d+$/.test(value.trim()) || Number(value) >= shared.length))
        throw new Error("Excel cell has an invalid shared-string reference.");
      row[index] =
        cell.getAttribute("t") === "s"
          ? shared[Number(value)]
          : cell.getAttribute("t") === "inlineStr"
            ? workbookStringText(cell.getElementsByTagNameNS("*", "is")[0])
            : decodeWorkbookText(value);
    }
    if (row.some((cell) => clean(cell))) {
      rows.push(row);
      locations.push(cells);
    }
  }
  return {
    rows,
    entries,
    path,
    locations,
    sharedText,
    sharedPath,
    sheetName: first.getAttribute("name") || "",
    sheetNames: visible.map((sheet) => sheet.getAttribute("name") || "")
  };
}

function updateCellText(text, holder, value) {
  // Do not guess where a replacement crosses a rich-text run or phonetic guide.
  const pieces = [...blocks(text, ["t"], holder)];
  if (pieces.length !== 1 || /<(?:[\w.-]+:)?rPh\b/.test(text.slice(holder.openEnd, holder.closeStart)))
    throw new Error("The Excel cell has ambiguous rich-text formatting.");
  const item = pieces[0];
  const escaped = xmlEscape(value.replace(/_x([\da-f]{4})_/gi, "_x005F_x$1_").replaceAll("\r", "_x000D_"));
  return { start: item.openEnd, end: item.closeStart, value: escaped };
}

export async function editWorkbook(bytes, mapping, edits, sheetName) {
  const table = await readWorkbookRows(bytes, sheetName);
  const { entries, path, sharedText, sharedPath } = table;
  if ([...entries.keys()].some((key) => /^_xmlsignatures\//i.test(key)))
    throw new Error("A signed workbook cannot be changed safely.");
  const sheetBytes = entries.get(path).data,
    sheet = decodeResource(sheetBytes, path);
  const text = sheet.text,
    patches = [],
    strings = [];
  const shared = [...blocks(sharedText, ["si"])];
  // Match by ordinal among nonempty opening tags, including empty cells with an explicit end tag.
  const all = Array.from(xmlDocument(text, "Excel worksheet").getElementsByTagNameNS("*", "c"));
  const cellBlocks = [...blocks(text, ["c"])];
  const ordinals = [];
  const scanner = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  let ordinal = 0;
  for (const token of text.matchAll(scanner)) {
    if (/^<(?:[\w.-]+:)?c(?=\s|\/?>)/.test(token[0]))
      ordinals.push(token[0].endsWith("/>") ? null : cellBlocks[ordinal++]);
  }
  if (ordinal !== cellBlocks.length || ordinals.length !== all.length)
    throw new Error("An original occurrence is missing or ambiguous.");
  for (const { location, value } of changedCells(table, mapping, edits)) {
    const { cell } = location;
    const block = ordinals[location.ordinal];
    if (
      !block ||
      cell.getElementsByTagNameNS("*", "f").length ||
      !["s", "inlineStr", "str"].includes(cell.getAttribute("t"))
    )
      throw new Error("This Excel cell is not an editable text cell.");
    if (cell.getAttribute("t") === "inlineStr") {
      patches.push(updateCellText(text, block, value));
      continue;
    }
    const field = blocks(text, ["v"], block).next().value;
    if (!field) throw new Error("The Excel cell has no value.");
    let replacement = xmlEscape(value.replace(/_x([\da-f]{4})_/gi, "_x005F_x$1_").replaceAll("\r", "_x000D_"));
    if (cell.getAttribute("t") === "s") {
      const holder = shared[Number(text.slice(field.openEnd, field.closeStart))];
      if (!holder) throw new Error("Excel cell has an invalid shared-string reference.");
      const item = updateCellText(sharedText, holder, value);
      replacement = String(shared.length + strings.length);
      strings.push(sharedText.slice(holder.start, item.start) + item.value + sharedText.slice(item.end, holder.end));
    }
    patches.push({ start: field.openEnd, end: field.closeStart, value: replacement });
  }
  entries.get(path).data = encodeEditedResource(applyReplacements(text, patches), sheet, sheetBytes);
  if (strings.length) {
    const sst = blocks(sharedText, ["sst"]).next().value;
    const updated = applyReplacements(sharedText, [
      {
        start: sst.start,
        end: sst.openEnd,
        value: sst.raw.replace(
          /(\suniqueCount\s*=\s*['"])\d+/,
          (match, prefix) => prefix + (shared.length + strings.length)
        )
      },
      { start: sst.closeStart, end: sst.closeStart, value: strings.join("") }
    ]);
    const part = entries.get(sharedPath);
    part.data = encodeEditedResource(updated, decodeResource(part.data, sharedPath), part.data);
  }
  const { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } = await import("@zip.js/zip.js");
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [name, part] of entries)
    await writer.add(name, new Uint8ArrayReader(part.data), { directory: name.endsWith("/") });
  return writer.close();
}
