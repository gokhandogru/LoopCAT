import * as engine from "../../vendor/package-exchange.mjs";
import { sha256 } from "./assignment-contract.js";
import { spellingSnapshot, spellingWords } from "./assignment-spelling.js";
import {
  assignmentResourceDigest,
  assignmentToLocal,
  assignmentWithOriginals,
  RESOURCE_ORIGINALS
} from "./assignment-resource-originals.js";

const engines = new Map([
  [engine.proEngine.id, engine.proEngine],
  [engine.loopcatEngine.id, engine.loopcatEngine]
]);
const capabilities = new Set([engine.CONTRACT_CAPABILITY, engine.SPELLING_CAPABILITY, RESOURCE_ORIGINALS]);
const same = (a, b) => engine.digestJson(a ?? null) === engine.digestJson(b ?? null);
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function validateSpellingHistory(record, byId) {
  if (record.spellingBaseline !== undefined) {
    check(record.kind === "recipient" && !record.wirePackage, "Unexpected legacy spelling baseline.");
    spellingSnapshot(record.spellingBaseline, true);
  }
  if (record.kind === "owner") {
    const spelling = record.package?.project?.spelling;
    if (spelling !== undefined) spellingSnapshot(spelling, true);
    for (const file of record.files) {
      if (file.returnedFile?.spellingAdditions === undefined) continue;
      check(
        spelling &&
          file.returnedFile.dispatchId === file.dispatchId &&
          file.digest === (await sha256(file.returnedFile)),
        "The returned spelling additions changed."
      );
      spellingWords(file.returnedFile.spellingAdditions);
    }
  }
  if (record.kind === "recipient") {
    const baseline = record.wirePackage?.project?.spelling || record.spellingBaseline;
    const dispatches = new Set(record.files.map((file) => file.dispatchId));
    for (const [id, file] of Object.entries(record.submissions || {})) {
      if (file?.spellingAdditions === undefined) continue;
      check(
        baseline && dispatches.has(id) && file.dispatchId === id,
        "The spelling additions have no matching dispatch."
      );
      spellingWords(file.spellingAdditions);
    }
    for (const file of record.lastWireReturn?.files || record.lastReturn?.files || []) {
      check(
        same(record.submissions?.[file.dispatchId]?.spellingAdditions, file.spellingAdditions),
        "The submitted spelling additions differ from the saved return."
      );
    }
  }
  if (record.spellingClaims !== undefined) {
    const owner = byId.get(record.ownerId);
    check(
      record.kind === "merge-receipt" &&
        record.status === "accepted" &&
        owner?.kind === "owner" &&
        owner.projectId === record.projectId &&
        owner.assignment.id === record.assignmentId,
      "Invalid spelling merge receipt."
    );
    const dispatches = new Set(record.dispatchIds);
    const contributed = new Set();
    for (const file of owner.files) {
      if (!dispatches.has(file.dispatchId) || file.receiptId !== record.id || file.status !== "accepted") continue;
      for (const word of spellingWords(file.returnedFile?.spellingAdditions)) contributed.add(word);
    }
    const supplied = new Set(spellingWords(owner.package.project.spelling?.words));
    check(
      spellingWords(record.spellingClaims).every((word) => contributed.has(word) && !supplied.has(word)),
      "A spelling merge receipt includes words outside the accepted return."
    );
  }
}

/** Validate immutable envelopes and their local identity graph before publishing a restored database. */
export async function validateExchangeBackup({ projects, segments, records }) {
  const byProject = new Map(projects.map((project) => [project.id, project]));
  const byId = new Map(records.map((record) => [record.id, record]));
  const rows = new Map(segments.map((segment) => [segment.id, segment]));
  const seen = new Set();
  for (const record of records) {
    await validateSpellingHistory(record, byId);
    if (!record.wirePackage) continue;
    const wire = engine.parseAssignment(record.wirePackage);
    await engine.validateActivation(wire, capabilities, engines);
    const project = byProject.get(record.projectId);
    check(project && ["owner", "recipient"].includes(record.kind), "A restored package belongs to an unknown project.");
    check(
      record.assignment?.id === wire.assignment.id && record.assignment.revision === wire.assignment.revision,
      "The restored assignment identity differs from its immutable envelope."
    );
    const key = record.projectId + ":" + record.kind + ":" + wire.id;
    check(!seen.has(key), "Duplicate restored assignment binding.");
    seen.add(key);
    if (record.kind === "owner") {
      check(
        wire.origin.app === "loopcat" && wire.origin.projectId === project.id && record.package?.id === wire.id,
        "The restored owner identity differs from the original dispatch."
      );
      const original = await assignmentWithOriginals(record.package);
      check(original.digest === wire.digest, "The original owner envelope differs from the dispatched package.");
    } else {
      check(
        same(record.legacyPackage?.project?.spelling, wire.project.spelling),
        "The restored project dictionary differs from its dispatched spelling baseline."
      );
      check(
        record.packageId === wire.id &&
          record.packageDigest === wire.digest &&
          project.assignmentContext?.assignmentId === wire.assignment.id &&
          project.assignmentContext.exchangeVersion === 2,
        "The restored recipient binding differs from its package."
      );
      const documents = record.originMap?.documents || {},
        mapped = record.originMap?.segments || {};
      check(
        Object.keys(documents).length === wire.files.length &&
          new Set(Object.values(documents)).size === wire.files.length,
        "The restored document origin map is incomplete."
      );
      const expected = wire.files.flatMap((file) => file.segments);
      check(
        Object.keys(mapped).length === expected.length && new Set(Object.values(mapped)).size === expected.length,
        "The restored segment origin map is incomplete."
      );
      const legacy = await assignmentToLocal(wire);
      if (wire.requiredCapabilities.includes(RESOURCE_ORIGINALS)) {
        check(
          record.legacyPackage?.resources &&
            assignmentResourceDigest(record.legacyPackage.resources) === assignmentResourceDigest(legacy.resources),
          "The supplied resource originals differ from the dispatched package."
        );
      }
      const originalRows = new Map(legacy.segments.map((row) => [row.id, row]));
      for (const file of wire.files) {
        const documentId = documents[file.documentId];
        check(
          project.documents?.some((document) => document.id === documentId),
          "A restored assignment document is missing."
        );
        for (const segment of file.segments) {
          const row = rows.get(mapped[segment.id]),
            original = originalRows.get(segment.id);
          check(
            row &&
              row.projectId === project.id &&
              row.documentId === documentId &&
              row.source === segment.source &&
              same(row.structure, original.structure) &&
              same(row.sourceDescriptor, original.sourceDescriptor),
            "A restored assignment source or protected mapping changed."
          );
          if (!segment.editable)
            check(
              same(engine.stateFromLoopcatView(row, segment.baseline), segment.baseline),
              "A restored protected segment changed."
            );
        }
      }
      if (record.lastWireReturn) engine.validateReturn(wire, engine.parseReturn(record.lastWireReturn));
    }
  }
  for (const project of projects) {
    if (project.spelling !== undefined) spellingSnapshot(project.spelling, true);
    if (project.assignmentContext?.exchangeVersion === 2)
      check(
        records.some((record) => record.projectId === project.id && record.kind === "recipient" && record.wirePackage),
        "The restored translator project is missing its original package."
      );
    for (const [documentId, structure] of Object.entries(project.localizationStructures || {})) {
      const source = structure?.exchangeSource;
      if (!source) continue;
      check(
        source.file && engine.sourceDigest(source.file) === source.file.sourceDigest,
        "The copied document source changed."
      );
      const adapter = engines.get(source.file.engine?.id);
      check(adapter, "Update Loopcat to restore this document reconstruction engine.");
      await adapter.validate(source.file);
      const local = segments.filter((row) => row.projectId === project.id && row.documentId === documentId);
      const map = new Map(local.map((row) => [row.structure?.exchangeSegmentId, row]));
      check(
        map.size === source.file.segments.length && local.length === map.size,
        "The copied document mapping is incomplete."
      );
      for (const segment of source.file.segments)
        check(map.get(segment.id)?.source === segment.source, "The copied document source changed.");
    }
  }
  return { validated: seen.size };
}
