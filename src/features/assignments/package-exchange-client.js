const workerUrl = "./package-exchange-worker.js";
const jobs = new Set();
const publish = () => window.dispatchEvent(new CustomEvent("loopcat-package-jobs", { detail: { count: jobs.size } }));
export const cancelPackageJobs = () => {
  for (const cancel of [...jobs]) cancel();
};
/** @param {string} operation @param {any} input @param {{ signal?: AbortSignal }} options */
export function packageJob(operation, input, { signal } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let timer,
      finished = false;
    const url = window.CatHan?.appRuntime?.safeHtml?.trustedScriptUrl?.(workerUrl) || workerUrl;
    const worker = window.CatHan?.createFileWorker?.(workerUrl) || new Worker(url);
    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener("abort", cancel);
      jobs.delete(cancel);
      publish();
      if (error) reject(error);
      else resolve(result);
    }
    function cancel() {
      finish(new DOMException("Package operation canceled", "AbortError"));
    }
    const heartbeat = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(new Error("Package worker stopped responding. Retry the operation.")), 180000);
    };
    worker.onmessage = ({ data }) => {
      if (finished) return;
      heartbeat();
      if (data.type === "complete") finish(null, data.result);
      else if (data.type === "error") finish(new Error(data.message));
    };
    worker.onerror = (event) => finish(new Error(event.message || "Package worker failed."));
    signal?.addEventListener("abort", cancel, { once: true });
    jobs.add(cancel);
    publish();
    heartbeat();
    try {
      worker.postMessage({ operation, input }, input instanceof Uint8Array ? [input.buffer] : []);
    } catch (error) {
      finish(error);
    }
  });
}
export function createPackageWireService() {
  return {
    validateBackup: (input) => packageJob("validate-backup", input),
    prepare: (input) => packageJob("prepare", input),
    open: (input) => packageJob("open", input),
    return: (legacyReturn, wire, legacy) => packageJob("return", { legacyReturn, wire, legacy }),
    stage: (returned, wire, legacy) => packageJob("stage", { returned, wire, legacy }),
    export: (file, segments, project, renderOriginal = false) =>
      packageJob("export", { file, segments, project, renderOriginal })
  };
}
export async function readExchangePackage(file, fallback) {
  if (file.size > 512 * 1024 * 1024) throw new Error("Package exceeds the 512 MiB limit.");
  try {
    return await packageJob("decode", new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return fallback(file);
  }
}
export async function writeExchangePackage(pkg, destination, download, filename) {
  const result = await packageJob("encode", pkg);
  if (!destination) return download(filename, result.bytes, "application/zip");
  const writer = destination.writable.getWriter();
  try {
    for (let offset = 0; offset < result.bytes.length; offset += 1024 * 1024)
      await writer.write(result.bytes.subarray(offset, offset + 1024 * 1024));
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  } finally {
    writer.releaseLock();
  }
  return destination.verify(result.digest);
}
