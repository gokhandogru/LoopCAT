import { digest } from "./record-assets.js";

// Assignment archives can sort JSON object keys. Preserve meaningful array
// order and normalize just the dictionary order at both ends of a transfer.
function hashRecord(value) {
  const json = JSON.stringify(value, (key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((name) => [name, item[name]])
        )
      : item
  );
  return digest(new TextEncoder().encode(json));
}

// Keep a separate checksum of the reconstruction data. An intact ZIP cannot
// prove that the saved cell/paragraph mapping still belongs to this input.
function layoutDigest(structure, rows, extension, legacy = false) {
  const layout = { ...structure };
  delete layout.originalFile;
  delete layout.packageBase64;
  delete layout.docxPackageBase64;
  const mapping = [];
  if (extension === "docx") {
    // A user can split and merge sentences within a Word paragraph.
    for (const row of rows) {
      const location = [row.structure?.partPath, row.structure?.paragraphIndex];
      const previous = mapping.at(-1);
      if (!previous || previous[0] !== location[0] || previous[1] !== location[1]) mapping.push([...location, ""]);
      // Older Word segmentation can synthesize one space at sentence joins.
      // Keep all non-separator text in the checksum even within a paragraph.
      mapping.at(-1)[2] += (row.source ?? row.text ?? "").replace(/ /g, "");
    }
  } else if (["srt", "vtt", "sbv"].includes(extension)) {
    for (const row of rows) {
      // Splitting a cue edits only its timing record. Merging adjacent groups
      // keeps the constituent source positions in the subtitle history.
      const group = row.subtitle?.removedBlocks?.length ? row.subtitle.originals : null;
      const parts = group?.length ? group : [row];
      for (const part of parts) mapping.push([part.source ?? part.text ?? "", part.structure ?? null]);
    }
  } else {
    for (const row of rows) mapping.push([row.source ?? row.text ?? "", row.structure ?? null]);
  }
  // Early assignments retained paragraph positions only, or an empty cue map.
  if (legacy && extension === "docx") return hashRecord([layout, mapping.map((entry) => entry.slice(0, 2))]);
  if (legacy && ["srt", "vtt", "sbv"].includes(extension)) return hashRecord([layout, []]);
  return hashRecord([layout, mapping]);
}

// The fingerprint describes what was actually imported, before delivery fills
// untranslated targets. Comparing only the text misses timing and tag edits.
function fingerprint(rows) {
  const values = rows.map((row) => [
    row.source ?? row.text ?? "",
    row.target ?? "",
    row.status || (row.target ? "draft" : "empty"),
    row.structure ?? null,
    row.subtitle ?? null,
    row.targetCleared === true
  ]);
  return hashRecord(values);
}

function encodeBase64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  // Multiples of three keep padding confined to the final block.
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24576))));
  return chunks.join("");
}

function decodeBase64(value) {
  if (typeof value !== "string" || value.length % 4 !== 0 || !value.length)
    throw new Error("The original file is missing or incomplete.");
  const nativeDecoder = Reflect.get(Uint8Array, "fromBase64");
  if (typeof nativeDecoder === "function") return nativeDecoder(value);
  const bytes = new Uint8Array((value.length / 4) * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0));
  for (let start = 0; start < value.length; start += 32768) {
    const part = atob(value.slice(start, start + 32768));
    for (let i = 0; i < part.length; i++) bytes[(start / 4) * 3 + i] = part.charCodeAt(i);
  }
  return bytes;
}

export async function retainDocumentOriginal(file, result) {
  const structure = result?.structure;
  if (!structure || typeof file?.arrayBuffer !== "function" || !Array.isArray(result.segments)) return result;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = file.name.split(".").pop().toLowerCase();
  const packaged = structure.docxPackageBase64 || structure.packageBase64;
  structure.originalFile = {
    version: 1,
    mappingVersion: 2,
    extension,
    size: bytes.length,
    digest: await digest(bytes),
    layoutDigest: await layoutDigest(structure, result.segments, extension),
    fingerprint: await fingerprint(result.segments),
    count: result.segments.length,
    ...(packaged ? {} : { bytesBase64: encodeBase64(bytes) })
  };
  return result;
}

// Missing metadata on pre-upgrade projects is distinct from a broken
// reference on a new one. Legacy content still uses its existing builder.
export async function unchangedDocumentBytes(structure, segments, extension) {
  const original = structure?.originalFile;
  if (!original) return null;
  if (
    original.version !== 1 ||
    (original.mappingVersion !== undefined && original.mappingVersion !== 2) ||
    original.extension !== extension
  )
    throw new Error("The original file does not match this export format.");
  const bytes = decodeBase64(structure.docxPackageBase64 || structure.packageBase64 || original.bytesBase64);
  if (bytes.length !== original.size || (await digest(bytes)) !== original.digest)
    throw new Error("The original file failed its integrity check. Reconnect a matching original before exporting.");
  if (segments === null) return null;
  if (
    (await layoutDigest(structure, segments, extension)) !== original.layoutDigest &&
    (original.mappingVersion !== undefined ||
      !["docx", "srt", "vtt", "sbv"].includes(extension) ||
      (await layoutDigest(structure, segments, extension, true)) !== original.layoutDigest)
  )
    throw new Error("The saved source or translation locations no longer match the original file.");
  if (segments.length === original.count && (await fingerprint(segments)) === original.fingerprint) return bytes;
  return null;
}

// Archive records can arrive before their rows. Check the original file at
// the storage boundary, then verify every location again at delivery.
export async function verifyDocumentOriginals(record) {
  const project = record?.project ?? record;
  const structures = new Set([
    project?.docxStructure,
    project?.localizationStructure,
    ...Object.values(project?.docxStructures || {}),
    ...Object.values(project?.localizationStructures || {})
  ]);
  for (const structure of structures) {
    if (!structure?.originalFile) continue;
    const meta = structure.originalFile;
    if (
      !/^[a-z0-9]+$/.test(meta.extension || "") ||
      !Number.isSafeInteger(meta.count) ||
      meta.count < 0 ||
      ![meta.fingerprint, meta.layoutDigest].every((hash) => /^[0-9a-f]{64}$/.test(hash || ""))
    )
      throw new Error("The original file is missing or incomplete.");
    await unchangedDocumentBytes(structure, null, meta.extension);
  }
}

// Only an already validated resegmentation may replace the mapping. If there
// are edits, keep the old fingerprint so the new rows cannot mask those edits.
export async function retainResegmentedOriginal(original, before, structure, after) {
  if (!original?.originalFile) return;
  const { extension } = original.originalFile;
  const untouched = await unchangedDocumentBytes(original, before, extension);
  structure.originalFile = {
    ...original.originalFile,
    mappingVersion: 2,
    layoutDigest: await layoutDigest(structure, after, extension),
    ...(untouched ? { count: after.length, fingerprint: await fingerprint(after) } : {})
  };
}

// Recovery is a data export, never a reconstructed source document. Include
// only the current selection and omit resource, history and project metadata.
export function recoveryFile(project, segments, documentId, reason, pending = false) {
  const rows = segments.filter((row) => !documentId || row.documentId === documentId);
  if (!rows.length) return null;
  const data = {
    format: "loopcat-translation-recovery",
    version: 1,
    sourceLanguage: project.sourceLang,
    targetLanguage: project.targetLang,
    originalFormattingIncluded: false,
    mayIncludeUnsavedEdits: pending,
    reason,
    segments: rows.map((row) => ({
      documentId: row.documentId,
      documentName: row.documentName,
      id: row.id,
      index: row.documentIndex ?? row.index,
      source: row.source ?? "",
      target: row.target ?? "",
      status: row.status,
      reviewState: row.reviewState,
      ...(row.targetCleared ? { targetCleared: true } : {})
    }))
  };
  return { name: documentId ? rows[0].documentName : project.name, content: JSON.stringify(data, null, 2) };
}
