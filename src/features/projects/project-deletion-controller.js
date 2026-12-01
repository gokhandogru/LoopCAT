import { validateProjectDeletionControllerOptions } from "./project-deletion-controller-contract.js";

/**
 * Owns reversible project and project-document deletion orchestration.
 * Session state, confirmation, text safety, autosave, command construction and
 * execution, repositories, histories, navigation, workspace markers, activity,
 * presentation, status, test hooks, and logging remain injected owners.
 *
 * @param {any} options
 */
export function createProjectDeletionController(options) {
  const session = options?.session;
  const confirmation = options?.confirmation;
  const text = options?.text;
  const autosave = options?.autosave;
  const commands = options?.commands;
  const commandState = options?.commandState;
  const workspace = options?.workspace;
  const navigation = options?.navigation;
  const projects = options?.projects;
  const segments = options?.segments;
  const histories = options?.histories;
  const activity = options?.activity;
  const summaries = options?.summaries;
  const home = options?.home;
  const status = options?.status;
  const history = options?.history;
  const test = options?.test;
  const logger = options?.logger;

  validateProjectDeletionControllerOptions(options);

  async function deleteProject(projectId = session.getProject()?.id) {
    const project = session.getProjects().find((item) => item.id === projectId);
    if (!project) return false;
    const ok = confirmation.ask(`Move project "${text.safe(project.name)}" and all of its files to Trash?`);
    if (!ok) return false;
    const transition =
      session.beginNavigation && session.getProject()?.id === project.id ? session.beginNavigation() : null;
    const isCurrent = () => !transition || transition.isCurrent();
    try {
      if (transition) await transition.settle();
      if (!isCurrent()) return false;
      await autosave.flush(project.id);
      if (!isCurrent()) return false;
      if (test.projectDeleteFails(project)) throw new Error("Simulated project delete failure");
      const command = commands.createProjectDelete({ projectId: project.id });
      if (!command) throw new Error("The reversible project deletion service is unavailable.");
      await commands.execute(command);
      if (!isCurrent()) return true;
      commandState.selectProject(project.id);
      workspace.clear(project.id);
      if (session.getProject()?.id === project.id) {
        session.replaceProject(null);
        session.replaceSegments([]);
        navigation.openProjects();
        navigation.clearSelection();
      }
      await projects.load(false);
      if (!isCurrent()) return true;
      status.set("Project moved to Trash. Undo is available.", "saved");
      history.render();
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      status.set(error.message || "Project delete failed", "dirty");
      return false;
    } finally {
      transition?.complete?.();
    }
  }

  async function deleteDocument(documentInfo) {
    if (!session.getProject() || !documentInfo) return false;
    const ok = confirmation.ask(`Move file "${text.safe(documentInfo.name)}" to Trash?`);
    if (!ok) return false;
    const transition = session.beginNavigation?.();
    const isCurrent = () => !transition || transition.isCurrent();
    try {
      if (transition) await transition.settle();
      if (!isCurrent()) return false;
      await autosave.flush(session.getProject().id);
      if (!isCurrent()) return false;
      if (test.documentDeleteFails(documentInfo)) throw new Error("Simulated file delete failure");
      const command = commands.createDocumentDelete({
        project: session.getProject(),
        documentId: documentInfo.id
      });
      if (!command) throw new Error("The reversible file deletion service is unavailable.");
      const commandResult = await commands.execute(command);
      if (!isCurrent()) return true;
      commandState.selectProject(session.getProject().id);
      session.replaceProject(commandResult.result.project);
      session.replaceProjects(
        session
          .getProjects()
          .map((project) => (project.id === session.getProject().id ? session.getProject() : project))
      );
      const currentSegments = await segments.list(session.getProject().id);
      if (!isCurrent()) return true;
      session.replaceSegments(histories.prepare(currentSegments));
      navigation.selectDocument({ documentId: "" });
      const activeIndex = session.getSegments().length ? 0 : -1;
      navigation.selectSegment({
        activeIndex,
        segmentId: session.getSegments()[activeIndex]?.id || ""
      });
      workspace.mark();
      let fileDeleteActivityFailed = false;
      try {
        if (test.documentActivityFails(documentInfo)) throw new Error("Simulated file delete activity failure");
        await activity.log("delete-file", "Project file deleted", {
          documentId: documentInfo.id,
          fileName: documentInfo.name
        });
        if (!isCurrent()) return true;
      } catch (activityError) {
        if (!isCurrent()) return true;
        fileDeleteActivityFailed = true;
        logger.warn("File delete activity log failed.", activityError);
        workspace.mark();
      }
      await summaries.refresh();
      if (!isCurrent()) return true;
      home.show();
      status.set(
        fileDeleteActivityFailed
          ? "File moved to Trash; activity log failed"
          : "File moved to Trash. Undo is available.",
        "saved"
      );
      history.render();
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      status.set(error.message || "File delete failed", "dirty");
      return false;
    } finally {
      transition?.complete?.();
    }
  }

  return Object.freeze({ deleteProject, deleteDocument });
}
