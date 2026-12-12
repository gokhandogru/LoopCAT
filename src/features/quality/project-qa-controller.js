import { markQaIncomplete } from "./qa-completeness.js";
/**
 * Owns current-project QA execution and Run QA button lifecycle. Project and
 * document state, terminology, protected-tag policy, QA implementations,
 * presentation, activity, status, logging, and test-only failure policy remain
 * behind injected boundaries.
 *
 * @param {{
 *   extendChecks?: (checks: any[], rows: any[]) => any[],
 *   elements: { runButton: any },
 *   session: {
 *     getProject: () => any,
 *     replaceQaChecks: (checks: any[]) => unknown,
 *     replaceQualityRiskQueue: (queue: any[]) => unknown
 *   },
 *   terms: { list: (query: object) => Promise<any[]>, getNames: () => string[], getLinks?: () => any[] },
 *   documents: { currentSegments: () => any[] },
 *   tags: { sourceTags: (segment: any) => any[], missing: (segment: any) => any[] },
 *   qa: { runChecks: (segments: any[], terms: any[], options: object) => any[] },
 *   worker?: any, exchange?: any, spelling?: () => Promise<any>,
 *   presentation: {
 *     clearResults: () => unknown,
 *     renderResults: () => unknown,
 *     buildRiskQueue: (checks: any[]) => any[],
 *     renderWorkbench: () => unknown
 *   },
 *   navigation: { getDocumentId: () => string },
 *   activity: { log: (type: string, summary: string, detail: object) => Promise<unknown> | unknown },
 *   status: { set: (message: string, mode: string) => unknown },
 *   logger: { warn: (message: string, error: unknown) => unknown },
 *   testHooks: { beforeRun: () => unknown, beforeActivity: () => unknown }
 * }} options
 */
export function createProjectQaController(options) {
  const elements = options?.elements;
  const session = options?.session;
  const terms = options?.terms;
  const documents = options?.documents;
  const tags = options?.tags;
  const qa = options?.qa;
  const worker = options?.worker;
  const presentation = options?.presentation;
  const navigation = options?.navigation;
  const activity = options?.activity;
  const status = options?.status;
  const logger = options?.logger;
  const testHooks = options?.testHooks;
  if (
    typeof elements?.runButton?.addEventListener !== "function" ||
    typeof elements.runButton.removeEventListener !== "function" ||
    typeof session?.getProject !== "function" ||
    typeof session.replaceQaChecks !== "function" ||
    typeof session.replaceQualityRiskQueue !== "function"
  ) {
    throw new TypeError("ProjectQaController requires a Run QA button and session boundaries.");
  }
  if (
    typeof terms?.list !== "function" ||
    typeof terms.getNames !== "function" ||
    typeof documents?.currentSegments !== "function" ||
    typeof tags?.sourceTags !== "function" ||
    typeof tags.missing !== "function" ||
    typeof qa?.runChecks !== "function"
  ) {
    throw new TypeError("ProjectQaController requires terminology, document, tag, and QA boundaries.");
  }
  if (
    typeof presentation?.clearResults !== "function" ||
    typeof presentation.renderResults !== "function" ||
    typeof presentation.buildRiskQueue !== "function" ||
    typeof presentation.renderWorkbench !== "function"
  ) {
    throw new TypeError("ProjectQaController requires QA results and workbench presentation boundaries.");
  }
  if (
    typeof navigation?.getDocumentId !== "function" ||
    typeof activity?.log !== "function" ||
    typeof status?.set !== "function" ||
    typeof logger?.warn !== "function" ||
    typeof testHooks?.beforeRun !== "function" ||
    typeof testHooks.beforeActivity !== "function"
  ) {
    throw new TypeError("ProjectQaController requires navigation, activity, status, logger, and test-hook boundaries.");
  }

  let mounted = false;

  async function run(request) {
    if (!session.getProject()) return null;
    try {
      testHooks.beforeRun();
      const initialProject = options.exchange ? session.getProject() : null;
      const initialDocument = initialProject ? navigation.getDocumentId() : null;
      const termRecords = await terms.list({
        sourceLang: session.getProject().sourceLang,
        targetLang: session.getProject().targetLang,
        termBaseNames: terms.getNames(),
        ...(typeof terms.getLinks === "function" ? { resourceLinks: terms.getLinks() || [] } : {})
      });
      const selected = Array.isArray(request?.rows) ? request.rows : documents.currentSegments();
      const qaSegments = selected.map((segment) => ({
        ...segment,
        tags: tags.sourceTags(segment)
      }));
      const fallback = () =>
        Promise.resolve(
          qa.runChecks(selected, termRecords, {
            missingTags: tags.missing
          })
        );
      const checks = worker?.runQaChecks
        ? await worker.runQaChecks({ segments: qaSegments, terms: termRecords, fallback })
        : await fallback();
      if (
        initialProject &&
        (session.getProject()?.id !== initialProject.id || navigation.getDocumentId() !== initialDocument)
      )
        return null;
      const packRun = await options.exchange?.qa(qaSegments, initialProject);
      // Spelling owns project-wide results and cannot affect Exchange completeness,
      // file-scoped risk scoring or export eligibility.
      let spelling;
      try {
        spelling = await options.spelling?.();
      } catch (error) {
        logger.warn("Spelling check unavailable.", error);
        spelling = { status: "failed" };
      }
      if (
        initialProject &&
        (session.getProject()?.id !== initialProject.id || navigation.getDocumentId() !== initialDocument)
      )
        return null;
      if (packRun) for (const finding of packRun.findings) checks.push(finding);
      if (options.extendChecks) {
        const extended = options.extendChecks(checks, selected);
        checks.length = 0;
        for (const issue of extended) checks.push(issue);
      }
      if (packRun) markQaIncomplete(checks, packRun.incomplete);
      session.replaceQaChecks(checks);
      presentation.clearResults();
      presentation.renderResults();
      session.replaceQualityRiskQueue(presentation.buildRiskQueue(checks));
      presentation.renderWorkbench();
      try {
        testHooks.beforeActivity();
        await activity.log("qa-run", "QA checks run", {
          issueCount: checks.length,
          documentId: navigation.getDocumentId()
        });
      } catch (activityError) {
        logger.warn("QA activity log failed.", activityError);
      }
      const total = checks.length + (spelling?.status === "complete" ? spelling.findings.length : 0);
      status.set(
        packRun?.incomplete
          ? "QA incomplete: required Exchange checks not evaluated."
          : total
            ? `QA found ${total} issue${total === 1 ? "" : "s"}`
            : spelling && spelling.status !== "complete"
              ? "Spelling not checked"
              : "QA found no issues",
        checks.length || packRun?.incomplete ? "dirty" : "saved"
      );
      return checks;
    } catch (error) {
      presentation.renderResults();
      status.set(error.message || "QA checks failed", "dirty");
      return null;
    }
  }

  function mount() {
    if (mounted) return;
    elements.runButton.addEventListener("click", run);
    mounted = true;
  }

  function unmount() {
    if (!mounted) return;
    elements.runButton.removeEventListener("click", run);
    mounted = false;
  }

  return Object.freeze({ mount, run, unmount });
}
