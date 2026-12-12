const maxFile = 4 * 1024 * 1024;
const maxData = 12 * 1024 * 1024;
const maxCount = 40;

function rasterDimensions(bytes) {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (start) => String.fromCharCode(...bytes.subarray(start, start + 4));
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && tag(12) === "IHDR") {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (tag(0) === "RIFF" && tag(8) === "WEBP" && bytes.length >= 30) {
    if (tag(12) === "VP8X") {
      if (bytes[20] & 2) return null;
      const dimension = (offset) => 1 + view.getUint16(offset, true) + (bytes[offset + 2] << 16);
      return { width: dimension(24), height: dimension(27) };
    }
    if (tag(12) === "VP8L" && bytes[20] === 47) {
      const combined = view.getUint32(21, true);
      return { width: 1 + (combined & 16383), height: 1 + ((combined >> 14) & 16383) };
    }
    if (tag(12) === "VP8 ")
      return { width: view.getUint16(26, true) & 16383, height: view.getUint16(28, true) & 16383 };
  }
  if (view.getUint16(0) === 0xffd8) {
    let cursor = 2;
    while (cursor + 9 < bytes.length && bytes[cursor] === 255) {
      const marker = bytes[cursor + 1];
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        return { width: view.getUint16(cursor + 7), height: view.getUint16(cursor + 5) };
      }
      const size = view.getUint16(cursor + 2);
      if (size < 2) break;
      cursor += 2 + size;
    }
  }
  return null;
}

export function boundedRaster(bytes) {
  const size = rasterDimensions(bytes);
  return (
    !!size &&
    size.width > 0 &&
    size.height > 0 &&
    size.width <= 8192 &&
    size.height <= 8192 &&
    size.width * size.height <= 16777216
  );
}

export function safeReferenceUrl(value) {
  if (
    typeof value !== "string" ||
    value.length > (maxFile * 4) / 3 + 32 ||
    !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    return false;
  try {
    const header = value.slice(value.indexOf(",") + 1);
    const raw = atob(header.slice(0, 128 * 1024));
    return boundedRaster(Uint8Array.from(raw, (char) => char.charCodeAt(0)));
  } catch {
    return false;
  }
}

export function addReference(references, next) {
  if (!safeReferenceUrl(next?.dataUrl)) throw new Error("Choose a valid PNG, JPEG or WebP screenshot.");
  if (
    references.length >= maxCount ||
    references.reduce((size, item) => size + (item?.dataUrl?.length || 0), next.dataUrl.length) > maxData
  ) {
    throw new Error("This project has reached its screenshot storage limit.");
  }
  return [...references, next];
}

export async function makeScreenshot(file, doc) {
  if (!file || file.size > maxFile || !/^image\/(?:png|jpeg|webp)$/.test(file.type)) {
    throw new Error("Use a PNG, JPEG or WebP screenshot up to 4 MB.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!boundedRaster(bytes)) throw new Error("Choose a valid screenshot up to 16 megapixels.");
  let image;
  try {
    // Re-encode a single frame, without embedded metadata, profiles or URLs.
    image = await createImageBitmap(file);
    const surface = doc.createElement("canvas");
    surface.width = image.width;
    surface.height = image.height;
    surface.getContext("2d").drawImage(image, 0, 0);
    const data = surface.toDataURL("image/png");
    if (data.length <= (maxFile * 4) / 3) return data;
    const compressed = surface.toDataURL("image/webp", 0.94);
    if (compressed.length <= (maxFile * 4) / 3) return compressed;
  } catch {
    throw new Error("Choose a valid PNG, JPEG or WebP screenshot.");
  } finally {
    image?.close();
  }
  throw new Error("The screenshot is too large. Crop the image and try again.");
}

export function pin(value) {
  return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value)) * 100) / 100 : 50;
}
