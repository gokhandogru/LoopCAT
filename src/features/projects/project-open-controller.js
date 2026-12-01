/**
 * Owns project selection, contextual record loading, filter restoration,
 * navigation, and initial presentation. Session records, persistence, filters,
 * navigation, rendering, and editor context remain injected owners.
 *
 * @param {{
 *   preload?: { take: (id: string) => Promise<{segments: any[], activity: any[]}>, remember: (id: string) => void },
 *   ownership?: { open: (projectId: string, options?: any) => Promise<unknown> },
 *   autosave: { flush: () => Promise<unknown> | unknown },
 *   session: {
 *     beginNavigation?: () => any,
 *     replace?: (state: any) => any,
 *     getProject: () => any,
 *     getProjects: () => any[],
 *     getSegments: () => any[],
 *     replaceProject: (project: any) => unknown,
 *     replaceSegments: (segments: any[]) => unknown,
 *     replaceActivityEvents: (events: any[]) => unknown
 *   },
 *   command: { setProjectId: (projectId: any) => unknown },
 *   repository: {
 *     getProject?: (projectId: string) => Promise<any>,
 *     listSegments: (projectId: any) => Promise<any[]> | any[],
 *     listActivity: (projectId: any) => Promise<any[]> | any[]
 *   },
 *   histories: { prepare: (segments: any[]) => any[] },
 *   terms: { load?: (project: any) => Promise<any[]>, refresh: (options?: any) => Promise<unknown> | unknown },
 *   filters: {
 *     ready: () => Promise<unknown> | unknown,
 *     restore: (projectId: any, options?: any) => Promise<unknown> | unknown
 *   },
 *   navigation: { open: (projectId: any, activeIndex: number) => unknown },
 *   presentation: { renderAll: () => unknown },
 *   context: { getView: () => string, refreshEditor: () => Promise<unknown> | unknown }
 * }} options
 */
export function createProjectOpenController(options) {
  const autosave = options?.autosave;
  const session = options?.session;
  const command = options?.command;
  const repository = options?.repository;
  const histories = options?.histories;
  const terms = options?.terms;
  const filters = options?.filters;
  const navigation = options?.navigation;
  const presentation = options?.presentation;
  const context = options?.context;

  if (typeof autosave?.flush !== "function") {
    throw new TypeError("ProjectOpenController requires an autosave boundary.");
  }
  if (
    typeof session?.getProject !== "function" ||
    typeof session.getProjects !== "function" ||
    typeof session.getSegments !== "function" ||
    typeof session.replaceProject !== "function" ||
    typeof session.replaceSegments !== "function" ||
    typeof session.replaceActivityEvents !== "function"
  ) {
    throw new TypeError("ProjectOpenController requires project session boundaries.");
  }
  if (
    typeof command?.setProjectId !== "function" ||
    typeof repository?.listSegments !== "function" ||
    typeof repository.listActivity !== "function" ||
    typeof histories?.prepare !== "function" ||
    typeof terms?.refresh !== "function"
  ) {
    throw new TypeError("ProjectOpenController requires command, repository, history, and term boundaries.");
  }
  if (
    typeof filters?.ready !== "function" ||
    typeof filters.restore !== "function" ||
    typeof navigation?.open !== "function" ||
    typeof presentation?.renderAll !== "function" ||
    typeof context?.getView !== "function" ||
    typeof context.refreshEditor !== "function"
  ) {
    throw new TypeError("ProjectOpenController requires filter, navigation, presentation, and context boundaries.");
  }

  let requestGeneration = 0;

  async function open(projectId) {
    const request = ++requestGeneration;
    // Invalidate before the first await: old jobs must not write while a new
    // project is still loading or a human-autosave flush is pending.
    const transition = session.beginNavigation?.();
    const isCurrent = () => request === requestGeneration && (!transition || transition.isCurrent());
    try {
      if (transition) await transition.settle();
      await autosave.flush();
      if (!isCurrent()) return;
      const project = repository.getProject
        ? await repository.getProject(projectId)
        : session.getProjects().find((item) => item.id === projectId) || null;
      if (!isCurrent()) return;
      const prepared = options.preload && project ? await options.preload.take(projectId) : null;
      if (!isCurrent()) return;
      const rows = project ? (prepared ? prepared.segments : await repository.listSegments(projectId)) : [];
      if (!isCurrent()) return;
      const segments = histories.prepare(rows);
      const activityEvents = project ? (prepared ? prepared.activity : await repository.listActivity(projectId)) : [];
      if (!isCurrent()) return;
      const projectTerms = terms.load ? await terms.load(project) : [];
      await filters.ready();
      if (!isCurrent()) return;
      // Include human edits made while records were loading in the handoff.
      await autosave.flush();
      if (!isCurrent()) return;
      if (options.ownership) await options.ownership.open(projectId, { isCurrent });
      if (!isCurrent()) return;
      // Production publishes the complete record set with one store notification.
      if (session.replace) session.replace({ project, segments, activityEvents, projectTerms });
      else {
        session.replaceProject(project);
        session.replaceSegments(segments);
        session.replaceActivityEvents(activityEvents);
      }
      command.setProjectId(project?.id || projectId || "");
      if (!terms.load) await terms.refresh({ isCurrent });
      if (!isCurrent()) return;
      await filters.restore(project?.id || projectId, { isCurrent });
      if (!isCurrent()) return;
      navigation.open(project?.id || projectId, segments.length ? 0 : -1);
      presentation.renderAll();
      if (options.preload && project) options.preload.remember(projectId);
      if (context.getView() === "editor") await context.refreshEditor();
    } finally {
      transition?.complete?.();
    }
  }

  return Object.freeze({ open });
}
