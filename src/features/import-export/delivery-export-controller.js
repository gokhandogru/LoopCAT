import {
  createDeliveryCanRun,
  validateDeliveryExportControllerOptions
} from "./delivery-export-controller-contract.js";
import { runProjectOperation } from "../editor/project-operation.js";
import { recoveryFile, unchangedDocumentBytes } from "./document-fidelity.js";
import { digest } from "./record-assets.js";

/**
 * Owns Target TXT, target DOCX, bilingual DOCX, Other formats, and XLIFF
 * delivery-export orchestration. Storage, domain validation/planning, format
 * builders, browser downloads, and activity persistence remain injected.
 *
 * @param {{
 *   session: {
 *     beginOperation?: () => any,
 *     getProject: () => any,
 *     getSegments: () => any[],
 *     replaceQaChecks: (checks: any[]) => unknown
 *   },
 *   application: { getDocumentId: () => string, clearQaFilter: () => unknown },
 *   autosave: { flush: () => Promise<any> },
 *   documents: { list: () => any[], type: (documentInfo: any) => string },
 *   terms: { listForValidation: () => Promise<any[]> },
 *   exchange?: any,
 *   recoveryEnabled?: boolean,
 *   verifyNativeWrites?: boolean,
 *   exportPackageNative?: (projectId: string, documentId: string, segments: any[], project?: any) => Promise<any>,
 *   savePackageNative?: (filename: string, result: any, operation?: any) => Promise<any>,
 *   delivery: {
 *     plan: (options: any) => any,
 *     validate: (options: any) => any,
 *     reportCount: (report: any) => number,
 *     reportSummary: (report: any) => string
 *   },
 *   localization: { source: (text: string, values?: Record<string, any>) => string },
 *   confirm: (message: string) => boolean,
 *   displaySafeText: (value: any) => string,
 *   qa: {
 *     worker?: { runQaChecks?: (options: any) => Promise<any[]> } | null,
 *     run: (segments: any[], terms: any[], tagHelpers: any) => any,
 *     tagsForSegment: (segment: any) => any[],
 *     missingTags: (segment: any) => any[]
 *   },
 *   formats: {
 *     localizationTypes: Set<string>,
 *     xliffDocumentTypes: Set<string>,
 *     buildTargetDocx: (project: any, segments: any[]) => Promise<any>,
 *     buildBilingualDocx: (project: any, segments: any[], options: any) => Promise<any> | any,
 *     buildTargetXliff: (project: any, segments: any[], structure: any, options?: { output: string }) => Promise<any> | any,
 *     buildLocalizationFile: (type: string, segments: any[], structure: any) => Promise<any>,
 *     buildXliff12: (project: any, segments: any[]) => Promise<any> | any,
 *     buildXliff22: (project: any, segments: any[]) => Promise<any> | any,
 *     localizationMimeType: (extension: string, structure: any) => string,
 *     xliffMimeType: (version: string) => string
 *   },
 *   fileSafeName: (value: string) => string,
 *   download: (filename: string, content: any, type: string) => unknown,
 *   presentation: { renderValidationReport: (report: any) => unknown, renderQaResults: () => unknown },
 *   activity: { logOptionalProject: (type: string, summary: string, detail: any, label: string, operation?: any) => Promise<boolean> },
 *   status: {
 *     appendActivityWarning: (message: string, activityLogged: boolean) => string,
 *     exportMode: (mode: string, activityLogged: boolean) => string,
 *     set: (message: string, mode: string) => unknown
 *   }
 * }} options
 */
export function createDeliveryExportController(options) {
  validateDeliveryExportControllerOptions(options);

  async function invoke(method, args) {
    if (!options.session.getProject()) return;
    return await runProjectOperation(options.session, async (operation) => {
      const selectedDocumentId = options.application.getDocumentId();
      let snapshot;
      let segmentSignature;
      let projectSignature;
      const guard =
        (action) =>
        (...values) => {
          operation.assertCurrent();
          const result = action(...values);
          return result?.then ? operation.wait(result) : result;
        };
      const boundary = (value) =>
        Object.fromEntries(
          Object.entries(value || {}).map(([key, action]) => [
            key,
            typeof action === "function" ? guard(action) : action
          ])
        );
      const currentSnapshot = () =>
        operation.isCurrent() &&
        options.application.getDocumentId() === selectedDocumentId &&
        (!snapshot ||
          (JSON.stringify(options.session.getSegments()) === segmentSignature &&
            JSON.stringify(options.session.getProject()) === projectSignature));
      const presentation = Object.fromEntries(
        Object.entries(options.presentation).map(([name, action]) => [
          name,
          (...values) => (currentSnapshot() ? action.apply(options.presentation, values) : undefined)
        ])
      );
      const workflow = createDeliveryExportWorkflow({
        ...options,
        recover(reason, id) {
          if (!options.recoveryEnabled || !currentSnapshot()) return;
          const project = options.session.getProject();
          const rows = options.session.getSegments();
          const file = recoveryFile(project, rows, id, reason, !snapshot);
          if (!file) return;
          const prompt = options.localization.source(
            "Download a recovery file with the available source and target text? Original formatting is not included."
          );
          if (!options.confirm(options.displaySafeText(reason) + "\n\n" + prompt) || !currentSnapshot()) return;
          const name = options.fileSafeName(file.name || project.name || "translations");
          try {
            options.download(name + ".recovery.json", file.content, "application/json;charset=utf-8");
            options.status.set("Recovery download requested. The original export is still blocked.", "dirty");
          } catch (error) {
            options.status.set(
              error.message || "Recovery download failed. Your translations remain in the editor.",
              "dirty"
            );
          }
        },
        session: {
          getProject: guard(() => snapshot?.project || options.session.getProject()),
          getSegments: guard(() => snapshot.segments),
          replaceQaChecks: (checks) => (currentSnapshot() ? options.session.replaceQaChecks(checks) : undefined)
        },
        application: {
          getDocumentId: guard(() => selectedDocumentId),
          clearQaFilter: () => (currentSnapshot() ? options.application.clearQaFilter() : undefined)
        },
        autosave: {
          async flush() {
            await operation.wait(options.autosave.flush());
            // Builders and validators share this detached post-save snapshot.
            snapshot = structuredClone({
              project: options.session.getProject(),
              segments: options.session.getSegments(),
              documents: options.documents.list()
            });
            segmentSignature = JSON.stringify(snapshot.segments);
            projectSignature = JSON.stringify(snapshot.project);
          }
        },
        documents: { list: guard(() => snapshot.documents), type: options.documents.type },
        terms: boundary(options.terms),
        exchange: options.exchange ? { qa: guard((rows) => options.exchange.qa(rows, snapshot.project)) } : undefined,
        exportPackageNative:
          options.exportPackageNative &&
          guard((projectId, documentId, rows) =>
            options.exportPackageNative(projectId, documentId, rows, snapshot.project)
          ),
        savePackageNative:
          options.savePackageNative &&
          guard((filename, result) => options.savePackageNative(filename, result, operation)),
        delivery: boundary(options.delivery),
        confirm: guard(options.confirm),
        qa: { ...boundary(options.qa), worker: options.qa.worker && boundary(options.qa.worker) },
        formats: boundary(options.formats),
        download: guard(options.download),
        presentation,
        activity: {
          logOptionalProject: guard((type, summary, detail, label) =>
            options.activity.logOptionalProject(type, summary, detail, label, operation)
          )
        },
        status: {
          ...options.status,
          set: (message, mode) => (currentSnapshot() ? options.status.set(message, mode) : undefined)
        }
      });
      return await workflow[method](...args);
    });
  }

  return Object.freeze({
    canRun: createDeliveryCanRun({ delivery: options.delivery, status: options.status }),
    async prepareNative(documentId) {
      const file = options.documents.list().find((d) => d.id === documentId);
      if (!file) throw Error("File not found.");
      let prepared,
        failure,
        canceled = false;
      const notices = new Set();
      // Reuse every native validation and reconstruction step. Keep the output
      // private until the complete selection has passed preflight.
      const staging = createDeliveryExportController({
        ...options,
        recoveryEnabled: false,
        verifyNativeWrites: true,
        presentation: {
          ...options.presentation,
          renderValidationReport(report) {
            for (const warning of report?.warnings || []) {
              if (typeof warning === "string") notices.add(warning);
            }
          }
        },
        savePackageNative: (name, result) => {
          if (prepared) throw Error("Duplicate output.");
          prepared = { name, ...result };
          return Promise.resolve({ verified: true });
        },
        download: () => {
          throw Error("Unexpected delivery route.");
        },
        status: {
          ...options.status,
          set: (message, mode) => {
            if (mode === "dirty") failure = message;
          }
        },
        activity: { logOptionalProject: () => Promise.resolve(true) },
        confirm: (message) => {
          const ok = options.confirm(message);
          if (ok) {
            const question = options.localization.source("Export anyway?");
            for (const line of message.split("\n\n")) if (line && line !== question) notices.add(line);
          }
          if (!ok) canceled = true;
          return ok;
        }
      });
      if (options.documents.type(file) === "docx") await staging.exportTargetDocx(documentId);
      else await staging.exportLocalization(documentId);
      if (canceled) throw new DOMException("Export canceled", "AbortError");
      if (!prepared) throw Error(failure || "The selected file could not be exported.");
      return { ...prepared, notices: [...notices] };
    },
    exportBilingualDocx: (...args) => invoke("exportBilingualDocx", args),
    exportLocalization: (...args) => invoke("exportLocalization", args),
    exportTargetDocx: (...args) => invoke("exportTargetDocx", args),
    exportTargetText: (...args) => invoke("exportTargetText", args),
    exportXliff12: (...args) => invoke("exportXliff12", args),
    exportXliff22: (...args) => invoke("exportXliff22", args)
  });
}

function createDeliveryExportWorkflow(options) {
  const session = options?.session;
  const application = options?.application;
  const autosave = options?.autosave;
  const documents = options?.documents;
  const terms = options?.terms;
  const delivery = options?.delivery;
  const localization = options?.localization;
  const confirm = options?.confirm;
  const displaySafeText = options?.displaySafeText;
  const qa = options?.qa;
  const formats = options?.formats;
  const fileSafeName = options?.fileSafeName;
  const download = options?.download;
  const presentation = options?.presentation;
  const activity = options?.activity;
  const status = options?.status;
  validateDeliveryExportControllerOptions(options);
  const canRun = createDeliveryCanRun({ delivery, status });
  let written = false;
  let requested = false;
  async function deliver(filename, content, mime) {
    if (options.verifyNativeWrites && options.savePackageNative) {
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
      const receipt = await options.savePackageNative(filename, { bytes, mime, digest: await digest(bytes) });
      if (!receipt?.verified && !receipt?.requested) throw new Error("The exported file could not be verified.");
      requested = !receipt.verified;
    } else {
      requested = Boolean((await download(filename, content, mime))?.requested);
    }
    written = true;
  }

  function blocked(report, documentId) {
    options.recover(delivery.reportSummary(report), documentId);
  }

  function failed(error, fallback, documentId) {
    if (error?.name === "AbortError") return cancelIncomplete();
    const reason = error?.message || fallback;
    status.set(reason, "dirty");
    if (!written) options.recover(reason, documentId);
  }

  function selectedDocumentForTypes(supportedTypes, selectedTypeMessage, missingMessage, explicitDocumentId) {
    const projectDocuments = documents.list();
    const selectedId = explicitDocumentId || application.getDocumentId();
    const selected = selectedId ? projectDocuments.find((item) => item.id === selectedId) : null;
    if (selected) {
      if (supportedTypes.has(documents.type(selected))) return selected;
      status.set(selectedTypeMessage, "dirty");
      return null;
    }
    const documentInfo = null;
    if (!documentInfo) status.set(missingMessage, "dirty");
    return documentInfo || null;
  }

  function selectedDocument() {
    if (!application.getDocumentId()) return null;
    return documents.list().find((documentInfo) => documentInfo.id === application.getDocumentId()) || null;
  }

  function scopedSegments() {
    const documentInfo = selectedDocument();
    return {
      documentInfo,
      segments: documentInfo
        ? session.getSegments().filter((segment) => segment.documentId === documentInfo.id)
        : session.getSegments()
    };
  }

  function scopedBaseName(baseName, documentInfo) {
    const base = fileSafeName(baseName || session.getProject()?.name || "project");
    return documentInfo ? `${base}_${fileSafeName(documentInfo.name || "current-file")}` : base;
  }

  function addScopeNote(report, documentInfo, label) {
    if (report?.preserved && documentInfo) {
      report.preserved.push(`${displaySafeText(documentInfo.name || "Current file")} selected for ${label} export.`);
    }
  }

  function canRunBilingual(report) {
    if (!report?.ok || report?.canExport === false) {
      if (report?.ok) status.set("Bilingual DOCX blocked: review the validation report.", "dirty");
      else status.set(delivery.reportSummary(report), "dirty");
      return false;
    }
    return true;
  }

  function activityDetail(plan) {
    return {
      emptyTargetPolicy: plan.policy,
      emptyTargetCount: plan.emptyTargetCount,
      sourceFallbackCount: plan.sourceFallbackCount,
      preservedEmptyTargetCount: plan.preservedEmptyTargetCount,
      draftTargetCount: plan.draftTargetCount
    };
  }

  function hasWarnings(plan) {
    return Boolean(plan.emptyTargetCount || plan.draftTargetCount || plan.needsReviewCount);
  }

  function incompleteScopeLabel(documentInfo, fallbackLabel) {
    return documentInfo?.name ? displaySafeText(documentInfo.name) : fallbackLabel;
  }

  async function confirmIncomplete(plan, documentInfo, fallbackLabel, segments) {
    const run = await options.exchange?.qa(segments);
    if (run?.incomplete && !confirm(localization.source("Required Exchange checks: Not evaluated. Export anyway?")))
      return false;
    plan.needsReviewCount = segments.filter((segment) => segment.reviewState === "needs-review").length;
    if (!plan.requiresConfirmation && !plan.needsReviewCount) return true;
    const lines = plan.requiresConfirmation
      ? [
          localization.source("The export scope {value1} contains incomplete translation work.", {
            value1: incompleteScopeLabel(documentInfo, fallbackLabel)
          })
        ]
      : [];
    if (plan.needsReviewCount) {
      lines.push(
        localization.source(
          "{value1} segment(s) still need review. Exporting keeps their review status and does not update the main TM.",
          {
            value1: plan.needsReviewCount
          }
        )
      );
    }
    if (plan.sourceFallbackCount) {
      lines.push(
        localization.source("{value1} empty target segment(s) will export source text.", {
          value1: plan.sourceFallbackCount
        })
      );
    }
    if (plan.preservedEmptyTargetCount) {
      lines.push(
        localization.source("{value1} empty target segment(s) will remain empty in the exported interchange file.", {
          value1: plan.preservedEmptyTargetCount
        })
      );
    }
    if (plan.draftTargetCount) {
      lines.push(
        localization.source("{value1} non-empty unconfirmed target segment(s) will export as written.", {
          value1: plan.draftTargetCount
        })
      );
    }
    lines.push(localization.source("Export anyway?"));
    return confirm(lines.join("\n\n"));
  }

  function completedMessage(baseMessage, plan) {
    const notes = [];
    if (plan.needsReviewCount) notes.push(`${plan.needsReviewCount} target(s) needing review`);
    if (plan.sourceFallbackCount) {
      notes.push(`${plan.sourceFallbackCount} source fallback${plan.sourceFallbackCount === 1 ? "" : "s"}`);
    }
    if (plan.preservedEmptyTargetCount) {
      notes.push(`${plan.preservedEmptyTargetCount} empty target${plan.preservedEmptyTargetCount === 1 ? "" : "s"}`);
    }
    if (plan.draftTargetCount) {
      notes.push(`${plan.draftTargetCount} unconfirmed target${plan.draftTargetCount === 1 ? "" : "s"}`);
    }
    return notes.length ? `${baseMessage} with ${notes.join(" and ")}` : baseMessage;
  }

  function cancelIncomplete() {
    status.set("Export cancelled; no file was created.", "dirty");
  }

  function finish(message, plan, activityLogged) {
    if (requested) {
      const details = completedMessage("", plan).trim();
      message = "File download requested. Check the downloaded file." + (details ? " Prepared " + details + "." : "");
    }
    status.set(
      status.appendActivityWarning(message, activityLogged),
      status.exportMode(hasWarnings(plan) ? "dirty" : "saved", activityLogged)
    );
  }

  async function exportTargetText() {
    if (!session.getProject()) return;
    try {
      await autosave.flush();
      const { documentInfo, segments } = scopedSegments();
      const exportPlan = delivery.plan({ format: "txt", documentInfo, segments });
      const report = delivery.validate({
        project: session.getProject(),
        segments,
        format: "txt",
        terms: await terms.listForValidation(),
        exportPlan
      });
      addScopeNote(report, documentInfo, "Target TXT");
      presentation.renderValidationReport(report);
      if (!canRun(report)) return blocked(report, documentInfo?.id);
      if (!(await confirmIncomplete(exportPlan, documentInfo, session.getProject().name || "project", segments))) {
        cancelIncomplete();
        return;
      }
      const content = exportPlan.segments.map((segment) => segment.target).join("\n\n");
      const base = scopedBaseName(session.getProject().name || "project", documentInfo);
      await deliver(`${base}_${session.getProject().targetLang}.txt`, content, "text/plain");
      const activityLogged = await activity.logOptionalProject(
        "export",
        "Target TXT exported",
        {
          documentId: documentInfo?.id || "",
          fileName: documentInfo?.name || "",
          segmentCount: segments.length,
          ...activityDetail(exportPlan)
        },
        "Target TXT export"
      );
      finish(completedMessage("Target TXT exported", exportPlan), exportPlan, activityLogged);
    } catch (error) {
      failed(error, "Target TXT export failed", application.getDocumentId());
    }
  }

  async function exportAssignedNative(explicitDocumentId) {
    const project = session.getProject();
    if (!project || !options.exportPackageNative) return false;
    const selectedId = explicitDocumentId || application.getDocumentId();
    const documentInfo = documents.list().find((file) => file.id === selectedId);
    if (!documentInfo) return false;
    if (
      project.assignmentContext?.exchangeVersion !== 2 &&
      !project.localizationStructures?.[documentInfo.id]?.exchangeSource
    )
      return false;
    const rows = session.getSegments().filter((segment) => segment.documentId === documentInfo.id);
    const editable = rows.filter((row) => row.structure?.editable !== false);
    const sourceFallbackCount = editable.filter((row) => !row.target && !row.targetCleared).length;
    const draftTargetCount = editable.filter((row) => row.target && row.status !== "confirmed").length;
    const plan = {
      requiresConfirmation: Boolean(sourceFallbackCount || draftTargetCount),
      sourceFallbackCount,
      draftTargetCount
    };
    if (!(await confirmIncomplete(plan, documentInfo, documentInfo.name, editable))) {
      cancelIncomplete();
      return true;
    }
    const result = await options.exportPackageNative(project.id, documentInfo.id, rows);
    if (!result) throw new Error("The assignment reconstruction data is unavailable. Restore its continuation backup.");
    const filename =
      fileSafeName(documentInfo.name.replace(/\.[^.]+$/, "")) + "_" + project.targetLang + "." + result.extension;
    const saved = await options.savePackageNative(filename, result);
    presentation.renderValidationReport({
      ok: true,
      canExport: true,
      errors: [],
      warnings: result.warnings,
      preserved: [],
      simplified: [],
      skipped: [],
      risky: []
    });
    status.set(
      saved?.verified ? "File saved and verified." : "File download requested. Check the downloaded file.",
      "saved"
    );
    return true;
  }
  async function exportTargetDocx(explicitDocumentId) {
    if (!session.getProject()) return;
    try {
      await autosave.flush();
      if (await exportAssignedNative(explicitDocumentId)) return;
      const documentInfo = selectedDocumentForTypes(
        new Set(["docx"]),
        "The selected file is not a DOCX document.",
        "Select a DOCX document to export.",
        explicitDocumentId
      );
      if (!documentInfo) return;
      const segments = session.getSegments().filter((segment) => segment.documentId === documentInfo.id);
      const exportPlan = delivery.plan({ format: "docx", documentInfo, segments });
      const report = delivery.validate({
        project: session.getProject(),
        segments,
        documentInfo,
        format: "docx",
        terms: await terms.listForValidation(),
        exportPlan
      });
      presentation.renderValidationReport(report);
      if (!canRun(report)) return blocked(report, documentInfo.id);
      if (!(await confirmIncomplete(exportPlan, documentInfo, session.getProject().name || "project", segments))) {
        cancelIncomplete();
        return;
      }
      const docxStructure =
        session.getProject().docxStructures?.[documentInfo.id] || session.getProject().docxStructure;
      const base = fileSafeName(session.getProject().name || "project");
      const bytes =
        (await unchangedDocumentBytes(docxStructure, segments, "docx")) ??
        (await formats.buildTargetDocx({ ...session.getProject(), docxStructure }, exportPlan.segments));
      await deliver(
        `${base}_${fileSafeName(documentInfo.name)}_${session.getProject().targetLang}.docx`,
        bytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      const activityLogged = await activity.logOptionalProject(
        "export",
        "Target DOCX exported",
        {
          documentId: documentInfo.id,
          fileName: documentInfo.name,
          segmentCount: segments.length,
          ...activityDetail(exportPlan)
        },
        "Target DOCX export"
      );
      finish(completedMessage("DOCX exported", exportPlan), exportPlan, activityLogged);
    } catch (error) {
      failed(error, "DOCX export failed", explicitDocumentId || application.getDocumentId());
    }
  }

  async function exportBilingualDocx() {
    if (!session.getProject()) return;
    try {
      await autosave.flush();
      const validationTerms = await terms.listForValidation();
      const report = delivery.validate({
        project: session.getProject(),
        segments: session.getSegments(),
        format: "bilingual-docx",
        terms: validationTerms
      });
      presentation.renderValidationReport(report);
      if (!canRunBilingual(report)) return blocked(report, null);
      const qaSegments = session.getSegments().map((segment) => ({
        ...segment,
        tags: qa.tagsForSegment(segment)
      }));
      const fallback = () =>
        Promise.resolve(qa.run(session.getSegments(), validationTerms, { missingTags: qa.missingTags }));
      const qaChecks = qa.worker?.runQaChecks
        ? await qa.worker.runQaChecks({ segments: qaSegments, terms: validationTerms, fallback })
        : await fallback();
      const packRun = await options.exchange?.qa(qaSegments);
      if (packRun) for (const finding of packRun.findings) qaChecks.push(finding);
      session.replaceQaChecks(qaChecks);
      application.clearQaFilter();
      presentation.renderQaResults();
      const base = fileSafeName(session.getProject().name || "project");
      const bytes = await formats.buildBilingualDocx(session.getProject(), session.getSegments(), {
        qaChecks,
        translate: localization.source
      });
      await deliver(
        `${base}_bilingual.docx`,
        bytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      const activityLogged = await activity.logOptionalProject(
        "export",
        "Bilingual DOCX exported",
        {
          segmentCount: session.getSegments().length,
          qaIssueCount: qaChecks.length,
          validationNoteCount: delivery.reportCount(report)
        },
        "Bilingual DOCX export"
      );
      const hasNotes = delivery.reportCount(report) || qaChecks.length;
      status.set(
        status.appendActivityWarning(
          requested
            ? "File download requested. Check the downloaded file."
            : hasNotes
              ? "Bilingual DOCX exported with notes"
              : "Bilingual DOCX exported",
          activityLogged
        ),
        status.exportMode(hasNotes ? "dirty" : "saved", activityLogged)
      );
    } catch (error) {
      failed(error, "Bilingual DOCX export failed", null);
    }
  }

  async function exportLocalization(explicitDocumentId) {
    try {
      if (!session.getProject()) return;
      await autosave.flush();
      if (await exportAssignedNative(explicitDocumentId)) return;
      const documentInfo = selectedDocumentForTypes(
        formats.localizationTypes,
        "The selected file is not exportable from Other formats.",
        "Select a document from Other formats to export.",
        explicitDocumentId
      );
      if (!documentInfo) return;
      const documentType = documents.type(documentInfo);
      const exportDocumentInfo = { ...documentInfo, type: documentType };
      const segments = session.getSegments().filter((segment) => segment.documentId === documentInfo.id);
      const structure = session.getProject().localizationStructures?.[documentInfo.id];
      const exportPlan = delivery.plan({
        format: documentType,
        documentInfo: exportDocumentInfo,
        structure,
        segments
      });
      const report = delivery.validate({
        project: session.getProject(),
        segments,
        documentInfo: exportDocumentInfo,
        format: documentType,
        terms: await terms.listForValidation(),
        exportPlan,
        structure
      });
      presentation.renderValidationReport(report);
      if (!canRun(report)) return blocked(report, documentInfo.id);
      if (
        !(await confirmIncomplete(exportPlan, exportDocumentInfo, session.getProject().name || "project", segments))
      ) {
        cancelIncomplete();
        return;
      }
      const original = await unchangedDocumentBytes(structure, segments, documentType);
      const content =
        original ??
        (formats.xliffDocumentTypes.has(documentType)
          ? await formats.buildTargetXliff(session.getProject(), exportPlan.segments, structure, { output: "bytes" })
          : await formats.buildLocalizationFile(documentType, exportPlan.segments, structure));
      const mimeExtension = documentType === "yml" ? "yaml" : documentType === "markdown" ? "md" : documentType;
      const extension = structure?.originalFile?.extension || mimeExtension;
      const type = formats.localizationMimeType(mimeExtension, structure);
      await deliver(
        `${fileSafeName(documentInfo.name)}_${session.getProject().targetLang}.${extension}`,
        content,
        type
      );
      const activityLogged = await activity.logOptionalProject(
        "export",
        "Localization file exported",
        {
          documentId: documentInfo.id,
          documentType,
          segmentCount: segments.length,
          ...activityDetail(exportPlan)
        },
        "Localization export"
      );
      finish(completedMessage("Localization file exported", exportPlan), exportPlan, activityLogged);
    } catch (error) {
      failed(error, "Localization export failed", explicitDocumentId || application.getDocumentId());
    }
  }

  async function exportXliff(version = "1.2") {
    if (!session.getProject()) return;
    try {
      await autosave.flush();
      const { documentInfo, segments } = scopedSegments();
      const exportPlan = delivery.plan({ format: "xliff", documentInfo, segments });
      const report = delivery.validate({
        project: session.getProject(),
        segments,
        format: "xliff",
        terms: await terms.listForValidation(),
        exportPlan
      });
      addScopeNote(report, documentInfo, "XLIFF");
      presentation.renderValidationReport(report);
      if (!canRun(report)) return blocked(report, documentInfo?.id);
      if (!(await confirmIncomplete(exportPlan, documentInfo, session.getProject().name || "project", segments))) {
        cancelIncomplete();
        return;
      }
      const base = scopedBaseName(session.getProject().name || "project", documentInfo);
      const exportProject = documentInfo
        ? { ...session.getProject(), sourceFileName: documentInfo.name }
        : session.getProject();
      const isXliff22 = version === "2.2";
      const content = isXliff22
        ? await formats.buildXliff22(exportProject, exportPlan.segments)
        : await formats.buildXliff12(exportProject, exportPlan.segments);
      const label = isXliff22 ? "XLIFF 2.2" : "XLIFF";
      const exportedMessage = isXliff22 ? "XLIFF 2.2 exported" : "XLIFF exported";
      await deliver(
        `${base}_${session.getProject().sourceLang}-${session.getProject().targetLang}.xlf`,
        content,
        formats.xliffMimeType(version)
      );
      const activityLogged = await activity.logOptionalProject(
        "export",
        exportedMessage,
        {
          documentId: documentInfo?.id || "",
          fileName: documentInfo?.name || "",
          segmentCount: segments.length,
          xliffVersion: version,
          ...activityDetail(exportPlan)
        },
        `${label} export`
      );
      finish(completedMessage(exportedMessage, exportPlan), exportPlan, activityLogged);
    } catch (error) {
      failed(error, version === "2.2" ? "XLIFF 2.2 export failed" : "XLIFF export failed", application.getDocumentId());
    }
  }

  const exportXliff12 = () => exportXliff();
  const exportXliff22 = () => exportXliff("2.2");
  return Object.freeze({
    canRun,
    exportBilingualDocx,
    exportLocalization,
    exportTargetDocx,
    exportTargetText,
    exportXliff12,
    exportXliff22
  });
}
