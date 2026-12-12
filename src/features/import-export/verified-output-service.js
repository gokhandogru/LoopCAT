import { readArchive } from "./archive-worker-client.js";

export function createVerifiedOutputService(window) {
  async function choose(filename, mime, { verification = "archive", expectedDigest = undefined } = {}) {
    const desktop = window.LoopCATDesktop;
    if (desktop?.beginExport) {
      const session = await desktop.beginExport({ filename });
      if (session.canceled) throw new DOMException("Export canceled", "AbortError");
      let result;
      const writable = new WritableStream({
        async write(chunk) {
          const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
          for (let offset = 0; offset < bytes.length; offset += 1024 * 1024)
            await desktop.writeExportChunk({ id: session.id, bytes: bytes.slice(offset, offset + 1024 * 1024) });
        },
        async close() {
          result = await desktop.finishExport({ id: session.id, expectedDigest });
        },
        async abort() {
          await desktop.abortExport({ id: session.id });
        }
      });
      return {
        writable,
        verify: (expected) => {
          if (verification === "bytes" && result?.digest !== expected)
            throw new Error("Export readback differs from the document.");
          return result;
        },
        abort: () => desktop.abortExport({ id: session.id })
      };
    }
    if (!window.showSaveFilePicker) return null;
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{ description: "LoopCAT export", accept: { [mime]: [filename.match(/\.[a-z0-9]+$/i)?.[0] || ".bin"] } }]
    });
    const writable = await handle.createWritable();
    return {
      writable,
      abort: () => writable.abort(),
      async verify(expectedDigest) {
        const saved = await handle.getFile();
        if (verification === "bytes" && saved.size > 512 * 1024 * 1024)
          throw new Error("Document exceeds its readback limit.");
        const checked =
          verification === "bytes"
            ? {
                digest: Array.from(
                  new Uint8Array(await crypto.subtle.digest("SHA-256", await saved.arrayBuffer())),
                  (byte) => byte.toString(16).padStart(2, "0")
                ).join("")
              }
            : await readArchive(saved, { verifyOnly: true });
        if (checked.digest !== expectedDigest) throw new Error("Export readback differs from the written archive.");
        return { written: true, verified: true, digest: checked.digest };
      }
    };
  }
  return Object.freeze({ choose });
}
