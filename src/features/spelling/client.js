import { asTrustedScriptUrl } from "../../security/safe-html.js";

// One disposable worker per active dictionary. Terminating it also releases
// the WebAssembly heap, including memory reserved by large language packs.
export function startSpellingClient(
  makeWorker = () =>
    location.protocol === "file:" && globalThis.CatHan?.createFileWorker
      ? globalThis.CatHan.createFileWorker("./spelling-worker.js")
      : new Worker(asTrustedScriptUrl("./spelling-worker.js"))
) {
  const worker = makeWorker();
  const waiting = new Map();
  let serial = 0,
    stopped = false;
  /** @param {Error} [reason] */
  function stop(reason = new DOMException("Dictionary changed", "AbortError")) {
    if (stopped) return;
    stopped = true;
    worker.terminate();
    for (const job of waiting.values()) {
      clearTimeout(job.timeout);
      job.reject(reason);
    }
    waiting.clear();
  }
  worker.onerror = () => stop(Error("Spelling worker failed to start."));
  worker.onmessageerror = () => stop(Error("Spelling response could not be read."));
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    if (!job) return;
    waiting.delete(data.id);
    clearTimeout(job.timeout);
    if (data.error) job.reject(Error(data.error));
    else job.resolve(data.result);
  };
  function request(action, payload, transfer = []) {
    if (stopped) return Promise.reject(Error("Spelling worker unavailable."));
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timeout = setTimeout(() => stop(Error("Spelling request timed out.")), 60000);
      waiting.set(id, { resolve, reject, timeout });
      try {
        worker.postMessage({ id, action, payload }, transfer);
      } catch (error) {
        clearTimeout(timeout);
        waiting.delete(id);
        reject(error);
      }
    });
  }
  return {
    load: ({ aff, dic }) => request("load", { aff, dic }, [aff.buffer, dic.buffer]),
    check: (words) => request("check", words),
    suggest: (word) => request("suggest", word),
    stop
  };
}
