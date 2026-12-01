import { runProjectOperation } from "../editor/project-operation.js";

/**
 * Owns command-time local AI settings persistence. Form composition, endpoint
 * policy, store/repository implementations, session records, provider/runtime
 * selection, AI commands, workspace state, and status state remain injected.
 *
 * @param {{
 *   editorSessionStore: { getProject: () => any, getProjects: () => any[], replaceProject: (project: any) => void, replaceProjects: (projects: any[]) => void },
 *   form: { readSettings: () => any },
 *   settings: { normalize: (settings: any) => any, projectUpdateFields: (localSettings: any, project: any) => object },
 *   endpoint: { assertAllowed: (settings: any) => void },
 *   localStore: { save: (settings: any) => void },
 *   persistence: { updateProject: (project: any, options?: any) => Promise<any> },
 *   workspace: { markDirty: () => void },
 *   status: { set: (message: string, mode: string) => void }
 * }} options
 */
export function createAiLocalSettingsPersistenceController(options) {
  const store = options?.editorSessionStore;
  const form = options?.form;
  const settingsBoundary = options?.settings;
  const endpoint = options?.endpoint;
  const localStore = options?.localStore;
  const persistence = options?.persistence;
  const workspace = options?.workspace;
  const status = options?.status;
  if (
    typeof store?.getProject !== "function" ||
    typeof store?.getProjects !== "function" ||
    typeof store?.replaceProject !== "function" ||
    typeof store?.replaceProjects !== "function"
  ) {
    throw new TypeError("AiLocalSettingsPersistenceController requires EditorSessionStore boundaries.");
  }
  if (
    typeof form?.readSettings !== "function" ||
    typeof settingsBoundary?.normalize !== "function" ||
    typeof settingsBoundary?.projectUpdateFields !== "function" ||
    typeof endpoint?.assertAllowed !== "function" ||
    typeof localStore?.save !== "function" ||
    typeof persistence?.updateProject !== "function" ||
    typeof workspace?.markDirty !== "function" ||
    typeof status?.set !== "function"
  ) {
    throw new TypeError(
      "AiLocalSettingsPersistenceController requires form, settings, endpoint, local-store, persistence, workspace, and status boundaries."
    );
  }

  async function persistCurrent(operation, persistOptions = {}) {
    operation.assertCurrent();
    const project = store.getProject();
    const localSettings = form.readSettings();
    if (!project) return localSettings;
    try {
      endpoint.assertAllowed(localSettings);
    } catch {
      return localSettings;
    }

    localStore.save(localSettings);
    const aiSettings = settingsBoundary.normalize({
      ...project.aiSettings,
      ...settingsBoundary.projectUpdateFields(localSettings, project)
    });
    const projectSnapshot = JSON.stringify(project);
    const assertCurrent = () => {
      operation.assertCurrent();
      if (JSON.stringify(store.getProject()) !== projectSnapshot) {
        throw new Error("Project settings changed before AI settings were saved. Retry with the current settings.");
      }
    };
    const savedProject = await operation.commit((options) =>
      persistence.updateProject({ ...project, aiSettings }, { ...options, assertCurrent })
    );
    if (!operation.isCurrent()) return localSettings;
    store.replaceProject(savedProject);
    store.replaceProjects(store.getProjects().map((item) => (item.id === savedProject.id ? savedProject : item)));
    workspace.markDirty();
    if (!persistOptions.silent) status.set("Local AI settings saved", "saved");
    return localSettings;
  }

  function persist(options = {}, operation = null) {
    if (operation) return persistCurrent(operation, options);
    return runProjectOperation(store, (job) => persistCurrent(job, options));
  }

  function persistSilently(operation = null) {
    return persist({ silent: true }, operation);
  }

  return Object.freeze({ persist, persistSilently });
}
