import { runProjectOperation, guardProjectEffects } from "../editor/project-operation.js";
import { validateAiTerminologyExtractionControllerOptions } from "./ai-command-controller-contracts.js";

/**
 * Owns active and batch AI terminology-extraction validation, consent, source
 * scope, lifecycle, provider execution, term persistence sequencing,
 * activity, presentation, and final cleanup. Provider adapters, prompt
 * construction, term normalization/deduplication/storage, records, and
 * repositories stay injected.
 *
 * @param {{
 *   editorSessionStore: { getProject: () => any },
 *   selection: { getActiveSegment: () => any },
 *   scope: { getSegments: (settings: any) => any[] },
 *   termbase: { getSelectedName: () => string, saveCandidates: (terms: any[], termBaseName: string, options?: any) => Promise<{ savedTerms: any[], duplicateCount: number }> },
 *   settings: { persist: (operation?: any) => Promise<any>, runtimeConfig: (settings: any) => any, assertReady: (settings: any, config: any, action: string) => void },
 *   providers: { get: (settings: any) => any, sharesExternally: (settings: any) => boolean },
 *   consent: { externalShare: (details: object) => boolean | Promise<boolean> },
 *   domain: { extractSegmentTerms: (options: object) => Promise<any> },
 *   lifecycle: { isRunning: () => boolean, isPromptBusy: () => boolean, sync: (state: { running: boolean, promptBusy: boolean, abortController: AbortController | null, progress?: any }) => void, createAbortController?: () => AbortController },
 *   presentation: { renderCommandCentre: () => void, renderAiProgress: () => void, renderOutput: (text: string, options?: object) => void, refreshProjectTerms: () => Promise<unknown>, refreshTerms: () => Promise<unknown> },
 *   activity: { logActive: (details: object) => Promise<unknown> | unknown, logBatch: (details: object) => Promise<unknown> | unknown },
 *   workspace: { markDirty: () => void },
 *   status: { set: (message: string, mode?: string) => void },
 *   logger?: { warn?: (...args: any[]) => void }
 * }} options
 */
export function createAiTerminologyExtractionController(options) {
  let job = null;
  const editorSessionStore = options?.editorSessionStore;
  const selection = options?.selection;
  const scope = options?.scope;
  const termbase = options?.termbase;
  const settingsBoundary = options?.settings;
  const providers = options?.providers;
  const consent = options?.consent;
  const domain = options?.domain;
  const lifecycle = options?.lifecycle;
  const presentation = guardProjectEffects(options?.presentation, () => job);
  const activity = Object.fromEntries(
    Object.entries(options?.activity || {}).map(([key, action]) => [
      key,
      (...args) => Reflect.apply(action, options.activity, [...args, job])
    ])
  );
  const workspace = guardProjectEffects(options?.workspace, () => job);
  const status = guardProjectEffects(options?.status, () => job);

  validateAiTerminologyExtractionControllerOptions(options, {
    editorSessionStore,
    selection,
    scope,
    termbase,
    settings: settingsBoundary,
    providers,
    consent,
    domain,
    lifecycle,
    presentation,
    activity,
    workspace,
    status
  });
  const createAbortController =
    typeof lifecycle.createAbortController === "function"
      ? lifecycle.createAbortController
      : () => new AbortController();
  const logger = options.logger || console;
  let running = false;
  let promptBusy = false;
  let abortController = null;
  let progress;

  function syncLifecycle() {
    if (job && !job.isCurrent()) return;
    lifecycle.sync({ running, promptBusy, abortController, progress });
  }

  function setProgress(nextProgress) {
    progress = nextProgress;
    syncLifecycle();
  }

  function providerRequest({ provider, project, segment, settings, config, signal = null }) {
    return {
      provider,
      project,
      segment,
      settings,
      config,
      sourceLanguage: settings.sourceLanguage,
      sourceCode: settings.sourceCode,
      targetLanguage: settings.targetLanguage,
      targetCode: settings.targetCode,
      signal: signal || job?.signal
    };
  }

  function savedTermOutput(savedTerms) {
    return savedTerms
      .map((term) => `${term.sourceTerm} -> ${term.targetTerm}${term.notes ? ` (${term.notes})` : ""}`)
      .join("\n");
  }

  async function refreshTermsAfterExtraction(batch = false) {
    try {
      await job.wait(presentation.refreshProjectTerms());
      await job.wait(presentation.refreshTerms());
    } catch (refreshError) {
      if (!job.isCurrent()) return false;
      logger.warn?.(
        batch ? "Term refresh failed after batch AI extraction." : "Term refresh failed after AI extraction.",
        refreshError
      );
    }
  }

  async function extractActiveCurrent() {
    const project = editorSessionStore.getProject();
    if (!project || running || promptBusy || lifecycle.isRunning() || lifecycle.isPromptBusy()) return false;
    const selected = selection.getActiveSegment();
    const segment = selected ? structuredClone(selected) : null;
    if (!segment) {
      status.set("Select a segment before extracting AI terms.", "dirty");
      return false;
    }
    if (!String(segment.source || "").trim()) {
      status.set("The active segment has no source text.", "dirty");
      return false;
    }
    const settings = await job.wait(settingsBoundary.persist(job));
    let config = null;
    try {
      config = settingsBoundary.runtimeConfig(settings);
      settingsBoundary.assertReady(settings, config, "extracting terminology");
    } catch (error) {
      if (!job.isCurrent()) return false;
      status.set(error.message || "Local AI key setup failed.", "dirty");
      return false;
    }
    const provider = providers.get(settings);
    if (!provider?.completePrompt) {
      status.set("AI term extraction is not available for this provider.", "dirty");
      return false;
    }
    const termBaseName = termbase.getSelectedName();
    if (
      providers.sharesExternally(settings) &&
      !(await job.wait(
        consent.externalShare({
          provider: provider.name || settings.providerId,
          includesSourceText: true,
          contextLabels: ["current target draft", "configured provider URL", `termbase ${termBaseName}`]
        })
      ))
    ) {
      status.set("AI term extraction canceled", "dirty");
      return false;
    }

    promptBusy = true;
    syncLifecycle();
    presentation.renderCommandCentre();
    status.set("Extracting AI terminology candidates...");
    try {
      const result = await job.wait(
        domain.extractSegmentTerms(providerRequest({ provider, project, segment, settings, config }))
      );
      const { savedTerms } = await job.wait(
        termbase.saveCandidates(result.terms || [], termBaseName, { project, operation: job, signal: job.signal })
      );
      if (!savedTerms.length) {
        presentation.renderOutput(
          result.terms?.length
            ? "AI term candidates already exist in the current termbase."
            : "AI did not find reusable term candidates in the active segment.",
          { uiMessage: true }
        );
        status.set(
          result.terms?.length ? "AI term candidates already exist" : "AI did not find term candidates",
          "saved"
        );
        return true;
      }
      let activityLogged = true;
      try {
        await job.wait(
          activity.logActive({
            segmentId: segment.id,
            provider: result.provider || provider.name || settings.providerId,
            model: result.model || settings.model,
            termBaseName,
            termCount: savedTerms.length
          })
        );
      } catch (activityError) {
        if (!job.isCurrent()) return false;
        activityLogged = false;
        logger.warn?.("AI term extraction activity log failed.", activityError);
        workspace.markDirty();
      }
      await refreshTermsAfterExtraction(false);
      if (!job.isCurrent()) return true;
      presentation.renderOutput(savedTermOutput(savedTerms));
      status.set(
        activityLogged
          ? `Saved ${savedTerms.length} AI term candidate${savedTerms.length === 1 ? "" : "s"}`
          : `Saved ${savedTerms.length} AI term candidate${savedTerms.length === 1 ? "" : "s"}; activity log failed`,
        activityLogged ? "saved" : "dirty"
      );
      return true;
    } catch (error) {
      if (!job.isCurrent()) return false;
      const message = error.message || "AI term extraction failed.";
      presentation.renderOutput(message, { muted: false });
      status.set(message, "dirty");
      return false;
    } finally {
      promptBusy = false;
      syncLifecycle();
      presentation.renderCommandCentre();
    }
  }

  async function extractBatchCurrent() {
    const project = editorSessionStore.getProject();
    if (!project || running || promptBusy || lifecycle.isRunning() || lifecycle.isPromptBusy()) return false;
    const settings = await job.wait(settingsBoundary.persist(job));
    let config = null;
    try {
      config = settingsBoundary.runtimeConfig(settings);
      settingsBoundary.assertReady(settings, config, "extracting batch terminology");
    } catch (error) {
      if (!job.isCurrent()) return false;
      status.set(error.message || "Local AI key setup failed.", "dirty");
      return false;
    }
    const provider = providers.get(settings);
    if (!provider?.completePrompt) {
      status.set("Batch AI term extraction is not available for this provider.", "dirty");
      return false;
    }
    const segments = structuredClone(
      scope.getSegments(settings).filter((segment) => String(segment?.source || "").trim())
    );
    if (!segments.length) {
      status.set("No source segments are available for batch AI term extraction.", "dirty");
      return false;
    }
    const termBaseName = termbase.getSelectedName();
    if (
      providers.sharesExternally(settings) &&
      !(await job.wait(
        consent.externalShare({
          provider: provider.name || settings.providerId,
          includesSourceText: true,
          contextLabels: [
            `${segments.length} segment source/target snippets`,
            "configured provider URL",
            `termbase ${termBaseName}`
          ]
        })
      ))
    ) {
      status.set("Batch AI term extraction canceled", "dirty");
      return false;
    }

    running = true;
    promptBusy = true;
    abortController = createAbortController();
    job.signal.addEventListener("abort", () => abortController?.abort(), { once: true });
    progress = {
      total: segments.length,
      completed: 0,
      failed: 0,
      skipped: 0,
      skippedSegments: 0,
      canceled: false
    };
    syncLifecycle();
    presentation.renderCommandCentre();
    status.set(`Extracting AI terms from ${segments.length} segment${segments.length === 1 ? "" : "s"}...`);
    const allCandidates = [];
    const failures = [];
    try {
      for (const segment of segments) {
        if (abortController.signal.aborted) break;
        try {
          const result = await job.wait(
            domain.extractSegmentTerms(
              providerRequest({
                provider,
                project,
                segment,
                settings,
                config,
                signal: abortController.signal
              })
            )
          );
          allCandidates.push(...(result.terms || []));
          progress.completed += 1;
        } catch (error) {
          if (!job.isCurrent()) return false;
          if (abortController.signal.aborted || String(error?.message || "").includes("canceled")) break;
          failures.push({ segmentId: segment.id, error: error.message || String(error) });
          progress.failed += 1;
        }
        setProgress({ ...progress });
        presentation.renderAiProgress();
      }
      progress.canceled = abortController.signal.aborted;
      setProgress({ ...progress });
      const { savedTerms, duplicateCount } = await job.wait(
        termbase.saveCandidates(allCandidates, termBaseName, { project, operation: job, signal: job.signal })
      );
      let activityLogged = true;
      try {
        await job.wait(
          activity.logBatch({
            provider: provider.name || settings.providerId,
            model: settings.model,
            mode: settings.mode,
            termBaseName,
            segmentCount: segments.length,
            completed: progress.completed,
            failed: progress.failed,
            savedTermCount: savedTerms.length,
            duplicateCount
          })
        );
      } catch (activityError) {
        if (!job.isCurrent()) return false;
        activityLogged = false;
        logger.warn?.("Batch AI term extraction activity log failed.", activityError);
        workspace.markDirty();
      }
      await refreshTermsAfterExtraction(true);
      if (!job.isCurrent()) return { savedTerms, failures, duplicateCount, canceled: true };
      const statusPieces = [`saved ${savedTerms.length}`, `duplicates ${duplicateCount}`, `failed ${failures.length}`];
      if (progress.canceled) statusPieces.push("canceled");
      const savedText = savedTerms.length ? savedTermOutput(savedTerms) : "No new AI term candidates were saved.";
      const failureText = failures.length
        ? `\n\nFailures:\n${failures
            .slice(0, 5)
            .map((failure) => `- ${failure.segmentId}: ${failure.error}`)
            .join("\n")}`
        : "";
      presentation.renderOutput(`${savedText}${failureText}`, {
        muted: !savedTerms.length && !failures.length
      });
      status.set(
        `${progress.canceled ? "Canceled" : "Finished"} batch AI term extraction: ${statusPieces.join(", ")}${activityLogged ? "" : "; activity log failed"}`,
        failures.length || !activityLogged || progress.canceled ? "dirty" : "saved"
      );
      return { savedTerms, failures, duplicateCount, canceled: progress.canceled };
    } catch (error) {
      if (!job.isCurrent()) return false;
      const message = error.message || "Batch AI term extraction failed.";
      presentation.renderOutput(message, { muted: false });
      status.set(message, "dirty");
      return false;
    } finally {
      running = false;
      promptBusy = false;
      abortController = null;
      syncLifecycle();
      presentation.renderCommandCentre();
    }
  }

  function cancel() {
    if (!job?.isCurrent()) return false;
    job.cancel();
    abortController?.abort();
    running = false;
    promptBusy = false;
    abortController = null;
    progress = { ...(progress || {}), canceled: true };
    // Manual cancellation has no navigation reset to release the UI owner.
    lifecycle.sync({ running, promptBusy, abortController, progress });
    options.presentation.renderCommandCentre();
    options.status.set("AI operation canceled; no unsaved changes were applied", "saved");
    return true;
  }

  function run(action) {
    if (job) return false;
    return runProjectOperation(editorSessionStore, async (operation) => {
      job = operation;
      try {
        return await action();
      } finally {
        job = null;
      }
    });
  }
  return Object.freeze({
    extractActive: () => run(extractActiveCurrent),
    extractBatch: () => run(extractBatchCurrent),
    cancel
  });
}
