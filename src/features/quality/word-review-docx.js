import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { readEntries } from "../import-export/archive-adapter.js";
import { check, wordTarget } from "./review-decisions.js";

export const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const LIMIT = 150 * 1024 * 1024;

function escape(value) {
  check(!/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value));
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function runs(text) {
  return (
    '<w:r><w:t xml:space="preserve">' +
    escape(text)
      .replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
      .replaceAll("\t", '</w:t><w:tab/><w:t xml:space="preserve">') +
    "</w:t></w:r>"
  );
}

// Cell controls carry only opaque identifiers. The source and target are bound
// independently so moved, duplicated or mismatched cells cannot be guessed.
export async function writeWordReview(baseline) {
  const comments = [];
  function cell(row, index, source) {
    const tag = "LC1:" + baseline.id + ":" + index + (source ? ":s" : ":t");
    const id = index * 2 + (source ? 1 : 2);
    const refs = source
      ? ""
      : row.comments
          .map((comment) => {
            comments.push(
              `<w:comment w:id="${comment.wordId}" w:author="${escape(comment.author)}"><w:p>${runs(comment.body)}</w:p></w:comment>`
            );
            return `<w:r><w:commentReference w:id="${comment.wordId}"/></w:r>`;
          })
          .join("");
    return `<w:sdt><w:sdtPr><w:id w:val="${id}"/><w:lock w:val="${source ? "sdtContentLocked" : "sdtLocked"}"/><w:tag w:val="${tag}"/></w:sdtPr><w:sdtContent><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/>${source ? '<w:shd w:fill="EEF2F6"/>' : ""}</w:tcPr><w:p>${runs(source ? row.source : row.target)}${refs}</w:p></w:tc></w:sdtContent></w:sdt>`;
  }
  const rows = baseline.rows.map((row, i) => "<w:tr>" + cell(row, i, true) + cell(row, i, false) + "</w:tr>").join("");
  const heading = [baseline.sourceLang, baseline.targetLang]
    .map((lang) => `<w:tc><w:tcPr><w:shd w:fill="D1E6EB"/></w:tcPr><w:p>${runs(lang)}</w:p></w:tc>`)
    .join("");
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="BCCDD4"/>`)
    .join("");
  const document = `<w:document xmlns:w="${W}"><w:body><w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${heading}</w:tr>${rows}</w:tbl><w:p/><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const parts = {
    document,
    settings: `<w:settings xmlns:w="${W}"><w:trackRevisions/></w:settings>`,
    ...(comments.length ? { comments: `<w:comments xmlns:w="${W}">${comments.join("")}</w:comments>` } : {})
  };
  const names = Object.keys(parts);
  const zip = new ZipWriter(new BlobWriter(WORD_MIME), { useWebWorkers: false, zip64: false });
  const add = (name, value) => zip.add(name, new TextReader(XML + value));
  await add(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${names.map((part) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${part === "document" ? "document.main" : part}+xml"/>`).join("")}</Types>`
  );
  await add(
    "_rels/.rels",
    `<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`
  );
  await add(
    "word/_rels/document.xml.rels",
    `<Relationships xmlns="${REL}">${names
      .slice(1)
      .map((part, i) => `<Relationship Id="rId${i + 1}" Type="${R}/${part}" Target="${part}.xml"/>`)
      .join("")}</Relationships>`
  );
  for (const [part, xml] of Object.entries(parts)) await add("word/" + part + ".xml", xml);
  return zip.close();
}

const descendants = (node, name) => Array.from(node.getElementsByTagNameNS(W, name));
const attr = (node, name) => node.getAttributeNS(W, name);
const children = (node, name) =>
  Array.from(node.children).filter((child) => child.namespaceURI === W && child.localName === name);
const marker = (node) => ({
  kind: node.localName,
  author: attr(node, "author") || "",
  date: attr(node, "date") || "",
  text: ""
});

function readText(parent, references = null) {
  const parts = [];
  function append(text, edit) {
    if (edit) edit.text += text;
    else if (parts.at(-1)?.kind === "text") parts.at(-1).text += text;
    else parts.push({ kind: "text", text });
  }
  function visit(node, edit = null, depth = 0) {
    check(depth < 64 && node.namespaceURI === W);
    const name = node.localName;
    switch (name) {
      case "ins":
      case "del": {
        check(!edit);
        const change = marker(node);
        parts.push(change);
        for (const child of node.children) visit(child, change, depth + 1);
        break;
      }
      case "p":
      case "r":
      case "hyperlink":
      case "smartTag":
        for (const child of node.children) visit(child, edit, depth + 1);
        break;
      case "t":
      case "delText":
        check(!node.children.length && (name !== "delText" || edit?.kind === "del"));
        append(node.textContent, edit);
        break;
      case "tab":
        append("\t", edit);
        break;
      case "cr":
      case "br":
        check(!attr(node, "type") || attr(node, "type") === "textWrapping");
        append("\n", edit);
        break;
      case "noBreakHyphen":
        append("\u2011", edit);
        break;
      case "softHyphen":
        append("\u00AD", edit);
        break;
      case "commentReference":
      case "commentRangeStart":
      case "commentRangeEnd":
        check(references && attr(node, "id") !== null);
        references.add(attr(node, "id"));
        break;
      case "rPr":
      case "pPr":
      case "proofErr":
      case "bookmarkStart":
      case "bookmarkEnd":
      case "lastRenderedPageBreak":
      case "annotationRef":
      case "permStart":
      case "permEnd":
        break;
      default:
        check(false);
    }
  }
  const paragraphs = children(parent, "p");
  check(paragraphs.length);
  for (const child of parent.children) {
    check(child.namespaceURI === W);
    if (["tcPr", "bookmarkStart", "bookmarkEnd"].includes(child.localName)) continue;
    if (["commentRangeStart", "commentRangeEnd"].includes(child.localName)) {
      visit(child);
      continue;
    }
    check(child.localName === "p");
    visit(child);
    const properties = children(child, "pPr")[0];
    const breaks = properties
      ? children(properties, "rPr").flatMap((run) => [...children(run, "ins"), ...children(run, "del")])
      : [];
    check(breaks.length <= 1);
    if (child !== paragraphs.at(-1)) {
      if (breaks.length) parts.push({ ...marker(breaks[0]), text: "\n" });
      else append("\n", null);
    } else check(!breaks.length);
  }
  return parts.filter((part) => part.text);
}

function parseComments(xml, extended, refs) {
  const byParagraph = new Map(),
    byId = new Map();
  for (const node of descendants(xml, "comment")) {
    const wordId = attr(node, "id");
    check(wordId !== null && !byId.has(wordId));
    const parts = readText(node);
    const body = wordTarget(parts, () => true);
    check(body.trim());
    const comment = {
      wordId,
      author: attr(node, "author") || "",
      date: attr(node, "date") || "",
      body,
      resolved: false
    };
    byId.set(wordId, comment);
    for (const p of children(node, "p")) {
      const key = p.getAttributeNS("http://schemas.microsoft.com/office/word/2010/wordml", "paraId");
      if (key) {
        check(!byParagraph.has(key));
        byParagraph.set(key, comment);
      }
    }
  }
  const parents = new Map();
  const ns = "http://schemas.microsoft.com/office/word/2012/wordml";
  for (const node of extended?.getElementsByTagNameNS(ns, "commentEx") || []) {
    const entry = byParagraph.get(node.getAttributeNS(ns, "paraId"));
    check(entry);
    entry.resolved = ["1", "true"].includes(node.getAttributeNS(ns, "done"));
    const parent = node.getAttributeNS(ns, "paraIdParent");
    if (parent) {
      check(byParagraph.has(parent));
      parents.set(entry.wordId, byParagraph.get(parent).wordId);
    }
  }
  for (const id of refs.keys()) check(byId.has(id));
  for (const [id, comment] of byId) {
    let owner = id;
    const visited = new Set();
    while (parents.has(owner)) {
      check(!visited.has(owner) && visited.size < 64);
      visited.add(owner);
      owner = parents.get(owner);
    }
    const row = refs.get(owner);
    check(row && (!refs.has(id) || refs.get(id) === row));
    row.comments.push(comment);
  }
}

export async function readWordReview(file, trusted = (text) => text) {
  check(file.size > 0 && file.size <= LIMIT);
  const entries = await readEntries(file, { maxBytes: LIMIT, maxEntries: 4096 });
  const parse = (path) => {
    const bytes = entries.get("word/" + path + ".xml")?.data;
    check(bytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    check(!/<!DOCTYPE|<!ENTITY/i.test(text));
    const xml = new DOMParser().parseFromString(trusted(text), "application/xml");
    check(!xml.getElementsByTagName("parsererror").length);
    return xml;
  };
  const xml = parse("document");
  const tables = descendants(xml, "tbl");
  check(tables.length === 1 && descendants(xml, "tblHeader").length === 1);
  const rows = [],
    refs = new Map();
  const list = children(tables[0], "tr");
  check(
    list.length > 1 && descendants(list[0], "tblHeader").length === 1 && descendants(xml, "tr").length === list.length
  );
  let id;
  for (const node of list.slice(1)) {
    const cells = children(node, "sdt");
    check(cells.length === 2 && descendants(node, "tc").length === 2);
    const references = new Set();
    const [source, target] = cells.map((cell, index) => {
      const tags = descendants(cell, "tag");
      const content = descendants(cell, "tc");
      check(tags.length === 1 && content.length === 1);
      const match = /^LC1:([a-f0-9-]{36}):(0|[1-9]\d{0,7}):([st])$/.exec(attr(tags[0], "val"));
      check(match && match[3] === (index ? "t" : "s"));
      const parts = readText(content[0], references);
      return { id: match[1], index: Number(match[2]), parts };
    });
    id ||= source.id;
    check(id === source.id && id === target.id && source.index === target.index);
    check(
      source.parts.every((part) => part.kind === "text"),
      "A source segment changed or disappeared. Export a new Word review."
    );
    const row = { index: source.index, source: wordTarget(source.parts), parts: target.parts, comments: [] };
    for (const key of references) {
      check(!refs.has(key));
      refs.set(key, row);
    }
    rows.push(row);
  }
  for (const name of ["ins", "del", "t", "delText", "commentReference", "commentRangeStart", "commentRangeEnd"]) {
    for (const node of descendants(xml, name)) {
      check(node.closest("sdt") || (name === "t" && list[0].contains(node)));
    }
  }
  if (entries.has("word/comments.xml"))
    parseComments(parse("comments"), entries.has("word/commentsExtended.xml") ? parse("commentsExtended") : null, refs);
  else check(!refs.size);
  return { id, rows };
}
