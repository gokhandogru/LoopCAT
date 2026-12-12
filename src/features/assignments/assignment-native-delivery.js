import { digest } from "../import-export/record-assets.js";

function originalStructure(structure) {
  const encoded = structure?.originalFile?.bytesBase64;
  if (!encoded || structure.sourceEncoding?.encoding) return structure;
  // Some retained text imports predate explicit encoding metadata. A BOM
  // identifies the encoding without guessing from a translated string.
  const prefix = atob(encoded.slice(0, 4));
  const encoding = prefix.startsWith("\xef\xbb\xbf")
    ? "utf-8"
    : prefix.startsWith("\xff\xfe")
      ? "utf-16le"
      : prefix.startsWith("\xfe\xff")
        ? "utf-16be"
        : null;
  return encoding ? { ...structure, sourceEncoding: { encoding, bom: true, canPreserve: true } } : structure;
}

// Called only after the package worker verifies original bytes, mapping,
// immutable source, protected segments and inline codes. Use the same delivery
// policy as a regular project, including whitespace and explicitly cleared rows.
export async function renderAssignedOriginal(formats, file, rows, languagePair, warnings) {
  const { docxStructure, localizationStructure, document, segments: native } = file.native;
  const structure = docxStructure || originalStructure(localizationStructure);
  if (!formats || !structure?.originalFile || structure.originalFile.extension !== file.format)
    throw new Error("The assignment reconstruction data is unavailable. Restore its continuation backup.");
  const project = {
    sourceLang: languagePair.sourceLanguage,
    targetLang: languagePair.targetLanguage,
    docxStructure
  };
  const plan = formats.planDeliveryExport({
    format: file.format,
    documentInfo: document,
    structure,
    segments: rows.map((row, index) => ({ ...native[index], ...row, structure: native[index].structure }))
  });
  let output;
  if (docxStructure) output = await formats.buildTargetDocx(project, plan.segments);
  else if (formats.xliffDocumentTypes.has(file.format))
    output = await formats.buildTargetXliff(project, plan.segments, structure, { output: "bytes" });
  else output = await formats.buildLocalizationFile(file.format, plan.segments, structure);
  // Encoded output already accounts for BOMs and non-UTF-8 encodings.
  // A text-only adapter has no declared encoding, so use the web UTF-8 default.
  const bytes =
    typeof output === "string"
      ? new TextEncoder().encode(output)
      : ArrayBuffer.isView(output)
        ? new Uint8Array(output.buffer, output.byteOffset, output.byteLength)
        : output instanceof ArrayBuffer
          ? new Uint8Array(output)
          : output instanceof Blob
            ? new Uint8Array(await output.arrayBuffer())
            : null;
  if (!bytes) throw new Error("The assignment file could not be reconstructed.");
  return { bytes, extension: file.format, digest: await digest(bytes), mime: "application/octet-stream", warnings };
}
