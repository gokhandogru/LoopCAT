const assert = require("node:assert/strict");
const test = require("node:test");
const { isAllowedDeepLUrl } = require("../../desktop/deepl-network-policy.cjs");
const { createProtectedCredentials } = require("../../desktop/protected-credentials.cjs");

test("DeepL desktop network policy pins Free/Pro hosts and translation/usage paths", () => {
  for (const host of ["api.deepl.com", "api-free.deepl.com"]) {
    for (const endpoint of ["translate", "usage"]) {
      assert.equal(isAllowedDeepLUrl(`https://${host}/v2/${endpoint}`), true);
    }
  }
  for (const url of [
    "http://api.deepl.com/v2/translate",
    "https://api.deepl.com.evil.example/v2/translate",
    "https://api.deepl.com:444/v2/translate",
    "https://user:pass@api.deepl.com/v2/translate",
    "https://api.deepl.com/v2/translate?auth_key=secret",
    "https://api.deepl.com/v2/translate#fragment",
    "https://api.deepl.com/v2/document",
    "https://api.deepl.com/v2/usage/",
    "invalid"
  ])
    assert.equal(isAllowedDeepLUrl(url), false, url);
});

test("DeepL session transport needs no persistent storage and cannot forward arbitrary auth headers", async () => {
  const calls = [];
  const service = createProtectedCredentials({
    directory: "unused",
    isAllowedUrl: isAllowedDeepLUrl,
    readFile: () => {
      throw new Error("Must not read persisted credentials");
    },
    fetchImpl: (url, options) => {
      calls.push({ url, options });
      return Promise.resolve(new Response(JSON.stringify({ message: "synthetic-deepl-key:fx" }), { status: 456 }));
    }
  });
  const result = await service.perform({
    url: "https://api-free.deepl.com/v2/translate",
    sessionSecret: "synthetic-deepl-key:fx",
    method: "POST",
    body: '{"text":["Save"],"target_lang":"TR"}',
    headers: { Authorization: "Bearer unrelated", "x-api-key": "not-forwarded" }
  });
  assert.equal(calls[0].options.headers.Authorization, "DeepL-Auth-Key synthetic-deepl-key:fx");
  assert.equal(calls[0].options.headers["x-api-key"], undefined);
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(result.status, 456);
  assert.equal(result.text.includes("synthetic-deepl-key"), false);
});

test("DeepL transient transport rejects unapproved destinations, malformed keys and mixed credentials", async () => {
  let fetches = 0;
  const service = createProtectedCredentials({
    directory: "unused",
    isAllowedUrl: () => true,
    fetchImpl: () => {
      fetches++;
      return Promise.resolve(new Response("{}"));
    }
  });
  const request = { url: "https://api.deepl.com/v2/usage", method: "GET", sessionSecret: "synthetic" };
  for (const extra of [
    { url: "https://attacker.example/v2/usage" },
    { url: "https://api.deepl.com/v2/document" },
    { sessionSecret: "" },
    { sessionSecret: "line\r\nbreak" },
    { sessionSecret: 123 },
    { sessionSecret: "a".repeat(16385) },
    { reference: `loopcat-credential:${"a".repeat(64)}` }
  ])
    await assert.rejects(service.perform({ ...request, ...extra }), /Invalid DeepL session request/);
  assert.equal(fetches, 0);
});

test("DeepL transient transport preserves cancellation and sanitizes network failures", async () => {
  const controller = new AbortController();
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const service = createProtectedCredentials({
    directory: "unused",
    isAllowedUrl: isAllowedDeepLUrl,
    fetchImpl: (_url, { signal }) => {
      started(signal);
      return new Promise(() => {});
    }
  });
  const request = { url: "https://api.deepl.com/v2/usage", method: "GET", sessionSecret: "synthetic" };
  const pending = service.perform(request, { signal: controller.signal });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  const signal = await ready;
  controller.abort();
  await rejected;
  assert.equal(signal.aborted, true);
  const failing = createProtectedCredentials({
    directory: "unused",
    isAllowedUrl: isAllowedDeepLUrl,
    fetchImpl: () => {
      return Promise.reject(new Error("Rejected synthetic"));
    }
  });
  await assert.rejects(failing.perform(request), { message: "Rejected [redacted]" });
});
