const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const test = require("node:test");
const { createProtectedCredentials } = require("../../desktop/protected-credentials.cjs");
const { createProviderOperations } = require("../../desktop/provider-operations.cjs");

const tick = () => new Promise(setImmediate);
function deferred() {
  let resolve;
  const promise = new Promise((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}
function owner() {
  const sender = new EventEmitter();
  sender.isDestroyed = () => false;
  return sender;
}

test("desktop operations register before credential lookup, enforce sender ownership and reject late results", async () => {
  const lookup = deferred();
  let signal;
  const operations = createProviderOperations({
    perform: (_request, options) => {
      signal = options.signal;
      return lookup.promise;
    }
  });
  const firstOwner = owner();
  const otherOwner = owner();
  const pending = operations.perform(firstOwner, { requestId: "request-one" });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  assert.equal(operations.cancel(otherOwner, "request-one"), false);
  assert.equal(operations.cancel(firstOwner, "request-one"), true);
  await rejected;
  await tick();
  assert.ok(!signal || signal.aborted);
  lookup.resolve({ late: true });
  await tick();
  assert.equal(firstOwner.listenerCount("destroyed"), 0);
  assert.equal(operations.cancel(firstOwner, "request-one"), false);
});

test("desktop sender destruction cancels only its requests; completion and old cleanup cannot cancel a replacement", async () => {
  const gates = [];
  const signals = [];
  const operations = createProviderOperations({
    perform: (_request, { signal }) => {
      const gate = deferred();
      gates.push(gate);
      signals.push(signal);
      return gate.promise;
    }
  });
  const a = owner();
  const b = owner();
  const one = operations.perform(a, { requestId: "same-id" });
  const two = operations.perform(b, { requestId: "same-id" });
  const rejected = assert.rejects(one, { name: "AbortError" });
  await tick();
  a.emit("render-process-gone");
  await rejected;
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  const replacement = operations.perform(a, { requestId: "same-id" });
  await tick();
  gates[0].resolve({ obsolete: true });
  await tick();
  assert.equal(signals[2].aborted, false);
  gates[1].resolve({ ok: true });
  gates[2].resolve({ ok: true });
  assert.deepEqual(await two, { ok: true });
  assert.deepEqual(await replacement, { ok: true });
  assert.equal(a.listenerCount("destroyed"), 0);
  assert.equal(b.listenerCount("destroyed"), 0);
  assert.equal(a.listenerCount("render-process-gone"), 0);
  assert.equal(b.listenerCount("render-process-gone"), 0);
  assert.equal(operations.cancel(a, "same-id"), false);
});

test("desktop operation failures release the request ID and duplicate outstanding IDs are rejected", async () => {
  const gate = deferred();
  const sender = owner();
  const operations = createProviderOperations({ perform: () => gate.promise });
  const pending = operations.perform(sender, { requestId: "duplicate" });
  await assert.rejects(operations.perform(sender, { requestId: "duplicate" }), /already/);
  gate.resolve({ ok: true });
  await pending;
  await operations.perform(sender, { requestId: "duplicate" });
  const failing = createProviderOperations({ perform: () => Promise.reject(new Error("synthetic failure")) });
  await assert.rejects(failing.perform(sender, { requestId: "failed" }), /synthetic failure/);
  assert.equal(sender.listenerCount("destroyed"), 0);
});

function credentialService(fetchImpl, readOverride) {
  const scope = "synthetic-provider";
  const reference = `loopcat-credential:${createHash("sha256").update(scope).digest("hex")}`;
  const data = JSON.stringify({
    [reference]: Buffer.from(
      JSON.stringify({ secret: "synthetic-secret", origin: "https://api.example", basePath: "/v1" })
    ).toString("base64")
  });
  const service = createProtectedCredentials({
    directory: "unused",
    readFile: readOverride || (() => Promise.resolve(data)),
    safeStorage: { isEncryptionAvailable: () => true, decryptString: (value) => value.toString() },
    fetchImpl,
    isAllowedUrl: () => true
  });
  return {
    service,
    reference,
    data,
    scope,
    request: { reference, url: "https://api.example/v1/chat", headers: { Authorization: `Bearer ${reference}` } }
  };
}

test("protected credential lookup is cancellable before network dispatch", async () => {
  const gate = deferred();
  let fetches = 0;
  const fixture = credentialService(
    () => {
      fetches++;
      return Promise.resolve(new Response("{}"));
    },
    () => gate.promise
  );
  const controller = new AbortController();
  const pending = fixture.service.perform(fixture.request, { signal: controller.signal });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  controller.abort();
  await rejected;
  gate.resolve(fixture.data);
  await tick();
  assert.equal(fetches, 0);
});

test("protected transport aborts headers and response body and enforces the full-body timeout", async () => {
  for (const stage of ["headers", "body", "timeout"]) {
    const gate = deferred();
    let signal;
    let bodyCanceled = 0;
    const fixture = credentialService((_url, options) => {
      signal = options.signal;
      if (stage === "headers") return gate.promise;
      return Promise.resolve({
        status: 200,
        ok: true,
        body: {
          getReader: () => ({
            read: () => gate.promise,
            cancel: () => {
              bodyCanceled++;
              return Promise.resolve();
            },
            releaseLock() {}
          })
        }
      });
    });
    const controller = new AbortController();
    const pending = fixture.service.perform(
      { ...fixture.request, timeoutMs: stage === "timeout" ? 20 : 1000 },
      { signal: controller.signal }
    );
    const rejected = assert.rejects(pending, { name: stage === "timeout" ? "TimeoutError" : "AbortError" });
    await tick();
    if (stage !== "timeout") controller.abort();
    await rejected;
    assert.equal(signal.aborted, true);
    if (stage !== "headers") assert.ok(bodyCanceled > 0);
    gate.resolve(stage === "headers" ? new Response("{}") : { done: true });
  }
});

test("protected references are verified without returning secrets, including removed and wrong-scope references", async () => {
  const fixture = credentialService(() => Promise.reject(new Error("Unexpected fetch")));
  const result = await fixture.service.save({
    scope: fixture.scope,
    baseUrl: "https://api.example/v1",
    reference: fixture.reference
  });
  assert.deepEqual(result, { stored: true, verified: true, reference: fixture.reference });
  await assert.rejects(
    fixture.service.save({ scope: "other", baseUrl: "https://api.example/v1", reference: fixture.reference }),
    /credential/i
  );
  const missing = credentialService(null, () => Promise.resolve("{}"));
  await assert.rejects(
    missing.service.save({ scope: missing.scope, baseUrl: "https://api.example/v1", reference: missing.reference }),
    /removed/i
  );
});

test("protected response size and thrown provider errors cannot expose a secret", async () => {
  const large = credentialService(() => Promise.resolve(new Response(new Uint8Array(16 * 1024 * 1024 + 1))));
  await assert.rejects(large.service.perform(large.request), /size limit/);
  const thrown = credentialService(() => Promise.reject(new Error("bad synthetic-secret")));
  await assert.rejects(
    thrown.service.perform(thrown.request),
    (error) => !error.message.includes("synthetic-secret") && error.message.includes("[redacted]")
  );
});

test("an oversized protected response rejects without waiting for a stalled body cancellation", async () => {
  const canceled = deferred();
  let settled = false;
  const large = credentialService(() =>
    Promise.resolve({
      status: 200,
      ok: true,
      body: {
        getReader: () => ({
          read: () => Promise.resolve({ value: new Uint8Array(16 * 1024 * 1024 + 1), done: false }),
          cancel: () => canceled.promise,
          releaseLock() {}
        })
      }
    })
  );
  const result = assert.rejects(large.service.perform(large.request), /size limit/).then(() => {
    settled = true;
  });
  try {
    await tick();
    assert.equal(settled, true);
  } finally {
    canceled.resolve();
    await result;
  }
});
