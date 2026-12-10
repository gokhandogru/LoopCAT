const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const os = require("node:os");
const test = require("node:test");

const reference = `loopcat-credential:${"a".repeat(64)}`;
const tick = () => new Promise(setImmediate);
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function runtime({ fetchImpl = () => Promise.reject(new Error("Unexpected fetch")), bridge, timers = {} } = {}) {
  const browserWindow = { CatHan: {}, LoopCATDesktop: bridge };
  const context = vm.createContext({
    window: browserWindow,
    URL,
    Response,
    TextDecoder,
    AbortController,
    crypto: { randomUUID },
    performance,
    console,
    fetch: fetchImpl,
    setTimeout,
    clearTimeout,
    ...timers
  });
  for (const file of ["protected-tags.js", "ai.js", "ai-command-domain.js"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8"), context);
  return browserWindow.CatHan.ai;
}
const request = (extra = {}) => ({
  apiKey: reference,
  segment: { id: "s1", source: "Save" },
  project: {
    sourceLang: "en",
    targetLang: "tr",
    aiSettings: { enabled: true, sendSourceToAi: true, provider: "OpenAI" }
  },
  ...extra
});

test("DeepL defaults and presets retain API Free/Pro endpoints and hosted consent policy", () => {
  const ai = runtime();
  const settings = ai.defaultLocalAiSettings({ providerId: "deepl" });
  assert.equal(settings.baseUrl, "https://api.deepl.com");
  assert.equal(settings.model, "latency_optimized");
  assert.equal(
    ai.defaultLocalAiSettings({ providerId: "deepl", baseUrl: "https://api-free.deepl.com/v2/translate" }).baseUrl,
    "https://api-free.deepl.com"
  );
  assert.equal(ai.localAiProviderNeedsApiKey("deepl"), true);
  assert.equal(ai.localAiProviderSharesExternally("deepl"), true);
  assert.equal(
    ai.localAiProviderPresetForSettings({ ...settings, baseUrl: "https://api-free.deepl.com/v2" }).id,
    "deepl-free"
  );
  assert.equal(
    ai.deeplApiUrl("https://api-free.deepl.com/v2/translate", "/v2/usage"),
    "https://api-free.deepl.com/v2/usage"
  );
});

test("DeepL uses the native transport for both session keys and protected references", async () => {
  const calls = [];
  const ai = runtime({
    bridge: {
      performProviderOperation: (value) => {
        calls.push(value);
        return Promise.resolve({ status: 200, text: JSON.stringify({ translations: [{ text: "Kaydet" }] }) });
      }
    }
  });
  const { installDeepLProviderAdapter } = await import(
    pathToFileURL(path.resolve(__dirname, "../../src/ai/providers/deepl-provider-adapter.js")).href
  );
  const provider = installDeepLProviderAdapter(ai);
  for (const apiKey of ["synthetic-key:fx", reference]) {
    const result = await provider.translateSegment(
      { apiKey, baseUrl: "https://api-free.deepl.com" },
      { text: "Save", sourceCode: "en", targetCode: "tr" }
    );
    assert.equal(result.translatedText, "Kaydet");
  }
  assert.equal(calls[0].sessionSecret, "synthetic-key:fx");
  assert.equal(calls[0].reference, undefined);
  assert.equal(calls[1].reference, reference);
  assert.equal(calls[1].sessionSecret, undefined);
  assert.equal(calls[1].headers.Authorization, `DeepL-Auth-Key ${reference}`);
  assert.equal(JSON.parse(calls[0].body).target_lang, "TR");
});

test("DeepL web requests fail with a desktop requirement before browser network access", async () => {
  const ai = runtime();
  const { installDeepLProviderAdapter } = await import(
    pathToFileURL(path.resolve(__dirname, "../../src/ai/providers/deepl-provider-adapter.js")).href
  );
  const provider = installDeepLProviderAdapter(ai);
  await assert.rejects(provider.testConnection({ apiKey: "synthetic-key" }), /requires LoopCAT Desktop/);
});

test("direct suggestions use the protected bridge for remembered references and ordinary fetch for session secrets", async () => {
  const calls = [];
  const ai = runtime({
    bridge: {
      performProviderOperation: (value) => {
        calls.push(value);
        return Promise.resolve({ ok: true, status: 200, text: JSON.stringify({ output_text: "Kaydet" }) });
      }
    }
  });
  assert.equal((await ai.openAiSuggestion(request())).suggestedTarget, "Kaydet");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reference, reference);
  assert.match(calls[0].requestId, /^[A-Za-z0-9-]+$/);
  const browser = runtime({
    fetchImpl: (_url, options) => {
      assert.equal(options.headers.Authorization, "Bearer synthetic-session-key");
      return Promise.resolve(new Response(JSON.stringify({ output_text: "Kaydet" })));
    }
  });
  assert.equal(
    (await browser.openAiSuggestion(request({ apiKey: "synthetic-session-key" }))).suggestedTarget,
    "Kaydet"
  );
  await assert.rejects(browser.openAiSuggestion(request()), /Protected credential/);
});

test("AI transport rejects pre-dispatch cancellation without calling either transport", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const ai = runtime({
    fetchImpl: () => {
      calls++;
      return Promise.resolve(new Response("{}"));
    },
    bridge: {
      performProviderOperation: () => {
        calls++;
        return Promise.resolve({ status: 200, text: "{}" });
      }
    }
  });
  for (const headers of [{}, { Authorization: `Bearer ${reference}` }]) {
    await assert.rejects(
      ai.providerAdapterRuntime.fetchJsonWithTimeout(
        "https://api.openai.com/v1/responses",
        { headers },
        { signal: controller.signal }
      ),
      { name: "AbortError" }
    );
  }
  assert.equal(calls, 0);
});

test("AI cancellation remains active during headers and body and discards late results", async () => {
  for (const stage of ["headers", "body"]) {
    const gate = deferred();
    const controller = new AbortController();
    let signal;
    const ai = runtime({
      fetchImpl: (_url, options) => {
        signal = options.signal;
        return stage === "headers" ? gate.promise : Promise.resolve({ ok: true, json: () => gate.promise });
      }
    });
    const pending = ai.providerAdapterRuntime.fetchJsonWithTimeout(
      "https://api.example",
      {},
      { signal: controller.signal }
    );
    const rejected = assert.rejects(pending, { name: "AbortError" });
    await tick();
    controller.abort();
    await rejected;
    assert.equal(signal.aborted, true);
    gate.resolve(stage === "headers" ? new Response("{}") : { late: true });
    await tick();
  }
});

test("AI body timeout is distinct from cancellation and clears its timer", async () => {
  const body = deferred();
  let fire;
  let cleared = 0;
  const ai = runtime({
    fetchImpl: () => Promise.resolve({ ok: true, json: () => body.promise }),
    timers: {
      setTimeout: (callback) => {
        fire = callback;
        return 123;
      },
      clearTimeout: () => {
        cleared++;
      }
    }
  });
  const pending = ai.providerAdapterRuntime.fetchJsonWithTimeout("https://api.example");
  const rejected = assert.rejects(pending, { name: "TimeoutError" });
  await tick();
  assert.equal(cleared, 0);
  fire();
  await rejected;
  assert.equal(cleared, 1);
  body.resolve({});
});

test("AI transport distinguishes malformed success from provider HTTP errors", async () => {
  const ai = runtime({ fetchImpl: () => Promise.resolve(new Response("not json")) });
  await assert.rejects(ai.providerAdapterRuntime.fetchJsonWithTimeout("https://api.example"), /malformed/i);
  const failure = runtime({ fetchImpl: () => Promise.resolve(new Response("upstream failure", { status: 502 })) });
  const result = await failure.providerAdapterRuntime.fetchJsonWithTimeout("https://api.example");
  assert.equal(result.response.status, 502);
  assert.equal(result.data, null);
});

test("protected renderer requests forward cancellation once and ignore results after abort", async () => {
  const gate = deferred();
  const canceled = [];
  const controller = new AbortController();
  let sent;
  const ai = runtime({
    bridge: {
      performProviderOperation: (value) => {
        sent = value;
        return gate.promise;
      },
      cancelProviderOperation: (value) => {
        canceled.push(value);
        return Promise.resolve({ canceled: true });
      }
    }
  });
  const pending = ai.openAiSuggestion(request({ signal: controller.signal }));
  const rejected = assert.rejects(pending, { name: "AbortError" });
  await tick();
  controller.abort();
  await rejected;
  assert.equal(canceled.length, 1);
  assert.equal(canceled[0].requestId, sent.requestId);
  gate.resolve({ status: 200, text: JSON.stringify({ output_text: "Late output" }) });
  await tick();
  assert.equal(canceled.length, 1);
});

test("remembered OpenAI credential survives isolated storage-service restart and is resolved only in the desktop transport", async (t) => {
  const { createProtectedCredentials } = require("../../desktop/protected-credentials.cjs");
  const { createAiCredentialStorageService } = await import(
    pathToFileURL(path.resolve(__dirname, "../../src/features/ai/ai-credential-storage-service.js")).href
  );
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "loopcat-ai-restart-"));
  t.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const secret = "synthetic-restart-key";
  let fetches = 0;
  const nativeOptions = {
    directory,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 0x5a),
      decryptString: (value) =>
        Buffer.from(value)
          .map((byte) => byte ^ 0x5a)
          .toString()
    },
    isAllowedUrl: (url) => url === "https://api.openai.com/v1/responses",
    fetchImpl: (_url, options) => {
      fetches++;
      assert.equal(options.headers.Authorization, `Bearer ${secret}`);
      assert.equal(options.redirect, "error");
      return Promise.resolve(new Response(JSON.stringify({ output_text: "Kaydet" })));
    }
  };
  let native = createProtectedCredentials(nativeOptions);
  const makeStorage = () => {
    const values = new Map();
    return {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key)
    };
  };
  const local = makeStorage();
  function rendererCredentials() {
    const session = makeStorage();
    return createAiCredentialStorageService({
      secure: { saveCredential: (value) => native.save(value) },
      storage: { get: (kind) => (kind === "local" ? local : session) },
      settings: {
        readLocal: () => ({ providerId: "openai", baseUrl: "https://api.openai.com/v1" }),
        normalizeLocal: (value) => value,
        normalizeProviderBaseUrl: (_id, value) => value
      },
      defaults: { ollamaBaseUrl: "http://127.0.0.1:11434", openAiBaseUrl: "https://api.openai.com/v1" }
    });
  }
  let keys = rendererCredentials();
  await keys.saveOpenAiKey(secret, true);
  const savedReference = keys.storedOpenAiKey();
  assert.match(savedReference, /^loopcat-credential:/);
  assert.equal(
    (await fs.promises.readFile(path.join(directory, "protected-ai-credentials.json"), "utf8")).includes(secret),
    false
  );
  native = createProtectedCredentials(nativeOptions);
  keys = rendererCredentials();
  await keys.saveOpenAiKey(keys.storedOpenAiKey(), true);
  const ai = runtime({
    bridge: {
      performProviderOperation: (value) => {
        assert.equal(value.reference, savedReference);
        assert.equal(JSON.stringify(value).includes(secret), false);
        return native.perform(value);
      }
    }
  });
  assert.equal((await ai.openAiSuggestion(request({ apiKey: keys.storedOpenAiKey() }))).suggestedTarget, "Kaydet");
  keys = rendererCredentials();
  assert.equal(keys.storedOpenAiKey(), savedReference);
  assert.equal(fetches, 1);
});
