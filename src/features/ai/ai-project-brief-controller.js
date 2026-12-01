import { runProjectOperation } from "../editor/project-operation.js";
import { validateAiProjectBriefControllerOptions } from "./ai-project-brief-controller-contract.js";

/**
 * Owns AI project-brief validation, consent, context routing, prompt lifecycle,
 * style-guide mutation, project persistence/list synchronization, secondary
 * effects, presentation, and exact in-memory recovery. Provider adapters,
 * records, context selection, repositories, and AI administration stay
 * injected.
 *
 * @param {{
 *   editorSessionStore: { getProject: () => any, getProjects: () => any[], replaceProject: (project: any) => void, replaceProjects: (projects: any[]) => void },
 *   settings: { persist: (operation?: any) => Promise<any>, runtimeConfig: (settings: any) => any, assertReady: (settings: any, config: any, action: string) => void, normalizeProjectAiSettings: (settings: any) => any },
 *   providers: { get: (settings: any) => any, sharesExternally: (settings: any) => boolean },
 *   consent: { externalShare: (details: object) => boolean | Promise<boolean> },
 *   context: { getSampleSegments: () => any[], getDocuments: () => any[], getTerms: (project: any) => Promise<any[]> },
 *   domain: { generateProjectBrief: (options: object) => Promise<any> },
 *   lifecycle: { isRunning: () => boolean, isPromptBusy: () => boolean, sync: (state: { promptBusy: boolean }) => void },
 *   persistence: { updateProject: (project: any, options?: any) => Promise<any> },
 *   administration: { setStyleGuide: (value: string) => void },
 *   presentation: { renderCommandCentre: () => void, renderOutput: (text: string, options?: object) => void },
 *   activity: { log: (details: object, operation?: any) => Promise<unknown> | unknown },
 *   workspace: { markDirty: () => void },
 *   status: { set: (message: string, mode?: string) => void },
 *   logger?: { warn?: (...args: any[]) => void }
 * }} options
 */
export function createAiProjectBriefController(options) {
  const editorSessionStore = options?.editorSessionStore;
  const settingsBoundary = options?.settings;
  const providers = options?.providers;
  const consent = options?.consent;
  const context = options?.context;
  const domain = options?.domain;
  const lifecycle = options?.lifecycle;
  const persistence = options?.persistence;
  const administration = options?.administration;
  const presentation = options?.presentation;
  const activity = options?.activity;
  const workspace = options?.workspace;
  const status = options?.status;

  validateAiProjectBriefControllerOptions(options);

  const logger = options.logger || console;
  let promptBusy = false;

  function syncLifecycle() {
    lifecycle.sync({ promptBusy });
  }

  function replaceProjectInList(project) {
    editorSessionStore.replaceProjects(
      editorSessionStore.getProjects().map((item) => (item.id === project.id ? project : item))
    );
  }

  async function generateCurrent(operation) {
    let project = editorSessionStore.getProject();
    if (!project || lifecycle.isRunning() || promptBusy || lifecycle.isPromptBusy()) return false;
    const settings = await operation.wait(settingsBoundary.persist(operation));
    const savedSettingsProject = editorSessionStore.getProject();
    if (savedSettingsProject?.id !== project.id) return false;
    project = savedSettingsProject;
    const projectSnapshot = JSON.stringify(project);
    const assertProjectUnchanged = () => {
      operation.assertCurrent();
      if (JSON.stringify(editorSessionStore.getProject()) !== projectSnapshot) {
        throw new Error("Project settings changed while the AI brief was running. Retry with the current settings.");
      }
    };
    let config = null;
    try {
      config = settingsBoundary.runtimeConfig(settings);
      settingsBoundary.assertReady(settings, config, "generating a project brief");
    } catch (error) {
      status.set(error.message || "Local AI key setup failed.", "dirty");
      return false;
    }
    const provider = providers.get(settings);
    if (!provider?.completePrompt) {
      status.set("AI project brief generation is not available for this provider.", "dirty");
      return false;
    }
    const sampleSegments = context.getSampleSegments();
    if (
      providers.sharesExternally(settings) &&
      !(await operation.wait(
        consent.externalShare({
          provider: provider.name || settings.providerId,
          includesSourceText: sampleSegments.length > 0,
          contextLabels: [
            "project metadata",
            "document names",
            "sample segments",
            "termbase hints",
            "configured provider URL"
          ]
        })
      ))
    ) {
      status.set("AI project brief canceled", "dirty");
      return false;
    }

    let committed = false;
    promptBusy = true;
    syncLifecycle();
    presentation.renderCommandCentre();
    status.set("Generating AI project brief...");
    try {
      const documents = context.getDocuments();
      const terms = await operation.wait(context.getTerms(project));
      const result = await operation.wait(
        domain.generateProjectBrief({
          signal: operation.signal,
          provider,
          project,
          settings,
          config,
          sourceLanguage: settings.sourceLanguage,
          sourceCode: settings.sourceCode,
          targetLanguage: settings.targetLanguage,
          targetCode: settings.targetCode,
          documents,
          sampleSegments,
          terms: terms.slice(0, 12)
        })
      );
      const existingStyle = String(project.aiSettings?.styleGuide || "").trim();
      const generatedBlock = `AI project brief:\n${result.brief.trim()}`;
      const nextStyleGuide = existingStyle ? `${existingStyle}\n\n${generatedBlock}` : generatedBlock;
      const aiSettings = settingsBoundary.normalizeProjectAiSettings({
        ...project.aiSettings,
        styleGuide: nextStyleGuide
      });
      const savedProject = await operation.commit((options) => {
        assertProjectUnchanged();
        return persistence.updateProject(
          { ...project, aiSettings },
          { ...options, assertCurrent: assertProjectUnchanged }
        );
      });
      committed = true;
      if (!operation.isCurrent()) return true;
      editorSessionStore.replaceProject(savedProject);
      replaceProjectInList(savedProject);
      workspace.markDirty();
      let activityLogged = true;
      try {
        await operation.wait(
          activity.log(
            {
              provider: result.provider || provider.name || settings.providerId,
              model: result.model || settings.model,
              sampleCount: sampleSegments.length,
              termCount: Math.min(terms.length, 12)
            },
            operation
          )
        );
      } catch (activityError) {
        if (!operation.isCurrent()) return true;
        activityLogged = false;
        logger.warn?.("AI project brief activity log failed.", activityError);
        workspace.markDirty();
      }
      if (!operation.isCurrent()) return true;
      administration.setStyleGuide(savedProject.aiSettings.styleGuide || "");
      presentation.renderOutput(result.brief);
      status.set(
        activityLogged ? "AI project brief saved to style instructions" : "AI project brief saved; activity log failed",
        activityLogged ? "saved" : "dirty"
      );
      return true;
    } catch (error) {
      if (!operation.isCurrent() || error.name === "AbortError") return committed;
      if (committed) {
        status.set(`Project brief saved; display refresh failed: ${error.message}`, "dirty");
        return true;
      }
      const message = error.message || "AI project brief failed.";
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

  let activeOperation = null;
  function generate() {
    if (activeOperation) return false;
    return runProjectOperation(editorSessionStore, async (operation) => {
      activeOperation = operation;
      try {
        return await generateCurrent(operation);
      } finally {
        activeOperation = null;
      }
    });
  }
  function cancel() {
    if (!activeOperation?.isCurrent()) return false;
    activeOperation.cancel();
    promptBusy = false;
    syncLifecycle();
    presentation.renderCommandCentre();
    status.set("AI project brief canceled", "saved");
    return true;
  }
  return Object.freeze({ generate, cancel });
}
