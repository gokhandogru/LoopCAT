const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { loadRuntimeSettings, saveRuntimeSettings } = require("./runtime-settings.cjs");
const { createProtectedCredentials } = require("./protected-credentials.cjs");
const { isAllowedDeepLUrl } = require("./deepl-network-policy.cjs");
const { registerProviderCredentialIpc } = require("./provider-ipc.cjs");
const { attachPersistenceClose } = require("./persistence-close.cjs");
const { createResourceEditorWindows, createQuitCoordinator } = require("./resource-editor-windows.cjs");
const { createVerifiedExports } = require("./verified-export.cjs");
const { createNativeLocalization } = require("./ui-localization.cjs");
const { isTutorialFeedbackUrl } = require("./tutorial-feedback.cjs");
const nativeUi = createNativeLocalization(require("./ui-catalogs.json"));
// A normal launch reads the atomically committed database. Reconstruction is
// reserved for the renderer-crash route and explicit recovery operations.
const rendererRecoveryRequests = new Set();
const persistenceClosers = new WeakMap();
let libraryWindow = null;
let resourceEditorWindows = null;

let electron = {};
try {
  electron = require("electron");
} catch {
  electron = {};
}

const electronRuntime = electron && typeof electron === "object" ? electron : {};
const { app, BrowserWindow, Menu, ipcMain, net, protocol, session, shell } = electronRuntime;

const APP_SCHEME = "loopcat";
const APP_HOST = "app";
const APP_ROOT = path.resolve(__dirname, "..");
const DESKTOP_PRELOAD = path.join(__dirname, "preload.cjs");
const SPELLCHECKER_DICTIONARY_DOWNLOAD_URL = `${APP_SCHEME}://${APP_HOST}/spellcheck-dictionaries/`;
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_MODELS_URL = "https://api.openai.com/v1/models";
const ALLOWED_EXTERNAL_HOSTS = new Set();
const LOCAL_AI_RUNTIME_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const LOCAL_AI_RUNTIME_PORTS = new Set(["11434", "1234"]);
const LOCAL_AI_RUNTIME_PATHS = new Set([
  "/api/version",
  "/api/tags",
  "/api/pull",
  "/api/chat",
  "/v1/models",
  "/v1/chat/completions"
]);
const OPUS_CAT_RUNTIME_PORT = "8500";
const OPUS_CAT_RUNTIME_ACTION_QUERY_KEYS = new Map([
  ["/mtrestservice/listsupportedlanguagepairs", new Set(["tokenCode"])],
  ["/mtrestservice/getlanguagepairmodeltags", new Set(["tokenCode", "srcLangCode", "trgLangCode"])],
  ["/mtrestservice/checkmodelstatus", new Set(["tokenCode", "srcLangCode", "trgLangCode", "modelTag"])],
  [
    "/mtrestservice/translatejson",
    new Set(["tokenCode", "input", "srcLangCode", "trgLangCode", "modelTag", "inputIsSingleSentence"])
  ],
  ["/mtrestservice/translatepost", new Set(["tokenCode", "input", "srcLangCode", "trgLangCode", "modelTag"])]
]);
const OLLAMA_CLOUD_HOST = "ollama.com";
const OLLAMA_CLOUD_API_PATHS = new Set(["/api/tags", "/api/chat"]);
const GEMINI_HOST = "generativelanguage.googleapis.com";
const GEMINI_API_PATHS = new Set(["/v1beta/models", "/v1beta/interactions"]);
const ANTHROPIC_HOST = "api.anthropic.com";
const ANTHROPIC_API_PATHS = new Set(["/v1/models", "/v1/messages"]);
const COHERE_HOST = "api.cohere.com";
const COHERE_API_PATHS = new Set(["/v1/models", "/v2/chat"]);
const AZURE_OPENAI_HOST_SUFFIXES = [".openai.azure.com", ".services.ai.azure.com"];
const AZURE_OPENAI_API_PATHS = new Set(["/openai/v1/models", "/openai/v1/responses", "/openai/v1/chat/completions"]);
const HOSTED_OPENAI_COMPATIBLE_API_PATHS = new Map([
  ["api.deepseek.com", new Set(["/models", "/chat/completions"])],
  ["api.mistral.ai", new Set(["/v1/models", "/v1/chat/completions"])],
  ["api.x.ai", new Set(["/v1/models", "/v1/responses", "/v1/chat/completions"])],
  ["api.perplexity.ai", new Set(["/v1/models", "/v1/sonar", "/chat/completions"])],
  ["api.groq.com", new Set(["/openai/v1/models", "/openai/v1/chat/completions"])],
  ["api.together.ai", new Set(["/v1/models", "/v1/chat/completions"])],
  ["openrouter.ai", new Set(["/api/v1/models", "/api/v1/chat/completions"])],
  ["router.huggingface.co", new Set(["/v1/models", "/v1/chat/completions"])],
  ["api.deepinfra.com", new Set(["/v1/openai/models", "/v1/openai/chat/completions"])],
  ["api.fireworks.ai", new Set(["/inference/v1/models", "/inference/v1/chat/completions"])]
]);
const SPELLCHECKER_LANGUAGE_FALLBACKS = new Map([
  ["en", ["en-US", "en-GB"]],
  ["pt", ["pt-BR", "pt-PT"]],
  ["zh", ["zh-CN", "zh-TW"]]
]);
const DESKTOP_SMOKE_MODE = process.env.LOOPCAT_DESKTOP_SMOKE === "1";
const DESKTOP_RESOURCE_SMOKE_MODE = DESKTOP_SMOKE_MODE && process.env.LOOPCAT_DESKTOP_RESOURCE_SMOKE === "1";
let resourceSmokeStarted = false;
const DESKTOP_SMOKE_TIMEOUT_MS = Number(process.env.LOOPCAT_DESKTOP_SMOKE_TIMEOUT_MS || 30000);
const DESKTOP_SMOKE_RESULT_FILE = process.env.LOOPCAT_DESKTOP_SMOKE_RESULT_FILE || "";
const DESKTOP_SMOKE_SCREENSHOT_FILE = process.env.LOOPCAT_DESKTOP_SMOKE_SCREENSHOT_FILE || "";
const DESKTOP_SMOKE_USER_DATA_DIR = process.env.LOOPCAT_DESKTOP_SMOKE_USER_DATA_DIR || "";
const DESKTOP_SMOKE_NO_SANDBOX = DESKTOP_SMOKE_MODE && process.env.LOOPCAT_DESKTOP_SMOKE_NO_SANDBOX === "1";
const DESKTOP_RENDERER_SANDBOX_DEFAULT = true;
const { runtimeAssets: LOOPCAT_RUNTIME_ASSETS, spellingSource: packagedSpellingSource } = require("../config/production-assets.js");
const ALLOWED_APP_FILES = new Set(LOOPCAT_RUNTIME_ASSETS);
const DEVELOPMENT_RENDERER = path.join(APP_ROOT, ".cache", "renderer", "production");
const DEVELOPMENT_FILES = new Map();
if (app && !app.isPackaged && fs.existsSync(path.join(DEVELOPMENT_RENDERER, "assets.json"))) {
  for (const name of [
    ...JSON.parse(fs.readFileSync(path.join(DEVELOPMENT_RENDERER, "assets.json"), "utf8")),
    "index.html",
    "config/production-assets.js"
  ]) {
    DEVELOPMENT_FILES.set(name, path.join(DEVELOPMENT_RENDERER, name === "index.html" ? "desktop-index.html" : name));
    ALLOWED_APP_FILES.add(name);
  }
}

function registerPrivilegedSchemes() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        allowServiceWorkers: false,
        corsEnabled: false
      }
    }
  ]);
}

function normalizeAppRelativePath(relativePath) {
  const raw = String(relativePath || "index.html").replaceAll("\\", "/");
  if (raw.includes(":")) return "";
  if (raw.split("/").some((part) => part === "..")) return "";
  const normalized = path.posix.normalize(raw);
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("../") ||
    normalized === ".." ||
    path.posix.isAbsolute(normalized)
  )
    return "";
  return normalized;
}

function canonicalSpellCheckerLanguageCode(value) {
  const clean = String(value || "")
    .trim()
    .replaceAll("_", "-");
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(clean)) return "";
  try {
    if (typeof Intl.getCanonicalLocales === "function") return Intl.getCanonicalLocales(clean)[0] || clean;
  } catch {}
  return clean
    .split("-")
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (part.length === 2 || /^\d{3}$/.test(part)) return part.toUpperCase();
      if (part.length === 4) return part[0].toUpperCase() + part.slice(1).toLowerCase();
      return part;
    })
    .join("-");
}

function spellCheckerLanguageCandidates(languageCode) {
  const canonical = canonicalSpellCheckerLanguageCode(languageCode);
  if (!canonical) return [];
  const primary = canonical.split("-")[0];
  return Array.from(new Set([canonical, primary, ...(SPELLCHECKER_LANGUAGE_FALLBACKS.get(primary) || [])]));
}

function selectSpellCheckerLanguages(preferredLanguages = [], availableLanguages = []) {
  const available = Array.isArray(availableLanguages) ? availableLanguages.filter(Boolean) : [];
  const availableSet = new Set(available);
  const candidates = Array.from(
    new Set(
      (Array.isArray(preferredLanguages) ? preferredLanguages : [preferredLanguages]).flatMap((language) =>
        spellCheckerLanguageCandidates(language)
      )
    )
  );
  if (!available.length) return candidates.slice(0, 1);
  for (const candidate of candidates) {
    if (availableSet.has(candidate)) return [candidate];
  }
  for (const candidate of candidates) {
    const primary = candidate.split("-")[0];
    const localeMatch = available.find((language) => language === primary || language.startsWith(`${primary}-`));
    if (localeMatch) return [localeMatch];
  }
  return [];
}

function isAllowedAppPath(relativePath) {
  if (!relativePath) return false;
  const normalized = normalizeAppRelativePath(relativePath);
  return Boolean(normalized && ALLOWED_APP_FILES.has(normalized));
}

function resolveAppFile(requestUrl) {
  try {
    if (/%(?:2e|2f|5c)/i.test(String(requestUrl))) return null;
    const url = new URL(requestUrl);
    if (url.protocol !== `${APP_SCHEME}:`) return null;
    const rawPath = url.hostname === APP_HOST ? url.pathname : `/${url.hostname}${url.pathname}`;
    const relativePath = normalizeAppRelativePath(decodeURIComponent(rawPath).replace(/^\/+/, "") || "index.html");
    if (!relativePath || !isAllowedAppPath(relativePath)) return null;
    if (DEVELOPMENT_FILES.has(relativePath)) return DEVELOPMENT_FILES.get(relativePath);
    const resolved = path.resolve(APP_ROOT, relativePath);
    const rootWithSeparator = `${APP_ROOT}${path.sep}`;
    if (resolved !== APP_ROOT && !resolved.startsWith(rootWithSeparator)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function isAllowedLocalFileUrl(url) {
  try {
    const filePath = fileURLToPath(url);
    const resolved = path.resolve(filePath);
    if ([...DEVELOPMENT_FILES.values()].includes(resolved)) return true;
    const relativePath = normalizeAppRelativePath(path.relative(APP_ROOT, resolved).replaceAll(path.sep, "/"));
    return Boolean(relativePath && isAllowedAppPath(relativePath) && path.resolve(APP_ROOT, relativePath) === resolved);
  } catch {
    return false;
  }
}

function isAllowedOpenAiResponsesUrl(requestUrl) {
  try {
    const href = new URL(requestUrl).href;
    return href === OPENAI_RESPONSES_URL || href === OPENAI_MODELS_URL;
  } catch {
    return false;
  }
}

function isAllowedLocalAiRuntimeUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "http:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      LOCAL_AI_RUNTIME_HOSTS.has(url.hostname.toLowerCase()) &&
      LOCAL_AI_RUNTIME_PORTS.has(url.port) &&
      LOCAL_AI_RUNTIME_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedOpusCatRuntimeUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    if (
      url.protocol !== "http:" ||
      url.username ||
      url.password ||
      url.hash ||
      !LOCAL_AI_RUNTIME_HOSTS.has(url.hostname.toLowerCase()) ||
      url.port !== OPUS_CAT_RUNTIME_PORT
    ) {
      return false;
    }
    const allowedKeys = OPUS_CAT_RUNTIME_ACTION_QUERY_KEYS.get(url.pathname.toLowerCase());
    if (!allowedKeys) return false;
    const keys = Array.from(url.searchParams.keys());
    if (new Set(keys).size !== keys.length) return false;
    return keys.every((key) => allowedKeys.has(key));
  } catch {
    return false;
  }
}

function isAllowedOllamaCloudUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.hostname.toLowerCase() === OLLAMA_CLOUD_HOST &&
      OLLAMA_CLOUD_API_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedGeminiUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      url.hostname.toLowerCase() === GEMINI_HOST &&
      GEMINI_API_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedAnthropicUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      url.hostname.toLowerCase() === ANTHROPIC_HOST &&
      ANTHROPIC_API_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedCohereUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      url.hostname.toLowerCase() === COHERE_HOST &&
      COHERE_API_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedAzureOpenAiHost(hostname) {
  const clean = String(hostname || "").toLowerCase();
  return AZURE_OPENAI_HOST_SUFFIXES.some((suffix) => clean.endsWith(suffix) && clean.length > suffix.length);
}

function isAllowedAzureOpenAiUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      isAllowedAzureOpenAiHost(url.hostname) &&
      AZURE_OPENAI_API_PATHS.has(url.pathname)
    );
  } catch {
    return false;
  }
}

function isAllowedHostedOpenAiCompatibleUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const allowedPaths = HOSTED_OPENAI_COMPATIBLE_API_PATHS.get(url.hostname.toLowerCase());
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      Boolean(allowedPaths?.has(url.pathname))
    );
  } catch {
    return false;
  }
}

function isAllowedNetworkRequest(requestUrl) {
  try {
    const url = new URL(requestUrl);
    if (url.protocol === `${APP_SCHEME}:`) return Boolean(resolveAppFile(requestUrl));
    if (url.protocol === "file:") return isAllowedLocalFileUrl(url);
    if (url.protocol === "data:" || url.protocol === "blob:") return true;
    if (url.href === "about:blank") return true;
    if (isAllowedOpenAiResponsesUrl(requestUrl)) return true;
    if (isAllowedLocalAiRuntimeUrl(requestUrl)) return true;
    if (isAllowedOpusCatRuntimeUrl(requestUrl)) return true;
    if (isAllowedOllamaCloudUrl(requestUrl)) return true;
    if (isAllowedGeminiUrl(requestUrl)) return true;
    if (isAllowedAnthropicUrl(requestUrl)) return true;
    if (isAllowedCohereUrl(requestUrl)) return true;
    if (isAllowedDeepLUrl(requestUrl)) return true;
    if (isAllowedAzureOpenAiUrl(requestUrl)) return true;
    if (isAllowedHostedOpenAiCompatibleUrl(requestUrl)) return true;
    return false;
  } catch {
    return false;
  }
}

function opusCatCorsResponseHeaders(responseHeaders = {}) {
  const headers = {};
  Object.entries(responseHeaders || {}).forEach(([key, value]) => {
    if (!/^access-control-allow-/i.test(key)) headers[key] = value;
  });
  headers["Access-Control-Allow-Origin"] = ["*"];
  headers["Access-Control-Allow-Methods"] = ["GET"];
  headers["Access-Control-Allow-Headers"] = ["Content-Type"];
  return headers;
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, (request) => {
    const filePath = resolveAppFile(request.url);
    if (!filePath) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function createApplicationMenu() {
  const template = [
    {
      label: "File",
      submenu: [{ role: "close" }]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" }
      ]
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(nativeUi.menu(template)));
}

function isLoopcatUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST;
  } catch {
    return false;
  }
}

function isLoopcatOrigin(origin) {
  try {
    const parsed = new URL(origin);
    return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST;
  } catch {
    return false;
  }
}

function isAllowedAppNavigationUrl(url) {
  try {
    // Validate the original path before URL normalization can collapse traversal.
    // Hash payloads are resource identifiers, not application filesystem paths.
    const shellUrl = String(url).split(/[?#]/, 1)[0];
    if (!resolveAppFile(shellUrl)) return false;
    const parsed = new URL(url);
    if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname !== APP_HOST) return false;
    if (!["", "/", "/index.html"].includes(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

function isExternalHttpsUrl(url) {
  if (isTutorialFeedbackUrl(url)) return true;
  try {
    const parsed = new URL(url);
    const searchKeys = [...parsed.searchParams.keys()];
    const hasNoSearch = !parsed.search;
    const hasSinglePromptSearch =
      searchKeys.length === 1 &&
      parsed.searchParams.has("q") &&
      parsed.searchParams.getAll("q").length === 1 &&
      Boolean(String(parsed.searchParams.get("q") || "").trim());
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      parsed.pathname === "/" &&
      !parsed.hash &&
      (hasNoSearch || hasSinglePromptSearch) &&
      ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function isBundledGuideUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === `${APP_SCHEME}:` &&
      parsed.hostname === APP_HOST &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      !parsed.search &&
      ["/docs/beginner-guide/index.html", "/docs/beginner-guide/ar.html"].includes(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function openBundledGuide(url, parent) {
  if (!isBundledGuideUrl(url)) return false;
  const guide = new BrowserWindow({
    width: 1100,
    height: 850,
    parent,
    title: "LoopCAT",
    backgroundColor: electronRuntime.nativeTheme?.shouldUseDarkColors ? "#15211e" : "#f7f7f2",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  });
  const openLink = (target) => {
    try {
      const parsed = new URL(target);
      if (
        parsed.origin === "https://github.com" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        ["/gokhandogru/LoopCAT", "/gokhandogru/LoopCAT/releases"].includes(parsed.pathname)
      ) {
        void shell.openExternal(parsed.href);
      }
    } catch {
      /* Ignore malformed links. */
    }
  };
  guide.webContents.setWindowOpenHandler(({ url: target }) => {
    openLink(target);
    return { action: "deny" };
  });
  guide.webContents.on("will-navigate", (event, target) => {
    if (isBundledGuideUrl(target)) return;
    event.preventDefault();
    openLink(target);
  });
  void guide.loadURL(url);
  return true;
}

function lmStudioCliCandidates(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  const candidates = [];
  if (env.LOOPCAT_LMS_CLI) candidates.push(env.LOOPCAT_LMS_CLI);
  if (platform === "win32") {
    candidates.push(path.join(homeDir, ".lmstudio", "bin", "lms.exe"));
    if (env.LOCALAPPDATA)
      candidates.push(
        path.join(env.LOCALAPPDATA, "Programs", "LM Studio", "resources", "app", ".webpack", "main", "lms.exe")
      );
    candidates.push("lms.exe");
  } else {
    candidates.push(path.join(homeDir, ".lmstudio", "bin", "lms"));
    candidates.push("lms");
  }
  return [...new Set(candidates.filter(Boolean))];
}

function runLmStudioStartCommand(command, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 20000);
  const args = ["server", "start", "--port", "1234", "--bind", "127.0.0.1", "--cors"];
  return new Promise((resolve) => {
    let settled = false;
    let output = "";
    let child = null;
    let timeout;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({
        ...result,
        command,
        output: output.trim()
      });
    };
    timeout = setTimeout(() => {
      try {
        child?.kill?.();
      } catch {}
      finish({ ok: false, code: null, error: "Timed out while starting the LM Studio server." });
    }, timeoutMs);
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (error) {
      finish({ ok: false, code: null, error: error?.message || String(error) });
      return;
    }
    child.stdout?.on("data", (chunk) => {
      output += String(chunk || "");
    });
    child.stderr?.on("data", (chunk) => {
      output += String(chunk || "");
    });
    child.on("error", (error) => {
      finish({ ok: false, code: null, error: error?.message || String(error) });
    });
    child.on("close", (code) => {
      const normalized = output.toLowerCase();
      finish({
        ok: code === 0 || normalized.includes("server is now running") || normalized.includes("server is running"),
        code,
        error: code === 0 ? "" : output.trim() || `LM Studio CLI exited with code ${code}.`
      });
    });
  });
}

async function startLmStudioServerFromDesktop(options = {}) {
  const candidates = lmStudioCliCandidates(options.platform, options.env, options.homeDir);
  const attempted = [];
  for (const command of candidates) {
    if (path.isAbsolute(command) && !fs.existsSync(command)) {
      attempted.push({ command, ok: false, error: "Not found" });
      continue;
    }
    const result = await runLmStudioStartCommand(command, options);
    attempted.push(result);
    if (result.ok) {
      return {
        ok: true,
        command: path.basename(command),
        message: "LM Studio server is running on http://127.0.0.1:1234/v1.",
        output: result.output,
        attempted
      };
    }
  }
  return {
    ok: false,
    message:
      "Could not start the LM Studio server. Open LM Studio and enable the local server, or install the LM Studio CLI.",
    attempted
  };
}

function desktopBridgeRequestUrl(event) {
  return event?.senderFrame?.url || event?.sender?.getURL?.() || "";
}

function isAllowedDesktopBridgeRequest(event) {
  return isLoopcatOrigin(desktopBridgeRequestUrl(event));
}

function desktopCreatorIdentity() {
  const hostName = String(os.hostname?.() || "").trim();
  return {
    displayName: hostName || "This computer",
    hostName,
    origin: hostName ? "desktop-hostname" : "fallback"
  };
}

function configureDesktopBridge() {
  if (!ipcMain?.handle) return;
  ipcMain.handle("loopcat:open-resource-library", (event) => {
    if (
      !isAllowedDesktopBridgeRequest(event) ||
      !isAllowedAppNavigationUrl(desktopBridgeRequestUrl(event)) ||
      event.senderFrame !== event.sender?.mainFrame
    )
      throw new Error("Resource library request rejected.");
    focusLibraryWindow({ resources: true });
    return { opened: true, mode: "window" };
  });
  ipcMain.handle("loopcat:open-resource-editor", (event, request) => {
    if (
      !isAllowedDesktopBridgeRequest(event) ||
      !isAllowedAppNavigationUrl(desktopBridgeRequestUrl(event)) ||
      event.senderFrame !== event.sender?.mainFrame ||
      !resourceEditorWindows
    )
      throw new Error("Resource editor request rejected.");
    return resourceEditorWindows.open(request);
  });
  ipcMain.handle("loopcat:consume-recovery-request", (event) => {
    if (!isAllowedDesktopBridgeRequest(event)) throw new Error("Recovery request rejected.");
    const needed = rendererRecoveryRequests.delete(event.sender.id);
    return { needed };
  });
  const exports = createVerifiedExports({
    dialog: electronRuntime.dialog,
    windowFor: (sender) => BrowserWindow.fromWebContents(sender),
    translate: nativeUi.translate
  });
  ipcMain.handle("loopcat:set-ui-locale", (event, locale) => {
    if (!isAllowedDesktopBridgeRequest(event) || typeof locale !== "string" || locale.length > 35) return { ok: false };
    const resolved = nativeUi.setLocale(locale);
    createApplicationMenu();
    return { ok: true, locale: resolved };
  });
  for (const [channel, operation] of [
    ["begin-export", "begin"],
    ["save-delivery-folder", "folder"],
    ["write-export-chunk", "write"],
    ["finish-export", "finish"],
    ["abort-export", "abort"]
  ]) {
    ipcMain.handle(`loopcat:${channel}`, (event, request) => {
      if (!isAllowedDesktopBridgeRequest(event)) throw new Error("Export request rejected.");
      return exports[operation](event.sender, operation === "abort" ? request.id : request);
    });
  }
  const credentials = createProtectedCredentials({
    directory: app.getPath("userData"),
    safeStorage: electronRuntime.safeStorage,
    fetchImpl: (...args) => net.fetch(...args),
    isAllowedUrl: isAllowedNetworkRequest
  });
  registerProviderCredentialIpc({
    ipcMain,
    credentials,
    isAllowedRequest: isAllowedDesktopBridgeRequest
  });
  ipcMain.handle("loopcat:start-lm-studio-server", async (event) => {
    if (!isAllowedDesktopBridgeRequest(event)) {
      return { ok: false, message: "LoopCAT desktop helper rejected a non-LoopCAT request." };
    }
    return await startLmStudioServerFromDesktop();
  });
  ipcMain.handle("loopcat:get-creator-identity", (event) =>
    isAllowedDesktopBridgeRequest(event)
      ? desktopCreatorIdentity()
      : { displayName: "This computer", hostName: "", origin: "rejected-origin" }
  );
  ipcMain.handle("loopcat:get-runtime-status", (event) =>
    isAllowedDesktopBridgeRequest(event) ? desktopRuntimeStatus() : { rejected: true }
  );
  ipcMain.handle("loopcat:set-hardware-acceleration", (event, enabled) => {
    if (!isAllowedDesktopBridgeRequest(event) || typeof enabled !== "boolean") {
      return { ok: false, message: "LoopCAT rejected an invalid runtime-settings request." };
    }
    try {
      const saved = saveRuntimeSettings(app, { hardwareAccelerationEnabled: enabled });
      return {
        ok: true,
        hardwareAccelerationEnabled: saved.hardwareAccelerationEnabled,
        restartRequired: saved.hardwareAccelerationEnabled !== desktopRuntimeStatus().hardwareAccelerationEnabled
      };
    } catch {
      return { ok: false, message: "LoopCAT could not save the local runtime setting." };
    }
  });
}

function openExternalUrl(url) {
  if (!isExternalHttpsUrl(url)) return false;
  shell?.openExternal?.(url);
  return true;
}

if (DESKTOP_SMOKE_MODE && DESKTOP_SMOKE_USER_DATA_DIR && app?.setPath) {
  app.setPath("userData", DESKTOP_SMOKE_USER_DATA_DIR);
}

const desktopRuntimeSettings = loadRuntimeSettings(app);
const DESKTOP_HARDWARE_ACCELERATION_ENABLED = desktopRuntimeSettings.hardwareAccelerationEnabled;

if (!DESKTOP_HARDWARE_ACCELERATION_ENABLED && app?.disableHardwareAcceleration) {
  app.disableHardwareAcceleration();
}

if (DESKTOP_SMOKE_NO_SANDBOX && app?.commandLine?.appendSwitch) {
  app.commandLine.appendSwitch("no-sandbox");
}

if (!DESKTOP_SMOKE_NO_SANDBOX && app?.enableSandbox) {
  app.enableSandbox();
}

function desktopRuntimeStatus() {
  return {
    electronVersion: process.versions.electron || "",
    chromiumVersion: process.versions.chrome || "",
    nodeVersion: process.versions.node || "",
    platform: process.platform,
    packaged: Boolean(app?.isPackaged),
    rendererSandbox: !DESKTOP_SMOKE_NO_SANDBOX,
    chromiumNoSandbox: DESKTOP_SMOKE_NO_SANDBOX,
    sandboxFallbackUsed: false,
    hardwareAccelerationEnabled: DESKTOP_HARDWARE_ACCELERATION_ENABLED,
    hardwareAccelerationSettingSource: desktopRuntimeSettings.source,
    gpuFeatureStatus: typeof app?.getGPUFeatureStatus === "function" ? app.getGPUFeatureStatus() : {}
  };
}

function writeDesktopSmokeResult(payload) {
  const result = {
    ok: false,
    timestamp: new Date().toISOString(),
    ...payload
  };
  const text = JSON.stringify(result, null, 2);
  if (DESKTOP_SMOKE_RESULT_FILE) fs.writeFileSync(DESKTOP_SMOKE_RESULT_FILE, text, "utf8");
  else process.stdout.write(`${text}\n`);
}

function finishDesktopSmoke(code, payload) {
  writeDesktopSmokeResult(payload);
  app.exit(code);
}

function attachDesktopSmokeProbe(mainWindow, _options = {}) {
  if (!DESKTOP_SMOKE_MODE) return;
  let finished = false;
  const desktopRuntime = () => desktopRuntimeStatus();
  const finishOnce = (code, payload) => {
    if (finished) return;
    finished = true;
    finishDesktopSmoke(code, payload);
  };
  const timeout = setTimeout(() => {
    finishOnce(1, {
      ok: false,
      reason: "timeout",
      url: mainWindow.webContents.getURL(),
      title: mainWindow.webContents.getTitle(),
      desktopRuntime: desktopRuntime()
    });
  }, DESKTOP_SMOKE_TIMEOUT_MS);

  mainWindow.webContents.once("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    clearTimeout(timeout);
    finishOnce(1, {
      ok: false,
      reason: "load-failed",
      errorCode,
      errorDescription,
      url: validatedURL,
      desktopRuntime: desktopRuntime()
    });
  });

  mainWindow.webContents.once("did-finish-load", async () => {
    try {
      const result = await mainWindow.webContents.executeJavaScript(
        `(async () => {
        const waitFor = async (predicate, label, timeoutMs = 10000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (predicate()) return true;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error("Timed out waiting for " + label);
        };
        const selectorPresent = (selector) => Boolean(document.querySelector(selector));
        const fetchAppShellAsset = async (request, expectedText = "") => {
          const probe = {
            request,
            fetchOk: false,
            fetchStatus: 0,
            fetchType: "",
            fetchUrl: "",
            includesExpectedText: !expectedText,
            error: ""
          };
          try {
            const response = await fetch(request);
            probe.fetchOk = Boolean(response?.ok);
            probe.fetchStatus = response?.status || 0;
            probe.fetchType = response?.type || "";
            probe.fetchUrl = response?.url || "";
            const text = await response.clone().text();
            probe.includesExpectedText = expectedText ? text.includes(expectedText) : true;
          } catch (error) {
            probe.error = error?.message || String(error);
          }
          return probe;
        };
        await waitFor(() => window.CatHan?.storage?.openDatabase, "LoopCAT storage API");
        await waitFor(() => window.CatHan?.project?.createProject, "LoopCAT project API");
        await waitFor(() => window.CatHan?.localization?.parseLocalizationFile, "LoopCAT localization API");
        await waitFor(() => window.CatHan?.xliff?.buildTargetXliff, "LoopCAT XLIFF API");
        await waitFor(() => window.CatHan?.docx?.buildBilingualDocx, "LoopCAT DOCX API");
        await waitFor(() => document.querySelector("#newProjectBtn"), "New Project button");
        document.querySelector("#newProjectBtn").click();
        await waitFor(() => document.querySelector("#projectDialog")?.open, "New Project dialog after clicking its button");
        const newProjectDialogOpened = true;
        document.querySelector("#cancelProjectBtn").click();
        await waitFor(() => !document.querySelector("#projectDialog")?.open, "New Project dialog to close");
        const storage = window.CatHan.storage;
        const projectApi = window.CatHan.project;
        const localizationApi = window.CatHan.localization;
        const xliffApi = window.CatHan.xliff;
        const docxApi = window.CatHan.docx;
        const probeKey = "desktop-smoke-" + Date.now();
        const probeValue = "loopcat packaged persistence probe";
        await storage.put("appMeta", {
          key: probeKey,
          value: probeValue,
          createdAt: new Date().toISOString()
        });
        const loadedProbe = await storage.get("appMeta", probeKey);
        await storage.deleteByKey("appMeta", probeKey);
        const deletedProbe = await storage.get("appMeta", probeKey);
        const projectProbe = {
          createdProject: false,
          appendedSegment: false,
          savedTarget: false,
          readBackTarget: false,
          cleanedUp: false,
          projectId: ""
        };
        let project = await projectApi.createProject({
          name: "LoopCAT Desktop Smoke Project",
          domain: "release-smoke",
          sourceLang: "en",
          targetLang: "tr",
          tmName: "Desktop Smoke TM",
          termBaseName: "Desktop Smoke TB"
        });
        projectProbe.createdProject = Boolean(project?.id);
        projectProbe.projectId = project?.id || "";
        const [segment] = await projectApi.appendProjectSegments(project.id, [{
          text: "Packaged desktop smoke source.",
          target: ""
        }], {
          documentId: "desktop-smoke-document",
          documentName: "desktop-smoke.txt",
          documentType: "text"
        });
        projectProbe.appendedSegment = Boolean(segment?.id && segment.projectId === project.id);
        // Appending segments also advances the persisted project revision.
        project = await storage.get("projects", project.id);
        const savedSegment = await projectApi.saveSegment({
          ...segment,
          target: "Paketlenmis masaustu duman testi hedefi.",
          status: "draft"
        });
        projectProbe.savedTarget = savedSegment?.target === "Paketlenmis masaustu duman testi hedefi.";
        const savedSegments = await projectApi.getProjectSegments(project.id);
        projectProbe.readBackTarget = savedSegments.length === 1 && savedSegments[0]?.target === "Paketlenmis masaustu duman testi hedefi.";
        const workflowProbe = {
          htmlImported: false,
          htmlSavedTarget: false,
          htmlTargetExported: false,
          xliffImported: false,
          xliffTargetExported: false,
          xliff22HandoffExported: false,
          docxImported: false,
          docxTargetExported: false,
          bilingualDocxGenerated: false,
          backupIncludesSavedTargets: false
        };
        const htmlDocumentId = "desktop-smoke-html";
        const htmlParsed = await localizationApi.parseLocalizationFile(new File([
          "<!doctype html><html><body><p>Desktop HTML source.</p></body></html>"
        ], "desktop-smoke.html", { type: "text/html" }));
        project = (await projectApi.appendProjectSegmentsAndUpdateProject({
          ...project,
          documents: [...(project.documents || []), { id: htmlDocumentId, name: "desktop-smoke.html", type: "html" }],
          localizationStructures: {
            ...(project.localizationStructures || {}),
            [htmlDocumentId]: htmlParsed.structure
          }
        }, htmlParsed.segments, {
          documentId: htmlDocumentId,
          documentName: "desktop-smoke.html",
          documentType: "html"
        })).project;
        workflowProbe.htmlImported = Boolean(project.localizationStructures?.[htmlDocumentId]?.source);
        const importedHtmlSegment = (await projectApi.getProjectSegments(project.id)).find((item) => item.documentId === htmlDocumentId);
        await projectApi.saveSegment({
          ...importedHtmlSegment,
          target: "Paketlenmis HTML hedefi.",
          status: "confirmed"
        });
        const htmlSegments = (await projectApi.getProjectSegments(project.id)).filter((item) => item.documentId === htmlDocumentId);
        workflowProbe.htmlSavedTarget = htmlSegments.length === 1 && htmlSegments[0].target === "Paketlenmis HTML hedefi.";
        const htmlTarget = await localizationApi.buildLocalizationFile("html", htmlSegments, project.localizationStructures[htmlDocumentId]);
        workflowProbe.htmlTargetExported = htmlTarget.includes("<p>Paketlenmis HTML hedefi.</p>") && !htmlTarget.includes("Desktop HTML source.");

        const xliffText = \`<?xml version="1.0" encoding="UTF-8"?>
<xliff version="2.2" xmlns="urn:oasis:names:tc:xliff:document:2.2" srcLang="en" trgLang="tr">
  <file id="f1" original="desktop-smoke.html">
    <unit id="u1">
      <originalData><data id="d1">&lt;b&gt;</data><data id="d2">&lt;/b&gt;</data></originalData>
      <segment id="s1"><source>Desktop <pc id="c1" dataRefStart="d1" dataRefEnd="d2" type="fmt">XLIFF</pc> source.</source></segment>
    </unit>
  </file>
</xliff>\`;
        const xliffParsed = await xliffApi.parseXliffText(xliffText, "desktop-smoke.xlf");
        workflowProbe.xliffImported = xliffParsed.structure.version === "2.2" && xliffParsed.segments.length === 1 && xliffParsed.segments[0].text.includes("<pc");
        xliffParsed.segments[0].target = xliffParsed.segments[0].text.replace("Desktop", "Paket").replace("source", "hedefi");
        xliffParsed.segments[0].status = "confirmed";
        const xliffTarget = await xliffApi.buildTargetXliff(project, xliffParsed.segments, xliffParsed.structure);
        const xliffRoundTrip = await xliffApi.parseXliffText(xliffTarget, "desktop-smoke-target.xlf");
        workflowProbe.xliffTargetExported = xliffTarget.includes('original="desktop-smoke.html"') &&
          xliffTarget.includes('state="final"') && xliffRoundTrip.segments[0]?.target.includes("XLIFF");
        const xliff22Handoff = await xliffApi.buildXliff22(project, [{ source: "Desktop <b>handoff</b>.", target: "Masaustu <b>aktarimi</b>.", status: "confirmed" }]);
        workflowProbe.xliff22HandoffExported = xliff22Handoff.includes('version="2.2"') && xliff22Handoff.includes("<originalData>") && xliff22Handoff.includes("<pc ");

        const docxBase64 = "UEsDBBQAAAAIANGDnVyKqQaC/AAAAL0BAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2QTU7DMBSE95G4g+UtShxYIITidMHPEliUAzzZL4mF/+TnlvZsLDgSV8BpoUiIdmnNfDPP8/n+0S02zrI1JjLBS37RtJyhV0EbP0r+snyorzmjDF6DDR4l3yLxRV91y21EYgX2JPmUc7wRgtSEDqgJEX1RhpAc5PJMo4igXmFEcdm2V0IFn9HnOs8ZvK8Y6+5wgJXN7H5TlP0tCS1xdrv3znWSQ4zWKMhFF2uv/xTV3yVNIXcemkyk82Lg4ljJLB7v+EWfykTJaGTPkPIjuGIUbyFpoYNauQI3p5P+uTYMg1F44Oe0mIJCorK9s81BcWD8zy86sRu+P6u+AFBLAwQUAAAACADRg51cEzBxk+UAAABZAQAAEQAAAHdvcmQvZG9jdW1lbnQueG1sbU9LTsMwEN1X4g4j7xsHFghVSbpAQhygHMDE0yaq7bFmpoSejQVH4grYFWUD0uhpvu+9+fr47LbvMcAbssyUenPbtAYwjeTndOjNy+5p/WBA1CXvAiXszRnFbIdVt2w8jaeISaEwJNksvZlU88ZaGSeMThrKmMpsTxydlpIPdiH2mWlEkSIQg71r23sb3ZzMUChfyZ8v3LlWXEGHZwyBoFwG38BumgVKOFAUhauHprN1tSJfMP+heaSYT4q8dkVbFD0ouyTBafkclCgITBjyb5tYquoR9q6s878S9sdzTa5ehpvVN1BLAwQUAAAACADRg51c/g3tSbwAAAAzAQAACwAAAF9yZWxzLy5yZWxzjc85DsIwEAXQPhJ3sKYnTigQQnHSIKS0KBzAsieLiBfZZsnZKDgSV8AFBUEUlLO90X/eH0V1UyO5oPOD0QzyNAOCWhg56I7BsdkvN0B84Fry0WhkMKGHqkyKA448xBvfD9aTiGjPoA/Bbin1okfFfWos6jhpjVM8xNJ11HJx4h3SVZatqfs0oEwImbGklgxcLXMgzWTxH9607SBwZ8RZoQ4/vnxtRJm7DgODq3GSync7jSzQmJLOYpaL5AVQSwECFAAUAAAACADRg51ciqkGgvwAAAC9AQAAEwAAAAAAAAAAAAAAAAAAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUABQAAAAIANGDnVwTMHGT5QAAAFkBAAARAAAAAAAAAAAAAAAAAC0BAAB3b3JkL2RvY3VtZW50LnhtbFBLAQIUABQAAAAIANGDnVz+De1JvAAAADMBAAALAAAAAAAAAAAAAAAAAEECAABfcmVscy8ucmVsc1BLBQYAAAAAAwADALkAAAAmAwAAAAA=";
        const docxBytes = Uint8Array.from(atob(docxBase64), (char) => char.charCodeAt(0));
        const docxImport = await docxApi.extractDocxSegments(new File([docxBytes], "desktop-smoke.docx", {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        }));
        workflowProbe.docxImported = docxImport.segments.length >= 1 && Boolean(docxImport.structure?.docxPackageBase64);
        const docxTargets = docxImport.segments.map((segment, index) => ({
          ...segment,
          target: index === 0 ? "Paket DOCX hedefi." : "Paket DOCX hedefi " + (index + 1) + ".",
          status: "confirmed"
        }));
        const rebuiltDocx = await docxApi.buildTargetDocx({
          name: "Desktop DOCX smoke",
          docxStructure: docxImport.structure
        }, docxTargets);
        const rebuiltDocxImport = await docxApi.extractDocxSegments(new File([rebuiltDocx], "desktop-smoke-target.docx", {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        }));
        workflowProbe.docxTargetExported = rebuiltDocxImport.segments.some((segment) => segment.text.includes("Paket DOCX hedefi.")) &&
          !rebuiltDocxImport.segments.some((segment) => segment.text.includes(docxImport.segments[0]?.text || "Desktop DOCX smoke source"));

        const translatedSegments = await projectApi.getProjectSegments(project.id);
        const bilingualBytes = await docxApi.buildBilingualDocx(project, translatedSegments, {
          qaChecks: [{ id: "desktop-smoke-qa", segmentId: translatedSegments[0]?.id, severity: "info", type: "smoke", message: "Packaged smoke QA note." }]
        });
        workflowProbe.bilingualDocxGenerated = bilingualBytes instanceof Uint8Array &&
          bilingualBytes.length > 500 &&
          bilingualBytes[0] === 0x50 &&
          bilingualBytes[1] === 0x4b;
        const backup = await storage.exportAllData();
        workflowProbe.backupIncludesSavedTargets = backup.projects.some((item) => item.id === project.id) &&
          backup.segments.some((item) => item.projectId === project.id && item.target === "Paketlenmis masaustu duman testi hedefi.") &&
          backup.segments.some((item) => item.projectId === project.id && item.target === "Paketlenmis HTML hedefi.");
        await projectApi.deleteProject(project.id);
        projectProbe.cleanedUp = (await projectApi.getProjectSegments(project.id)).length === 0 &&
          !(await storage.get("projects", project.id));
        // Exercise the same typing + Confirm path as the desktop user report.
        // API-only persistence probes do not cover autosave/confirmation races.
        let editorProject = await projectApi.createProject({
          name: "Desktop confirmation regression", sourceLang: "en", targetLang: "tr",
          tmName: "Confirmation TM", termBaseName: "Confirmation TB"
        });
        const editorDocumentId = "desktop-confirmation-document";
        editorProject = (await projectApi.appendProjectSegmentsAndUpdateProject({
          ...editorProject,
          documents: [{ id: editorDocumentId, name: "confirmation.txt", type: "text" }]
        }, [{ text: "I have <g id='friend'>a friend</g>." }, { text: "I have many friends." }], {
          documentId: editorDocumentId, documentName: "confirmation.txt", documentType: "text"
        })).project;
        const expectedViews = { projects: "list", files: "list", resources: "list",
          "resource-entries": "card", "resource-selection": "card", trash: "card" };
        await waitFor(() => document.documentElement.hasAttribute("data-projects-view"), "collection view preferences");
        for (const [scope, mode] of Object.entries(expectedViews)) {
          document.querySelector('[data-collection-scope="' + scope + '"] [data-view-mode="' + mode + '"]').click();
        }
        let viewPreferencesSaved = false;
        const preferenceDeadline = Date.now() + 10000;
        while (Date.now() < preferenceDeadline) {
          const preferences = (await storage.get("appMeta", "modernization.preferences"))?.preferences?.collectionViews || {};
          if (Object.entries(expectedViews).every(([scope, mode]) => preferences[scope] === mode)) {
            viewPreferencesSaved = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const collectionViewProbe = { expected: expectedViews, saved: viewPreferencesSaved };
        const appShellAssetProbe = {
          index: await fetchAppShellAsset("./index.html", "LoopCAT"),
          liquidGlassCss: await fetchAppShellAsset("./liquid-glass/styles.css", "liquid-glass-edition"),
          semanticTokens: await fetchAppShellAsset("./src/ui/tokens.css", "--color-accent: #086959"),
          liquidGlassIcon: await fetchAppShellAsset("./icons/loopcat-icon.svg"),
          app: await fetchAppShellAsset("./app.js", "cathan-local-cat"),
          serviceWorker: await fetchAppShellAsset("./service-worker.js", "loopcat-offline-"),
          assetManifest: await fetchAppShellAsset("./config/production-assets.js", "webDistributionAssets"),
          catWorker: await fetchAppShellAsset("./cat-worker.js", "scoreTmEntries"),
          testRunnerBlocked: false
        };
        try {
          const testRunnerResponse = await fetch("./test-runner.html");
          appShellAssetProbe.testRunnerBlocked = !testRunnerResponse.ok;
        } catch {
          appShellAssetProbe.testRunnerBlocked = true;
        }
        const db = await storage.openDatabase();
        const topbar = document.querySelector(".topbar");
        const newProjectButton = document.querySelector("#newProjectBtn");
        const topbarStyle = topbar ? getComputedStyle(topbar) : null;
        const newProjectStyle = newProjectButton ? getComputedStyle(newProjectButton) : null;
        const loadedStyleSheets = Array.from(document.styleSheets).map((sheet) => sheet.href || "inline");
        const tmPretranslateDialog = document.querySelector("#tmPretranslateDialog");
        const tmPretranslateThresholdInput = document.querySelector("#tmPretranslateThresholdInput");
        const tmPretranslateDialogProbe = {
          available: Boolean(tmPretranslateDialog && tmPretranslateThresholdInput && typeof tmPretranslateDialog.showModal === "function"),
          opened: false,
          closed: false
        };
        if (tmPretranslateDialogProbe.available) {
          tmPretranslateDialog.showModal();
          tmPretranslateDialogProbe.opened = tmPretranslateDialog.open && tmPretranslateThresholdInput.value === "85";
          tmPretranslateDialog.close("cancel");
          tmPretranslateDialogProbe.closed = !tmPretranslateDialog.open && tmPretranslateDialog.returnValue === "cancel";
        }
        return {
          readyState: document.readyState,
          title: document.title,
          url: window.location.href,
          hasAppShell: selectorPresent(".app-shell"),
          hasWorkspace: selectorPresent("#workspace"),
          hasProjectsView: selectorPresent("#projectsView"),
          hasProjectList: selectorPresent("#projectList"),
          hasSaveStatus: selectorPresent("#saveStatus"),
          hasNewProjectButton: selectorPresent("#newProjectBtn"),
          newProjectDialogOpened,
          storageProbe: {
            databaseName: db?.name || "",
            objectStores: Array.from(db?.objectStoreNames || []),
            wroteAndRead: loadedProbe?.value === probeValue,
            cleanedUp: !deletedProbe
          },
          projectProbe,
          workflowProbe,
          confirmationProjectId: editorProject.id,
          collectionViewProbe,
          appShellAssetProbe,
          visualProbe: {
            brandName: document.querySelector("#brandHomeLink h1")?.textContent?.trim(),
            workspaceStylesLoaded: ["workspace-shell", "editor-workbench", "workspace-tools"].every(name =>
              loadedStyleSheets.some(href => href.endsWith("/src/ui/" + name + ".css"))
            ),
            liquidGlassBodyClass: document.body?.classList.contains("liquid-glass-edition") || false,
            liquidGlassStyleSheetLoaded: loadedStyleSheets.some((href) => href.includes("/liquid-glass/styles.css")),
            canvasColor: getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim(),
            accentColor: getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim(),
            topbarBackdropFilter: topbarStyle?.backdropFilter || topbarStyle?.webkitBackdropFilter || "",
            newProjectBackground: newProjectStyle?.backgroundColor || "",
            viewportWidth: window.innerWidth,
            documentScrollWidth: document.documentElement.scrollWidth,
            noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth
          },
          i18nProbe: {
            runtimeReady: Boolean(window.CatHan?.i18n?.t),
            storageLabel: window.CatHan?.i18n?.t?.("workspace.menu.summary") || "",
            confirmedLabel: window.CatHan?.i18n?.t?.("ui.label.confirmed") || "",
            workspaceSummaryText: document.querySelector("#workspaceMenuSummary")?.textContent || ""
          },
          tmPretranslateDialogProbe,
          bodyText: document.body ? document.body.innerText.slice(0, 400) : ""
        };
      })()`,
        true
      );
      // Reload so the application loads the API-created fixture through its normal
      // startup path. This also checks that the fixture survives reopening storage.
      await new Promise((resolve) => {
        mainWindow.webContents.once("did-finish-load", resolve);
        mainWindow.webContents.reload();
      });
      const editorWorkflow = await mainWindow.webContents.executeJavaScript(
        `(async () => {
          const waitFor = async (predicate, label) => {
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              if (predicate()) return;
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            throw new Error("Timed out waiting for " + label);
          };
          const projectTile = () => Array.from(document.querySelectorAll(".project-tile"))
            .find((tile) => tile.querySelector("h3")?.textContent === "Desktop confirmation regression");
          await waitFor(projectTile, "confirmation project after reload");
          const expectedViews = ${JSON.stringify(result.collectionViewProbe.expected)};
          await waitFor(() => document.documentElement.hasAttribute("data-projects-view"), "restored collection view preferences");
          const viewsRestored = Object.entries(expectedViews).every(([scope, mode]) =>
            document.documentElement.getAttribute("data-" + scope + "-view") === mode &&
            Array.from(document.querySelectorAll('[data-collection-scope="' + scope + '"] [data-view-mode="' + mode + '"]'))
              .every((button) => button.getAttribute("aria-pressed") === "true"));
          const storage = window.CatHan.storage;
          const projectApi = window.CatHan.project;
          const projectId = ${JSON.stringify(result.confirmationProjectId)};
          projectTile().querySelector("button.primary").click();
          await waitFor(() => document.querySelector(".file-card .file-open"), "confirmation file");
          document.querySelector(".file-card .file-open").click();
          await waitFor(() => document.querySelectorAll("#segmentBody .target-editor").length === 2, "confirmation editor");
          const targets = ["Bir <g id='friend'>arkadaşım</g> var.", "Arkadaşlarım var."];
          for (let index = 0; index < targets.length; index++) {
            const field = document.querySelectorAll("#segmentBody .target-editor")[index];
            field.click();
          field.focus();
            field.value = targets[index];
            field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: targets[index] }));
            document.querySelector("#confirmBtn").click();
            await waitFor(() => !document.querySelector("#confirmBtn").disabled, "confirmation completion");
            // Let any accidental recovery autosave fire before the next command.
            await new Promise((resolve) => setTimeout(resolve, 650));
          }
          await storage.flushMutations();
          const confirmedSegments = await projectApi.getProjectSegments(projectId);
          const passed = confirmedSegments.length === 2 &&
            confirmedSegments.every((record, index) => record.status === "confirmed" && record.target === targets[index]) &&
            !(await storage.getAll("conflictCopies")).length &&
            !document.querySelector("#saveStatus").textContent.trim();
          const field = document.querySelectorAll("#segmentBody .target-editor")[0];
          field.click();
          field.focus();
          await waitFor(() => field.closest("tr").classList.contains("active"), "active protected-tag segment");
          const original = targets[0];
          const token = "<g id='friend'>";
          const tagStart = original.indexOf(token);
          field.setSelectionRange(tagStart + 3, tagStart + 3);
          // A noncancelable IME/autocorrect-style input must never reach autosave
          // with damaged tag contents, even if beforeinput was not available.
          field.value = original.replace("id='friend'", "id='changed'");
          field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", isComposing: true }));
          const partialEditBlocked = field.value === original;
          field.setSelectionRange(tagStart, tagStart + token.length);
          const cut = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "deleteByCut" });
          if (field.dispatchEvent(cut)) {
            field.setRangeText("", field.selectionStart, field.selectionEnd, "end");
            field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteByCut" }));
          }
          const wholeTagRemoved = field.value === original.replace(token, "");
          // Move the complete token through plain-text paste, then keep editing
          // the surrounding translation without making the token editable.
          field.setSelectionRange(0, 0);
          const paste = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertFromPaste", data: token });
          if (field.dispatchEvent(paste)) {
            field.setRangeText(token, field.selectionStart, field.selectionEnd, "end");
            field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: token }));
          }
          const movedTarget = token + original.replace(token, "");
          const wholeTagMoved = field.value === movedTarget;
          field.value += " Yeni.";
          field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: " Yeni." }));
          document.querySelector("#confirmBtn").click();
          await waitFor(() => !document.querySelector("#confirmBtn").disabled, "confirmation after protected-tag editing");
          await new Promise((resolve) => setTimeout(resolve, 650));
          const editedSegments = await projectApi.getProjectSegments(projectId);
          const tagEditingPassed = partialEditBlocked && wholeTagRemoved && wholeTagMoved &&
            editedSegments[0]?.target === movedTarget + " Yeni." && editedSegments[0]?.status === "confirmed" &&
            !(await storage.getAll("conflictCopies")).length && !document.querySelector("#saveStatus").textContent.trim();
          return { confirmationPassed: passed, tagEditingPassed, viewsRestored,
            tagEditingProbe: { partialEditBlocked, wholeTagRemoved, wholeTagMoved,
              finalTarget: editedSegments[0]?.target, finalStatus: editedSegments[0]?.status,
              notice: document.querySelector("#saveStatus").textContent } };
        })()`,
        true
      );
      result.workflowProbe.editorConfirmationPassed = editorWorkflow.confirmationPassed;
      result.workflowProbe.protectedTagEditingPassed = editorWorkflow.tagEditingPassed;
      result.tagEditingProbe = editorWorkflow.tagEditingProbe;
      result.collectionViewProbe.restored = editorWorkflow.viewsRestored;
      // Drive Chromium's native key handling as well as synthetic input events.
      // The hidden smoke window does not require taking focus from the user.
      await mainWindow.webContents.executeJavaScript(
        `(async () => {
        const field = document.querySelector("#segmentBody .target-editor");
        field.click();
        field.focus();
        const deadline = Date.now() + 3000;
        while (!field.closest("tr").classList.contains("active")) {
          if (Date.now() >= deadline) throw new Error("Protected-tag row did not activate");
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        field.setSelectionRange("<g id='friend'>".length, "<g id='friend'>".length);
        window.__desktopKeyProbe = [];
        for (const eventType of ["keydown", "beforeinput", "input"]) field.addEventListener(eventType,
          (event) => window.__desktopKeyProbe.push({ type: event.type, key: event.key, inputType: event.inputType }));
      })()`,
        true
      );
      mainWindow.webContents.debugger.attach("1.3");
      try {
        for (const type of ["keyDown", "keyUp"]) {
          await mainWindow.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
            type,
            key: "Backspace",
            code: "Backspace",
            windowsVirtualKeyCode: 8
          });
        }
        result.nativeTagDeletionProbe = await mainWindow.webContents.executeJavaScript(
          `(async () => {
          const expected = ${JSON.stringify(editorWorkflow.tagEditingProbe.finalTarget)}.replace("<g id='friend'>", "");
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline) {
            if (document.querySelector("#segmentBody .target-editor").value === expected) return { passed: true };
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          return { passed: false, value: document.querySelector("#segmentBody .target-editor").value,
            events: window.__desktopKeyProbe, activeElement: document.activeElement?.tagName };
        })()`,
          true
        );
        result.workflowProbe.nativeTagDeletionPassed = result.nativeTagDeletionProbe.passed;
        result.tagSuggestionProbe = await mainWindow.webContents.executeJavaScript(
          `(async () => {
          const field = document.querySelector("#segmentBody .target-editor");
          field.setSelectionRange(4, 4);
          const before = field.value;
          const suggestionDeadline = Date.now() + 3000;
          while (!field.closest("tr").querySelector(".tag-tray button")) {
            if (Date.now() >= suggestionDeadline) throw new Error("Missing tag suggestion did not appear after deletion");
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          field.closest("tr").querySelector(".tag-tray button").click();
          const token = "<g id='friend'>";
          const expected = before.slice(0, 4) + token + before.slice(4);
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline) {
            const current = document.querySelector("#segmentBody .target-editor");
            if (current.value === expected && document.activeElement === current) {
              window.__inlineTagExpected = expected.slice(0, 4 + token.length) + "TEST" + expected.slice(4 + token.length);
              await new Promise(resolve => setTimeout(resolve, 100));
              window.__inlineDebug = [];
              for(const type of ["beforeinput", "input", "focus", "blur"]) current.addEventListener(type, () => window.__inlineDebug.push({type, start:current.selectionStart, node:document.getSelection()?.anchorNode?.nodeName, offset:document.getSelection()?.anchorOffset}));
              return { passed: current.selectionStart === 4 + token.length && current.selectionEnd === 4 + token.length, start:current.selectionStart, node:document.getSelection()?.anchorNode?.nodeName, offset:document.getSelection()?.anchorOffset };
            }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          return { passed: false };
        })()`,
          true
        );
        await mainWindow.webContents.debugger.sendCommand("Input.insertText", { text: "TEST" });
        result.nativeInlineTypingProbe = await mainWindow.webContents.executeJavaScript(
          `(() => {
          const field = document.querySelector("#segmentBody .target-editor");
          const chips = Array.from(field.querySelectorAll(".target-protected-tag"));
          const greenChips = chips.length === 2 && chips.every(chip =>
            chip.contentEditable === "false" && getComputedStyle(chip).backgroundColor === "rgb(224, 244, 233)");
          return { passed: field.value === window.__inlineTagExpected && greenChips,
            value: field.value, expected: window.__inlineTagExpected, greenChips, events: window.__inlineDebug };
        })()`,
          true
        );
        result.workflowProbe.tagSuggestionCaretPassed = result.tagSuggestionProbe.passed;
        result.workflowProbe.nativeInlineTypingPassed = result.nativeInlineTypingProbe.passed;
        result.inlineClipboardProbe = await mainWindow.webContents.executeJavaScript(
          `(() => {
          const field = document.querySelector("#segmentBody .target-editor");
          const original = field.value;
          const token = "<g id='friend'>";
          const start = original.indexOf(token);
          field.setSelectionRange(start, start + token.length);
          const clipboard = new DataTransfer();
          field.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: clipboard }));
          const copiedRawMarkup = clipboard.getData("text/plain") === token;
          field.dispatchEvent(new ClipboardEvent("cut", { bubbles: true, cancelable: true, clipboardData: clipboard }));
          const cutWholeTag = field.value === original.replace(token, "");
          clipboard.setData("text/html", '<img src="invalid" onerror="window.__unsafeInlinePaste = true">');
          field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
          return { passed: copiedRawMarkup && cutWholeTag && field.value === original &&
            !field.querySelector("img") && !window.__unsafeInlinePaste, copiedRawMarkup, cutWholeTag };
        })()`,
          true
        );
        result.workflowProbe.inlineClipboardPassed = result.inlineClipboardProbe.passed;
        await mainWindow.webContents.debugger.sendCommand("Input.imeSetComposition", {
          text: "ığ",
          selectionStart: 2,
          selectionEnd: 2
        });
        result.inlineCompositionProbe = await mainWindow.webContents.executeJavaScript(
          `(() => {
          const field = document.querySelector("#segmentBody .target-editor");
          return { passed: field.querySelectorAll('.target-protected-tag[contenteditable="false"]').length === 2 &&
            field.value.includes("<g id='friend'>ığTEST") };
        })()`,
          true
        );
        await mainWindow.webContents.debugger.sendCommand("Input.insertText", { text: "ığ" });
        result.workflowProbe.inlineCompositionPassed = result.inlineCompositionProbe.passed;
        result.sourceTagSuggestionProbe = await mainWindow.webContents.executeJavaScript(
          `(async () => {
          const field = document.querySelector("#segmentBody .target-editor");
          const before = field.value;
          field.setSelectionRange(before.length, before.length);
          field.closest("tr").querySelector(".source-cell button").click();
          const expected = before + "<g id='friend'>";
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline) {
            const current = document.querySelector("#segmentBody .target-editor");
            if (current.value === expected && document.activeElement === current) return {
              passed: current.selectionStart === expected.length && current.selectionEnd === expected.length,
              before, after: expected };
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          return { passed: false };
        })()`,
          true
        );
        result.workflowProbe.sourceTagSuggestionPassed = result.sourceTagSuggestionProbe.passed;
        for (const key of ["z", "y"]) {
          for (const type of ["keyDown", "keyUp"])
            await mainWindow.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
              type,
              key: "z",
              code: "KeyZ",
              modifiers: key === "z" ? 2 : 10,
              windowsVirtualKeyCode: 90
            });
          const expected = key === "z" ? result.sourceTagSuggestionProbe.before : result.sourceTagSuggestionProbe.after;
          result.workflowProbe[key === "z" ? "inlineUndoPassed" : "inlineRedoPassed"] =
            await mainWindow.webContents.executeJavaScript(
              `(async () => {
              const deadline = Date.now() + 3000;
              while (Date.now() < deadline) {
                const stored = await window.CatHan.project.getProjectSegments(${JSON.stringify(result.confirmationProjectId)});
                if (document.querySelector("#segmentBody .target-editor").value === ${JSON.stringify(expected)} &&
                  stored.some(segment => segment.target === ${JSON.stringify(expected)}) &&
                  !/^(Undo|Redid) protected-tag insertion$/.test(document.querySelector("#saveStatus").textContent) &&
                  document.activeElement === document.querySelector("#segmentBody .target-editor")) return true;
                await new Promise(resolve => setTimeout(resolve, 25));
              }
              return false;
            })()`,
              true
            );
        }
        if (process.env.LOOPCAT_DESKTOP_SMOKE_SCREENSHOT) {
          await new Promise((resolve) => {
            setTimeout(resolve, 300);
          });
          const capture = await mainWindow.webContents.capturePage();
          fs.writeFileSync(process.env.LOOPCAT_DESKTOP_SMOKE_SCREENSHOT, capture.toPNG());
        }
      } finally {
        mainWindow.webContents.debugger.detach();
      }
      await mainWindow.webContents.executeJavaScript(
        `(async () => {
        document.querySelector("#projectsViewBtn").click();
        const deadline = Date.now() + 10000;
        while (document.querySelector("#projectsView").classList.contains("hidden")) {
          if (Date.now() >= deadline) throw new Error("Timed out leaving confirmation editor");
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await window.CatHan.project.deleteProject(${JSON.stringify(result.confirmationProjectId)});
      })()`,
        true
      );
      const missing = [];
      if (!result.workflowProbe.tagSuggestionCaretPassed) missing.push("caret after suggested tag");
      if (!result.workflowProbe.nativeInlineTypingPassed) missing.push("green protected chips during native typing");
      for (const probe of [
        "inlineClipboardPassed",
        "inlineCompositionPassed",
        "sourceTagSuggestionPassed",
        "inlineUndoPassed",
        "inlineRedoPassed"
      ]) {
        if (!result.workflowProbe[probe]) missing.push(probe);
      }
      for (const [key, label] of [
        ["hasAppShell", ".app-shell"],
        ["hasWorkspace", "#workspace"],
        ["hasProjectsView", "#projectsView"],
        ["hasProjectList", "#projectList"],
        ["hasSaveStatus", "#saveStatus"],
        ["hasNewProjectButton", "#newProjectBtn"]
      ]) {
        if (!result?.[key]) missing.push(label);
      }
      if (!result?.storageProbe?.wroteAndRead) missing.push("IndexedDB write/read");
      if (!result?.storageProbe?.cleanedUp) missing.push("IndexedDB cleanup");
      if (!result?.projectProbe?.createdProject) missing.push("project creation");
      if (!result?.newProjectDialogOpened) missing.push("New Project button opens its dialog");
      if (!result?.projectProbe?.appendedSegment) missing.push("segment creation");
      if (!result?.projectProbe?.savedTarget) missing.push("segment target save");
      if (!result?.projectProbe?.readBackTarget) missing.push("segment target readback");
      if (!result?.projectProbe?.cleanedUp) missing.push("project cleanup");
      if (!result?.workflowProbe?.htmlImported) missing.push("HTML localization import");
      if (!result?.workflowProbe?.htmlSavedTarget) missing.push("HTML target save");
      if (!result?.workflowProbe?.htmlTargetExported) missing.push("HTML target export");
      if (!result?.workflowProbe?.xliffImported) missing.push("XLIFF import");
      if (!result?.workflowProbe?.xliffTargetExported) missing.push("XLIFF target export");
      if (!result?.workflowProbe?.xliff22HandoffExported) missing.push("XLIFF 2.2 handoff export");
      if (!result?.workflowProbe?.docxImported) missing.push("DOCX source import");
      if (!result?.workflowProbe?.docxTargetExported) missing.push("DOCX target export");
      if (!result?.workflowProbe?.bilingualDocxGenerated) missing.push("bilingual DOCX generation");
      if (!result?.workflowProbe?.backupIncludesSavedTargets) missing.push("backup includes saved targets");
      if (!result?.workflowProbe?.editorConfirmationPassed)
        missing.push("two typed segments confirm without save conflicts");
      if (!result?.workflowProbe?.protectedTagEditingPassed)
        missing.push("active target tags stay immutable while whole tags can be moved");
      if (!result?.workflowProbe?.nativeTagDeletionPassed)
        missing.push("native Backspace removes a whole protected tag");
      if (!result?.collectionViewProbe?.saved || !result?.collectionViewProbe?.restored)
        missing.push("card/list choices persist across reload for every collection scope");
      if (!result?.appShellAssetProbe?.index?.fetchOk) missing.push("packaged index.html fetch");
      if (!result?.appShellAssetProbe?.index?.includesExpectedText) missing.push("packaged index.html content");
      if (!result?.appShellAssetProbe?.liquidGlassCss?.fetchOk) missing.push("packaged Liquid Glass stylesheet fetch");
      if (!result?.appShellAssetProbe?.liquidGlassCss?.includesExpectedText)
        missing.push("packaged Liquid Glass stylesheet content");
      if (!result?.appShellAssetProbe?.semanticTokens?.fetchOk)
        missing.push("packaged semantic token stylesheet fetch");
      if (!result?.appShellAssetProbe?.semanticTokens?.includesExpectedText)
        missing.push("packaged semantic token stylesheet content");
      if (!result?.appShellAssetProbe?.liquidGlassIcon?.fetchOk) missing.push("packaged LoopCAT SVG icon fetch");
      if (!result?.appShellAssetProbe?.app?.fetchOk) missing.push("packaged app.js fetch");
      if (!result?.appShellAssetProbe?.app?.includesExpectedText) missing.push("packaged app.js content");
      if (!result?.appShellAssetProbe?.serviceWorker?.fetchOk) missing.push("packaged service-worker.js fetch");
      if (!result?.appShellAssetProbe?.serviceWorker?.includesExpectedText)
        missing.push("packaged service-worker.js content");
      if (!result?.appShellAssetProbe?.assetManifest?.fetchOk) missing.push("packaged production asset manifest fetch");
      if (!result?.appShellAssetProbe?.assetManifest?.includesExpectedText)
        missing.push("packaged production asset manifest content");
      if (!result?.appShellAssetProbe?.catWorker?.fetchOk) missing.push("packaged CAT worker fetch");
      if (!result?.appShellAssetProbe?.catWorker?.includesExpectedText) missing.push("packaged CAT worker content");
      if (!result?.appShellAssetProbe?.testRunnerBlocked) missing.push("test runner excluded from desktop protocol");
      if (!result?.i18nProbe?.runtimeReady) missing.push("i18n runtime");
      if (result?.i18nProbe?.storageLabel !== "Workspace") missing.push("workspace i18n label");
      if (result?.i18nProbe?.confirmedLabel !== "confirmed") missing.push("confirmed i18n label");
      if (result?.i18nProbe?.workspaceSummaryText === "workspace.menu.summary")
        missing.push("raw workspace i18n key hidden");
      if (!result?.tmPretranslateDialogProbe?.available)
        missing.push("TM pretranslation threshold dialog availability");
      if (!result?.tmPretranslateDialogProbe?.opened) missing.push("TM pretranslation threshold dialog open");
      if (!result?.tmPretranslateDialogProbe?.closed) missing.push("TM pretranslation threshold dialog close");
      for (const storeName of ["projects", "segments", "appMeta"]) {
        if (!result?.storageProbe?.objectStores?.includes(storeName)) missing.push(`IndexedDB store ${storeName}`);
      }
      if (result?.title !== "LoopCAT") missing.push("document title LoopCAT");
      if (result?.url !== `${APP_SCHEME}://${APP_HOST}/index.html`) missing.push("loopcat app-shell URL");
      if (result?.visualProbe?.brandName !== "LoopCAT") missing.push("workspace brand heading");
      if (!result?.visualProbe?.workspaceStylesLoaded) missing.push("workspace redesign stylesheets");
      if (!result?.visualProbe?.liquidGlassBodyClass) missing.push("Liquid Glass body class");
      if (!result?.visualProbe?.liquidGlassStyleSheetLoaded) missing.push("Liquid Glass stylesheet application");
      if (String(result?.visualProbe?.canvasColor || "").toLowerCase() !== "#f7f7f2")
        missing.push("semantic canvas token");
      if (String(result?.visualProbe?.accentColor || "").toLowerCase() !== "#086959")
        missing.push("semantic accent token");
      if (String(result?.visualProbe?.topbarBackdropFilter || "").toLowerCase() !== "none")
        missing.push("restrained topbar material");
      if (result?.visualProbe?.newProjectBackground !== "rgb(8, 105, 89)")
        missing.push("semantic primary action color");
      if (!result?.visualProbe?.noPageOverflow) missing.push("packaged app page overflow");
      let screenshotFile = "";
      if (!missing.length && DESKTOP_SMOKE_SCREENSHOT_FILE) {
        const screenshot = await mainWindow.webContents.capturePage();
        fs.mkdirSync(path.dirname(DESKTOP_SMOKE_SCREENSHOT_FILE), { recursive: true });
        fs.writeFileSync(DESKTOP_SMOKE_SCREENSHOT_FILE, screenshot.toPNG());
        screenshotFile = DESKTOP_SMOKE_SCREENSHOT_FILE;
      }
      clearTimeout(timeout);
      finishOnce(missing.length ? 1 : 0, {
        ok: missing.length === 0,
        reason: missing.length ? "missing-runtime-ui" : "desktop-smoke-pass",
        missing,
        screenshotFile,
        desktopRuntime: desktopRuntime(),
        result
      });
    } catch (error) {
      clearTimeout(timeout);
      finishOnce(1, {
        ok: false,
        reason: "probe-failed",
        error: error?.stack || error?.message || String(error),
        desktopRuntime: desktopRuntime()
      });
    }
  });

  mainWindow.webContents.once("render-process-gone", (_event, details) => {
    clearTimeout(timeout);
    finishOnce(1, {
      ok: false,
      reason: "render-process-gone",
      details,
      desktopRuntime: desktopRuntime()
    });
  });
}

const spellingSource = DEVELOPMENT_FILES.has("config/production-assets.js")
  ? require(DEVELOPMENT_FILES.get("config/production-assets.js")).spellingSource
  : packagedSpellingSource;

function isSpellingDownload(details, source = spellingSource) {
  if (!source || !source.startsWith("https://") || !source.endsWith("/") || details.method !== "GET") return false;
  return details.url.startsWith(source) && /^(?:index\.json|packs\/[0-9a-f]{64}\.spellpack)$/.test(details.url.slice(source.length));
}

function configureNetworkBoundaries() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedNetworkRequest(details.url) && !isSpellingDownload(details) });
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (isAllowedOpusCatRuntimeUrl(details.url)) {
      callback({ responseHeaders: opusCatCorsResponseHeaders(details.responseHeaders) });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

function configurePermissions() {
  const allowedPermissions = new Set(["fileSystem"]);
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details = {}) => {
    callback(
      Boolean(isLoopcatOrigin(details.requestingUrl || webContents.getURL()) && allowedPermissions.has(permission))
    );
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return Boolean(isLoopcatOrigin(requestingOrigin || webContents.getURL()) && allowedPermissions.has(permission));
  });
}

function setProjectSpellCheckerLanguages(preferredLanguages = [], ses = session?.defaultSession) {
  const requested = Array.isArray(preferredLanguages) ? preferredLanguages : [preferredLanguages];
  const normalizedRequested = requested.map(canonicalSpellCheckerLanguageCode).filter(Boolean);
  if (!ses) {
    return { ok: false, requestedLanguages: normalizedRequested, activeLanguages: [], reason: "session-unavailable" };
  }
  if (typeof ses.setSpellCheckerEnabled === "function") ses.setSpellCheckerEnabled(true);
  if (process.platform === "darwin") {
    return { ok: true, requestedLanguages: normalizedRequested, activeLanguages: [], reason: "macos-native-auto" };
  }
  const available = Array.isArray(ses.availableSpellCheckerLanguages) ? ses.availableSpellCheckerLanguages : [];
  const selected = selectSpellCheckerLanguages(normalizedRequested, available);
  if (!selected.length) {
    if (typeof ses.setSpellCheckerEnabled === "function") ses.setSpellCheckerEnabled(false);
    return { ok: false, requestedLanguages: normalizedRequested, activeLanguages: [], reason: "unsupported-language" };
  }
  try {
    ses.setSpellCheckerLanguages?.(selected);
    return { ok: true, requestedLanguages: normalizedRequested, activeLanguages: selected, reason: "set" };
  } catch (error) {
    return {
      ok: false,
      requestedLanguages: normalizedRequested,
      activeLanguages: [],
      reason: error?.message || "set-failed"
    };
  }
}

function spellCheckerInfo(ses = session?.defaultSession) {
  if (!ses) return { supported: false, enabled: false, languages: [], availableLanguages: [] };
  return {
    supported: true,
    enabled:
      typeof ses.isSpellCheckerEnabled === "function" ? ses.isSpellCheckerEnabled() : Boolean(ses.spellCheckerEnabled),
    languages: typeof ses.getSpellCheckerLanguages === "function" ? ses.getSpellCheckerLanguages() : [],
    availableLanguages: Array.isArray(ses.availableSpellCheckerLanguages) ? ses.availableSpellCheckerLanguages : []
  };
}

function configureSpellChecker() {
  const ses = session?.defaultSession;
  if (!ses) return;
  if (typeof ses.setSpellCheckerEnabled === "function") ses.setSpellCheckerEnabled(true);
  if (typeof ses.setSpellCheckerDictionaryDownloadURL === "function") {
    try {
      ses.setSpellCheckerDictionaryDownloadURL(SPELLCHECKER_DICTIONARY_DOWNLOAD_URL);
    } catch (error) {
      console.warn("LoopCAT could not pin the spellchecker dictionary download URL.", error);
    }
  }
}

function configureSpellCheckerBridge() {
  if (!ipcMain?.handle) return;
  ipcMain.handle("loopcat:edit-spelling-selection", (event, action) => {
    if (!isAllowedDesktopBridgeRequest(event) || !event.sender.isFocused()) return false;
    if (action === "copy") event.sender.copy();
    else if (action === "paste") event.sender.paste();
    else return false;
    return true;
  });
  ipcMain.handle("loopcat:set-spellchecker-languages", (event, languages) => {
    if (!isAllowedDesktopBridgeRequest(event)) return { ok: false, activeLanguages: [], reason: "rejected-origin" };
    return setProjectSpellCheckerLanguages(languages);
  });
  ipcMain.handle("loopcat:get-spellchecker-info", (event) =>
    isAllowedDesktopBridgeRequest(event)
      ? spellCheckerInfo()
      : { supported: false, enabled: false, languages: [], availableLanguages: [] }
  );
}

function buildSpellCheckerContextMenuTemplate(params = {}) {
  if (!params.isEditable) return [];
  const suggestions = Array.from(new Set(params.dictionarySuggestions || []))
    .map((suggestion) => String(suggestion || "").trim())
    .filter(Boolean)
    .slice(0, 6);
  const template = [];
  if (params.misspelledWord) {
    if (suggestions.length) {
      suggestions.forEach((suggestion) => {
        template.push({ label: suggestion, spellcheckReplacement: suggestion });
      });
    } else {
      template.push({ label: "No spelling suggestions", enabled: false });
    }
    template.push({ type: "separator" });
    template.push({
      label: nativeUi.translate('Add "{word}" to dictionary', { word: String(params.misspelledWord).slice(0, 40) }),
      spellcheckAddWord: String(params.misspelledWord)
    });
    template.push({ type: "separator" });
  }
  template.push(
    { role: "undo" },
    { role: "redo" },
    { type: "separator" },
    { role: "cut" },
    { role: "copy" },
    { role: "paste" },
    { role: "selectAll" }
  );
  return nativeUi.menu(template);
}

function attachSpellCheckerContextMenu(mainWindow) {
  if (!mainWindow?.webContents?.on || !Menu?.buildFromTemplate) return;
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const template = buildSpellCheckerContextMenuTemplate(params).map((item) => {
      if (item.spellcheckReplacement) {
        return {
          label: item.label,
          click: () => mainWindow.webContents.replaceMisspelling(item.spellcheckReplacement)
        };
      }
      if (item.spellcheckAddWord) {
        return {
          label: item.label,
          click: () => mainWindow.webContents.session.addWordToSpellCheckerDictionary(item.spellcheckAddWord)
        };
      }
      return item;
    });
    if (!template.length) return;
    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });
}

function createRendererWebPreferences(options = {}) {
  const isPackaged = Boolean(options.isPackaged);
  return {
    contextIsolation: true,
    preload: DESKTOP_PRELOAD,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: DESKTOP_RENDERER_SANDBOX_DEFAULT,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    enableWebSQL: false,
    spellcheck: true,
    navigateOnDragDrop: false,
    devTools: !isPackaged
  };
}

function createWindow(resourceHash = "", resourceType = "", initialHash = "") {
  const mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: resourceHash ? 760 : 1080,
    minHeight: resourceHash ? 540 : 680,
    show: !DESKTOP_SMOKE_MODE,
    backgroundColor: electronRuntime.nativeTheme?.shouldUseDarkColors ? "#15211e" : "#f7f7f2",
    title: resourceHash ? `${resourceType === "tm" ? "Translation memory" : "Termbase"} — LoopCAT` : "LoopCAT",
    webPreferences: createRendererWebPreferences({ isPackaged: Boolean(app?.isPackaged) })
  });
  const rendererId = mainWindow.webContents.id;
  if (!resourceHash) libraryWindow = mainWindow;
  mainWindow.once("closed", () => {
    if (libraryWindow === mainWindow) libraryWindow = null;
    rendererRecoveryRequests.delete(rendererId);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (openBundledGuide(url, mainWindow)) return { action: "deny" };
    openExternalUrl(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppNavigationUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url);
  });
  attachSpellCheckerContextMenu(mainWindow);
  if (!DESKTOP_SMOKE_MODE || DESKTOP_RESOURCE_SMOKE_MODE)
    persistenceClosers.set(
      mainWindow,
      attachPersistenceClose(mainWindow, {
        ipcMain,
        dialog: electronRuntime.dialog,
        isAllowedRequest: isAllowedDesktopBridgeRequest,
        translate: nativeUi.translate
      })
    );

  if (DESKTOP_SMOKE_MODE && !resourceHash && process.env.LOOPCAT_DESKTOP_SMOKE_EXTERNAL !== "1") {
    if (DESKTOP_RESOURCE_SMOKE_MODE) {
      if (!resourceSmokeStarted) {
        resourceSmokeStarted = true;
        require("./resource-editor-smoke.cjs").attachResourceEditorSmoke(mainWindow, {
          BrowserWindow,
          timeoutMs: DESKTOP_SMOKE_TIMEOUT_MS,
          runtimeStatus: desktopRuntimeStatus,
          finish: finishDesktopSmoke
        });
      }
    } else attachDesktopSmokeProbe(mainWindow);
  } else {
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
      console.error("LoopCAT renderer exited unexpectedly.", details);
      rendererRecoveryRequests.add(rendererId);
      if (!mainWindow.isDestroyed()) mainWindow.reload();
    });
  }
  mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html${resourceHash || initialHash}`);
  return mainWindow;
}

function focusLibraryWindow(options = {}) {
  if (!app.isReady()) {
    void app.whenReady().then(() => focusLibraryWindow(options));
    return;
  }
  const previous = libraryWindow && !libraryWindow.isDestroyed() ? libraryWindow : null;
  const existing = previous || createWindow("", "", options.resources ? "#resources" : "");
  if (!DESKTOP_SMOKE_MODE) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
  }
  if (previous && options.resources) existing.webContents.send("loopcat:resource-library-open");
}

function boot() {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on("second-instance", focusLibraryWindow);
  registerPrivilegedSchemes();
  app.whenReady().then(() => {
    registerAppProtocol();
    configureNetworkBoundaries();
    configurePermissions();
    configureSpellChecker();
    configureSpellCheckerBridge();
    resourceEditorWindows = createResourceEditorWindows({
      createWindow,
      ...(DESKTOP_SMOKE_MODE ? { focusWindow: () => {} } : {})
    });
    configureDesktopBridge();
    nativeUi.setLocale(app.getLocale?.() || "en-US");
    createApplicationMenu();
    createWindow();

    app.on("activate", focusLibraryWindow);
    if (!DESKTOP_SMOKE_MODE || DESKTOP_RESOURCE_SMOKE_MODE) {
      const quitting = createQuitCoordinator({
        windows: () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()),
        closeWindow: (window) => {
          const closer = persistenceClosers.get(window);
          if (closer) return closer.close();
          return new Promise((resolve) => {
            window.once("closed", () => resolve(true));
            window.close();
          });
        },
        quit: () => app.quit()
      });
      app.on("before-quit", quitting.beforeQuit);
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}

if (app?.whenReady && protocol?.registerSchemesAsPrivileged) boot();

module.exports = {
  APP_SCHEME,
  APP_HOST,
  APP_ROOT,
  SPELLCHECKER_DICTIONARY_DOWNLOAD_URL,
  OPENAI_RESPONSES_URL,
  OPENAI_MODELS_URL,
  ALLOWED_EXTERNAL_HOSTS,
  LOCAL_AI_RUNTIME_HOSTS,
  LOCAL_AI_RUNTIME_PORTS,
  LOCAL_AI_RUNTIME_PATHS,
  OPUS_CAT_RUNTIME_PORT,
  OPUS_CAT_RUNTIME_ACTION_QUERY_KEYS,
  OLLAMA_CLOUD_HOST,
  OLLAMA_CLOUD_API_PATHS,
  GEMINI_HOST,
  GEMINI_API_PATHS,
  ANTHROPIC_HOST,
  ANTHROPIC_API_PATHS,
  COHERE_HOST,
  COHERE_API_PATHS,
  AZURE_OPENAI_HOST_SUFFIXES,
  AZURE_OPENAI_API_PATHS,
  HOSTED_OPENAI_COMPATIBLE_API_PATHS,
  SPELLCHECKER_LANGUAGE_FALLBACKS,
  ALLOWED_APP_FILES,
  normalizeAppRelativePath,
  canonicalSpellCheckerLanguageCode,
  spellCheckerLanguageCandidates,
  selectSpellCheckerLanguages,
  setProjectSpellCheckerLanguages,
  spellCheckerInfo,
  buildSpellCheckerContextMenuTemplate,
  isAllowedAppPath,
  resolveAppFile,
  isAllowedOpenAiResponsesUrl,
  isAllowedLocalAiRuntimeUrl,
  isAllowedOpusCatRuntimeUrl,
  isAllowedOllamaCloudUrl,
  isAllowedGeminiUrl,
  isAllowedAnthropicUrl,
  isAllowedCohereUrl,
  isAllowedDeepLUrl,
  isAllowedAzureOpenAiHost,
  isAllowedAzureOpenAiUrl,
  isAllowedHostedOpenAiCompatibleUrl,
  isAllowedNetworkRequest,
  isSpellingDownload,
  opusCatCorsResponseHeaders,
  isLoopcatUrl,
  isLoopcatOrigin,
  isAllowedAppNavigationUrl,
  isBundledGuideUrl,
  isExternalHttpsUrl,
  lmStudioCliCandidates,
  runLmStudioStartCommand,
  startLmStudioServerFromDesktop,
  desktopCreatorIdentity,
  desktopRuntimeStatus,
  createRendererWebPreferences
};
