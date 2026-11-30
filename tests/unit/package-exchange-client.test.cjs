const assert = require("node:assert/strict");
const test = require("node:test");

async function harness(t) {
  const workers = [],
    counts = [];
  const previous = { window: global.window, Worker: global.Worker };
  global.window = {
    dispatchEvent(event) {
      counts.push(event.detail.count);
    }
  };
  global.Worker = class {
    constructor() {
      workers.push(this);
    }
    postMessage(value) {
      this.sent = value;
      if (value.input?.uncloneable) throw new DOMException("Not cloneable", "DataCloneError");
    }
    terminate() {
      this.stopped = true;
    }
  };
  const client = await import("../../src/features/assignments/package-exchange-client.js");
  t.after(() => {
    client.cancelPackageJobs();
    global.window = previous.window;
    global.Worker = previous.Worker;
  });
  return { ...client, workers, counts };
}
test("cancellation terminates package work, ignores late replies and leaves retry available", async (t) => {
  const h = await harness(t),
    controller = new AbortController();
  const pending = h.packageJob("open", {}, { signal: controller.signal });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  controller.abort();
  await rejected;
  assert.equal(h.workers[0].stopped, true);
  h.workers[0].onmessage({ data: { type: "complete", result: "late" } });
  const retry = h.packageJob("open", {});
  h.workers[1].onmessage({ data: { type: "complete", result: "recovered" } });
  assert.equal(await retry, "recovered");
  assert.equal(h.counts.at(-1), 0);
});
test("a failed worker message releases the worker and busy state", async (t) => {
  const h = await harness(t);
  await assert.rejects(h.packageJob("open", { uncloneable: true }), { name: "DataCloneError" });
  assert.equal(h.workers[0].stopped, true);
  assert.equal(h.counts.at(-1), 0);
});
test("a full destination aborts output and cannot mark it verified", async (t) => {
  const h = await harness(t),
    events = [];
  const writer = {
    write() {
      throw new DOMException("Storage full", "QuotaExceededError");
    },
    close() {
      events.push("close");
    },
    abort() {
      events.push("abort");
      return Promise.resolve();
    },
    releaseLock() {
      events.push("release");
    }
  };
  const pending = h.writeExchangePackage(
    {},
    {
      writable: { getWriter: () => writer },
      verify() {
        events.push("verify");
      }
    }
  );
  const rejected = assert.rejects(pending, { name: "QuotaExceededError" });
  h.workers[0].onmessage({ data: { type: "complete", result: { bytes: new Uint8Array([1]), digest: "digest" } } });
  await rejected;
  assert.deepEqual(events, ["abort", "release"]);
});
