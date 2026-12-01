function cancellationError() {
  const error = new Error("Local AI request canceled.");
  error.name = "AbortError";
  return error;
}

/** Sender-owned request lifetimes; registration precedes all credential I/O. */
function createProviderOperations({ perform }) {
  const owners = new Map();

  function dispose(owner) {
    const state = owners.get(owner);
    if (!state) return;
    for (const entry of state.requests.values()) entry.controller.abort(cancellationError());
  }

  async function run(owner, request = {}) {
    const id = request.requestId;
    if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(id)) throw new Error("Invalid provider request ID.");
    if (owner?.isDestroyed?.()) throw cancellationError();
    let state = owners.get(owner);
    if (!state) {
      state = { requests: new Map(), destroyed: () => dispose(owner) };
      owners.set(owner, state);
      owner.once("destroyed", state.destroyed);
      owner.once("render-process-gone", state.destroyed);
    }
    if (state.requests.has(id)) throw new Error("Provider request ID is already running.");
    const entry = { controller: new AbortController() };
    state.requests.set(id, entry);
    const signal = entry.controller.signal;
    let onAbort;
    const aborted = new Promise((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const work = Promise.resolve().then(() => {
        signal.throwIfAborted();
        return perform(request, { signal });
      });
      const result = await Promise.race([work, aborted]);
      signal.throwIfAborted();
      return result;
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (state.requests.get(id) === entry) state.requests.delete(id);
      if (!state.requests.size && owners.get(owner) === state) {
        owners.delete(owner);
        owner.removeListener("destroyed", state.destroyed);
        owner.removeListener("render-process-gone", state.destroyed);
      }
    }
  }

  function cancel(owner, id) {
    const entry = owners.get(owner)?.requests.get(id);
    if (!entry || entry.controller.signal.aborted) return false;
    entry.controller.abort(cancellationError());
    return true;
  }

  return Object.freeze({ perform: run, cancel, dispose });
}

module.exports = { createProviderOperations };
