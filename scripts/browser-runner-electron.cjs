const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const timeoutMs = Number(process.env.LOOPCAT_BROWSER_TEST_TIMEOUT_MS || 10 * 60 * 1000);
const runnerUserDataDir = path.join(os.tmpdir(), `loopcat-browser-runner-${process.pid}-${Date.now()}`);
const productionRendererRoot = path.join(root, ".cache", "renderer", "production");
const testRendererRoot = path.join(root, ".cache", "renderer", "test");
const { offlineAssets } = require(path.join(productionRendererRoot, "config", "production-assets.js"));
const generatedFiles = new Map([
  ["index.html", path.join(productionRendererRoot, "index.html")],
  ["desktop-index.html", path.join(productionRendererRoot, "desktop-index.html")],
  ["config/production-assets.js", path.join(productionRendererRoot, "config", "production-assets.js")],
  ["renderer-test/index.html", path.join(testRendererRoot, "index.html")]
]);
for (const asset of JSON.parse(
  require("node:fs").readFileSync(path.join(productionRendererRoot, "assets.json"), "utf8")
)) {
  generatedFiles.set(asset, path.join(productionRendererRoot, asset));
}
for (const asset of JSON.parse(require("node:fs").readFileSync(path.join(testRendererRoot, "assets.json"), "utf8"))) {
  generatedFiles.set(`renderer-test/${asset}`, path.join(testRendererRoot, asset));
}
const standaloneTestDependencies = [
  "ai.js",
  "ai-command-domain.js",
  "analysis.js",
  "protected-tags.js",
  "docx.js",
  "localization.js",
  "project.js",
  "qa.js",
  "quality.js",
  "src/ai/providers/anthropic-provider-adapter.js",
  "src/ai/providers/cohere-provider-adapter.js",
  "src/ai/providers/deepl-provider-adapter.js",
  "src/ai/providers/groq-provider-adapter.js",
  "src/ai/providers/gemini-provider-adapter.js",
  "src/ai/providers/hosted-provider-adapters.js",
  "src/ai/providers/install-extracted-providers.js",
  "src/ai/providers/install-extracted-providers-eager.js",
  "src/ai/providers/native-chat-provider-adapters.js",
  "src/ai/providers/native-openai-provider-adapters.js",
  "src/ai/providers/openai-compatible-hosted-provider-adapter.js",
  "src/ai/providers/openai-compatible-provider-adapter.js",
  "src/ai/providers/ollama-provider-adapter.js",
  "src/ai/providers/opus-cat-provider-adapter.js",
  "src/ai/providers/perplexity-provider-adapter.js",
  "src/ai/providers/openai-responses-provider-adapter.js",
  "src/ai/providers/provider-contract.js",
  "storage.js",
  "tbx.js",
  "termbase.js",
  "tm.js",
  "tmx.js",
  "validation.js",
  "worker-client.js",
  "workspace-storage.js",
  "xliff.js"
];
const mimeTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"]
]);
const allowedFiles = new Set([
  ...offlineAssets,
  ...standaloneTestDependencies,
  "LICENSE",
  "NOTICE",
  "test-runner.html",
  "reliability-test.html",
  "security-policy-test.html",
  "offline-shell-test.html",
  "smoke-test.html",
  "regression-test.html",
  "workspace-storage-test.html",
  "package-roundtrip-test.html",
  "large-project-test.html",
  ...generatedFiles.keys()
]);

let server = null;
let windowRef = null;
let finished = false;
let lastTitle = "";

app.disableHardwareAcceleration();
if (process.env.LOOPCAT_BROWSER_RUNNER_NO_SANDBOX === "1") {
  app.commandLine.appendSwitch("no-sandbox");
}
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-dev-shm-usage");
app.setPath("userData", runnerUserDataDir);
app.once("will-quit", () => {
  fs.rm(runnerUserDataDir, { recursive: true, force: true }).catch(() => {});
});

function send(message) {
  process.stdout.write(`${message}\n`);
}

function finish(code, message) {
  if (finished) return;
  finished = true;
  if (message) (code === 0 ? send : (line) => process.stderr.write(`${line}\n`))(message);
  process.exitCode = code;
  const exit = () => {
    if (windowRef && !windowRef.isDestroyed()) windowRef.destroy();
    app.exit(code);
  };
  if (server) {
    const closingServer = server;
    server = null;
    closingServer.close(exit);
  } else {
    exit();
  }
}

function safePathname(requestUrl) {
  const url = new URL(requestUrl || "/", "http://127.0.0.1");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const relativePath = path.posix.normalize(pathname.replace(/^\/+/, "").replaceAll("\\", "/"));
  if (!allowedFiles.has(relativePath)) return "";
  if (generatedFiles.has(relativePath)) return generatedFiles.get(relativePath);
  const resolved = path.resolve(root, relativePath);
  const rootWithSeparator = `${root}${path.sep}`;
  if (resolved !== root && !resolved.startsWith(rootWithSeparator)) return "";
  return resolved;
}

function startServer() {
  server = http.createServer(async (request, response) => {
    try {
      const filePath = safePathname(request.url);
      if (!filePath) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      const data = await fs.readFile(filePath);
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": mimeTypes.get(path.extname(filePath).toLowerCase()) || "application/octet-stream"
      });
      response.end(data);
    } catch (error) {
      response.writeHead(error?.code === "ENOENT" ? 404 : 500).end(error?.message || "Server error");
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function handleTitle(title) {
  lastTitle = String(title || "");
  send(lastTitle);
  if (lastTitle.includes("ALL TESTS PASS")) finish(0, "Browser runner verification passed.");
  if (lastTitle.includes("TEST RUN FAILED")) finish(1, "Browser runner verification failed.");
}

async function runnerDiagnostic() {
  if (!windowRef || windowRef.isDestroyed()) return "";
  try {
    return await Promise.race([
      windowRef.webContents.executeJavaScript(
        `(() => {
      const frameTexts = Array.from(document.querySelectorAll("iframe")).map((frame) => {
        try {
          return frame.contentDocument?.querySelector("#results")?.textContent ||
            frame.contentDocument?.querySelector("#appWorkflowTestResults")?.textContent ||
            "";
        } catch (error) {
          return "Could not read test frame: " + error.message;
        }
      }).filter(Boolean);
      const parts = [
        window.__loopcatBrowserRunnerStatus || "",
        ...frameTexts
      ].filter(Boolean);
      return parts.join("\\n--- active frame ---\\n").slice(-8000);
    })()`,
        true
      ),
      new Promise((resolve) => setTimeout(() => resolve("Timed out collecting browser runner diagnostics."), 5000))
    ]);
  } catch (error) {
    return `Could not collect browser runner diagnostics: ${error.message || error}`;
  }
}

app
  .whenReady()
  .then(async () => {
    const port = await startServer();
    const requestedTest = String(process.env.LOOPCAT_BROWSER_TEST_FILTER || "").trim();
    const requestedTimeout = Number(process.env.LOOPCAT_BROWSER_TEST_CASE_TIMEOUT_MS || 0);
    const query = new URLSearchParams();
    if (requestedTest) query.set("test", requestedTest);
    if (requestedTimeout > 0) query.set("timeout", String(requestedTimeout));
    if (process.env.LOOPCAT_SOAK_MS) query.set("soakMs", process.env.LOOPCAT_SOAK_MS);
    if (process.env.LOOPCAT_PERFORMANCE_SEGMENTS === "10000") query.set("segments", "10000");
    const url = `http://127.0.0.1:${port}/test-runner.html${query.size ? `?${query}` : ""}`;
    windowRef = new BrowserWindow({
      width: 1280,
      height: 900,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        offscreen: requestedTest === "Performance"
      }
    });
    if (requestedTest === "Performance") {
      windowRef.webContents.on("paint", () => {});
      windowRef.webContents.setFrameRate(60);
      windowRef.webContents.startPainting();
    }
    windowRef.webContents.on("page-title-updated", (event, title) => {
      event.preventDefault();
      handleTitle(title);
    });
    windowRef.webContents.on("console-message", (details) => {
      if (details.message.startsWith("LOOPCAT_PERFORMANCE ")) {
        const measurements = JSON.parse(details.message.slice("LOOPCAT_PERFORMANCE ".length));
        const result = { device: { platform: process.platform, arch: process.arch, cpus: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem(), electron: process.versions.electron, chrome: process.versions.chrome }, ...measurements };
        require("node:fs").mkdirSync(path.join(root, "output"), { recursive: true });
        require("node:fs").writeFileSync(path.join(root, "output", "reliability-performance.json"), JSON.stringify(result, null, 2));
      }
      if (details.level !== "error") return;
      const source = details.sourceId ? ` (${details.sourceId}:${details.lineNumber || 0})` : "";
      send(`LoopCAT Browser Test Runner - renderer error${source}: ${details.message}`);
    });
    windowRef.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (errorCode === -3) return;
      send(
        `LoopCAT Browser Test Runner - load failure${isMainFrame ? "" : " in subframe"}: ${errorDescription} (${errorCode}) ${validatedUrl}`
      );
    });
    windowRef.webContents.on("render-process-gone", (_event, details) => {
      finish(1, `Browser runner renderer exited unexpectedly: ${details.reason}`);
    });
    windowRef.webContents.on("unresponsive", () => {
      finish(1, "Browser runner window became unresponsive.");
    });
    await windowRef.loadURL(url);
    handleTitle(await windowRef.webContents.getTitle());
    if (requestedTest === "Performance") {
      let lastProgress = "";
      setInterval(async () => {
        const progress = await runnerDiagnostic();
        if (progress !== lastProgress) { lastProgress = progress; send("Performance progress: " + progress.slice(-1500)); }
      }, 30000).unref();
    }
    setTimeout(async () => {
      const diagnostic = await runnerDiagnostic();
      finish(
        1,
        `Browser runner timed out after ${timeoutMs} ms. Last title: ${lastTitle || "(none)"}${diagnostic ? `\n${diagnostic}` : ""}`
      );
    }, timeoutMs).unref();
  })
  .catch((error) => {
    finish(1, error.stack || error.message || String(error));
  });
