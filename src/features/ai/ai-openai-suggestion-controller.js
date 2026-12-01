import { validateAiOpenAiSuggestionControllerOptions } from "./ai-openai-suggestion-controller-contract.js";
import { guardProjectSegments, runProjectOperation } from "../editor/project-operation.js";

/**
 * Owns the explicit-consent direct OpenAI suggestion-request flow: validation,
 * settings/key setup, project/list synchronization, context and provider
 * routing, suggestion-storage result handling, and exact setup recovery.
 * Records, provider transport, context lookup, key storage, repositories, and
 * suggestion persistence remain injected.
 *
 * @param {{
 *   editorSessionStore: { beginOperation?: () => any, getProject: () => any, getProjects: () => any[], getSegments: () => any[], replaceProject: (project: any) => void, replaceProjects: (projects: any[]) => void },
 *   selection: { getActiveIndex: () => number },
 *   administration: { readGlobalForm: () => any, readSecrets: () => any },
 *   settings: { normalize: (settings: any) => any },
 *   provider: { isOpenAi: (settings: any) => boolean, appearsOffline: () => boolean, request: (options: object) => Promise<any> },
 *   keys: { readStored: () => string, snapshot: () => any, save: (value: string, remember: boolean) => void, restore: (snapshot: any) => unknown },
 *   consent: { externalShare: (details: object) => boolean | Promise<boolean> },
 *   persistence: { updateProject: (project: any, options?: any) => Promise<any> },
 *   context: { forSegment: (segment: any, settings: any) => Promise<[any[], any[]]> },
 *   suggestions: { append: (segment: any, suggestion: any, operation?: any) => Promise<any> },
 *   presentation: { renderEditor: () => void },
 *   workspace: { markDirty: () => void, markRollbackDirty: (projectId: string) => void },
 *   status: { set: (message: string, mode?: string) => void },
 *   defaults: { model: string },
 *   testHooks?: { beforeProjectSave?: (project: any) => void },
 *   logger?: { warn?: (...values: any[]) => void }
 * }} options
 */
export function createAiOpenAiSuggestionController(options) {
  const editorSessionStore = options?.editorSessionStore;
  const selection = options?.selection;
  const administration = options?.administration;
  const settingsBoundary = options?.settings;
  const provider = options?.provider;
  const keys = options?.keys;
  const consent = options?.consent;
  const persistence = options?.persistence;
  const context = options?.context;
  const suggestions = options?.suggestions;
  const presentation = options?.presentation;
  const workspace = options?.workspace;
  const status = options?.status;

  validateAiOpenAiSuggestionControllerOptions(options);

  const beforeProjectSave =
    typeof options.testHooks?.beforeProjectSave === "function" ? options.testHooks.beforeProjectSave : () => {};
  const warn = typeof options.logger?.warn === "function" ? options.logger.warn.bind(options.logger) : () => {};
  let activeOperation = null;

  function currentSegment() {
    return editorSessionStore.getSegments()[selection.getActiveIndex()] || null;
  }

  function replaceProjectInList(project) {
    editorSessionStore.replaceProjects(
      editorSessionStore.getProjects().map((item) => (item.id === project.id ? project : item))
    );
  }

  async function restoreProject(previousProject, previousProjects, projectPersisted, committedVersion, operation) {
    operation.assertCurrent();
    if (!projectPersisted) {
      editorSessionStore.replaceProject(previousProject);
      editorSessionStore.replaceProjects(previousProjects);
      return;
    }
    try {
      const restoredProject = await operation.commit((writeOptions) =>
        persistence.updateProject(
          {
            ...previousProject,
            ...(committedVersion !== undefined ? { storageVersion: committedVersion } : {})
          },
          writeOptions
        )
      );
      operation.assertCurrent();
      editorSessionStore.replaceProject(restoredProject);
      replaceProjectInList(restoredProject);
    } catch (rollbackError) {
      if (!operation.isCurrent()) return;
      warn("Project AI settings rollback failed.", rollbackError);
      editorSessionStore.replaceProject(previousProject);
      editorSessionStore.replaceProjects(previousProjects);
      workspace.markRollbackDirty(previousProject.id);
    }
  }

  async function createForOperation(operation) {
    const project = editorSessionStore.getProject();
    const segment = currentSegment();
    if (!project || !segment) return undefined;
    const requestSegment = structuredClone(segment);
    const segmentGuard = guardProjectSegments(editorSessionStore, [segment]);
    const globalForm = administration.readGlobalForm() || {};
    const secrets = administration.readSecrets() || {};
    const aiSettings = settingsBoundary.normalize({
      ...project.aiSettings,
      enabled: Boolean(globalForm.enabled),
      provider: globalForm.provider || "OpenAI",
      model: globalForm.model || options.defaults.model,
      sendSourceToAi: Boolean(globalForm.sendSourceToAi),
      useTmContext: globalForm.useTmContext !== false,
      useTermbaseContext: globalForm.useTermbaseContext !== false,
      styleGuide: globalForm.styleGuide || ""
    });
    if (!aiSettings.enabled) {
      status.set("Enable AI helpers before requesting an OpenAI suggestion.", "dirty");
      return undefined;
    }
    if (!aiSettings.sendSourceToAi) {
      status.set("Turn on source sharing before sending a segment to OpenAI.", "dirty");
      return undefined;
    }
    if (!provider.isOpenAi(aiSettings)) {
      status.set("Choose OpenAI as the provider before requesting an OpenAI suggestion.", "dirty");
      return undefined;
    }
    if (!String(segment.source || "").trim()) {
      status.set("The active segment has no source text.", "dirty");
      return undefined;
    }
    if (provider.appearsOffline()) {
      status.set(
        "OpenAI suggestions need an internet connection. LoopCAT appears to be offline; no source text, API key, or AI settings were sent or saved.",
        "dirty"
      );
      return undefined;
    }
    const apiKey = String(secrets.openAiKey || "").trim() || keys.readStored();
    if (!apiKey) {
      status.set("Add your OpenAI API key first.", "dirty");
      return undefined;
    }
    const contextLabels = [
      aiSettings.useTmContext ? "local TM matches" : "",
      aiSettings.useTermbaseContext ? "local termbase hits" : "",
      aiSettings.styleGuide ? "style instructions" : ""
    ].filter(Boolean);
    if (
      !(await operation.wait(
        consent.externalShare({
          provider: "OpenAI",
          includesSourceText: true,
          contextLabels
        })
      ))
    ) {
      status.set("OpenAI suggestion canceled", "dirty");
      return undefined;
    }

    const previousProject = structuredClone(project);
    const previousProjects = editorSessionStore.getProjects().map((item) => structuredClone(item));
    const previousKey = keys.snapshot();
    let projectPersisted = false;
    let committedVersion;
    let requestProject = project;
    try {
      beforeProjectSave(project);
      const savedProject = await operation.commit((writeOptions) =>
        persistence.updateProject({ ...project, aiSettings }, writeOptions)
      );
      committedVersion = savedProject.storageVersion;
      projectPersisted = true;
      operation.assertCurrent();
      requestProject = savedProject;
      editorSessionStore.replaceProject(savedProject);
      replaceProjectInList(savedProject);
      await operation.wait(keys.save(apiKey, Boolean(secrets.rememberOpenAiKey)));
      workspace.markDirty();
      presentation.renderEditor();
      status.set("Requesting OpenAI suggestion...");
    } catch (error) {
      if (!operation.isCurrent()) return undefined;
      await restoreProject(previousProject, previousProjects, projectPersisted, committedVersion, operation);
      if (!operation.isCurrent()) return undefined;
      keys.restore(previousKey);
      presentation.renderEditor();
      status.set(error.message || "OpenAI suggestion setup failed", "dirty");
      return undefined;
    }
    try {
      segmentGuard.assertCurrent();
      const [tmMatches, terms] = await operation.wait(context.forSegment(requestSegment, aiSettings));
      segmentGuard.assertCurrent();
      const suggestion = await operation.wait(
        provider.request({
          apiKey,
          segment: requestSegment,
          tmMatches,
          terms,
          project: requestProject,
          signal: operation.signal
        })
      );
      segmentGuard.assertCurrent();
      const saved = await suggestions.append(segment, suggestion, operation);
      operation.assertCurrent();
      if (saved?.ok) {
        status.set(
          saved.activityLogged
            ? "OpenAI suggestion ready for review"
            : "OpenAI suggestion ready for review; activity log failed",
          saved.activityLogged ? "saved" : "dirty"
        );
      }
    } catch (error) {
      if (!operation.isCurrent()) return undefined;
      status.set(error.message || "OpenAI suggestion failed", "dirty");
    }
    return undefined;
  }

  function create() {
    if (activeOperation) return Promise.resolve(undefined);
    return runProjectOperation(editorSessionStore, async (operation) => {
      activeOperation = operation;
      try {
        return await createForOperation(operation);
      } finally {
        if (activeOperation === operation) activeOperation = null;
      }
    });
  }

  function cancel() {
    if (!activeOperation || !activeOperation.isCurrent()) return false;
    activeOperation.cancel();
    return true;
  }

  return Object.freeze({ cancel, create });
}
