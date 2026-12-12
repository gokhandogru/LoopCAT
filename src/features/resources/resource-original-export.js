import { readOriginalBytes, decodeResource, encodeEditedResource } from "./resource-file-codec.js";
import { editResourceXml } from "./resource-original-xml.js";
import { editDelimitedTable, editWorkbook } from "./resource-original-table.js";
import { resourceEntryStatus } from "./resource-query-core.js";

const mime = {
  tmx: "application/xml",
  tbx: "application/xml",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};

function fields(row, type) {
  const values =
    type === "tm"
      ? {
          source: row.source,
          target: row.target,
          projectName: row.projectName,
          domain: row.domain,
          documentKey: row.documentKey,
          documentName: row.documentName,
          previousSource: row.previousSource,
          nextSource: row.nextSource,
          previousBoundary: Boolean(row.previousBoundary),
          nextBoundary: Boolean(row.nextBoundary)
        }
      : {
          source: row.sourceTerm,
          target: row.targetTerm,
          status: resourceEntryStatus(row),
          notes: row.notes,
          definition: row.definition,
          domain: row.domain,
          subject: row.subject,
          partOfSpeech: row.partOfSpeech,
          usageExample: row.usageExample,
          caseSensitivity: row.caseSensitivity || "insensitive",
          matchMode: row.matchMode || "exact",
          fuzzyThreshold: Math.max(50, Math.min(100, Number(row.fuzzyThreshold) || 85))
        };
  return Object.fromEntries(Object.entries(values).map(([field, value]) => [field, String(value ?? "")]));
}

function ambiguous() {
  throw new Error("An original occurrence is missing or ambiguous.");
}

function safeStem(value) {
  return (
    String(value || "")
      .replace(/\.[^.]+$/, "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/[. ]+$/, "")
      .slice(0, 160) || "resource"
  );
}

export function recoveryFile(type, resource, entries, error) {
  return {
    filename: safeStem(resource.name) + "-recovery.json",
    mimeType: "application/json;charset=utf-8",
    content: JSON.stringify(
      {
        format: "LoopCAT resource recovery",
        version: 1,
        type,
        name: resource.name,
        sourceLang: resource.sourceLang,
        targetLang: resource.targetLang,
        reason: String(error?.message || error || ""),
        entries
      },
      null,
      2
    )
  };
}

export async function exportResourceOriginal(prepareImport, type, resource, entries, fileId, options) {
  const files = (resource.originalFiles || []).filter((file) => file.id === fileId);
  if (files.length !== 1) throw new Error("Original file unavailable");
  const file = files[0];
  const { format, fileName, mapping, sourceLang, targetLang, encoding, occurrences } = file;
  if (
    resource.type !== (type === "tm" ? "tm" : "termbase") ||
    sourceLang !== resource.sourceLang ||
    targetLang !== resource.targetLang ||
    !Array.isArray(occurrences) ||
    !occurrences.length ||
    !Object.hasOwn(mime, format) ||
    fileName.split(".").at(-1).toLowerCase() !== format
  )
    ambiguous();
  const bytes = await readOriginalBytes(file);
  const parse = async (data) => {
    const preview = await prepareImport(
      { name: fileName, size: data.length, arrayBuffer: () => Promise.resolve(data) },
      {
        type,
        sourceLang,
        targetLang,
        name: resource.name,
        mapping,
        sheetName: file.sheetName,
        encoding,
        projectName: file.projectName
      }
    );
    if (
      preview.validation.errors.length ||
      preview.format !== format ||
      preview.rows.length !== occurrences.length ||
      (preview.sheetName || "") !== (file.sheetName || "")
    )
      ambiguous();
    return preview.rows;
  };
  const rows = await parse(bytes);
  const expected = rows.map((row) => fields(row, type));
  const byId = new Map(entries.map((row) => [row.id, row]));
  if (byId.size !== entries.length) ambiguous();
  const groups = new Map();
  for (const [index, occurrence] of occurrences.entries()) {
    if (!occurrence || occurrence.index !== index) ambiguous();
    const entry = byId.get(occurrence.entryId);
    if (!entry) {
      if (file.complete === false) continue;
      ambiguous();
    }
    if (
      entry.resourceId !== resource.id ||
      entry.sourceLang !== rows[index].sourceLang ||
      entry.targetLang !== rows[index].targetLang
    )
      ambiguous();
    if (!groups.has(entry)) groups.set(entry, []);
    groups.get(entry).push(index);
  }
  const edits = [];
  for (const [entry, indices] of groups) {
    const current = fields(entry, type);
    const changed = indices
      .map((index) => ({
        index,
        fields: Object.fromEntries(Object.entries(current).filter(([key, value]) => expected[index][key] !== value))
      }))
      .filter((edit) => Object.keys(edit.fields).length);
    if (!changed.length) continue;
    let selected = indices;
    if (indices.length > 1) {
      selected = await options.chooseOccurrences?.({
        entry,
        indices: [...indices],
        rows: indices.map((index) => rows[index])
      });
      if (selected === null) return null;
      if (!Array.isArray(selected) || !selected.length || selected.some((index) => !indices.includes(index)))
        ambiguous();
    }
    for (const edit of changed) {
      if (!selected.includes(edit.index)) continue;
      edits.push({ row: rows[edit.index], fields: edit.fields });
      Object.assign(expected[edit.index], edit.fields);
    }
  }
  let content = bytes;
  if (edits.length) {
    if (format === "xlsx") content = await editWorkbook(bytes, mapping, edits, file.sheetName);
    else {
      const decoded = decodeResource(bytes, fileName, encoding);
      const text =
        format === "tbx" || format === "tmx"
          ? editResourceXml(decoded.text, format, edits)
          : editDelimitedTable(decoded.text, fileName, mapping, edits);
      content = encodeEditedResource(text, decoded, bytes);
    }
    // A TBX designation can be shared by multiple bilingual pairs. Detect both
    // missed updates and unintended changes to every other parsed occurrence.
    const roundTrip = await parse(content);
    if (
      roundTrip.some(
        (row, index) =>
          JSON.stringify(fields(row, type)) !== JSON.stringify(expected[index]) ||
          JSON.stringify(row.originalLocation) !== JSON.stringify(rows[index].originalLocation)
      )
    )
      ambiguous();
  }
  return {
    filename: safeStem(fileName) + "-updated." + format,
    content,
    mimeType: mime[format],
    updated: edits.length
  };
}
