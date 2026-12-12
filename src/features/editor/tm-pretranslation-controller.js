import { reconcileCommittedSegmentVersion, runProjectOperation } from "./project-operation.js";
import { isUntouchedTarget, reusableTarget } from "./translation-safety.js";

/**
 * Owns TM batch-pretranslation threshold/busy state, eligible-candidate and
 * batched-match proposal construction, command/persistence sequencing,
 * provenance, presentation, best-effort secondary effects, and recovery.
 * Records, matching, storage, CommandBus, and dialog UI stay injected.
 *
 * @param {{
 *   pretranslateButton: any,
 *   editorSessionStore: { getProject: () => any, getSegments: () => any[] },
 *   segments: { getDocumentSegments: () => any[], isLocked: (segment: any) => boolean },
 *   threshold: { request: () => Promise<any> | any },
 *   tm: { getNames: (project: any) => string[], getLinks?: (project: any) => any[], context?: (segment: any) => object, contexts?: (segments: any[], project: any) => Map<string, any>, findMatchesBatch: (options: any[]) => Promise<any[]> },
 *   commands: { bus: { execute: (command: any) => Promise<any> }, create: (options: object) => any, changed: () => void },
 *   persistence: { flush: (projectId: string) => Promise<unknown>, save: (segments: any[], options?: any) => Promise<unknown> },
 *   mutation: { capturePatch: (segment: any) => any, applyTarget: (segment: any, target: string, status: string, reason: string) => void, touch: (segment: any) => unknown, restore: (segment: any, snapshot: any) => void, prepareHistory: (segment: any) => unknown },
 *   restoration: { restorePatches: (patches: any[], context?: object) => Promise<unknown> | unknown },
 *   selection: { getActiveSegmentId: () => string, focusTarget: () => unknown },
 *   presentation: { yieldToUi: () => Promise<unknown>, renderSegments: (options?: object) => void, renderProgress: () => void, renderHistory: () => void, refreshSidebar: () => Promise<unknown> },
 *   activity: { log: (details: object, operation?: object) => Promise<unknown> | unknown },
 *   workspace: { markDirty: () => void },
 *   status: { set: (message: string, mode?: string) => void },
 *   batchSize?: number,
 *   clock?: { now?: () => string },
 *   testHooks?: { beforeSave?: (segments: any[], originals?: any[]) => void },
 *   logger?: { warn?: (...args: any[]) => void }
 * }} options
 */
export function createTmPretranslationController(options) {
  const pretranslateButton = options?.pretranslateButton;
  const editorSessionStore = options?.editorSessionStore;
  const segments = options?.segments;
  const threshold = options?.threshold;
  const tm = options?.tm;
  const commands = options?.commands;
  const persistence = options?.persistence;
  const mutation = options?.mutation;
  const restoration = options?.restoration;
  const selection = options?.selection;
  const presentation = options?.presentation;
  const activity = options?.activity;
  const workspace = options?.workspace;
  const status = options?.status;
  if (
    !pretranslateButton?.addEventListener ||
    !pretranslateButton?.removeEventListener ||
    typeof pretranslateButton?.setAttribute !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires the pretranslation button.");
  }
  if (typeof editorSessionStore?.getProject !== "function" || typeof editorSessionStore?.getSegments !== "function") {
    throw new TypeError("TmPretranslationController requires EditorSessionStore selectors.");
  }
  if (typeof segments?.getDocumentSegments !== "function" || typeof segments?.isLocked !== "function") {
    throw new TypeError("TmPretranslationController requires document-segment boundaries.");
  }
  if (
    typeof threshold?.request !== "function" ||
    typeof tm?.getNames !== "function" ||
    typeof tm?.findMatchesBatch !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires threshold and TM lookup boundaries.");
  }
  if (
    typeof commands?.bus?.execute !== "function" ||
    typeof commands?.create !== "function" ||
    typeof commands?.changed !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires TM pretranslation command boundaries.");
  }
  if (typeof persistence?.flush !== "function" || typeof persistence?.save !== "function") {
    throw new TypeError("TmPretranslationController requires persistence boundaries.");
  }
  if (
    typeof mutation?.capturePatch !== "function" ||
    typeof mutation?.applyTarget !== "function" ||
    typeof mutation?.touch !== "function" ||
    typeof mutation?.restore !== "function" ||
    typeof mutation?.prepareHistory !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires target mutation adapters.");
  }
  if (typeof restoration?.restorePatches !== "function") {
    throw new TypeError("TmPretranslationController requires command restoration.");
  }
  if (typeof selection?.getActiveSegmentId !== "function" || typeof selection?.focusTarget !== "function") {
    throw new TypeError("TmPretranslationController requires segment selection boundaries.");
  }
  if (
    typeof presentation?.yieldToUi !== "function" ||
    typeof presentation?.renderSegments !== "function" ||
    typeof presentation?.renderProgress !== "function" ||
    typeof presentation?.renderHistory !== "function" ||
    typeof presentation?.refreshSidebar !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires editor presentation boundaries.");
  }
  if (
    typeof activity?.log !== "function" ||
    typeof workspace?.markDirty !== "function" ||
    typeof status?.set !== "function"
  ) {
    throw new TypeError("TmPretranslationController requires activity, workspace, and status boundaries.");
  }

  const batchSize = Math.max(1, Math.floor(Number(options.batchSize) || 100));
  const now = typeof options.clock?.now === "function" ? options.clock.now : () => new Date().toISOString();
  const beforeSave = typeof options.testHooks?.beforeSave === "function" ? options.testHooks.beforeSave : () => {};
  const logger = options.logger || console;
  let busy = false;
  let mounted = false;

  function candidateState(segment) {
    return JSON.stringify([
      segment.id,
      segment.projectId,
      segment.documentId,
      segment.source,
      segment.target,
      segment.revision,
      segment.storageVersion,
      segment.status,
      isUntouchedTarget(segment),
      segments.isLocked(segment)
    ]);
  }

  async function pretranslateCurrent(operation) {
    const project = editorSessionStore.getProject();
    if (!project || busy) return null;
    busy = true;
    try {
      const raw = await operation.wait(threshold.request());
      if (raw === null) return null;
      const scoped = typeof raw === "object";
      const matchThreshold = Number(scoped ? raw.threshold : raw);
      if (!Number.isFinite(matchThreshold) || matchThreshold < 0 || matchThreshold > 100) {
        status.set("Enter a match percentage between 0 and 100.", "dirty");
        return null;
      }
      // The preview snapshots stable IDs. An explicitly empty scope stays empty.
      const selected = scoped ? new Set(raw.segmentIds || []) : null;
      const rows = selected
        ? editorSessionStore.getSegments().filter((segment) => selected.has(segment.id))
        : segments.getDocumentSegments();
      const candidates = rows
        .filter(
          (segment) =>
            isUntouchedTarget(segment) &&
            segment.source.trim() &&
            segment.status !== "confirmed" &&
            !segments.isLocked(segment)
        )
        .map((segment) => ({ original: segment, state: candidateState(segment), segment: structuredClone(segment) }));
      if (!candidates.length) {
        status.set("No empty segments to pretranslate.", "saved");
        return null;
      }
      const unchanged = (candidate, records) => {
        const live = records.get(candidate.segment.id);
        return live === candidate.original && candidateState(live) === candidate.state;
      };
      const liveRecords = () => new Map(editorSessionStore.getSegments().map((segment) => [segment.id, segment]));
      pretranslateButton.disabled = true;
      pretranslateButton.setAttribute("aria-busy", "true");
      status.set("Pretranslating...");
      await operation.wait(presentation.yieldToUi());
      const tmNames = tm.getNames(project);
      const hasResourceLinks = typeof tm.getLinks === "function";
      const resourceLinks = hasResourceLinks ? tm.getLinks(project) || [] : [];
      const contexts = tm.contexts?.(editorSessionStore.getSegments(), project);
      const hasContext = Boolean(contexts) || typeof tm.context === "function";
      const lookupKeys = new Map();
      const uniqueLookups = Array.from(
        new Map(
          candidates.map(({ segment }) => {
            const context = hasContext ? contexts?.get(segment.id) || tm.context?.(segment) || {} : null;
            const key = hasContext ? segment.source + "\u0000" + JSON.stringify(context) : segment.source;
            lookupKeys.set(segment.id, key);
            return [key, { key, source: segment.source, context }];
          })
        ).values()
      );
      const matches = new Map();
      for (let offset = 0; offset < uniqueLookups.length; offset += batchSize) {
        const lookups = uniqueLookups.slice(offset, offset + batchSize);
        const batches = await operation.wait(
          tm.findMatchesBatch(
            lookups.map((lookup) => ({
              source: lookup.source,
              sourceLang: project.sourceLang,
              targetLang: project.targetLang,
              tmNames,
              ...(hasResourceLinks ? { resourceLinks } : {}),
              ...(hasContext ? { context: lookup.context } : {}),
              limit: 1
            }))
          )
        );
        lookups.forEach((lookup, index) => matches.set(lookup.key, batches[index]?.[0] || null));
        status.set(
          `Pretranslating... ${Math.min(offset + lookups.length, uniqueLookups.length)}/${uniqueLookups.length}`
        );
        await operation.wait(presentation.yieldToUi());
      }
      const matched = candidates.flatMap((candidate) => {
        const match = matches.get(lookupKeys.get(candidate.segment.id));
        return match && match.score >= matchThreshold && reusableTarget(match, { automatic: true })
          ? [{ ...candidate, match }]
          : [];
      });
      if (!matched.length) {
        const incomplete = [...matches.values()].some(
          (match) => match?.score >= matchThreshold && match.searchComplete !== true
        );
        status.set(
          incomplete
            ? "TM search is incomplete. Review suggestions before applying them."
            : `No TM matches at ${matchThreshold}% or higher.`,
          "saved"
        );
        return null;
      }
      await operation.wait(persistence.flush(project.id));
      let proposals = matched;
      let execution;
      let updated = [];
      // A live edit while a write is queued aborts that attempt. Rebuild the
      // command from the eligible subset so its Undo excludes skipped records.
      while (proposals.length) {
        operation.assertCurrent();
        const records = liveRecords();
        proposals = proposals.filter((candidate) => unchanged(candidate, records));
        if (!proposals.length) break;
        const activeSegmentId = selection.getActiveSegmentId() || proposals[0].segment.id;
        const attempt = proposals;
        updated = attempt.map(({ segment, match }) => {
          const proposal = structuredClone(segment);
          mutation.applyTarget(proposal, reusableTarget(match, { automatic: true }), "draft", "pretranslate");
          proposal.tmPretranslation = {
            score: Math.max(0, Math.min(100, Math.round(Number(match.score || 0)))),
            tmName: String(match.tmName || "").trim(),
            matchId: String(match.id || "").trim(),
            appliedAt: now()
          };
          Reflect.deleteProperty(proposal, "aiPretranslation");
          mutation.touch(proposal);
          return proposal;
        });
        const assertCandidates = () => {
          operation.assertCurrent();
          const current = liveRecords();
          if (attempt.some((candidate) => !unchanged(candidate, current))) {
            const error = new Error("TM candidates changed while saving.");
            error.name = "ChangedTmCandidates";
            throw error;
          }
        };
        const command = commands.create({
          projectId: project.id,
          segmentIds: attempt.map(({ segment }) => segment.id),
          beforePatches: attempt.map(({ segment }) => mutation.capturePatch(segment)),
          provenance: {
            origin: "translation-memory",
            producer: "pretranslation",
            threshold: matchThreshold,
            matchCount: attempt.length
          },
          restorePatches: (patches, context) => restoration.restorePatches(patches, { ...context, activeSegmentId }),
          applyFirst: async () => {
            assertCandidates();
            beforeSave(
              updated,
              attempt.map((candidate) => candidate.original)
            );
            await operation.commit((options) =>
              persistence.save(updated, { ...options, assertCurrent: assertCandidates })
            );
            if (operation.isCurrent()) {
              const current = liveRecords();
              attempt.forEach((candidate, index) => {
                if (!unchanged(candidate, current)) {
                  reconcileCommittedSegmentVersion(
                    current.get(candidate.segment.id),
                    updated[index],
                    candidate.original,
                    candidate.segment.storageVersion
                  );
                  return;
                }
                mutation.restore(candidate.original, updated[index]);
                mutation.prepareHistory(candidate.original);
              });
            }
            return {
              patches: updated.map((segment) => mutation.capturePatch(segment)),
              activeSegmentId,
              affectedCount: updated.length
            };
          }
        });
        try {
          execution = await commands.bus.execute(command);
          break;
        } catch (error) {
          if (error.name !== "ChangedTmCandidates") throw error;
        }
      }
      if (!operation.isCurrent()) return execution || null;
      const count = execution ? updated.length : 0;
      const skipped = matched.length - count;
      if (execution) {
        commands.changed();
        try {
          await activity.log(
            { threshold: matchThreshold, updatedCount: count, ...(skipped ? { skippedCount: skipped } : {}) },
            operation
          );
        } catch (error) {
          logger.warn?.("Pretranslation activity log failed.", error);
        }
        if (!operation.isCurrent()) return execution;
        presentation.renderSegments({ preserveScroll: true });
        presentation.renderProgress();
        try {
          await presentation.refreshSidebar();
        } catch (error) {
          logger.warn?.("TM pretranslation sidebar refresh failed.", error);
        }
        if (!operation.isCurrent()) return execution;
        workspace.markDirty();
      }
      status.set(
        `Pretranslated ${count} segment${count === 1 ? "" : "s"} at ${matchThreshold}%+${execution ? "; Undo is available" : ""}${skipped ? `; skipped ${skipped} changed segment${skipped === 1 ? "" : "s"}` : ""}`,
        "saved"
      );
      return execution || null;
    } catch (error) {
      if (!operation.isCurrent() || error.name === "AbortError") return null;
      presentation.renderSegments();
      presentation.renderProgress();
      presentation.renderHistory();
      selection.focusTarget();
      status.set(error.message || "TM pretranslation failed", "dirty");
      return null;
    } finally {
      busy = false;
      pretranslateButton.disabled = false;
      pretranslateButton.setAttribute("aria-busy", "false");
    }
  }

  function pretranslate() {
    return runProjectOperation(editorSessionStore, pretranslateCurrent);
  }

  const handlePretranslate = () => void pretranslate();

  function mount() {
    if (mounted) return false;
    pretranslateButton.addEventListener("click", handlePretranslate);
    mounted = true;
    return true;
  }

  function unmount() {
    if (!mounted) return false;
    pretranslateButton.removeEventListener("click", handlePretranslate);
    mounted = false;
    return true;
  }

  return Object.freeze({ mount, pretranslate, unmount });
}
