/* Two real Electron launches, isolated OS-protected storage and mocked provider I/O only. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..");
const syntheticKey = "synthetic-loopcat-desktop-probe-key-not-a-real-secret";
const phase = process.argv.find((argument) => argument.startsWith("--protected-ai-phase="))?.split("=")[1];

function safeMessage(error) {
  return String(error?.stack || error)
    .split(syntheticKey)
    .join("[synthetic key redacted]");
}

async function supervise() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "loopcat-protected-ai-"));
  try {
    fs.mkdirSync(path.join(directory, "profile"));
    const renderer = require("esbuild").buildSync({
      stdin: {
        resolveDir: root,
        contents: `
          import "./ai.js";
          import "./ai-command-domain.js";
          import { createAiCredentialStorageService } from "./src/features/ai/ai-credential-storage-service.js";
          const service = createAiCredentialStorageService({
            secure: window.LoopCATDesktop,
            storage: { get: kind => window[kind + "Storage"] },
            settings: {
              readLocal: () => ({providerId: "openai", baseUrl: "https://api.openai.com/v1"}),
              normalizeLocal: value => value,
              normalizeProviderBaseUrl: (_provider, value) => value
            },
            defaults: { ollamaBaseUrl: "http://localhost:11434", openAiBaseUrl: "https://api.openai.com/v1" }
          });
          let abortController;
          let canceled;
          const storageState = () => ({local: {...localStorage}, session: {...sessionStorage}});
          const request = signal => window.CatHan.ai.openAiSuggestion({
            apiKey: service.storedOpenAiKey(), signal,
            segment: { id: "synthetic-segment", source: "Save" },
            project: { id: "synthetic-project", sourceLang: "en", targetLang: "tr", aiSettings: {
              enabled: true, sendSourceToAi: true, provider: "OpenAI"
            }}
          });
          // Any accidental renderer-side fetch is a test failure, never a live request.
          window.fetch = () => { throw new Error("Unexpected renderer network request."); };
          window.__protectedAiProbe = {
            async remember(secret) {
              await service.saveOpenAiKey(secret, true);
              return {reference: service.storedOpenAiKey(), storage: storageState()};
            },
            async suggestAfterRestart() {
              const reference = service.storedOpenAiKey();
              await service.saveOpenAiKey(reference, true);
              const result = await request();
              return {reference, result, storage: storageState()};
            },
            startCancellation() {
              abortController = new AbortController();
              canceled = request(abortController.signal).then(
                () => ({unexpectedSuccess: true}),
                error => ({name: error.name, message: error.message})
              );
              return "started";
            },
            cancel() { abortController.abort(); return canceled; }
          };
        `
      },
      bundle: true,
      platform: "browser",
      format: "iife",
      write: false,
      logLevel: "silent"
    }).outputFiles[0].text;
    fs.writeFileSync(path.join(directory, "renderer.js"), renderer);
    fs.writeFileSync(
      path.join(directory, "index.html"),
      `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'none'"><script src="./renderer.js"></script>`
    );

    for (const stage of ["remember", "restart"]) {
      await new Promise((resolve, reject) => {
        const env = { ...process.env, LOOPCAT_PROTECTED_AI_PROBE_DIR: directory };
        delete env.ELECTRON_RUN_AS_NODE;
        const child = spawn(require("electron"), [__filename, `--protected-ai-phase=${stage}`], {
          cwd: root,
          env,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"]
        });
        let output = "";
        const capture = (chunk) => {
          output = (output + chunk.toString()).slice(-12000);
        };
        child.stdout.on("data", capture);
        child.stderr.on("data", capture);
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error(`${stage} Electron probe timed out. ${output}`));
        }, 45000);
        child.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          if (code !== 0) reject(new Error(`${stage} Electron probe failed (${code}). ${output}`));
          else {
            const result = JSON.parse(fs.readFileSync(path.join(directory, `${stage}.json`), "utf8"));
            assert.equal(result.ok, true);
            process.stdout.write(`${stage}: ${result.evidence}\n`);
            resolve();
          }
        });
      });
    }
    process.stdout.write(
      "PASS: real Electron OS credential storage, restart, direct suggestion and body cancellation.\n"
    );
  } finally {
    // Delete only the unique directory created by this invocation.
    if (
      path.dirname(directory) !== path.resolve(os.tmpdir()) ||
      !path.basename(directory).startsWith("loopcat-protected-ai-")
    ) {
      throw new Error("Refusing cleanup outside the isolated probe directory.");
    }
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

async function runElectron() {
  const { app, BrowserWindow, ipcMain, safeStorage } = require("electron");
  const { createProtectedCredentials } = require("../desktop/protected-credentials.cjs");
  const { registerProviderCredentialIpc } = require("../desktop/provider-ipc.cjs");
  const directory = process.env.LOOPCAT_PROTECTED_AI_PROBE_DIR;
  assert.ok(directory && ["remember", "restart"].includes(phase));
  app.setPath("userData", path.join(directory, "profile"));
  app.disableHardwareAcceleration();
  await app.whenReady();
  assert.equal(safeStorage.isEncryptionAvailable(), true, "Real OS-protected storage must be available.");
  assert.notEqual(safeStorage.getSelectedStorageBackend?.(), "basic_text");

  let mode = "suggest";
  let fetchCount = 0;
  let bodyCanceled = 0;
  let bodyReady;
  let lastSignal;
  let lastRequestId;
  const ready = new Promise((resolve) => {
    bodyReady = resolve;
  });
  const credentials = createProtectedCredentials({
    directory: app.getPath("userData"),
    safeStorage,
    isAllowedUrl: (url) => url === "https://api.openai.com/v1/responses",
    fetchImpl: async (url, options) => {
      fetchCount++;
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(options.headers.Authorization, `Bearer ${syntheticKey}`);
      assert.equal(options.redirect, "error");
      lastSignal = options.signal;
      if (mode === "suggest") return new Response(JSON.stringify({ output_text: "Synthetic translation" }));
      return new Response(
        new ReadableStream(
          {
            pull() {
              bodyReady();
            },
            cancel() {
              bodyCanceled++;
            }
          },
          { highWaterMark: 0 }
        )
      );
    }
  });
  const url = pathToFileURL(path.join(directory, "index.html")).href;
  const operations = registerProviderCredentialIpc({
    ipcMain,
    credentials: {
      save: credentials.save,
      perform: (request, options) => {
        lastRequestId = request.requestId;
        assert.equal(
          JSON.stringify(request).includes(syntheticKey),
          false,
          "Remembered raw keys must never come from the renderer."
        );
        return credentials.perform(request, options);
      }
    },
    isAllowedRequest: (event) => event.senderFrame?.url === url
  });
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(root, "desktop/preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false
    }
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !details.url.startsWith("file:") })
  );
  await window.loadURL(url);
  let evidence;
  if (phase === "remember") {
    const stored = await window.webContents.executeJavaScript(
      `window.__protectedAiProbe.remember(${JSON.stringify(syntheticKey)})`
    );
    assert.match(stored.reference, /^loopcat-credential:[a-f0-9]{64}$/);
    assert.equal(JSON.stringify(stored).includes(syntheticKey), false);
    assert.equal(fetchCount, 0);
    window.webContents.session.flushStorageData();
    evidence = "OS-encrypted credential verified; renderer persisted only an opaque reference";
  } else {
    const result = await window.webContents.executeJavaScript("window.__protectedAiProbe.suggestAfterRestart()");
    assert.match(result.reference, /^loopcat-credential:[a-f0-9]{64}$/);
    assert.equal(result.result.suggestedTarget, "Synthetic translation");
    assert.equal(JSON.stringify(result).includes(syntheticKey), false);
    assert.equal(fetchCount, 1);
    mode = "cancel";
    assert.equal(
      await window.webContents.executeJavaScript("window.__protectedAiProbe.startCancellation()"),
      "started"
    );
    await ready;
    const canceled = await window.webContents.executeJavaScript("window.__protectedAiProbe.cancel()");
    assert.equal(canceled.name, "AbortError");
    await new Promise(setImmediate);
    assert.equal(lastSignal.aborted, true);
    assert.equal(bodyCanceled, 1);
    assert.equal(
      operations.cancel(window.webContents, lastRequestId),
      false,
      "Completed cancellation releases its registry entry."
    );
    assert.equal(fetchCount, 2);
    evidence =
      "reference survived process restart and unchanged save; direct suggestion succeeded; IPC body cancellation aborted and cleaned up";
  }
  const encrypted = fs.readFileSync(path.join(directory, "profile", "protected-ai-credentials.json"), "utf8");
  assert.equal(encrypted.includes(syntheticKey), false);
  for (const ciphertext of Object.values(JSON.parse(encrypted))) {
    assert.equal(JSON.parse(safeStorage.decryptString(Buffer.from(ciphertext, "base64"))).secret, syntheticKey);
  }
  fs.writeFileSync(path.join(directory, `${phase}.json`), JSON.stringify({ ok: true, evidence }));
  window.destroy();
  app.exit(0);
}

if (process.versions.electron) {
  runElectron().catch((error) => {
    process.stderr.write(`${safeMessage(error)}\n`);
    require("electron").app.exit(1);
  });
} else {
  supervise().catch((error) => {
    process.stderr.write(`${safeMessage(error)}\n`);
    process.exitCode = 1;
  });
}
