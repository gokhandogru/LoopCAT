/**
 * Owns discrete target-producer command, selection, rendering, autosave, and
 * recovery orchestration. Segment records remain owned by EditorSessionStore;
 * mutation, persistence, and command restoration stay behind injected
 * application boundaries.
 *
 * @param {{
 *   copySourceElement: any,
 *   editorSessionStore: { getProject: () => any, getSegments: () => any[] },
 *   commands: { bus: { execute: (command: any) => Promise<any> }, createCopySource: (options: object) => any, createTmTarget: (options: object) => any, createTermTarget: (options: object) => any, createProtectedTag: (options: object) => any, changed: () => void },
 *   editLifecycle: { finalize: (segmentId: string) => unknown },
 *   persistence: { clearPending: (segment: any, options?: object) => unknown, debounce: (segment: any) => unknown },
 *   selection: { getActiveIndex: () => number, active: (segment: any) => { start: number, end: number } | null, normalize: (selection: any, targetLength: number) => { start: number, end: number } | null, focus: (selection?: { start: number, end: number } | null) => unknown },
 *   filters: { matches: (segment: any) => boolean },
 *   mutation: { capturePatch: (segment: any) => any, applyTarget: (segment: any, target: string, status: string, reason: string) => void, touch: (segment: any) => unknown, restorePatch: (segment: any, patch: any) => unknown, invalidateFilters: () => void },
 *   restoration: { restorePatch: (segmentId: string, patch: any, context?: object) => Promise<unknown> | unknown },
 *   view: { renderSegments: (options?: object) => void, renderProgress: (options?: object) => void, renderHistory: () => void },
 *   workspace: { markDirty: () => void },
 *   status: { set: (message: string, mode?: string) => void }
 * }} options
 */
export function createTargetProducerController(options) {
  const copySourceElement = options?.copySourceElement;
  const editorSessionStore = options?.editorSessionStore;
  const commands = options?.commands;
  const editLifecycle = options?.editLifecycle;
  const persistence = options?.persistence;
  const selection = options?.selection;
  const filters = options?.filters;
  const mutation = options?.mutation;
  const restoration = options?.restoration;
  const view = options?.view;
  const workspace = options?.workspace;
  const status = options?.status;
  const createTermTarget =
    typeof commands?.createTermTarget === "function" ? commands.createTermTarget : commands?.createTmTarget;
  if (!copySourceElement?.addEventListener || !copySourceElement?.removeEventListener) {
    throw new TypeError("TargetProducerController requires the Copy Source button.");
  }
  if (typeof editorSessionStore?.getProject !== "function" || typeof editorSessionStore?.getSegments !== "function") {
    throw new TypeError("TargetProducerController requires EditorSessionStore selectors.");
  }
  if (
    typeof commands?.bus?.execute !== "function" ||
    typeof commands?.createCopySource !== "function" ||
    typeof commands?.createTmTarget !== "function" ||
    typeof commands?.createProtectedTag !== "function" ||
    typeof commands?.changed !== "function"
  ) {
    throw new TypeError("TargetProducerController requires discrete target command boundaries.");
  }
  if (typeof editLifecycle?.finalize !== "function") {
    throw new TypeError("TargetProducerController requires EditTarget finalization.");
  }
  if (typeof persistence?.clearPending !== "function" || typeof persistence?.debounce !== "function") {
    throw new TypeError("TargetProducerController requires AutosaveService boundaries.");
  }
  if (
    typeof selection?.getActiveIndex !== "function" ||
    typeof selection?.active !== "function" ||
    typeof selection?.normalize !== "function" ||
    typeof selection?.focus !== "function"
  ) {
    throw new TypeError("TargetProducerController requires target selection boundaries.");
  }
  if (typeof filters?.matches !== "function") {
    throw new TypeError("TargetProducerController requires the checked filter boundary.");
  }
  if (
    typeof mutation?.capturePatch !== "function" ||
    typeof mutation?.applyTarget !== "function" ||
    typeof mutation?.touch !== "function" ||
    typeof mutation?.restorePatch !== "function" ||
    typeof mutation?.invalidateFilters !== "function"
  ) {
    throw new TypeError("TargetProducerController requires target mutation adapters.");
  }
  if (typeof restoration?.restorePatch !== "function") {
    throw new TypeError("TargetProducerController requires command restoration.");
  }
  if (
    typeof view?.renderSegments !== "function" ||
    typeof view?.renderProgress !== "function" ||
    typeof view?.renderHistory !== "function"
  ) {
    throw new TypeError("TargetProducerController requires editor rendering boundaries.");
  }
  if (typeof workspace?.markDirty !== "function" || typeof status?.set !== "function") {
    throw new TypeError("TargetProducerController requires workspace and status boundaries.");
  }

  let mounted = false;

  function currentSegment() {
    return editorSessionStore.getSegments()[selection.getActiveIndex()] || null;
  }

  async function run({ createCommand, target, reason, provenance, targetSelection = null }) {
    const segment = currentSegment();
    const projectId = editorSessionStore.getProject()?.id || segment?.projectId || "";
    if (!segment || !projectId || typeof createCommand !== "function") return null;

    editLifecycle.finalize(segment.id);
    persistence.clearPending(segment, { finalizeEdit: false });
    const beforePatch = mutation.capturePatch(segment);
    const beforeSelection = selection.active(segment);
    const nextTarget = String(target || "");
    const nextSelection = selection.normalize(targetSelection, nextTarget.length) || {
      start: nextTarget.length,
      end: nextTarget.length
    };
    const previousStatus = segment.status || (segment.target?.trim() ? "draft" : "empty");
    const passedFiltersBefore = filters.matches(segment);

    try {
      const command = createCommand({
        projectId,
        segmentId: segment.id,
        beforePatch,
        beforeSelection,
        provenance,
        restorePatch: (patch, context) =>
          restoration.restorePatch(segment.id, patch, { ...context, focusTarget: true }),
        applyFirst: () => {
          mutation.applyTarget(segment, nextTarget, nextTarget.trim() ? "draft" : "empty", reason);
          mutation.touch(segment);
          const passedFiltersAfter = filters.matches(segment);
          if (passedFiltersBefore !== passedFiltersAfter) view.renderSegments({ preserveScroll: true });
          else view.renderSegments();
          view.renderProgress({ previousStatus, nextStatus: segment.status });
          view.renderHistory();
          workspace.markDirty();
          persistence.debounce(segment);
          selection.focus(nextSelection);
          return {
            patch: mutation.capturePatch(segment),
            activeSegmentId: segment.id,
            focusTarget: true,
            selection: nextSelection
          };
        }
      });
      const result = await commands.bus.execute(command);
      commands.changed();
      return result;
    } catch (error) {
      mutation.restorePatch(segment, beforePatch);
      mutation.invalidateFilters();
      view.renderSegments({ preserveScroll: true });
      view.renderProgress();
      view.renderHistory();
      selection.focus(beforeSelection);
      status.set(`${error?.message || "Target change failed"}; existing work was preserved`, "dirty");
      return null;
    }
  }

  function insertTmTarget(target, insertOptions = {}) {
    const channel = insertOptions.channel === "concordance" ? "concordance" : "match";
    const segment = currentSegment();
    if (
      !segment ||
      segment.locked ||
      segment.isLocked ||
      segment.readOnly ||
      segment.readonly ||
      segment.status === "locked" ||
      segment.status === "confirmed" ||
      segment.reviewState === "reviewed"
    ) {
      return Promise.resolve(null);
    }
    let targetSelection = null;
    if (insertOptions.atCaret) {
      const current = String(segment.target || "");
      const selected = insertOptions.selection ||
        selection.active(segment) || { start: current.length, end: current.length };
      if (selected.start < 0 || selected.end < selected.start || selected.end > current.length)
        return Promise.resolve(null);
      const end = selected.start + target.length;
      target = current.slice(0, selected.start) + target + current.slice(selected.end);
      targetSelection = { start: end, end };
    }
    return run({
      createCommand: commands.createTmTarget,
      target,
      targetSelection,
      reason: "insert-target",
      provenance: {
        origin: "translation-memory",
        channel,
        ...(insertOptions.atCaret ? { insertion: "selection" } : {}),
        ...(insertOptions.repaired ? { repaired: true } : {}),
        ...(insertOptions.resourceId ? { resourceId: String(insertOptions.resourceId) } : {})
      }
    });
  }

  function copySourceToTarget() {
    const segment = currentSegment();
    if (!segment) return Promise.resolve(null);
    return run({
      createCommand: commands.createCopySource,
      target: segment.source,
      reason: "copy-source",
      provenance: { origin: "user", producer: "copy-source" }
    });
  }

  function insertTermTarget(targetTerm, insertOptions = {}) {
    const segment = currentSegment();
    if (!segment || !String(targetTerm || "")) return Promise.resolve(null);
    const current = String(segment.target || "");
    const selected = selection.active(segment) || { start: current.length, end: current.length };
    const term = String(targetTerm);
    const nextTarget = `${current.slice(0, selected.start)}${term}${current.slice(selected.end)}`;
    const nextPosition = selected.start + term.length;
    return run({
      createCommand: createTermTarget,
      target: nextTarget,
      reason: "insert-term",
      provenance: {
        origin: "termbase",
        ...(insertOptions.resourceId ? { resourceId: String(insertOptions.resourceId) } : {}),
        ...(insertOptions.sourceTerm ? { sourceTerm: String(insertOptions.sourceTerm) } : {})
      },
      targetSelection: { start: nextPosition, end: nextPosition }
    });
  }

  function insertProtectedTag(tagText) {
    return insertProtectedTags([tagText]);
  }

  function insertProtectedTags(tagTexts) {
    const segment = currentSegment();
    const tags = (Array.isArray(tagTexts) ? tagTexts : [tagTexts]).map(String).filter(Boolean);
    if (!segment || !tags.length) return Promise.resolve(null);
    const current = segment.target || "";
    const selected = selection.active(segment) || { start: current.length, end: current.length };
    const inserted = tags.join("");
    const nextTarget = `${current.slice(0, selected.start)}${inserted}${current.slice(selected.end)}`;
    const nextPosition = selected.start + inserted.length;
    return run({
      createCommand: commands.createProtectedTag,
      target: nextTarget,
      reason: tags.length === 1 ? "insert-tag" : "insert-tags",
      provenance: {
        origin: "user",
        producer: "protected-tag",
        ...(tags.length > 1 ? { count: tags.length } : {})
      },
      targetSelection: { start: nextPosition, end: nextPosition }
    });
  }

  const handleCopySource = () => void copySourceToTarget();

  function mount() {
    if (mounted) return false;
    copySourceElement.addEventListener("click", handleCopySource);
    mounted = true;
    return true;
  }

  function unmount() {
    if (!mounted) return false;
    copySourceElement.removeEventListener("click", handleCopySource);
    mounted = false;
    return true;
  }

  return Object.freeze({
    copySourceToTarget,
    insertProtectedTag,
    insertProtectedTags,
    insertTermTarget,
    insertTmTarget,
    mount,
    unmount
  });
}
