import { assertAiProvider } from "./provider-contract.js";

const MODEL_TYPES = Object.freeze(["latency_optimized", "quality_optimized", "prefer_quality_optimized"]);
const TARGET_VARIANTS = new Set([
  "DE-CH",
  "DE-DE",
  "EN-GB",
  "EN-US",
  "ES-419",
  "ES-ES",
  "FR-CA",
  "FR-FR",
  "PT-BR",
  "PT-PT",
  "ZH-HANS",
  "ZH-HANT"
]);
const BASE_ONLY_TARGETS = new Set([
  "AR",
  "BG",
  "CA",
  "CS",
  "DA",
  "EL",
  "ET",
  "FI",
  "HE",
  "HU",
  "ID",
  "IT",
  "JA",
  "KO",
  "LT",
  "LV",
  "NB",
  "NL",
  "PL",
  "RO",
  "RU",
  "SK",
  "SL",
  "SV",
  "TH",
  "TR",
  "UK",
  "VI"
]);
const REQUIRED_RUNTIME_FUNCTIONS = Object.freeze([
  "defaultLocalAiSettings",
  "normalizeDeepLBaseUrl",
  "deeplApiUrl",
  "deeplAuthHeaders",
  "fetchJsonWithTimeout",
  "detectProtectedTags",
  "localAiStartedAt",
  "requestDurationMs",
  "redactSensitiveText"
]);

function assertRuntime(runtime) {
  for (const method of REQUIRED_RUNTIME_FUNCTIONS) {
    if (typeof runtime?.[method] !== "function") {
      throw new TypeError(`The DeepL adapter runtime is missing ${method}().`);
    }
  }
  return runtime;
}

export function deeplLanguageCode(value, target = false) {
  const code = String(value || "")
    .trim()
    .replaceAll("_", "-")
    .toUpperCase();
  if (!target && ["", "AUTO", "UND"].includes(code)) return "";
  if (!/^[A-Z]{2,3}(?:-[A-Z0-9]{2,8})*$/.test(code) || code === "UND") {
    throw new Error(`Choose a valid ${target ? "target" : "source"} language code for DeepL.`);
  }
  if (!target) return code.split("-")[0];
  if (TARGET_VARIANTS.has(code)) return code;
  if (/^ZH-(?:TW|HK|MO)(?:-|$)/.test(code) || code.includes("-HANT")) return "ZH-HANT";
  if (/^ZH-(?:CN|SG)(?:-|$)/.test(code) || code.includes("-HANS")) return "ZH-HANS";
  const base = code.split("-")[0];
  if (["EN-AU", "EN-NZ", "EN-IE"].includes(code)) return "EN-GB";
  if (code === "EN-CA") return "EN-US";
  if (BASE_ONLY_TARGETS.has(base)) return base;
  // Keep unknown variants intact so new DeepL dialects are not silently lost.
  return { EN: "EN-US", PT: "PT-PT", ZH: "ZH-HANS" }[code] || code;
}

function checkKeyAndEndpoint(runtime, config) {
  const apiKey = String(config.apiKey || "").trim();
  if (!apiKey)
    throw new Error(
      "Add a DeepL API key before using DeepL. A DeepL Translator subscription is not an API subscription."
    );
  const rawBaseUrl = String(config.baseUrl || runtime.DEEPL_DEFAULT_BASE_URL).trim();
  let endpoint;
  try {
    endpoint = new URL(rawBaseUrl);
  } catch {
    throw new Error(
      "Select a DeepL API Free or API Pro endpoint: https://api-free.deepl.com or https://api.deepl.com."
    );
  }
  const baseUrl = runtime.normalizeDeepLBaseUrl(rawBaseUrl);
  if (
    !/^https:\/\/(?:api|api-free)\.deepl\.com(?:\/|$)/i.test(rawBaseUrl) ||
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.port ||
    endpoint.search ||
    endpoint.hash ||
    !["https://api.deepl.com", "https://api-free.deepl.com"].includes(baseUrl)
  ) {
    throw new Error(
      "Select a DeepL API Free or API Pro endpoint: https://api-free.deepl.com or https://api.deepl.com."
    );
  }
  const host = new URL(baseUrl).hostname;
  // Saved desktop credentials are opaque references bound to a provider origin.
  // The actual key is resolved only by the desktop credential transport.
  if (/^loopcat-credential:[a-f0-9]{64}$/.test(apiKey)) return baseUrl;
  if (apiKey.endsWith(":fx") && host === "api.deepl.com") {
    throw new Error(
      "This is a DeepL API Free key. Select the DeepL API Free preset (api-free.deepl.com) and save the key there."
    );
  }
  if (!apiKey.endsWith(":fx") && host === "api-free.deepl.com") {
    throw new Error(
      "This key requires DeepL API Pro. Select the DeepL API Pro preset (api.deepl.com) and save the key there."
    );
  }
  return baseUrl;
}

function statusError(runtime, data, status, config) {
  if (status === 401 || status === 403)
    return "DeepL rejected the API key. Check its permissions and that the API Free or API Pro endpoint matches your key.";
  if (status === 456)
    return "DeepL's character quota or cost-control limit has been reached. Check your DeepL API account limits.";
  if (status === 429 || status === 529) return "DeepL is rate limiting requests. Wait briefly and try again.";
  if (status === 413)
    return "This DeepL request is too large. Reduce the segment or nearby context (128 KiB request limit).";
  if ([500, 503, 504].includes(status)) return "DeepL is temporarily unavailable. Try again shortly.";
  // Provider errors can echo input. Explicitly remove the submitted key as well as common secret patterns.
  const raw = String(data?.message || data?.error?.message || "").replaceAll(
    String(config.apiKey || "").trim(),
    "[redacted]"
  );
  return runtime.redactSensitiveText(raw).trim() || `DeepL request failed with status ${status}.`;
}

async function requestJson(runtime, endpoint, config, body) {
  const baseUrl = checkKeyAndEndpoint(runtime, config);
  const options = {
    method: body === undefined ? "GET" : "POST",
    headers: runtime.deeplAuthHeaders(config, body === undefined ? {} : { "Content-Type": "application/json" })
  };
  if (body !== undefined) {
    options.body = JSON.stringify(body);
    if (new TextEncoder().encode(options.body).byteLength > 128 * 1024) {
      throw new Error("This DeepL request exceeds 128 KiB. Reduce the segment or nearby context.");
    }
  }
  let result;
  try {
    result = await runtime.fetchJsonWithTimeout(runtime.deeplApiUrl(baseUrl, endpoint), options, {
      ...config,
      baseUrl
    });
  } catch (error) {
    if (error?.name === "AbortError" || /canceled|timed out|desktop/i.test(String(error?.message || ""))) throw error;
    throw new Error(
      "DeepL is not reachable. Check the connection and use LoopCAT Desktop; DeepL blocks direct browser requests."
    );
  }
  if (!result.response?.ok) throw new Error(statusError(runtime, result.data, result.response?.status, config));
  return result.data;
}

function escapeXml(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function malformedTags() {
  return new Error(
    "DeepL did not preserve the segment's protected tags or placeholders. The translation was not applied."
  );
}

function decodeXml(text) {
  if (/<|&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-f]+;)/i.test(text)) throw malformedTags();
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_match, entity) => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(named, entity)) return named[entity];
    const point = entity.startsWith("#x") ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(point) || point < 1 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff))
      throw malformedTags();
    return String.fromCodePoint(point);
  });
}

function protectedSource(runtime, text, request) {
  const candidates = [...runtime.detectProtectedTags(text, request.segment || {})];
  // Numeric CAT tags and escaped control characters are not XML tags.
  for (const match of text.matchAll(/<\/?\d+>|\\[nrt]/g)) candidates.push({ text: match[0], index: match.index });
  const explicit = [
    ...(Array.isArray(request.protectedTokens) ? request.protectedTokens : []),
    ...(Array.isArray(request.segment?.tags) ? request.segment.tags.map((tag) => tag?.text) : [])
  ];
  for (const token of explicit) {
    if (typeof token !== "string" || !token) continue;
    for (let index = text.indexOf(token); index !== -1; index = text.indexOf(token, index + token.length)) {
      candidates.push({ text: token, index });
    }
  }
  const tokens = [];
  let cursor = 0;
  let xml = "";
  for (const token of candidates.sort((a, b) => a.index - b.index || b.text.length - a.text.length)) {
    if (token.index < cursor || !token.text || text.slice(token.index, token.index + token.text.length) !== token.text)
      continue;
    xml += escapeXml(text.slice(cursor, token.index));
    xml += `<lcph id="${tokens.length}">${escapeXml(token.text)}</lcph>`;
    tokens.push(token.text);
    cursor = token.index + token.text.length;
  }
  if (!tokens.length) return { text, parameters: {}, restore: (value) => value };
  xml += escapeXml(text.slice(cursor));
  return {
    text: `<lcroot>${xml}</lcroot>`,
    parameters: { tag_handling: "xml", tag_handling_version: "v2", ignore_tags: ["lcph"] },
    restore(value) {
      const wrapper = value.match(/^\s*<lcroot>([\s\S]*)<\/lcroot>\s*$/);
      if (!wrapper) throw malformedTags();
      const inner = wrapper[1];
      const seen = new Set();
      let lastTagIndex = -1;
      let end = 0;
      let restored = "";
      for (const match of inner.matchAll(/<lcph\s+id=["'](\d+)["']\s*>([\s\S]*?)<\/lcph>/g)) {
        const index = Number(match[1]);
        if (index >= tokens.length || seen.has(index) || decodeXml(match[2]) !== tokens[index]) throw malformedTags();
        // Placeholders may move with target grammar; paired markup must retain
        // its source order so an opening/closing tag cannot be reversed.
        if (/^<\/?(?:[A-Za-z]|\d)/.test(tokens[index])) {
          if (index < lastTagIndex) throw malformedTags();
          lastTagIndex = index;
        }
        restored += decodeXml(inner.slice(end, match.index)) + tokens[index];
        end = match.index + match[0].length;
        seen.add(index);
      }
      restored += decodeXml(inner.slice(end));
      if (seen.size !== tokens.length) throw malformedTags();
      return restored;
    }
  };
}

export function createDeepLProviderAdapter(injectedRuntime) {
  const runtime = assertRuntime(injectedRuntime);
  const provider = {
    id: "deepl",
    name: "DeepL",
    defaultBaseUrl: runtime.DEEPL_DEFAULT_BASE_URL,
    defaultModel: runtime.DEEPL_DEFAULT_MODEL,
    async testConnection(config = {}) {
      const baseUrl = checkKeyAndEndpoint(runtime, config);
      const data = await requestJson(runtime, "/v2/usage", config);
      if (!data || !Number.isFinite(data.character_count) || !Number.isFinite(data.character_limit)) {
        throw new Error("DeepL returned a malformed usage response.");
      }
      return {
        ok: true,
        provider: "DeepL",
        baseUrl,
        modelCount: MODEL_TYPES.length,
        characterCount: data.character_count,
        characterLimit: data.character_limit
      };
    },
    async listModels(config = {}) {
      const usage = await provider.testConnection(config);
      return { models: MODEL_TYPES.map((name) => ({ name, size: 0, modifiedAt: "" })), raw: { usage } };
    },
    async translateSegment(config = {}, request = {}) {
      const settings = runtime.defaultLocalAiSettings(
        { ...config, providerId: "deepl", model: config.model || request.model },
        request.project
      );
      const model = String(config.model || request.model || settings.model || runtime.DEEPL_DEFAULT_MODEL).trim();
      if (!MODEL_TYPES.includes(model))
        throw new Error(
          "Choose a DeepL model type: latency_optimized, quality_optimized, or prefer_quality_optimized."
        );
      const text = String(request.text ?? request.segment?.source ?? "");
      if (!text.trim()) throw new Error("The segment has no source text.");
      const sourceCode = deeplLanguageCode(request.sourceCode ?? settings.sourceCode);
      const targetCode = deeplLanguageCode(request.targetCode || settings.targetCode, true);
      const protectedText = protectedSource(runtime, text, request);
      const body = {
        text: [protectedText.text],
        target_lang: targetCode,
        ...(sourceCode ? { source_lang: sourceCode } : {}),
        model_type: model,
        preserve_formatting: true,
        show_billed_characters: true,
        ...protectedText.parameters
      };
      if (settings.includeNearbyContext !== false && Array.isArray(request.surroundingSegments)) {
        const context = request.surroundingSegments
          .filter((segment) => typeof segment?.source === "string")
          .slice(0, 4)
          .map((segment) => segment.source)
          .join("\n");
        if (context.trim()) body.context = context;
      }
      const startedAt = runtime.localAiStartedAt();
      const data = await requestJson(
        runtime,
        "/v2/translate",
        { ...settings, ...config, model, signal: request.signal || config.signal },
        body
      );
      if (
        !Array.isArray(data?.translations) ||
        data.translations.length !== 1 ||
        typeof data.translations[0]?.text !== "string"
      ) {
        throw new Error("DeepL returned a malformed translation response.");
      }
      const translation = data.translations[0];
      const translatedText = protectedText.restore(translation.text);
      if (!translatedText.trim()) throw new Error("DeepL returned an empty translation for this segment.");
      return {
        translatedText,
        rawOutput: translation.text,
        provider: "DeepL",
        providerId: "deepl",
        model,
        durationMs: runtime.requestDurationMs(startedAt),
        prompt: text,
        metadata: {
          sourceCode,
          targetCode,
          detectedSourceLanguage: translation.detected_source_language || "",
          modelTypeUsed: translation.model_type_used || "",
          ...(Number.isFinite(translation.billed_characters) ? { billedCharacters: translation.billed_characters } : {})
        }
      };
    }
  };
  return assertAiProvider(provider);
}

export function installDeepLProviderAdapter(ai) {
  if (!ai?.aiProviderRegistry?.register)
    throw new TypeError("The DeepL adapter requires the LoopCAT AI provider registry.");
  const provider = createDeepLProviderAdapter(ai.providerAdapterRuntime);
  ai.aiProviderRegistry.register(provider);
  ai.DeepLProvider = provider;
  return provider;
}
