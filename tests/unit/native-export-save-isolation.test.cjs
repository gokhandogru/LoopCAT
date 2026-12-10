const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "src/app/application-composition.js"), "utf8");
const start = source.indexOf("    savePackageNative: async (filename, result, operation) => {");
const end = source.indexOf("    session: {", start);
assert.ok(start >= 0 && end > start);

for (const stage of ["picker-fallback", "picker-writable", "write"]) {
  test(`native export cancels without publishing after navigation during ${stage}`, async () => {
    const { createEditorSessionStore } = await import(
      pathToFileURL(path.join(root, "src/features/editor/editor-session-store.js")).href
    );
    const session = createEditorSessionStore({ project: { id: "A" } });
    const operation = session.beginOperation();
    let release, reached;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      reached = resolve;
    });
    const calls = [];
    const writer = {
      async write() {
        calls.push("write");
        if (stage === "write") {
          reached();
          await gate;
        }
      },
      close() {
        calls.push("close");
        return Promise.resolve();
      },
      releaseLock() {
        calls.push("release");
      }
    };
    const destination = {
      writable: { getWriter: () => writer },
      verify() {
        calls.push("verify");
        return Promise.resolve();
      },
      abort() {
        calls.push("abort");
        return Promise.resolve();
      }
    };
    const save = vm.runInNewContext("({" + source.slice(start, end) + "}).savePackageNative", {
      window: {},
      createVerifiedOutputService: () => ({
        async choose() {
          if (stage.startsWith("picker")) {
            reached();
            await gate;
          }
          return stage === "picker-fallback" ? null : destination;
        }
      }),
      applicationDownloadController: { download: () => calls.push("download") }
    });
    const pending = save(
      "target.docx",
      { bytes: new Uint8Array(2 * 1024 * 1024), mime: "test", digest: "hash" },
      operation
    );
    await started;
    session.beginNavigation().complete();
    session.replaceProject({ id: "B" });
    release();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(
      calls.some((name) => ["close", "verify", "download"].includes(name)),
      false
    );
    assert.equal(calls.filter((name) => name === "write").length, stage === "write" ? 1 : 0);
    assert.equal(calls.includes("abort"), stage !== "picker-fallback");
    operation.finish();
  });
}
