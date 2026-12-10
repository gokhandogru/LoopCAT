const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

require("../../protected-tags.js");
const adapter = () =>
  import(pathToFileURL(path.resolve(__dirname, "../../src/ai/providers/deepl-provider-adapter.js")).href);
const ok = (data) => ({ response: { ok: true, status: 200 }, data });
const failed = (status, data = {}) => ({ response: { ok: false, status }, data });
const usage = { character_count: 100, character_limit: 500000 };
const translated = (text, extra = {}) => ok({ translations: [{ text, detected_source_language: "EN", ...extra }] });

function createRuntime(results = []) {
  const calls = [];
  return {
    calls,
    DEEPL_DEFAULT_BASE_URL: "https://api.deepl.com",
    DEEPL_DEFAULT_MODEL: "latency_optimized",
    defaultLocalAiSettings(config) {
      return { sourceCode: "en", targetCode: "tr", ...config, model: config.model || "latency_optimized" };
    },
    normalizeDeepLBaseUrl(value) {
      return String(value || "https://api.deepl.com")
        .replace(/\/+$/, "")
        .replace(/\/v2(?:\/translate|\/usage)?$/, "");
    },
    deeplApiUrl(baseUrl, endpoint) {
      return `${this.normalizeDeepLBaseUrl(baseUrl)}${endpoint}`;
    },
    deeplAuthHeaders(config, extra = {}) {
      return { ...extra, Authorization: `DeepL-Auth-Key ${String(config.apiKey).trim()}` };
    },
    fetchJsonWithTimeout(url, options, config) {
      calls.push({ url, options, config });
      const next = results.shift();
      if (next instanceof Error) throw next;
      if (typeof next === "function") return next(calls.at(-1));
      return next || ok(usage);
    },
    detectProtectedTags: globalThis.CatHan.protectedTags.detectProtectedTags,
    localAiStartedAt: () => 100,
    requestDurationMs: () => 20,
    redactSensitiveText: (value) => String(value).replaceAll("other-secret", "[redacted]")
  };
}

test("DeepL authenticates Free/Pro usage checks without billing translations and exposes model modes, not prompts", async () => {
  const { createDeepLProviderAdapter, installDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime();
  const provider = createDeepLProviderAdapter(runtime);
  assert.equal(provider.completePrompt, undefined);
  assert.equal(provider.defaultModel, "latency_optimized");
  const connected = await provider.testConnection({ apiKey: "free-key:fx", baseUrl: "https://api-free.deepl.com/v2" });
  assert.equal(connected.characterCount, 100);
  assert.equal(connected.characterLimit, 500000);
  assert.equal(runtime.calls[0].url, "https://api-free.deepl.com/v2/usage");
  assert.equal(runtime.calls[0].options.method, "GET");
  assert.equal(runtime.calls[0].options.headers.Authorization, "DeepL-Auth-Key free-key:fx");
  assert.equal(runtime.calls[0].options.body, undefined);
  const models = await provider.listModels({ apiKey: "pro-key" });
  assert.deepEqual(
    models.models.map((model) => model.name),
    ["latency_optimized", "quality_optimized", "prefer_quality_optimized"]
  );
  assert.equal(runtime.calls[1].url, "https://api.deepl.com/v2/usage");
  const installed = [];
  const ai = { providerAdapterRuntime: runtime, aiProviderRegistry: { register: (item) => installed.push(item) } };
  assert.equal(installDeepLProviderAdapter(ai), installed[0]);
  assert.equal(ai.DeepLProvider, installed[0]);
});

test("DeepL rejects missing credentials and mismatched account endpoints before network access", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime();
  const provider = createDeepLProviderAdapter(runtime);
  await assert.rejects(provider.testConnection(), /Add a DeepL API key/);
  await assert.rejects(provider.testConnection({ apiKey: "free-key:fx" }), /Select the DeepL API Free preset/);
  await assert.rejects(
    provider.testConnection({ apiKey: "pro-key", baseUrl: "https://api-free.deepl.com" }),
    /Select the DeepL API Pro preset/
  );
  assert.equal(runtime.calls.length, 0);
});

test("DeepL permits origin-bound protected credential references on the Free endpoint", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime();
  const apiKey = `loopcat-credential:${"a".repeat(64)}`;
  await createDeepLProviderAdapter(runtime).testConnection({ apiKey, baseUrl: "https://api-free.deepl.com" });
  assert.equal(runtime.calls[0].url, "https://api-free.deepl.com/v2/usage");
  assert.equal(runtime.calls[0].options.headers.Authorization, `DeepL-Auth-Key ${apiKey}`);
});

test("DeepL rejects unsupported hosts and unsafe endpoint components before sending credentials", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime();
  const provider = createDeepLProviderAdapter(runtime);
  for (const baseUrl of [
    "https://example.test",
    "http://api.deepl.com",
    "https://user:pass@api.deepl.com",
    "https://api.deepl.com:8443",
    "https://api.deepl.com:443",
    "https://api.deepl.com/v1",
    "https://api.deepl.com?key=secret",
    "https://api.deepl.com#secret",
    "invalid"
  ]) {
    await assert.rejects(
      provider.testConnection({ apiKey: "pro-key", baseUrl }),
      /Select a DeepL API Free or API Pro endpoint/
    );
  }
  assert.equal(runtime.calls.length, 0);
});

test("DeepL sends native translation JSON with source context, preserves response text and character provenance", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime([
    translated(' "Merhaba" ', { model_type_used: "quality_optimized", billed_characters: 5 })
  ]);
  const signal = new AbortController().signal;
  const result = await createDeepLProviderAdapter(runtime).translateSegment(
    { apiKey: "pro-key", model: "quality_optimized" },
    {
      text: "Hello",
      sourceCode: "en-GB",
      targetCode: "tr-TR",
      signal,
      prompt: "DO NOT SEND",
      glossaryTerms: [{ source: "Hello", target: "Do not send" }],
      surroundingSegments: [{ source: "A greeting", target: "DO NOT SEND" }]
    }
  );
  const call = runtime.calls[0];
  assert.equal(call.url, "https://api.deepl.com/v2/translate");
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers.Authorization, "DeepL-Auth-Key pro-key");
  assert.equal(call.options.headers["Content-Type"], "application/json");
  assert.equal(call.config.signal, signal);
  assert.deepEqual(JSON.parse(call.options.body), {
    text: ["Hello"],
    target_lang: "TR",
    source_lang: "EN",
    model_type: "quality_optimized",
    preserve_formatting: true,
    show_billed_characters: true,
    context: "A greeting"
  });
  assert.equal(result.translatedText, ' "Merhaba" ');
  assert.equal(result.providerId, "deepl");
  assert.equal(result.prompt, "Hello");
  assert.deepEqual(result.metadata, {
    sourceCode: "EN",
    targetCode: "TR",
    detectedSourceLanguage: "EN",
    modelTypeUsed: "quality_optimized",
    billedCharacters: 5
  });
});

test("DeepL preserves supported target dialects, maps project locales, and permits automatic source detection", async () => {
  const { createDeepLProviderAdapter, deeplLanguageCode } = await adapter();
  for (const [source, expected] of [
    ["en", "EN-US"],
    ["en-GB", "EN-GB"],
    ["pt", "PT-PT"],
    ["pt_BR", "PT-BR"],
    ["de-CH", "DE-CH"],
    ["de-DE", "DE-DE"],
    ["es-419", "ES-419"],
    ["es-ES", "ES-ES"],
    ["fr-CA", "FR-CA"],
    ["fr-FR", "FR-FR"],
    ["zh-TW", "ZH-HANT"],
    ["zh-Hant-HK", "ZH-HANT"],
    ["zh-CN", "ZH-HANS"],
    ["zh", "ZH-HANS"],
    ["ca-ES", "CA"]
  ]) {
    assert.equal(deeplLanguageCode(source, true), expected);
  }
  assert.equal(deeplLanguageCode("fr-CA"), "FR");
  assert.equal(deeplLanguageCode("fr-BE", true), "FR-BE");
  assert.equal(deeplLanguageCode("en-AU", true), "EN-GB");
  assert.equal(deeplLanguageCode("de-AT", true), "DE-AT");
  assert.throws(() => deeplLanguageCode("Turkish", true), /valid target language code/);
  assert.throws(() => deeplLanguageCode("und", true), /valid target language code/);
  for (const sourceCode of ["auto", "und", ""]) {
    const runtime = createRuntime([translated("Merhaba")]);
    await createDeepLProviderAdapter(runtime).translateSegment(
      { apiKey: "pro-key", includeNearbyContext: false },
      { text: "Hello", sourceCode, surroundingSegments: [{ source: "not shared" }] }
    );
    const payload = JSON.parse(runtime.calls[0].options.body);
    assert.equal(payload.source_lang, undefined);
    assert.equal(payload.context, undefined);
  }
});

test("DeepL XML handling protects CAT tags, balanced placeholders, entities, repeats and explicit tokens", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const text = '<0>Hello</0> <b title="x & y">{name}</b> {name} &amp; {{person}} %s $PRICE \\n LOCK';
  const runtime = createRuntime([
    (call) => {
      const payload = JSON.parse(call.options.body);
      assert.equal(payload.tag_handling, "xml");
      assert.equal(payload.tag_handling_version, "v2");
      assert.deepEqual(payload.ignore_tags, ["lcph"]);
      assert.match(payload.text[0], /&lt;b title="x &amp; y"&gt;/);
      assert.doesNotMatch(payload.text[0], /<0>|<b /);
      return translated(payload.text[0].replace("Hello", "Merhaba"));
    }
  ]);
  const result = await createDeepLProviderAdapter(runtime).translateSegment(
    { apiKey: "pro-key" },
    { text, protectedTokens: ["LOCK"] }
  );
  assert.equal(result.translatedText, text.replace("Hello", "Merhaba"));
});

test("DeepL refuses damaged, missing, duplicated, unknown or altered protected placeholders", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const badResponses = [
    "Merhaba {name}",
    "<lcroot>Merhaba</lcroot>",
    '<lcroot><lcph id="0">{name}</lcph><lcph id="0">{name}</lcph></lcroot>',
    '<lcroot><lcph id="1">{name}</lcph></lcroot>',
    '<lcroot><lcph id="0">{ad}</lcph></lcroot>',
    '<lcroot><other/><lcph id="0">{name}</lcph></lcroot>',
    '<lcroot>&unknown;<lcph id="0">{name}</lcph></lcroot>'
  ];
  for (const response of badResponses) {
    const provider = createDeepLProviderAdapter(createRuntime([translated(response)]));
    await assert.rejects(
      provider.translateSegment({ apiKey: "pro-key" }, { text: "Hello {name}" }),
      /did not preserve/
    );
  }
});

test("DeepL accepts placeholder reordering and decodes XML entities without altering original token contents", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime([
    translated('<lcroot><lcph id="1">{last}</lcph> &amp; &#x1F600; <lcph id="0">{first}</lcph></lcroot>')
  ]);
  const result = await createDeepLProviderAdapter(runtime).translateSegment(
    { apiKey: "pro-key" },
    { text: "{first} and {last}" }
  );
  assert.equal(result.translatedText, "{last} & 😀 {first}");
});

test("DeepL rejects reordered paired markup rather than applying a broken CAT segment", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime([
    translated('<lcroot><lcph id="1">&lt;/b&gt;</lcph>Merhaba<lcph id="0">&lt;b&gt;</lcph></lcroot>')
  ]);
  await assert.rejects(
    createDeepLProviderAdapter(runtime).translateSegment({ apiKey: "pro-key" }, { text: "<b>Hello</b>" }),
    /did not preserve/
  );
});

test("DeepL guards UTF-8 request size, unsupported models, empty segments and malformed API responses", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  const runtime = createRuntime();
  const provider = createDeepLProviderAdapter(runtime);
  await assert.rejects(
    provider.translateSegment({ apiKey: "pro-key", model: "gpt-4" }, { text: "Hello" }),
    /Choose a DeepL model type/
  );
  await assert.rejects(provider.translateSegment({ apiKey: "pro-key" }, { text: " " }), /no source text/);
  await assert.rejects(
    provider.translateSegment({ apiKey: "pro-key" }, { text: "😀".repeat(33000) }),
    /exceeds 128 KiB/
  );
  assert.equal(runtime.calls.length, 0);
  for (const response of [
    ok({}),
    ok({ translations: [] }),
    ok({ translations: [{ text: 10 }] }),
    ok({ translations: [{ text: "one" }, { text: "two" }] })
  ]) {
    await assert.rejects(
      createDeepLProviderAdapter(createRuntime([response])).translateSegment({ apiKey: "pro-key" }, { text: "Hello" }),
      /malformed translation/
    );
  }
  await assert.rejects(
    createDeepLProviderAdapter(createRuntime([translated(" ")])).translateSegment(
      { apiKey: "pro-key" },
      { text: "Hello" }
    ),
    /empty translation/
  );
  await assert.rejects(
    createDeepLProviderAdapter(createRuntime([ok({})])).testConnection({ apiKey: "pro-key" }),
    /malformed usage/
  );
});

test("DeepL reports actionable auth, quota, throttling and service errors without exposing credentials", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  for (const [status, message] of [
    [401, /rejected the API key/],
    [403, /Free or API Pro/],
    [456, /quota or cost-control/],
    [429, /rate limiting/],
    [529, /rate limiting/],
    [413, /too large/],
    [500, /temporarily unavailable/],
    [503, /temporarily unavailable/],
    [504, /temporarily unavailable/],
    [400, /Invalid target \[redacted\] \[redacted\]/]
  ]) {
    const runtime = createRuntime([failed(status, { error: { message: "Invalid target pro-key other-secret" } })]);
    await assert.rejects(createDeepLProviderAdapter(runtime).testConnection({ apiKey: "pro-key" }), message);
  }
});

test("DeepL propagates cancellation and timeout identity and explains browser/network failures", async () => {
  const { createDeepLProviderAdapter } = await adapter();
  for (const error of [
    Object.assign(new Error("Canceled"), { name: "AbortError" }),
    new Error("Local AI request timed out."),
    new Error("DeepL requires LoopCAT Desktop.")
  ]) {
    await assert.rejects(
      createDeepLProviderAdapter(createRuntime([error])).testConnection({ apiKey: "pro-key" }),
      (caught) => caught === error
    );
  }
  await assert.rejects(
    createDeepLProviderAdapter(createRuntime([new Error("network secret")])).testConnection({ apiKey: "pro-key" }),
    /DeepL blocks direct browser requests/
  );
});
