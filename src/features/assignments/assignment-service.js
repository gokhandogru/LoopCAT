import { canonicalStringify, sha256, validateReturnPackage, fingerprintSegments } from "./assignment-contract.js";
import { mergeReturnedFile } from "./assignment-merge.js";
import { activeSpellingClaims, spellingAdditions, spellingWords } from "./assignment-spelling.js";
import { linguistics } from "../linguistics/core.js";
import { renderAssignedOriginal } from "./assignment-native-delivery.js";

const clone = (value) => structuredClone(value);
const plain = (value) => {
  if (!value) return null;
  const { storageVersion: _v, storageWriter: _w, storageGeneration: _g, ...rest } = value;
  return rest;
};
const same = (a, b) => canonicalStringify(a) === canonicalStringify(b);
const active = (file) => ["prepared", "sent", "pending"].includes(file.status);
const sourceStructure = (project, id) => ({
  docxStructure:
    project.docxStructures?.[id] || (project.documents?.length === 1 ? project.docxStructure : null) || null,
  localizationStructure: project.localizationStructures?.[id] || null
});
const check = (store, record, key = record?.id) => ({ store, key, record: record || null });
const write = (store, value) => ({ store, value });
const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
function groupByDocument(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.documentId)) groups.set(row.documentId, []);
    groups.get(row.documentId).push(row);
  }
  for (const group of groups.values())
    group.sort((left, right) => (left.index ?? left.documentIndex ?? 0) - (right.index ?? right.documentIndex ?? 0));
  return groups;
}
function valid(report) {
  if (!report.ok) throw new Error(report.errors.join("\n"));
}

/** Durable assignment orchestration; all preview-dependent writes use guarded transactions. @param {any} options */
export function createAssignmentService(options) {
  const { storage, packages } = options;
  const now = options.now || (() => new Date().toISOString());
  const makeId = options.makeId || ((prefix) => `${prefix}-${crypto.randomUUID()}`);
  const previews = new Map();
  const records = (projectId) => storage.getAllByIndex("assignmentRecords", "projectId", projectId);
  async function readEffects(effects) {
    const grouped = new Map();
    for (const effect of effects) {
      if (!grouped.has(effect.store)) grouped.set(effect.store, []);
      grouped.get(effect.store).push(effect.key || effect.value.id);
    }
    const result = new Map();
    await Promise.all(
      [...grouped].map(async ([store, keys]) => {
        const rows = await storage.getMany(store, keys);
        result.set(store, new Map(keys.map((key, index) => [key, rows[index]])));
      })
    );
    return (store, key) => result.get(store)?.get(key);
  }
  const assertOwner = (project) => {
    if (!project || project.assignmentContext?.role === "translator")
      throw new Error("Create assignments from the owner's project.");
  };
  async function refreshIndexes() {
    try {
      await options.rebuildIndexes?.();
      return null;
    } catch (error) {
      return `Work was saved. Resource indexes need repair: ${error.message || error}`;
    }
  }
  async function prepareAssignment({
    projectId,
    documentIds,
    assignee,
    instructions = "",
    dueDate = "",
    reviewPolicy = "needs-review",
    supersede = false,
    resourceIds
  }) {
    const snapshot = await storage.getAssignmentPackageSnapshot(projectId, resourceIds);
    assertOwner(snapshot.project);
    if (!String(assignee || "").trim()) throw new Error("Enter the translator's name.");
    const existing = await records(projectId);
    const assignment = {
      id: makeId("assignment"),
      revision: 1,
      projectId,
      documentIds: [...documentIds],
      assignee: String(assignee).trim(),
      instructions,
      dueDate,
      reviewPolicy,
      sourceLang: snapshot.project.sourceLang,
      targetLang: snapshot.project.targetLang,
      createdAt: now()
    };
    if (resourceIds !== undefined) assignment.resourceIds = [...resourceIds];
    const conflicts = existing.filter(
      (row) =>
        row.kind === "owner" &&
        row.assignment.targetLang === assignment.targetLang &&
        row.files.some((file) => active(file) && documentIds.includes(file.documentId))
    );
    if (conflicts.length && !supersede)
      throw new Error(
        "Selected files already have an active assignment. Choose explicit reassignment to supersede them."
      );
    assignment.revision =
      Math.max(
        0,
        ...existing
          .filter((row) => row.kind === "owner" && row.files.some((file) => documentIds.includes(file.documentId)))
          .map((row) => row.assignment.revision || 1)
      ) + 1;
    const pkg = await packages.buildTranslationPackage({ snapshot, assignment });
    const wirePackage = await options.wire?.prepare(pkg);
    const owner = {
      id: `owner:${assignment.id}`,
      kind: "owner",
      projectId,
      assignment,
      package: pkg,
      ...(wirePackage ? { wirePackage } : {}),
      files: pkg.files.map((file) => ({
        dispatchId: file.dispatchId,
        documentId: file.documentId,
        status: "prepared"
      })),
      createdAt: now()
    };
    const changes = conflicts.map((row) =>
      write("assignmentRecords", {
        ...row,
        files: row.files.map((file) =>
          documentIds.includes(file.documentId) && active(file)
            ? { ...file, status: "superseded", supersededBy: assignment.id, supersededPreviousStatus: file.status }
            : file
        )
      })
    );
    changes.push({ ...write("assignmentRecords", owner), insertOnly: true });
    await storage.commitMutation(null, null, {
      snapshots: [
        check("projects", snapshot.project),
        { store: "segments", index: "projectId", value: projectId, records: snapshot.segments },
        { store: "assignmentRecords", index: "projectId", value: projectId, records: existing }
      ],
      changes
    });
    return storage.get("assignmentRecords", owner.id);
  }
  async function markTranslationExported(ownerId) {
    const owner = await storage.get("assignmentRecords", ownerId);
    if (!owner || owner.kind !== "owner") throw new Error("Assignment is unavailable.");
    if (owner.canceledAt || owner.files.every((file) => ["canceled", "superseded"].includes(file.status)))
      throw new Error("This assignment was canceled or superseded. Export its current replacement instead.");
    await storage.commitMutation(null, null, {
      changes: [
        write("assignmentRecords", {
          ...owner,
          exportedAt: now(),
          files: owner.files.map((file) => (file.status === "prepared" ? { ...file, status: "sent" } : file))
        })
      ]
    });
  }
  async function cancelPrepared(ownerId) {
    const owner = await storage.get("assignmentRecords", ownerId);
    if (!owner || owner.kind !== "owner") throw new Error("Assignment is unavailable.");
    if (owner.canceledAt) return owner;
    const existing = await records(owner.projectId);
    if (!owner.files.length || owner.files.some((file) => file.status !== "prepared"))
      throw new Error("Only an unexported prepared assignment can be canceled.");
    const canceled = {
      ...owner,
      canceledAt: now(),
      files: owner.files.map((file) => ({ ...file, status: "canceled" }))
    };
    const changes = [write("assignmentRecords", canceled)];
    for (const previous of existing.filter((record) => record.kind === "owner" && record.id !== owner.id)) {
      let restored = false;
      const files = previous.files.map((file) => {
        if (file.status !== "superseded" || file.supersededBy !== owner.assignment.id) return file;
        restored = true;
        const next = { ...file, status: file.returnedFile ? "pending" : file.supersededPreviousStatus || "sent" };
        delete next.supersededBy;
        delete next.supersededPreviousStatus;
        return next;
      });
      if (restored) changes.push(write("assignmentRecords", { ...previous, files }));
    }
    await storage.commitMutation(null, null, {
      snapshots: [
        check("assignmentRecords", owner),
        { store: "assignmentRecords", index: "projectId", value: owner.projectId, records: existing }
      ],
      changes
    });
    return storage.get("assignmentRecords", owner.id);
  }
  async function openTranslation(pkg) {
    let incomingWire = null;
    if (pkg?.format === "loopcat-translation-package") {
      if (!options.wire) throw new Error("Update Loopcat to open this package version.");
      const decoded = await options.wire.open(pkg);
      incomingWire = decoded.wire;
      pkg = decoded.legacy;
    }
    const prepared = await packages.prepareTranslationImport(pkg);
    const digest = incomingWire?.digest || prepared.packageDigest;
    const assignmentRecords = await storage.getAll("assignmentRecords");
    const previous = assignmentRecords.find((row) => row.kind === "recipient" && row.packageId === prepared.packageId);
    if (previous) {
      if (previous.packageDigest !== digest)
        throw new Error("This package ID was already opened with different contents.");
      return { project: await storage.get("projects", previous.projectId), reused: true };
    }
    const isolated = prepared.isolate();
    if (incomingWire) isolated.project.assignmentContext.exchangeVersion = 2;
    const recipient = {
      id: `recipient:${isolated.project.id}`,
      kind: "recipient",
      projectId: isolated.project.id,
      packageId: prepared.packageId,
      packageDigest: digest,
      ...(incomingWire ? { wirePackage: incomingWire, legacyPackage: pkg } : {}),
      ...(!incomingWire && isolated.project.spelling ? { spellingBaseline: clone(isolated.project.spelling) } : {}),
      assignment: isolated.assignment,
      files: isolated.files,
      originMap: isolated.originMap,
      submissions: {},
      proposals: [],
      createdAt: now()
    };
    const changes = [
      write("projects", isolated.project),
      ...isolated.segments.map((value) => write("segments", value)),
      ...Object.entries(isolated.resources).flatMap(([store, rows]) => rows.map((value) => write(store, value))),
      write("assignmentRecords", recipient)
    ].map((change) => ({ ...change, insertOnly: true }));
    await storage.commitMutation(null, null, {
      assignmentOperation: "open",
      snapshots: [{ store: "assignmentRecords", all: true, records: assignmentRecords }],
      changes
    });
    return { project: await storage.get("projects", isolated.project.id), warning: await refreshIndexes() };
  }
  async function addTermProposal(projectId, proposal) {
    const recipient = (await records(projectId)).find((row) => row.kind === "recipient");
    if (!recipient) throw new Error("Open a translator assignment to propose terms.");
    const project = await storage.get("projects", projectId);
    const link = project.resourceLinks.find(
      (item) => item.type === "termbase" && item.allowTermProposals && item.originResourceId === proposal.resourceId
    );
    if (!link) throw new Error("Choose a contribution-enabled supplied termbase.");
    const baseline = recipient.files.find((file) => file.documentId === proposal.documentId);
    if (!baseline || recipient.submissions[baseline.dispatchId])
      throw new Error("Choose a file that has not been returned.");
    if (!String(proposal.sourceTerm || "").trim() || !String(proposal.targetTerm || "").trim())
      throw new Error("Both terms are required.");
    const value = {
      id: makeId("term-proposal"),
      resourceId: proposal.resourceId,
      sourceTerm: proposal.sourceTerm.trim(),
      targetTerm: proposal.targetTerm.trim(),
      sourceLang: project.sourceLang,
      targetLang: project.targetLang,
      documentId: proposal.documentId,
      note: proposal.note || ""
    };
    await storage.commitMutation(null, null, {
      changes: [write("assignmentRecords", { ...recipient, proposals: [...recipient.proposals, value] })]
    });
    return value;
  }
  async function prepareReturn(projectId, documentIds) {
    const recipient = (await records(projectId)).find((row) => row.kind === "recipient");
    if (!recipient || !documentIds.length) throw new Error("Select completed assigned files.");
    const project = await storage.get("projects", projectId);
    const segments = await storage.getAllByIndex("segments", "projectId", projectId);
    const segmentsById = byId(segments);
    const segmentsByDocument = groupByDocument(segments);
    const originDocuments = new Map(
      Object.entries(recipient.originMap.documents).map(([origin, local]) => [local, origin])
    );
    const baselines = new Map(recipient.files.map((file) => [file.documentId, file]));
    const submissions = clone(recipient.submissions);
    const spellingBaseline = recipient.wirePackage?.project.spelling || recipient.spellingBaseline;
    const additions = spellingAdditions(spellingBaseline, project.spelling?.words);
    const files = [];
    for (const localId of documentIds) {
      const origin = originDocuments.get(localId);
      const baseline = baselines.get(origin);
      if (!baseline) throw new Error("A selected file is outside this assignment.");
      if (!submissions[baseline.dispatchId]) {
        const sourceRows = baseline.segments.map((base) => {
          const row = segmentsById.get(recipient.originMap.segments[base.id]);
          if (!row) throw new Error("An assigned segment is missing.");
          return { ...row, documentId: baseline.documentId };
        });
        const fingerprints = await fingerprintSegments(sourceRows);
        const rows = baseline.segments.map((base, index) => {
          const row = sourceRows[index];
          if (!row) throw new Error("An assigned segment is missing.");
          if (fingerprints.get(row) !== base.sourceFingerprint)
            throw new Error("An assigned source segment changed. Reopen the original assignment.");
          if (
            row.source?.trim() &&
            row.structure?.editable !== false &&
            !linguistics.isPreservedXliffLayout(row) &&
            (row.status !== "confirmed" || !row.target?.trim())
          )
            throw new Error("Confirm every translated segment before returning a completed file.");
          return {
            id: base.id,
            sourceFingerprint: base.sourceFingerprint,
            target: row.target || "",
            tags: row.tags || [],
            status: row.status || "empty",
            reviewState: row.reviewState || "",
            comment: row.comment || "",
            comments: row.comments || [],
            reviewNote: row.reviewNote || ""
          };
        });
        await options.validateTargets?.(project, segmentsByDocument.get(localId) || []);
        submissions[baseline.dispatchId] = {
          dispatchId: baseline.dispatchId,
          documentId: baseline.documentId,
          sourceVersionId: baseline.sourceVersionId,
          baselineDigest: baseline.digest,
          segments: rows,
          ...(additions.length ? { spellingAdditions: additions } : {}),
          proposals: recipient.proposals.filter((proposal) => proposal.documentId === origin)
        };
      }
      files.push(submissions[baseline.dispatchId]);
    }
    const pkg = {
      app: "LoopCAT",
      type: "return-package",
      version: 1,
      id: makeId("return-package"),
      assignment: recipient.assignment,
      files
    };
    valid(await validateReturnPackage(pkg));
    const wireReturn = recipient.wirePackage
      ? await options.wire.return(pkg, recipient.wirePackage, recipient.legacyPackage)
      : null;
    await storage.commitMutation(null, null, {
      snapshots: [
        check("projects", project),
        { store: "segments", index: "projectId", value: projectId, records: segments }
      ],
      changes: [
        write("assignmentRecords", {
          ...recipient,
          submissions,
          lastReturn: pkg,
          ...(wireReturn ? { lastWireReturn: wireReturn } : {}),
          returnPreparedAt: now()
        })
      ]
    });
    return wireReturn || pkg;
  }
  /** @param {any} [capturedProject] Project snapshot captured together with currentRows. */
  async function exportNative(projectId, documentId, currentRows, capturedProject) {
    if (capturedProject !== undefined && capturedProject?.id !== projectId)
      throw new Error("The export snapshot belongs to another project.");
    const recipient = (await records(projectId)).find((row) => row.kind === "recipient");
    if (!recipient?.wirePackage) {
      const project = capturedProject === undefined ? await storage.get("projects", projectId) : capturedProject;
      const retained = project?.localizationStructures?.[documentId]?.exchangeSource;
      if (!retained) return null;
      const rows = (currentRows || (await storage.getAllByIndex("segments", "projectId", projectId))).filter(
        (row) => row.documentId === documentId
      );
      return options.wire.export(
        retained.file,
        rows.map((row) => ({ ...row, originId: row.structure?.exchangeSegmentId })),
        retained.project
      );
    }
    const origin = Object.entries(recipient.originMap.documents).find(([, local]) => local === documentId)?.[0];
    const file = recipient.wirePackage.files.find((file) => file.documentId === origin);
    if (!file) throw new Error("File is outside this assignment.");
    const rows = currentRows || (await storage.getAllByIndex("segments", "projectId", projectId));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const segments = file.segments.map((segment) => {
      const row = byId.get(recipient.originMap.segments[segment.id]);
      if (!row || row.documentId !== documentId) throw new Error("The assigned segment mapping is incomplete.");
      return { ...row, originId: segment.id };
    });
    const project = recipient.wirePackage.project;
    const result = await options.wire.export(file, segments, project, Boolean(options.originalFormats));
    if (!result?.renderOriginal) return result;
    return renderAssignedOriginal(options.originalFormats, file, segments, project, result.warnings);
  }
  async function markReturnExported(projectId, packageId) {
    const recipient = (await records(projectId)).find((row) => row.kind === "recipient");
    if (recipient?.lastReturn?.id !== packageId) throw new Error("Return package changed before export finished.");
    await storage.commitMutation(null, null, {
      changes: [write("assignmentRecords", { ...recipient, returnExportedAt: now() })]
    });
  }
  async function stageReturn(pkg) {
    if (pkg?.format === "loopcat-return-package") {
      if (!options.wire) throw new Error("Update Loopcat to open this return version.");
      const original = await storage.get("assignmentRecords", "owner:" + pkg.assignmentId);
      if (!original) throw new Error("The original owner assignment is unavailable. Restore its continuation backup.");
      pkg = await options.wire.stage(pkg, original.wirePackage, original.package);
    }
    valid(await validateReturnPackage(pkg));
    const owner = await storage.get("assignmentRecords", `owner:${pkg.assignment.id}`);
    if (
      !owner ||
      owner.assignment.projectId !== pkg.assignment.projectId ||
      owner.assignment.revision !== pkg.assignment.revision
    )
      throw new Error("The original assignment baseline is unavailable. Restore the owner's project backup first.");
    valid(validateReturnPackage(pkg, owner.package));
    const next = { ...owner, files: owner.files.map((file) => ({ ...file })) };
    const changes = [];
    for (const returned of pkg.files) {
      const file = next.files.find(
        (item) => item.dispatchId === returned.dispatchId && item.documentId === returned.documentId
      );
      const baseline = owner.package.files.find((item) => item.dispatchId === returned.dispatchId);
      if (!file || returned.baselineDigest !== baseline.digest || returned.sourceVersionId !== baseline.sourceVersionId)
        throw new Error("A returned file does not match its dispatched baseline.");
      const digest = await sha256(returned);
      if (file.digest && file.digest !== digest)
        throw new Error("This file revision already has a different immutable submission. Reissue it for corrections.");
      if (file.digest) continue;
      Object.assign(file, {
        returnedFile: returned,
        digest,
        returnId: pkg.id,
        receivedAt: now(),
        status: ["superseded", "canceled"].includes(file.status) ? file.status : "pending"
      });
      for (const proposal of returned.proposals || []) {
        if (
          !owner.package.project.resourceLinks.some(
            (link) => link.resourceId === proposal.resourceId && link.type === "termbase" && link.contribute
          )
        )
          throw new Error("A term proposal targets a termbase outside the assignment.");
        if (proposal.sourceLang !== owner.assignment.sourceLang || proposal.targetLang !== owner.assignment.targetLang)
          throw new Error("A term proposal has an incompatible language pair.");
        const proposalId = `${owner.id}:proposal:${proposal.id}`;
        const previous = await storage.get("assignmentRecords", proposalId);
        if (previous && !same(previous.proposal, proposal))
          throw new Error("A term proposal ID was reused with different contents.");
        if (!previous)
          changes.push({
            ...write("assignmentRecords", {
              id: proposalId,
              kind: "term-proposal",
              projectId: owner.projectId,
              assignmentId: owner.assignment.id,
              proposal,
              status: "pending",
              createdAt: now()
            }),
            insertOnly: true
          });
      }
    }
    changes.push(write("assignmentRecords", next));
    await storage.commitMutation(null, null, { changes });
    return storage.get("assignmentRecords", owner.id);
  }
  async function previewReturn(ownerId, dispatchIds, choices = {}) {
    const owner = await storage.get("assignmentRecords", ownerId);
    if (!owner || !dispatchIds.length) throw new Error("Select pending returned files.");
    const snapshot = await storage.getAssignmentPreviewSnapshot(owner.projectId);
    assertOwner(snapshot.project);
    const filesByDispatch = new Map(owner.files.map((file) => [file.dispatchId, file]));
    const baselinesByDispatch = new Map(owner.package.files.map((file) => [file.dispatchId, file]));
    const documentsById = byId(snapshot.project.documents);
    const segmentsByDocument = groupByDocument(snapshot.segments);
    const languagePairChanged =
      snapshot.project.sourceLang !== owner.assignment.sourceLang ||
      snapshot.project.targetLang !== owner.assignment.targetLang;
    const results = [];
    for (const dispatchId of dispatchIds) {
      const file = filesByDispatch.get(dispatchId);
      if (file?.status !== "pending")
        throw new Error(
          "Only pending returns can be merged. Accepted, rejected, or superseded files retain their existing decisions."
        );
      const baseline = baselinesByDispatch.get(dispatchId);
      const currentSegments = segmentsByDocument.get(file.documentId) || [];
      const currentDocument = documentsById.get(file.documentId);
      const result = languagePairChanged
        ? {
            ok: false,
            changes: [],
            unchangedIds: [],
            conflicts: [],
            blocked: ["The project language pair changed after dispatch. Reissue the affected files."]
          }
        : currentDocument
          ? await mergeReturnedFile({
              baseline,
              currentSegments,
              returnedFile: file.returnedFile,
              reviewPolicy: owner.assignment.reviewPolicy,
              choices,
              projectId: owner.projectId,
              currentDocument,
              currentSourceStructure: sourceStructure(snapshot.project, file.documentId)
            })
          : {
              ok: false,
              changes: [],
              unchangedIds: [],
              conflicts: [],
              blocked: ["The assigned file is no longer in the project."]
            };
      if (result.ok) {
        try {
          const changed = new Map(result.changes.map((row) => [row.id, row]));
          await options.validateTargets?.(
            snapshot.project,
            currentSegments.map((row) => changed.get(row.id) || row)
          );
        } catch (error) {
          result.ok = false;
          result.blocked = [error.message || String(error)];
        }
      }
      results.push({ dispatchId, documentId: file.documentId, ...result });
    }
    const id = makeId("merge-preview");
    const preview = {
      id,
      owner,
      snapshot,
      results,
      dispatchIds: [...dispatchIds],
      ok: results.every((result) => result.ok),
      createdAt: now()
    };
    // UI disposal is immediate; this cap also bounds retention for non-UI callers.
    while (previews.size >= 4) previews.delete(previews.keys().next().value);
    previews.set(id, preview);
    const {
      docxStructures: _docx,
      localizationStructures: _localization,
      docxStructure: _legacy,
      ...displayProject
    } = snapshot.project;
    const selectedDocuments = new Set(results.map((result) => result.documentId));
    return clone({
      ...preview,
      owner: {
        id: owner.id,
        projectId: owner.projectId,
        assignment: owner.assignment,
        files: owner.files.map(({ returnedFile: _returned, ...file }) => file)
      },
      snapshot: {
        project: displayProject,
        segments: snapshot.segments.filter((row) => selectedDocuments.has(row.documentId))
      }
    });
  }
  async function acceptReturn(previewId) {
    const preview = previews.get(previewId);
    if (!preview?.ok)
      throw new Error("Resolve every conflict and structural issue in the selected files before accepting them.");
    const { owner, snapshot } = preview;
    const segmentsById = byId(snapshot.segments);
    const segmentsByDocument = groupByDocument(snapshot.segments);
    const filesByDispatch = new Map(owner.files.map((file) => [file.dispatchId, file]));
    const receiptId = makeId("return-receipt");
    const changed = preview.results.flatMap((result) =>
      result.changes.map((row) => {
        const file = filesByDispatch.get(result.dispatchId);
        const original = segmentsById.get(row.id);
        const targetChanged = !same(
          [original.target, original.tags || [], original.status],
          [row.target, row.tags || [], row.status]
        );
        return {
          ...row,
          updatedAt: now(),
          ...(targetChanged
            ? {
                assignmentProvenance: {
                  assignmentId: owner.assignment.id,
                  dispatchId: file.dispatchId,
                  returnId: file.returnId,
                  reviewPolicy: owner.assignment.reviewPolicy,
                  acceptedAt: now(),
                  acceptedTarget: row.target,
                  receiptId
                }
              }
            : {})
        };
      })
    );
    const tmPlan = options.prepareTm
      ? await options.prepareTm(snapshot.project, changed)
      : { changes: changed.map((row) => write("segments", row)), snapshots: [] };
    const changes = tmPlan.changes || [];
    const plannedSegments = new Set(
      changes.filter((change) => change.store === "segments").map((change) => change.value?.id)
    );
    for (const segment of changed) if (!plannedSegments.has(segment.id)) changes.push(write("segments", segment));
    const readBefore = await readEffects(changes);
    const effects = [];
    for (const change of changes)
      effects.push({
        store: change.store,
        key: change.key || change.value.id,
        before: plain(readBefore(change.store, change.key || change.value.id)),
        after: change.delete ? null : plain(change.value)
      });
    // Keep ownership of individual words separate from segment and TM effects.
    // Replacing a whole project during undo would clobber later owner edits.
    const additions = new Set();
    const supplied = new Set(spellingWords(owner.package.project.spelling?.words));
    for (const id of preview.dispatchIds) {
      for (const word of spellingWords(filesByDispatch.get(id).returnedFile.spellingAdditions)) {
        if (!supplied.has(word)) additions.add(word);
      }
    }
    const spellingChecks = [];
    const spellingClaims = [];
    if (additions.size) {
      const history = await records(owner.projectId);
      spellingChecks.push({ store: "assignmentRecords", index: "projectId", value: owner.projectId, records: history });
      const claimed = activeSpellingClaims(history);
      const existing = new Set(spellingWords(snapshot.project.spelling?.words));
      const before = existing.size;
      for (const word of additions) {
        if (!existing.has(word) || claimed.has(word)) spellingClaims.push(word);
        existing.add(word);
      }
      if (existing.size !== before)
        changes.push(
          write("projects", {
            ...snapshot.project,
            spelling: { ...snapshot.project.spelling, words: spellingWords([...existing]) }
          })
        );
    }
    const receipt = {
      id: receiptId,
      kind: "merge-receipt",
      projectId: owner.projectId,
      assignmentId: owner.assignment.id,
      ownerId: owner.id,
      dispatchIds: preview.dispatchIds,
      ...(spellingClaims.length ? { spellingClaims } : {}),
      effects,
      createdAt: now(),
      status: "accepted"
    };
    changes.push(
      write("assignmentRecords", {
        ...owner,
        files: owner.files.map((file) =>
          preview.dispatchIds.includes(file.dispatchId) ? { ...file, status: "accepted", receiptId } : file
        )
      }),
      { ...write("assignmentRecords", receipt), insertOnly: true }
    );
    await storage.commitMutation(null, null, {
      snapshots: [
        check("projects", snapshot.project),
        check("assignmentRecords", owner),
        ...spellingChecks,
        ...preview.results.map((result) => ({
          store: "segments",
          index: "projectId",
          value: owner.projectId,
          where: { documentId: result.documentId },
          records: segmentsByDocument.get(result.documentId) || []
        })),
        ...(tmPlan.snapshots || [])
      ],
      changes
    });
    previews.delete(previewId);
    return { receipt: await storage.get("assignmentRecords", receiptId), warning: await refreshIndexes() };
  }
  async function rejectReturn(ownerId, dispatchIds) {
    const owner = await storage.get("assignmentRecords", ownerId);
    if (
      !owner ||
      !dispatchIds.length ||
      dispatchIds.some((id) => owner.files.find((file) => file.dispatchId === id)?.status !== "pending")
    )
      throw new Error("Select pending files to reject.");
    const receiptId = makeId("return-receipt");
    await storage.commitMutation(null, null, {
      changes: [
        write("assignmentRecords", {
          ...owner,
          files: owner.files.map((file) =>
            dispatchIds.includes(file.dispatchId) ? { ...file, status: "rejected", receiptId } : file
          )
        }),
        write("assignmentRecords", {
          id: receiptId,
          kind: "merge-receipt",
          projectId: owner.projectId,
          ownerId,
          dispatchIds,
          status: "rejected",
          effects: [],
          createdAt: now()
        })
      ]
    });
  }
  async function undo(receiptId) {
    const receipt = await storage.get("assignmentRecords", receiptId);
    if (!receipt || receipt.undoneAt || receipt.status !== "accepted")
      throw new Error("This receipt cannot be undone.");
    const changes = [];
    /** @type {any[]} */
    const snapshots = [check("assignmentRecords", receipt)];
    const contributionEffects = receipt.effects.filter((effect) => effect.store === "tmContributions");
    const retainedEntries = new Set();
    const owned = new Set(contributionEffects.map((item) => item.key));
    for (const effect of receipt.effects.filter((item) => item.store === "tmEntries" && !item.before)) {
      const refs = await storage.getAllByIndex("tmContributions", "tmEntryId", effect.key);
      snapshots.push({ store: "tmContributions", index: "tmEntryId", value: effect.key, records: refs });
      if (refs.some((ref) => !owned.has(ref.id))) retainedEntries.add(effect.key);
    }
    const readCurrent = await readEffects(receipt.effects);
    let allAssignmentRecords;
    for (const effect of receipt.effects) {
      const current = readCurrent(effect.store, effect.key);
      // Resource timestamps describe the shared resource, not this return's ownership.
      if (effect.store === "resources") continue;
      if (effect.store === "tmEntries" && retainedEntries.has(effect.key)) continue;
      if (effect.store === "tmTokenIndex" && retainedEntries.has((effect.after || effect.before)?.tmEntryId)) continue;
      if (effect.store === "terms" && !effect.before) {
        if (!allAssignmentRecords) {
          allAssignmentRecords = await storage.getAll("assignmentRecords");
          snapshots.push({ store: "assignmentRecords", all: true, records: allAssignmentRecords });
        }
        const approvals = allAssignmentRecords.filter(
          (record) =>
            record.kind === "term-proposal" &&
            record.status === "approved" &&
            record.termId === effect.key &&
            record.receiptId !== receipt.id
        );
        if (approvals.length) {
          for (const approval of approvals) snapshots.push(check("assignmentRecords", approval));
          continue;
        }
      }
      if (!same(plain(current), effect.after))
        throw new Error("Later work changed a merged value. Review it manually; undo preserved all current work.");
      snapshots.push(check(effect.store, current, effect.key));
      changes.push(
        effect.before
          ? write(effect.store, { ...effect.before, storageVersion: current?.storageVersion || 0 })
          : { store: effect.store, key: effect.key, value: current, delete: true }
      );
    }
    if (receipt.kind === "merge-receipt" && receipt.spellingClaims?.length) {
      const project = await storage.get("projects", receipt.projectId);
      const history = await records(receipt.projectId);
      snapshots.push(check("projects", project), {
        store: "assignmentRecords",
        index: "projectId",
        value: receipt.projectId,
        records: history
      });
      const shared = activeSpellingClaims(history, receipt.id);
      const remove = new Set(spellingWords(receipt.spellingClaims).filter((word) => !shared.has(word)));
      const current = spellingWords(project.spelling?.words);
      const words = current.filter((word) => !remove.has(word));
      if (words.length !== current.length)
        changes.push(write("projects", { ...project, spelling: { ...project.spelling, words } }));
    }
    changes.push(write("assignmentRecords", { ...receipt, undoneAt: now() }));
    await storage.commitMutation(null, null, { snapshots, changes });
    return { warning: await refreshIndexes() };
  }
  async function decideTerm(proposalId, decision, destinationId = "") {
    const record = await storage.get("assignmentRecords", proposalId);
    if (!record || record.kind !== "term-proposal" || record.status !== "pending")
      throw new Error("This proposal already has a decision or is unavailable.");
    if (decision === "reject") {
      await storage.commitMutation(null, null, {
        changes: [write("assignmentRecords", { ...record, status: "rejected", decidedAt: now() })]
      });
      return {};
    }
    if (decision !== "approve") throw new Error("Choose approve or reject.");
    const resource = await storage.get("resources", destinationId || record.proposal.resourceId);
    if (!resource || resource.type !== "termbase" || resource.readOnly || resource.archived)
      throw new Error("Choose an available writable termbase before approving this proposal.");
    const proposal = record.proposal;
    const languages = new Set((resource.languages || [resource.sourceLang, resource.targetLang]).filter(Boolean));
    if (!languages.has(proposal.sourceLang) || !languages.has(proposal.targetLang))
      throw new Error("The termbase languages do not match this proposal.");
    const entries = await storage.getAllByIndex("terms", "resourceId", resource.id);
    const existing = entries.find(
      (term) =>
        term.sourceLang === proposal.sourceLang &&
        term.targetLang === proposal.targetLang &&
        term.sourceTerm === proposal.sourceTerm &&
        term.targetTerm === proposal.targetTerm
    );
    const term = existing || {
      id: makeId("term"),
      resourceId: resource.id,
      termBaseName: resource.name,
      sourceTerm: proposal.sourceTerm,
      targetTerm: proposal.targetTerm,
      sourceLang: proposal.sourceLang,
      targetLang: proposal.targetLang,
      languagePair: `${proposal.sourceLang}::${proposal.targetLang}`,
      note: proposal.note || "",
      createdAt: now(),
      updatedAt: now()
    };
    const receiptId = makeId("term-receipt");
    const effects = existing ? [] : [{ store: "terms", key: term.id, before: null, after: term }];
    await storage.commitMutation(null, null, {
      snapshots: [
        check("resources", resource),
        { store: "terms", index: "resourceId", value: resource.id, records: entries }
      ],
      changes: [
        ...(existing ? [] : [{ ...write("terms", term), insertOnly: true }]),
        write("assignmentRecords", { ...record, status: "approved", decidedAt: now(), termId: term.id, receiptId }),
        write("assignmentRecords", {
          id: receiptId,
          kind: "term-receipt",
          projectId: record.projectId,
          proposalId,
          status: "accepted",
          effects,
          createdAt: now()
        })
      ]
    });
    return { warning: await refreshIndexes() };
  }
  return {
    list: records,
    prepareAssignment,
    markTranslationExported,
    cancelPrepared,
    openTranslation,
    addTermProposal,
    prepareReturn,
    markReturnExported,
    exportNative,
    stageReturn,
    previewReturn,
    discardPreview: (id) => previews.delete(id),
    acceptReturn,
    rejectReturn,
    undo,
    decideTerm,
    repairIndexes: refreshIndexes
  };
}
