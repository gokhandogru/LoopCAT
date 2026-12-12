const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const outputRoot = path.join(root, ".cache", "renderer");
const productionDir = path.join(outputRoot, "production");
const testDir = path.join(outputRoot, "test");
// Capture the publisher once, at build time. Never use a URL from a project,
// downloaded catalogue, or renderer preference to extend desktop network access.
const spellingSource = process.env.LOOPCAT_SPELLING_SOURCE || "";
if (
  spellingSource &&
  (!/^https:\/\/[a-z0-9.-]+\/(?:[a-zA-Z0-9_-]+\/)*$/.test(spellingSource) ||
    new URL(spellingSource).href !== spellingSource)
) {
  throw new Error("LOOPCAT_SPELLING_SOURCE must be an HTTPS directory ending in /.");
}
const applicationCompositionFilter = /src[\\/]app[\\/]application-composition\.js$/;
const testBuildDeclaration = 'const LOOPCAT_TEST_BUILD = window.location.hash === "#app-workflow-test";';
const workflowDriverMarker = "/* LOOPCAT_TEST_WORKFLOW_DRIVER */";
const workflowDriverPath = path.join(root, "tests", "app-workflow", "workflow-driver.inc.js");
const sourceCatalog = JSON.parse(fs.readFileSync(path.join(root, "i18n", "source.en-US.json"), "utf8"));
const testOnlyMessageKeys = new Set(
  Object.entries(sourceCatalog.messages || {})
    .filter(([, value]) => String(value?.message || value).startsWith("Simulated "))
    .map(([key]) => key)
);

function productionSourcePlugin() {
  return {
    name: "loopcat-production-source",
    setup(build) {
      build.onLoad({ filter: applicationCompositionFilter }, async (args) => {
        const source = await fs.promises.readFile(args.path, "utf8");
        if (!source.includes(testBuildDeclaration)) {
          throw new Error("Application composition is missing the explicit test-build declaration.");
        }
        if (!source.includes(workflowDriverMarker)) {
          throw new Error("Application composition workflow characterization marker is missing.");
        }
        return {
          contents: source
            .replace(workflowDriverMarker, "")
            .replace(testBuildDeclaration, "")
            .replace(/\bLOOPCAT_TEST_BUILD\b/g, "false")
            .replace(/^const [A-Z0-9_]+_TEST_FLAG = Symbol\([^\r\n]+\);\r?\n/gm, "")
            .replace(/^const RESOURCE_BULK_DELETE_FAILURE_TEST_KEYS = new Set\(\);\r?\n/m, "")
            .replace(/^\s*await runAppWorkflowTest\(\);\r?\n/m, ""),
          loader: "js"
        };
      });

      build.onLoad({ filter: /i18n[\\/](?:source\.en-US|locales[\\/][^\\/]+)\.js$/ }, async (args) => {
        const sourceFile = args.path.endsWith(`${path.sep}source.en-US.js`);
        const jsonPath = args.path.replace(/\.js$/, ".json");
        const catalog = JSON.parse(await fs.promises.readFile(jsonPath, "utf8"));
        const messages = Object.fromEntries(
          Object.entries(catalog.messages || {})
            .filter(([key]) => !testOnlyMessageKeys.has(key))
            .map(([key, value]) => [
              key,
              sourceFile
                ? value?.localizeValues?.length
                  ? { message: String(value.message), localizeValues: value.localizeValues }
                  : String(value?.message || value || "")
                : value
            ])
        );
        const method = sourceFile ? "registerSource" : "registerLocale";
        return {
          contents: `window.CatHan = window.CatHan || {};\nwindow.CatHan.i18n.${method}(${JSON.stringify({ ...catalog, messages })});\n`,
          loader: "js"
        };
      });
    }
  };
}

function testSourcePlugin() {
  return {
    name: "loopcat-test-source",
    setup(build) {
      build.onLoad({ filter: applicationCompositionFilter }, async (args) => {
        const [source, workflowDriver] = await Promise.all([
          fs.promises.readFile(args.path, "utf8"),
          fs.promises.readFile(workflowDriverPath, "utf8")
        ]);
        if (!source.includes(workflowDriverMarker)) {
          throw new Error("Application composition workflow characterization marker is missing.");
        }
        if (!workflowDriver.includes("async function runAppWorkflowTest()")) {
          throw new Error("The external workflow characterization driver is incomplete.");
        }
        return { contents: source.replace(workflowDriverMarker, workflowDriver), loader: "js" };
      });
    }
  };
}

function rendererIndex(entryMarkup, baseHref = "") {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const source = spellingSource ? html.replace("connect-src 'self'", "connect-src 'self' " + spellingSource) : html;
  const firstScript = '    <script src="./linguistic-core.js"></script>';
  const lastScript = '    <script src="./app.js"></script>';
  const start = source.indexOf(firstScript);
  const end = source.indexOf(lastScript, start);
  if (start === -1 || end === -1) throw new Error("Could not find the legacy renderer script block in index.html.");
  const after = end + lastScript.length;
  const withEntry = `${source.slice(0, start)}    ${entryMarkup}${source.slice(after)}`;
  return baseHref ? withEntry.replace("<head>", `<head>\n    <base href="${baseHref}">`) : withEntry;
}

async function buildVariant({
  entry,
  outdir,
  plugins = [],
  minify = false,
  entryNames = "app",
  format = "esm",
  splitting = true
}) {
  fs.mkdirSync(outdir, { recursive: true });
  const result = await esbuild.build({
    entryPoints: [path.join(root, entry)],
    outdir,
    entryNames,
    chunkNames: "chunks/[name]-[hash]",
    bundle: true,
    format,
    splitting,
    platform: "browser",
    target: ["chrome128"],
    charset: "utf8",
    legalComments: "none",
    sourcemap: false,
    treeShaking: true,
    minify,
    metafile: true,
    plugins,
    logLevel: "silent",
    ...(entryNames === "spelling-worker"
      ? {
          loader: { ".wasm": "binary" },
          define: { process: "undefined", "import.meta.url": "self.location.href" },
          external: ["module", "fs/promises"]
        }
      : {})
  });
  return result.metafile;
}

function rendererAssets(metafile, outdir) {
  return Object.keys(metafile.outputs || {})
    .map((output) => path.relative(outdir, path.resolve(root, output)).replaceAll("\\", "/"))
    .filter((output) => output && !output.startsWith("../") && output.endsWith(".js"))
    .sort();
}

function generatedProductionAssetsSource(rendererAssetPaths) {
  const base = require(path.join(root, "config", "production-assets.js"));
  const runtimeAssets = [...new Set([...base.runtimeAssets, ...rendererAssetPaths])];
  const offlineAssets = [...new Set([...base.offlineAssets, ...rendererAssetPaths])];
  const webDistributionAssets = [...new Set([...base.webDistributionAssets, ...rendererAssetPaths])];
  const manifest = {
    appVersion: base.appVersion,
    spellingSource,
    contractVersion: base.contractVersion,
    runtimeAssets,
    offlineAssets,
    webDistributionAssets
  };
  return `(function publishLoopCatProductionAssets(manifest) {
  const frozen = Object.freeze({
    ...manifest,
    runtimeAssets: Object.freeze(manifest.runtimeAssets),
    offlineAssets: Object.freeze(manifest.offlineAssets),
    webDistributionAssets: Object.freeze(manifest.webDistributionAssets)
  });
  if (typeof module === "object" && module?.exports) module.exports = frozen;
  if (typeof self === "object") self.LoopCATProductionAssets = frozen;
})(${JSON.stringify(manifest, null, 2)});\n`;
}

async function main() {
  fs.rmSync(outputRoot, { recursive: true, force: true });
  const archiveWorkerMeta = await buildVariant({
    entry: "src/features/import-export/archive-worker-runtime.js",
    outdir: productionDir,
    entryNames: "archive-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const packageWorkerMeta = await buildVariant({
    entry: "src/features/assignments/package-exchange-worker.js",
    outdir: productionDir,
    entryNames: "package-exchange-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const exchangeWorkerMeta = await buildVariant({
    entry: "src/features/exchange/qa-worker.js",
    outdir: productionDir,
    entryNames: "exchange-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const resourceQueryWorkerMeta = await buildVariant({
    entry: "src/features/resources/resource-query-worker-runtime.js",
    outdir: productionDir,
    entryNames: "resource-query-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const subtitleWorkerMeta = await buildVariant({
    entry: "src/features/editor/subtitle-media-worker.js",
    outdir: productionDir,
    entryNames: "subtitle-media-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const spellingWorkerMeta = await buildVariant({
    entry: "src/features/spelling/worker.js",
    outdir: productionDir,
    entryNames: "spelling-worker",
    format: "iife",
    splitting: false,
    minify: true
  });
  const fileWorkerSources = {
    "./spelling-worker.js": fs.readFileSync(path.join(productionDir, "spelling-worker.js"), "utf8"),
    "./package-exchange-worker.js": fs.readFileSync(path.join(productionDir, "package-exchange-worker.js"), "utf8"),
    "./subtitle-media-worker.js": fs.readFileSync(path.join(productionDir, "subtitle-media-worker.js"), "utf8"),
    "./resource-query-worker.js": fs.readFileSync(path.join(productionDir, "resource-query-worker.js"), "utf8"),
    "./exchange-worker.js": fs.readFileSync(path.join(productionDir, "exchange-worker.js"), "utf8"),
    "./cat-worker.js":
      fs.readFileSync(path.join(root, "linguistic-core.js"), "utf8") +
      "\n" +
      fs.readFileSync(path.join(root, "statistics-core.js"), "utf8") +
      "\n" +
      fs.readFileSync(path.join(root, "source-update-core.js"), "utf8") +
      "\n" +
      fs.readFileSync(path.join(root, "protected-tags.js"), "utf8") +
      "\n" +
      fs.readFileSync(path.join(root, "cat-worker.js"), "utf8"),
    "./regex-worker.js": fs.readFileSync(path.join(root, "regex-worker.js"), "utf8"),
    "./archive-worker.js": fs.readFileSync(path.join(productionDir, "archive-worker.js"), "utf8")
  };
  const fileWorkerPlugin = {
    name: "loopcat-file-workers",
    setup(build) {
      build.onResolve({ filter: /^loopcat:file-worker-sources$/ }, () => ({
        path: "sources",
        namespace: "file-workers"
      }));
      build.onLoad({ filter: /.*/, namespace: "file-workers" }, () => ({
        contents: `export default ${JSON.stringify(fileWorkerSources)}`,
        loader: "js"
      }));
    }
  };
  const productionMeta = await buildVariant({
    entry: "src/entry/production.js",
    outdir: productionDir,
    plugins: [productionSourcePlugin()],
    minify: true
  });
  const fileProductionMeta = await buildVariant({
    entry: "src/entry/file-production.js",
    outdir: productionDir,
    plugins: [productionSourcePlugin(), fileWorkerPlugin],
    minify: true,
    entryNames: "app-file",
    format: "iife",
    splitting: false
  });
  const bootstrapMeta = await buildVariant({
    entry: "src/entry/renderer-bootstrap.js",
    outdir: productionDir,
    minify: true,
    entryNames: "bootstrap",
    format: "iife",
    splitting: false
  });
  const testMeta = await buildVariant({
    entry: "src/entry/test.js",
    outdir: testDir,
    plugins: [testSourcePlugin()]
  });
  const productionAssets = rendererAssets(
    {
      outputs: {
        ...(productionMeta.outputs || {}),
        ...(fileProductionMeta.outputs || {}),
        ...(bootstrapMeta.outputs || {}),
        ...(archiveWorkerMeta.outputs || {}),
        ...(packageWorkerMeta.outputs || {}),
        ...(exchangeWorkerMeta.outputs || {}),
        ...(spellingWorkerMeta.outputs || {}),
        ...(resourceQueryWorkerMeta.outputs || {}),
        ...(subtitleWorkerMeta.outputs || {})
      }
    },
    productionDir
  );
  const reliabilityMeta = await buildVariant({
    entry: "tests/reliability/browser-driver.js",
    outdir: testDir,
    entryNames: "reliability-test",
    format: "iife",
    splitting: false
  });
  const testAssets = rendererAssets({ outputs: { ...testMeta.outputs, ...reliabilityMeta.outputs } }, testDir);
  fs.writeFileSync(
    path.join(productionDir, "index.html"),
    rendererIndex('<script src="./bootstrap.js"></script>')
      .replace("worker-src 'self'", "worker-src 'self' blob:")
      .replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';")
      .replace("trusted-types loopcat-bootstrap", "trusted-types loopcat-file-workers loopcat-bootstrap")
  );
  fs.writeFileSync(
    path.join(productionDir, "desktop-index.html"),
    rendererIndex('<script type="module" src="./app.js"></script>')
  );
  fs.writeFileSync(
    path.join(testDir, "index.html"),
    rendererIndex('<script type="module" src="/renderer-test/app.js"></script>', "/")
  );
  fs.mkdirSync(path.join(productionDir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(productionDir, "config", "production-assets.js"),
    generatedProductionAssetsSource(productionAssets)
  );
  fs.writeFileSync(path.join(productionDir, "assets.json"), `${JSON.stringify(productionAssets, null, 2)}\n`);
  fs.writeFileSync(path.join(testDir, "assets.json"), `${JSON.stringify(testAssets, null, 2)}\n`);
  fs.writeFileSync(
    path.join(outputRoot, "metafile.json"),
    JSON.stringify(
      { production: productionMeta, fileProduction: fileProductionMeta, bootstrap: bootstrapMeta, test: testMeta },
      null,
      2
    )
  );
  console.log(`Built production and test renderer entries in ${path.relative(root, outputRoot)}.`);
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
