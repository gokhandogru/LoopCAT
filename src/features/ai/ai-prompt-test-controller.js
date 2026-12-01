import { runProjectOperation } from "../editor/project-operation.js";

/**
 * Owns single-prompt test eligibility, runtime/provider validation, external
 * consent, provider routing, prompt-busy lifecycle, output normalization,
 * presentation, and status decisions. Prompt construction, provider adapters,
 * settings policy, project context, and UI state remain injected.
 *
 * @param {{
 *   project: { get: () => any, beginOperation?: () => any },
 *   settings: { persist: (operation?: any) => Promise<any>, runtimeConfig: (settings: any) => any, assertReady: (settings: any, config: any, action: string) => void },
 *   prompt: { getMode: () => string, getSampleText: () => string, createRequest: (settings: any, mode: string) => any, getModeLabel: (mode: string) => string, getContextLabels: (mode: string) => string[], hasProjectBriefSamples: () => boolean },
 *   providers: { get: (settings: any) => any, sharesExternally: (settings: any) => boolean },
 *   consent: { externalShare: (details: object) => boolean | Promise<boolean> },
 *   lifecycle: { isRunning: () => boolean, isPromptBusy: () => boolean, sync: (state: { promptBusy: boolean }) => void },
 *   output: { set: (value: string) => void },
 *   presentation: { renderCommandCentre: () => void, renderOutput: (text: string, options?: object) => void },
 *   status: { set: (message: string, mode?: string) => void }
 * }} options
 */
export function createAiPromptTestController(options) {
  const project = options?.project;
  const settingsBoundary = options?.settings;
  const prompt = options?.prompt;
  const providers = options?.providers;
  const consent = options?.consent;
  const lifecycle = options?.lifecycle;
  const output = options?.output;
  const presentation = options?.presentation;
  const status = options?.status;

  if (
    typeof project?.get !== "function" ||
    typeof settingsBoundary?.persist !== "function" ||
    typeof settingsBoundary?.runtimeConfig !== "function" ||
    typeof settingsBoundary?.assertReady !== "function"
  ) {
    throw new TypeError("AiPromptTestController requires project and settings boundaries.");
  }
  for (const boundary of [
    "getMode",
    "getSampleText",
    "createRequest",
    "getModeLabel",
    "getContextLabels",
    "hasProjectBriefSamples"
  ]) {
    if (typeof prompt?.[boundary] !== "function") {
      throw new TypeError(`AiPromptTestController requires ${boundary} prompt context.`);
    }
  }
  if (
    typeof providers?.get !== "function" ||
    typeof providers?.sharesExternally !== "function" ||
    typeof consent?.externalShare !== "function" ||
    typeof lifecycle?.isRunning !== "function" ||
    typeof lifecycle?.isPromptBusy !== "function" ||
    typeof lifecycle?.sync !== "function" ||
    typeof output?.set !== "function" ||
    typeof presentation?.renderCommandCentre !== "function" ||
    typeof presentation?.renderOutput !== "function" ||
    typeof status?.set !== "function"
  ) {
    throw new TypeError(
      "AiPromptTestController requires provider, consent, lifecycle, output, presentation, and status boundaries."
    );
  }

  let promptBusy = false;
  let activeOperation = null;

  function syncLifecycle() {
    lifecycle.sync({ promptBusy });
  }

  async function testForOperation(operation) {
    if (!project.get() || lifecycle.isRunning() || promptBusy || lifecycle.isPromptBusy()) return undefined;
    const mode = prompt.getMode();
    const source = prompt.getSampleText();
    if (mode !== "project-brief" && !String(source || "").trim()) {
      status.set("Enter sample source text or select a segment first.", "dirty");
      return undefined;
    }
    const originProject = project.get();
    const settings = await operation.wait(settingsBoundary.persist(operation));
    const promptRequest = prompt.createRequest(settings, mode);
    let config = null;
    try {
      config = settingsBoundary.runtimeConfig(settings);
      settingsBoundary.assertReady(settings, config, `testing a ${promptRequest.label} prompt`);
    } catch (error) {
      status.set(error.message || "Local AI key setup failed.", "dirty");
      return undefined;
    }
    if (providers.sharesExternally(settings)) {
      const ok = await operation.wait(
        consent.externalShare({
          provider: providers.get(settings)?.name || settings.providerId,
          includesSourceText: mode !== "project-brief" || prompt.hasProjectBriefSamples(),
          contextLabels: prompt.getContextLabels(mode)
        })
      );
      if (!ok) {
        status.set("AI prompt test canceled", "dirty");
        return undefined;
      }
    }
    const provider = providers.get(settings);
    if (!provider) {
      status.set("Prompt testing is not available for this provider.", "dirty");
      return undefined;
    }
    if (mode !== "pretranslate" && !provider.completePrompt) {
      status.set(`${prompt.getModeLabel(mode)} prompt testing is not available for this provider.`, "dirty");
      return undefined;
    }

    promptBusy = true;
    syncLifecycle();
    presentation.renderCommandCentre();
    status.set(`Sending ${promptRequest.label} prompt...`);
    try {
      const result = await operation.wait(
        mode === "pretranslate"
          ? provider.translateSegment(
              { ...config, signal: operation.signal },
              {
                project: originProject,
                text: promptRequest.sourceText,
                sourceLanguage: settings.sourceLanguage,
                sourceCode: settings.sourceCode,
                targetLanguage: settings.targetLanguage,
                targetCode: settings.targetCode,
                segment: promptRequest.segment,
                glossaryTerms: promptRequest.glossaryTerms,
                prompt: promptRequest.prompt,
                signal: operation.signal
              }
            )
          : provider.completePrompt(
              { ...config, signal: operation.signal },
              {
                project: originProject,
                prompt: promptRequest.prompt,
                system: promptRequest.system,
                model: settings.model,
                signal: operation.signal
              }
            )
      );
      const normalizedOutput = result.rawOutput || result.translatedText || result.text || "";
      output.set(normalizedOutput);
      presentation.renderOutput(normalizedOutput);
      status.set(`${promptRequest.label} prompt returned output`, "saved");
      return true;
    } catch (error) {
      if (!operation.isCurrent()) return false;
      const message = error.message || "Local AI prompt test failed.";
      presentation.renderOutput(message, { muted: false });
      status.set(message, "dirty");
      return false;
    } finally {
      promptBusy = false;
      if (operation.isCurrent()) {
        syncLifecycle();
        presentation.renderCommandCentre();
      }
    }
  }

  function testPrompt() {
    if (activeOperation) return Promise.resolve(undefined);
    return runProjectOperation(
      { getProject: project.get, beginOperation: project.beginOperation },
      async (operation) => {
        activeOperation = operation;
        try {
          return await testForOperation(operation);
        } finally {
          if (activeOperation === operation) activeOperation = null;
        }
      }
    );
  }

  function cancel() {
    if (!activeOperation || !activeOperation.isCurrent()) return false;
    activeOperation.cancel();
    promptBusy = false;
    syncLifecycle();
    return true;
  }

  return Object.freeze({ cancel, testPrompt });
}
