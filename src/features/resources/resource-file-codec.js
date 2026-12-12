// Resource originals are immutable. Never use a regenerated library export as the template.
export const MAX_RESOURCE_FILE_BYTES = 150 * 1024 * 1024;
const block = 3 * 16384;

function base64(bytes) {
  const parts = [];
  for (let start = 0; start < bytes.length; start += block)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(start, start + block))));
  return parts.join("");
}

async function checksum(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function retainOriginalBytes(bytes) {
  if (!bytes.length || bytes.length > MAX_RESOURCE_FILE_BYTES) throw new Error("Invalid original resource size.");
  return { sha256: await checksum(bytes), bytesBase64: base64(bytes) };
}

export { readOriginalBytes } from "../import-export/resource-originals.js";

function encodingApi() {
  return /** @type {any} */ (globalThis).CatHan?.encoding;
}

export function decodeResource(bytes, fileName, encoding = "") {
  const utf16 =
    bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "";
  const bom = Boolean(utf16 || (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191));
  const label =
    (encoding === "auto" ? "" : encoding) ||
    utf16 ||
    (bom ? "utf-8" : "") ||
    encodingApi()?.decodeTextBytes?.(bytes, { file: { name: fileName } }).encoding ||
    "utf-8";
  const decoder = new TextDecoder(label, { fatal: true });
  return { text: decoder.decode(bytes), encoding: decoder.encoding, bom };
}

function encodeResource(text, decoded) {
  if (encodingApi()?.encodeText) return encodingApi().encodeText(text, decoded, { allowFallback: false }).content;
  const { encoding, bom } = decoded;
  if (encoding === "utf-8") return new TextEncoder().encode((bom ? "\uFEFF" : "") + text);
  if (encoding !== "utf-16le" && encoding !== "utf-16be")
    throw new Error("The original character encoding is unavailable.");
  const value = (bom ? "\uFEFF" : "") + text;
  const view = new DataView(new ArrayBuffer(value.length * 2));
  for (let i = 0; i < value.length; i++) view.setUint16(2 * i, value.charCodeAt(i), encoding === "utf-16le");
  return new Uint8Array(view.buffer);
}

export function encodeEditedResource(text, decoded, bytes) {
  if (decoded.text === text) return bytes;
  const roundTrip = encodeResource(decoded.text, decoded);
  if (bytes.length !== roundTrip.length || !bytes.every((byte, index) => byte === roundTrip[index]))
    throw new Error("The original byte encoding cannot be reproduced safely.");
  const output = encodeResource(text, decoded);
  if (decodeResource(output, "", decoded.encoding).text !== text)
    throw new Error("A translation cannot be written with the original encoding.");
  return output;
}

export function applyReplacements(source, replacements) {
  const parts = [];
  let last = 0,
    prior;
  for (const patch of replacements.sort((a, b) => a.start - b.start)) {
    const { start, end, value } = patch;
    if (prior && prior.start === start && prior.end === end && prior.value === value) continue;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < last ||
      end < start ||
      end > source.length ||
      (prior && prior.start === start)
    )
      throw new Error("An original occurrence is missing or ambiguous.");
    parts.push(source.slice(last, start), value);
    last = end;
    prior = patch;
  }
  return parts.join("") + source.slice(last);
}
