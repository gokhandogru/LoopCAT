// Original resource files are independent of filtered or de-duplicated library rows.
// Validate the bytes before using a map or committing a restored resource.
const MAX_BYTES = 150 * 1024 * 1024;
const TERM_FORMATS = new Set(["tbx", "xlsx", "csv", "tsv", "txt"]);
const validId = (id) => typeof id === "string" && Boolean(id.trim());

export async function readOriginalBytes(original) {
  const text = original?.bytesBase64;
  if (
    typeof text !== "string" ||
    !text.length ||
    text.length > 4 * Math.ceil(MAX_BYTES / 3) ||
    text.length % 4 ||
    typeof original.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(original.sha256)
  )
    throw new Error("The original resource file is missing, oversized or damaged.");
  const size = (text.length / 4) * 3 - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);
  const bytes = new Uint8Array(size);
  // Avoid allocating an additional copy of the complete file as a binary string.
  for (let offset = 0; offset < text.length; offset += 65536) {
    const part = text.slice(offset, offset + 65536);
    if (offset + part.length < text.length && part.includes("="))
      throw new Error("Invalid original resource file encoding.");
    let binary;
    try {
      binary = atob(part);
      if (btoa(binary) !== part) throw new Error();
    } catch {
      throw new Error("Invalid original resource file encoding.");
    }
    const start = (offset / 4) * 3;
    for (let i = 0; i < binary.length; i++) bytes[start + i] = binary.charCodeAt(i);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const actual = Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("");
  if (actual !== original.sha256)
    throw new Error("Original resource file checksum mismatch. Restore a verified backup.");
  return bytes;
}

export async function verifyResourceOriginals(resource) {
  if (resource?.originalFiles === undefined) return;
  if (!Array.isArray(resource.originalFiles) || !["tm", "termbase"].includes(resource.type))
    throw new Error("Invalid resource original file list.");
  const seen = new Set();
  for (const original of resource.originalFiles) {
    if (
      !validId(original?.id) ||
      seen.has(original.id) ||
      !validId(original.fileName) ||
      (resource.type === "tm" ? original.format !== "tmx" : !TERM_FORMATS.has(original.format)) ||
      !Array.isArray(original.occurrences) ||
      original.occurrences.some(
        (row, index) => !row || row.index !== index || (row.entryId !== null && !validId(row.entryId))
      )
    )
      throw new Error("Invalid original resource file or entry mapping.");
    seen.add(original.id);
    await readOriginalBytes(original);
  }
}

// Deleted and skipped rows remain in the original file. Never link an orphan
// to an unrelated record that happens to have the old ID on this device.
export function remapResourceOriginals(resource, entryIds) {
  if (!resource.originalFiles?.length) return resource;
  return {
    ...resource,
    originalFiles: resource.originalFiles.map((original) => ({
      ...original,
      occurrences: original.occurrences.map((row) => ({
        ...row,
        entryId: (row.entryId && entryIds.get(row.entryId)) || null
      }))
    }))
  };
}
