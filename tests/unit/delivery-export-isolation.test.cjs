const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const moduleAt = (file) => import(pathToFileURL(path.resolve(__dirname, "../..", file)).href);

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function harness(stage) {
  const { createEditorSessionStore } = await moduleAt("src/features/editor/editor-session-store.js");
  const { createDeliveryExportController } = await moduleAt("src/features/import-export/delivery-export-controller.js");
  const project = {
    id: "A",
    name: "Project A",
    sourceLang: "en",
    targetLang: "tr",
    documents: [{ id: "file", name: "source.docx", type: "docx" }]
  };
  const session = createEditorSessionStore({
    project,
    segments: [
      { id: "a", projectId: "A", documentId: "file", source: "Source A", target: "Target A", status: "confirmed" }
    ]
  });
  const reached = deferred(),
    release = deferred(),
    calls = [];
  const pause = async (name, value) => {
    calls.push([name, value]);
    if (name === stage) {
      reached.resolve();
      await release.promise;
    }
    return value;
  };
  const build = (project, segments) =>
    pause("build", { project: structuredClone(project), segments: structuredClone(segments) });
  const options = {
    session,
    application: { getDocumentId: () => "file", clearQaFilter: () => calls.push(["qa-ui"]) },
    autosave: { flush: () => pause("flush") },
    documents: { list: () => session.getProject().documents, type: (file) => file.type },
    terms: { listForValidation: () => pause("terms", []) },
    exchange: { qa: (rows, capturedProject) => pause("exchange", { findings: [], project: capturedProject }) },
    delivery: {
      plan: ({ segments }) => ({ segments, policy: "preserve", emptyTargetCount: 0, draftTargetCount: 0 }),
      validate: (input) => {
        calls.push(["validate", structuredClone(input)]);
        return { ok: true };
      },
      reportCount: () => 0,
      reportSummary: () => ""
    },
    localization: { source: (text) => text },
    confirm: () => true,
    displaySafeText: String,
    qa: {
      run: () => [],
      tagsForSegment: () => [],
      missingTags: () => [],
      worker: { runQaChecks: () => pause("qa", [{ segmentId: "a" }]) }
    },
    formats: {
      localizationTypes: new Set(["docx"]),
      xliffDocumentTypes: new Set(),
      buildTargetDocx: build,
      buildBilingualDocx: build,
      buildTargetXliff: build,
      buildLocalizationFile: (_type, segments) => build(session.getProject(), segments),
      buildXliff12: build,
      buildXliff22: build,
      localizationMimeType: () => "text/plain",
      xliffMimeType: () => "text/xml"
    },
    fileSafeName: String,
    download: (...args) => calls.push(["download", ...args]),
    presentation: {
      renderValidationReport: () => calls.push(["validation-ui"]),
      renderQaResults: () => calls.push(["qa-ui"])
    },
    activity: {
      logOptionalProject: (...args) => {
        calls.push(["activity", ...args]);
        return Promise.resolve(true);
      }
    },
    status: {
      appendActivityWarning: (text) => text,
      exportMode: (mode) => mode,
      set: (...args) => calls.push(["status", ...args])
    }
  };
  return { controller: createDeliveryExportController(options), options, session, project, reached, release, calls };
}

for (const stage of ["flush", "terms", "qa", "exchange", "build"]) {
  for (const returnToA of [false, true]) {
    test(`bilingual export cancels after ${stage} on navigation${returnToA ? " A-B-A" : " A-B"}`, async () => {
      const h = await harness(stage);
      const pending = h.controller.exportBilingualDocx();
      await h.reached.promise;
      h.session.beginNavigation().complete();
      h.session.replace({
        project: { id: "B", name: "B", documents: [] },
        segments: [{ id: "b", projectId: "B" }],
        qaChecks: []
      });
      if (returnToA) {
        h.session.beginNavigation().complete();
        h.session.replace({ project: h.project, segments: [{ id: "a-new", projectId: "A" }], qaChecks: [] });
      }
      const before = h.calls.length;
      h.release.resolve();
      await pending;
      assert.deepEqual(h.session.getQaChecks(), []);
      assert.equal(
        h.calls
          .slice(before)
          .some(([name]) => ["download", "activity", "status", "qa-ui", "validation-ui"].includes(name)),
        false
      );
    });
  }
}

test("bilingual validation and builder use the same detached snapshot during editing", async () => {
  const h = await harness("qa");
  const pending = h.controller.exportBilingualDocx();
  await h.reached.promise;
  h.session.getSegments()[0].target = "New draft";
  h.session.getProject().targetLang = "fr";
  h.release.resolve();
  await pending;
  const built = h.calls.find(([name]) => name === "build")[1];
  assert.equal(built.project.targetLang, "tr");
  assert.equal(built.segments[0].target, "Target A");
  assert.equal(h.calls.find(([name]) => name === "validate")[1].segments[0].target, "Target A");
  assert.deepEqual(h.session.getQaChecks(), [], "Old QA must not annotate a newer draft");
  assert.equal(h.calls.find(([name]) => name === "activity").at(-1).projectId, "A");
});

for (const method of ["exportTargetText", "exportTargetDocx", "exportLocalization", "exportXliff12", "exportXliff22"]) {
  test(`${method} cancels during terminology retrieval`, async () => {
    const h = await harness("terms");
    const pending = h.controller[method]();
    await h.reached.promise;
    h.session.beginNavigation().complete();
    h.session.replaceProject({ id: "B", documents: [] });
    h.release.resolve();
    await pending;
    assert.equal(
      h.calls.some(([name]) => name === "download" || name === "activity"),
      false
    );
  });
}

for (const changed of ["metadata", "document"]) {
  test(`export does not publish old QA after ${changed} changes`, async () => {
    const h = await harness("qa");
    const pending = h.controller.exportBilingualDocx();
    await h.reached.promise;
    if (changed === "metadata") h.session.getProject().targetLang = "fr";
    else h.options.application.getDocumentId = () => "different-file";
    const before = h.calls.length;
    h.release.resolve();
    await pending;
    assert.deepEqual(h.session.getQaChecks(), []);
    assert.equal(
      h.calls.slice(before).some(([name]) => ["status", "qa-ui", "validation-ui"].includes(name)),
      false
    );
    assert.equal(
      h.calls.some(([name]) => name === "download"),
      true,
      "The captured original export remains valid"
    );
  });
}

test("native package reconstruction receives the same detached project as export validation", async () => {
  const h = await harness("exchange");
  h.project.localizationStructures = { file: { exchangeSource: { version: "captured" } } };
  let captured;
  h.options.exportPackageNative = (projectId, documentId, rows, project) => {
    captured = { projectId, documentId, rows, project };
    return Promise.resolve({ bytes: new Uint8Array(), extension: "docx", warnings: [] });
  };
  h.options.savePackageNative = () => Promise.resolve({ verified: true });
  const pending = h.controller.exportTargetDocx();
  await h.reached.promise;
  h.project.localizationStructures.file.exchangeSource.version = "new";
  h.session.getSegments()[0].target = "New typing";
  h.release.resolve();
  await pending;
  assert.equal(captured.projectId, "A");
  assert.equal(captured.documentId, "file");
  assert.equal(captured.project.localizationStructures.file.exchangeSource.version, "captured");
  assert.equal(captured.rows[0].target, "Target A");
});
