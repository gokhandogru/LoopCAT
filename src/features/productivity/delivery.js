import { createVerifiedOutputService } from "../import-export/verified-output-service.js";

export function validName(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 180 &&
    !/[<>:"/\\|?*\u0000-\u001f]/u.test(name) &&
    !/^[. ]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)
  );
}
export function deliveryNames(files, suffix) {
  const used = new Set();
  return files.map((file) => {
    const name = String(file.originalFilename || file.name || "file");
    const ext = (file.extension || name.match(/\.([a-z0-9]+)$/i)?.[1] || file.type || "").toLowerCase();
    const base = (name.replace(/\.[a-z0-9]+$/i, "") + "_" + suffix)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_")
      .replace(/^[. ]+/, "")
      .slice(0, 150);
    let next = base + "." + ext;
    let n = 1;
    while (used.has(next.normalize("NFC").toLowerCase())) next = base + "_" + ++n + "." + ext;
    used.add(next.normalize("NFC").toLowerCase());
    return next;
  });
}
export async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("");
}
export async function deliveryZip(items, signal) {
  const { ZipWriter, ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import("@zip.js/zip.js");
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const item of items) {
    signal?.throwIfAborted();
    if (!validName(item.name)) throw Error("Invalid filename.");
    await writer.add(item.name, new Uint8ArrayReader(item.bytes), { level: 0, signal });
  }
  const bytes = await writer.close();
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const entries = await reader.getEntries();
    if (entries.length !== items.length) throw Error("File count mismatch.");
    for (const [i, entry] of entries.entries()) {
      if (
        !("getData" in entry) ||
        entry.filename !== items[i].name ||
        (await digest(await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, signal }))) !==
          items[i].digest
      )
        throw Error("File verification failed.");
    }
  } finally {
    await reader.close();
  }
  return bytes;
}

export function installDelivery(host, ui) {
  const { el, row, input, button, dialog, t } = ui;
  const { session, document, window, status } = host;
  function show() {
    const p = session.getProject();
    if (!p) return;
    const panel = dialog("Export translated files");
    const docs = host.documents().map((d) => ({
      ...d,
      extension: p.localizationStructures?.[d.id]?.originalFile?.extension || (d.type === "docx" ? "docx" : "")
    }));
    const checked = new Set(host.selection());
    const names = deliveryNames(docs, p.deliverySuffix || p.targetLang);
    const entries = docs.map((d, i) => {
      const box = input("Include file", !checked.size || checked.has(d.id), "checkbox");
      const filename = input("Output filename", names[i]);
      const result = el("small");
      const line = row(box, el("span", d.name), filename, result);
      panel.body.append(line);
      return { box, filename, d, result, ext: names[i].split(".").at(-1) };
    });
    const details = el("p", t("Only translated files are included. Review the filenames before saving."));
    panel.tools.append(details);
    const staged = [];
    let snapshot = "";
    const signature = () =>
      JSON.stringify([
        session.getProject()?.id,
        session.getProject()?.storageVersion,
        session.getSegments().map((s) => [s.id, s.revision, s.status, s.target, s.targetCleared])
      ]);
    const assert = () => {
      panel.signal.throwIfAborted();
      if (snapshot !== signature()) throw Error("A segment changed. Review the selection again.");
    };
    function reset() {
      staged.length = 0;
      panel.actions.replaceChildren(button("Check files", prepare, true));
    }
    reset();
    panel.body.addEventListener("input", reset);
    async function prepare() {
      const chosen = entries.filter((item) => item.box.checked);
      const used = new Set();
      if (!chosen.length) throw Error("Select files.");
      for (const { filename, ext } of chosen) {
        const name = filename.value.normalize("NFC").toLowerCase();
        if (!validName(name) || !name.endsWith("." + ext) || used.has(name)) {
          filename.focus();
          throw Error("Use unique filenames and keep the original extensions.");
        }
        used.add(name);
      }
      // Freeze the exact selection and filenames before the first asynchronous
      // save. An edit during flush must never bypass filename validation.
      staged.length = 0;
      for (const item of entries) {
        item.result.replaceChildren();
        item.box.disabled = item.filename.disabled = true;
      }
      try {
        await host.flush();
        panel.signal.throwIfAborted();
        if (p.id !== session.getProject()?.id) throw Error("Project changed.");
        snapshot = signature();
        for (const item of chosen) {
          assert();
          item.result.textContent = t("Checking…");
          try {
            const result = await host.prepare(item.d.id);
            assert();
            if (
              result.name.split(".").at(-1).toLowerCase() !== item.ext ||
              (await digest(result.bytes)) !== result.digest
            )
              throw Error("File verification failed.");
            staged.push({ name: item.filename.value, bytes: result.bytes, digest: result.digest });
            item.result.textContent = t("Ready");
            if (result.notices?.length) {
              const warnings = el("details");
              warnings.append(el("summary", t("Warnings") + " (" + result.notices.length + ")"));
              for (const notice of result.notices) warnings.append(el("p", t(notice)));
              item.result.append(warnings);
            }
          } catch (e) {
            if (e.name === "AbortError") {
              item.result.textContent = t("Canceled");
              throw e;
            }
            item.result.textContent = e.message;
            item.result.append(button("Recovery", () => host.recover(item.d)));
          }
        }
        assert();
        if (staged.length !== chosen.length) {
          staged.length = 0;
          throw Error("Delivery stopped. Resolve failed files or explicitly select a smaller set.");
        }
        const actions = [button("Save ZIP", () => save(false), true)];
        if (window.LoopCATDesktop?.saveDeliveryFolder) actions.push(button("Save to folder", () => save(true)));
        panel.actions.replaceChildren(el("strong", staged.length + " / " + docs.length), ...actions);
      } finally {
        for (const item of entries) item.box.disabled = item.filename.disabled = false;
      }
    }
    let busy = false;
    async function save(folder) {
      if (busy) return;
      assert();
      busy = true;
      const files = staged.slice();
      for (const item of entries) item.box.disabled = item.filename.disabled = true;
      try {
        let receipt;
        if (folder) {
          receipt = await window.LoopCATDesktop.saveDeliveryFolder({ files });
          if (receipt?.canceled) return;
        } else {
          const filename = "LoopCAT_" + p.targetLang + ".zip";
          const destination = await createVerifiedOutputService(window).choose(filename, "application/zip", {
            verification: "bytes"
          });
          try {
            const bytes = await deliveryZip(files, panel.signal);
            const hash = await digest(bytes);
            assert();
            if (destination) {
              const writer = destination.writable.getWriter();
              try {
                await writer.write(bytes);
                await writer.close();
              } finally {
                writer.releaseLock();
              }
              receipt = await destination.verify(hash);
            } else receipt = await host.download(filename, bytes, "application/zip");
          } catch (error) {
            await destination?.abort?.().catch(() => {});
            throw error;
          }
        }
        if (!receipt?.verified && !receipt?.requested) throw Error("File verification failed.");
        status(
          t(receipt.verified ? "File saved and verified." : "File download requested. Check the downloaded file.") +
            " · " +
            files.length,
          "saved"
        );
        panel.close();
      } finally {
        busy = false;
        for (const item of entries) item.box.disabled = item.filename.disabled = false;
      }
    }
  }
  const exportFiles = button("Export translated files", show, true);
  exportFiles.id = "exportTranslatedFiles";
  document.querySelector("#projectPackageExportBtn").before(exportFiles);
  document.querySelector("#exportDocxBtn").before(button("Export translated files", show));
}
