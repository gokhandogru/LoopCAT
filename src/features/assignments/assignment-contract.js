import { spellingSnapshot, spellingWords } from "./assignment-spelling.js";

/** Portable assignment identities and validation. No storage or UI effects. */
export const ASSIGNMENT_PACKAGE_VERSION = 1;
export const ASSIGNMENT_REVIEW_POLICIES = Object.freeze(["needs-review", "trusted"]);

const STATUSES = new Set(["empty", "draft", "confirmed"]);
const REVIEW_STATES = new Set(["", "needs-review", "reviewed", "blocked"]);
const RESOURCE_STORES = new Set([
  "resources",
  "tmEntries",
  "tmContributions",
  "terms",
  "termConcepts",
  "termDesignations"
]);
const RETURN_SEGMENT_KEYS = new Set([
  "id",
  "sourceFingerprint",
  "target",
  "tags",
  "status",
  "reviewState",
  "comment",
  "comments",
  "reviewNote"
]);
const BASELINE_SEGMENT_KEYS = new Set([...RETURN_SEGMENT_KEYS, "source"]);
const COMMENT_KEYS = new Set([
  "id",
  "body",
  "state",
  "createdAt",
  "updatedAt",
  "createdBy",
  "createdByName",
  "author",
  "authorId",
  "qualityDecision"
]);
const DIGEST = /^[a-f0-9]{64}$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const identifier = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 512;
const clone = (value) => JSON.parse(canonicalStringify(value));

// Envelope validation needs JSON safety, not a second serialized copy of every
// TM entry. Keep these rules identical to canonicalStringify's normalization.
function assertJsonValue(value) {
  const ancestors = new Set();
  function visit(item, arrayItem = false) {
    if (item === undefined && !arrayItem) return;
    if (item === null || typeof item === "string" || typeof item === "boolean") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (!item || typeof item !== "object" || ancestors.has(item))
      throw new TypeError("Assignment packages require finite, acyclic JSON values.");
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== null && Object.prototype.toString.call(item) !== "[object Object]")
      throw new TypeError("Assignment packages require plain JSON objects.");
    ancestors.add(item);
    if (Array.isArray(item)) for (const entry of item) visit(entry, true);
    else for (const key of Object.keys(item)) visit(item[key]);
    ancestors.delete(item);
  }
  visit(value);
  if (value === undefined) throw new TypeError("Assignment packages require a JSON value.");
}

/** Canonical JSON excludes absent object values, preserves array order, and rejects non-JSON values. */
export function canonicalStringify(value) {
  const ancestors = new Set();
  function normalize(item, arrayItem = false) {
    if (item === undefined && !arrayItem) return undefined;
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (!item || typeof item !== "object" || ancestors.has(item)) {
      throw new TypeError("Assignment packages require finite, acyclic JSON values.");
    }
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== null && Object.prototype.toString.call(item) !== "[object Object]") {
      throw new TypeError("Assignment packages require plain JSON objects.");
    }
    ancestors.add(item);
    let result;
    if (Array.isArray(item)) result = Array.from(item, (entry) => normalize(entry, true));
    else {
      result = Object.create(null);
      for (const key of Object.keys(item).sort()) {
        const normalized = normalize(item[key]);
        if (normalized !== undefined) result[key] = normalized;
      }
    }
    ancestors.delete(item);
    return result;
  }
  const result = JSON.stringify(normalize(value));
  if (result === undefined) throw new TypeError("Assignment packages require a JSON value.");
  return result;
}

/** SHA-256 of canonical JSON, shared by browser and Node fixture tests. */
export async function sha256(value) {
  const bytes = new TextEncoder().encode(canonicalStringify(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function documentSourceVersion(projectId, document) {
  return document?.sourceVersionId || `original:${projectId}:${document?.id}`;
}

/** Editable target tags and local bookkeeping are deliberately outside source identity. */
export function sourceFingerprint(segment) {
  return sha256({
    documentId: segment.documentId,
    source: segment.source,
    structure: segment.structure ?? null,
    sourceDescriptor: segment.sourceDescriptor ?? null
  });
}

/** Operation-local hashes; bounded batches avoid flooding the crypto queue. */
export async function fingerprintSegments(segments) {
  const fingerprints = new Map();
  for (let start = 0; start < segments.length; start += 128) {
    await Promise.all(
      segments.slice(start, start + 128).map(async (segment) => {
        fingerprints.set(segment, await sourceFingerprint(segment));
      })
    );
  }
  return fingerprints;
}

export function editableSegmentState(segment) {
  return {
    target: typeof segment.target === "string" ? segment.target : "",
    tags: clone(segment.tags || []),
    status: segment.status || (String(segment.target || "").trim() ? "draft" : "empty"),
    reviewState: segment.reviewState || "",
    comment: segment.comment || "",
    comments: clone(segment.comments || []),
    reviewNote: segment.reviewNote || ""
  };
}

export async function fileSourceFingerprint({ projectId, document, segments, sourceStructure = null, fingerprints }) {
  const hashes = fingerprints || (await fingerprintSegments(segments));
  const sources = segments.map((segment) => ({
    id: segment.id,
    sourceFingerprint: hashes.get(segment)
  }));
  return sha256({
    documentId: document.id,
    sourceVersionId: documentSourceVersion(projectId, document),
    sourceStructure,
    segments: sources.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  });
}

export async function createFileBaseline({ dispatchId, projectId, document, segments, sourceStructure = null }) {
  if (!identifier(dispatchId) || !identifier(projectId) || !identifier(document?.id) || !Array.isArray(segments)) {
    throw new TypeError("A dispatch, owner project, document, and segment list are required.");
  }
  if (segments.some((segment) => segment.documentId !== document.id || segment.projectId !== projectId)) {
    throw new TypeError("Baseline segments must belong to the dispatched project and file.");
  }
  if (new Set(segments.map((segment) => segment.id)).size !== segments.length) {
    throw new TypeError("Baseline segment identities must be unique.");
  }
  const fingerprints = await fingerprintSegments(segments);
  const baseline = {
    dispatchId,
    documentId: document.id,
    sourceVersionId: documentSourceVersion(projectId, document),
    sourceFingerprint: await fileSourceFingerprint({ projectId, document, segments, sourceStructure, fingerprints }),
    sourceStructureFingerprint: await sha256(sourceStructure),
    segments: segments.map((segment) => ({
      id: segment.id,
      sourceFingerprint: fingerprints.get(segment),
      source: segment.source,
      ...editableSegmentState(segment)
    }))
  };
  const errors = [];
  baseline.segments.forEach((segment) => validateSegment(segment, errors, true));
  if (errors.length) throw new TypeError(errors.join(" "));
  return { ...baseline, digest: await sha256(baseline) };
}

function unknownKeys(value, allowed, errors, label) {
  if (!isObject(value)) {
    errors.push(`${label} must be an object.`);
    return;
  }
  for (const key of Object.keys(value))
    if (!allowed.has(key)) errors.push(`${label} contains unsupported field ${key}.`);
}

function validateComments(comments, errors, label) {
  if (!Array.isArray(comments)) {
    errors.push(`${label} comments must be an array.`);
    return;
  }
  const ids = new Set();
  for (const comment of comments) {
    unknownKeys(comment, COMMENT_KEYS, errors, "Comment");
    if (!isObject(comment)) continue;
    if (!identifier(comment.id) || ids.has(comment.id)) errors.push(`${label} comment identities must be unique.`);
    ids.add(comment.id);
    if (typeof comment.body !== "string") errors.push("Comment body must be text.");
    if (comment.state !== undefined && !["open", "resolved"].includes(comment.state))
      errors.push("Invalid comment state.");
    for (const key of ["createdAt", "updatedAt", "createdBy", "createdByName", "author", "authorId"]) {
      if (comment[key] !== undefined && typeof comment[key] !== "string") errors.push(`Comment ${key} must be text.`);
    }
    if (comment.qualityDecision !== undefined) {
      unknownKeys(comment.qualityDecision, new Set(["category", "severity"]), errors, "Comment quality decision");
      if (
        isObject(comment.qualityDecision) &&
        Object.values(comment.qualityDecision).some((value) => typeof value !== "string")
      ) {
        errors.push("Comment quality decision values must be text.");
      }
    }
  }
}

function validateSegment(segment, errors, baseline = false) {
  unknownKeys(segment, baseline ? BASELINE_SEGMENT_KEYS : RETURN_SEGMENT_KEYS, errors, "Segment");
  if (!isObject(segment)) return;
  if (!identifier(segment.id)) errors.push("Segment identity is required.");
  if (!DIGEST.test(segment.sourceFingerprint)) errors.push("Segment source fingerprint is required.");
  if (baseline && typeof segment.source !== "string") errors.push("Baseline source must be text.");
  if (typeof segment.target !== "string" || !Array.isArray(segment.tags))
    errors.push("Segment target and tags are required.");
  if (!STATUSES.has(segment.status)) errors.push("Invalid segment status.");
  if (!REVIEW_STATES.has(segment.reviewState)) errors.push("Invalid segment review state.");
  if (segment.status === "confirmed" && !String(segment.target || "").trim())
    errors.push("An empty target cannot be confirmed.");
  if (segment.status === "empty" && String(segment.target || "").trim())
    errors.push("A nonempty target cannot have empty status.");
  for (const field of ["comment", "reviewNote"])
    if (typeof segment[field] !== "string") errors.push(`Segment ${field} must be text.`);
  validateComments(segment.comments, errors, `Segment ${segment.id || ""}`);
}

export async function validateFileBaseline(baseline) {
  const errors = [];
  unknownKeys(
    baseline,
    new Set([
      "dispatchId",
      "documentId",
      "sourceVersionId",
      "sourceFingerprint",
      "sourceStructureFingerprint",
      "segments",
      "digest"
    ]),
    errors,
    "File baseline"
  );
  if (!isObject(baseline)) return { ok: false, errors, warnings: [] };
  for (const key of ["dispatchId", "documentId", "sourceVersionId"])
    if (!identifier(baseline[key])) errors.push(`File ${key} is required.`);
  for (const key of ["sourceFingerprint", "sourceStructureFingerprint", "digest"])
    if (!DIGEST.test(baseline[key])) errors.push(`File ${key} is required.`);
  if (!Array.isArray(baseline.segments)) errors.push("Baseline segments must be an array.");
  else {
    baseline.segments.forEach((segment) => validateSegment(segment, errors, true));
    if (new Set(baseline.segments.map((segment) => segment?.id)).size !== baseline.segments.length)
      errors.push("Duplicate baseline segment identity.");
  }
  try {
    const { digest, ...content } = baseline;
    if ((await sha256(content)) !== digest) errors.push("File baseline digest does not match its content.");
  } catch (error) {
    errors.push(error.message);
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}

export function validateReturnedFile(file, baseline = null) {
  const errors = [];
  unknownKeys(
    file,
    new Set([
      "dispatchId",
      "documentId",
      "sourceVersionId",
      "baselineDigest",
      "segments",
      "proposals",
      "spellingAdditions"
    ]),
    errors,
    "Returned file"
  );
  if (!isObject(file)) return { ok: false, errors, warnings: [] };
  for (const key of ["dispatchId", "documentId", "sourceVersionId"])
    if (!identifier(file[key])) errors.push(`Returned file ${key} is required.`);
  if (!DIGEST.test(file.baselineDigest)) errors.push("Returned file baseline digest is required.");
  if (file.spellingAdditions !== undefined) {
    try {
      spellingWords(file.spellingAdditions);
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (file.proposals !== undefined) {
    if (!Array.isArray(file.proposals)) errors.push("Returned term proposals must be an array.");
    else {
      const ids = new Set();
      for (const proposal of file.proposals) {
        unknownKeys(
          proposal,
          new Set(["id", "resourceId", "sourceTerm", "targetTerm", "sourceLang", "targetLang", "note", "documentId"]),
          errors,
          "New term proposal"
        );
        if (!isObject(proposal)) continue;
        for (const key of ["id", "resourceId", "sourceTerm", "targetTerm", "sourceLang", "targetLang"]) {
          if (!identifier(proposal[key])) errors.push(`Term proposal ${key} is required.`);
        }
        if (ids.has(proposal.id)) errors.push("Term proposal identities must be unique.");
        ids.add(proposal.id);
        if (proposal.note !== undefined && typeof proposal.note !== "string")
          errors.push("Term proposal note must be text.");
        if (proposal.documentId !== undefined && proposal.documentId !== file.documentId)
          errors.push("Term proposal belongs to a different file.");
      }
    }
  }
  if (!Array.isArray(file.segments)) errors.push("Returned segments must be an array.");
  else {
    file.segments.forEach((segment) => validateSegment(segment, errors));
    if (new Set(file.segments.map((segment) => segment?.id)).size !== file.segments.length)
      errors.push("Duplicate returned segment identity.");
  }
  if (baseline) {
    for (const key of ["dispatchId", "documentId", "sourceVersionId"])
      if (file[key] !== baseline[key]) errors.push(`Returned file ${key} does not match its dispatch.`);
    if (file.baselineDigest !== baseline.digest) errors.push("Returned file does not match its dispatch baseline.");
    const expected = new Map((baseline.segments || []).map((segment) => [segment.id, segment]));
    if (file.segments?.length !== expected.size)
      errors.push("A return must contain every segment of the assigned file.");
    for (const segment of Array.isArray(file.segments) ? file.segments : []) {
      const original = expected.get(segment?.id);
      if (!original) errors.push("Returned segment is outside the assigned file.");
      else if (original.sourceFingerprint !== segment.sourceFingerprint)
        errors.push("Returned segment source fingerprint differs from its dispatch.");
    }
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}

function validateEnvelope(pkg, type, errors) {
  const allowed = new Set(["app", "type", "version", "id", "assignment", "files", "createdAt", "exportedAt"]);
  if (type === "translation-package") ["project", "segments", "resources"].forEach((key) => allowed.add(key));
  unknownKeys(pkg, allowed, errors, "Assignment package");
  if (!isObject(pkg)) return;
  if (pkg.app !== "LoopCAT" || pkg.type !== type || pkg.version !== ASSIGNMENT_PACKAGE_VERSION)
    errors.push("Unsupported assignment package type or version.");
  if (!identifier(pkg.id)) errors.push("Package identity is required.");
  const assignment = pkg.assignment;
  if (!isObject(assignment)) errors.push("Assignment metadata is required.");
  else {
    if (!identifier(assignment.id) || !identifier(assignment.projectId))
      errors.push("Assignment and owner project identities are required.");
    if (!Number.isSafeInteger(assignment.revision) || assignment.revision < 1)
      errors.push("Assignment revision must be a positive integer.");
    if (!ASSIGNMENT_REVIEW_POLICIES.includes(assignment.reviewPolicy)) errors.push("Unknown assignment review policy.");
    if (
      !Array.isArray(assignment.documentIds) ||
      !assignment.documentIds.length ||
      assignment.documentIds.some((id) => !identifier(id)) ||
      new Set(assignment.documentIds).size !== assignment.documentIds.length
    )
      errors.push("Assignment document identities must be a nonempty unique list.");
  }
  if (!Array.isArray(pkg.files) || !pkg.files.length) errors.push("A package must contain assigned files.");
  else {
    if (
      new Set(pkg.files.map((file) => file?.documentId)).size !== pkg.files.length ||
      new Set(pkg.files.map((file) => file?.dispatchId)).size !== pkg.files.length
    )
      errors.push("Package file identities must be unique.");
    if (
      pkg.files.some(
        (file) => !Array.isArray(assignment?.documentIds) || !assignment.documentIds.includes(file?.documentId)
      )
    )
      errors.push("Package contains an unassigned file.");
  }
  try {
    assertJsonValue(pkg);
  } catch (error) {
    errors.push(error.message);
  }
}

export async function validateTranslationPackage(pkg) {
  const errors = [];
  validateEnvelope(pkg, "translation-package", errors);
  if (errors.length) return { ok: false, errors, warnings: [] };
  if (!isObject(pkg.project) || pkg.project.id !== pkg.assignment?.projectId)
    errors.push("Translation project does not match its owner project identity.");
  if (pkg.project?.spelling !== undefined) {
    try {
      spellingSnapshot(pkg.project.spelling, true);
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (!Array.isArray(pkg.project?.documents) || !Array.isArray(pkg.project?.resourceLinks))
    errors.push("Translation project documents and resource links must be arrays.");
  const documents = Array.isArray(pkg.project?.documents) ? pkg.project.documents : [];
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  const segments = Array.isArray(pkg.segments) ? pkg.segments : [];
  if (!Array.isArray(pkg.segments)) errors.push("Translation segments must be an array.");
  if (segments.some((segment) => !isObject(segment) || !identifier(segment.id) || typeof segment.source !== "string"))
    errors.push("Translation segment identity and source are required.");
  if (
    documents.some((document) => !isObject(document) || !identifier(document.id)) ||
    new Set(documents.map((document) => document?.id)).size !== documents.length
  )
    errors.push("Translation document identities must be unique.");
  if (pkg.project?.docxStructure) errors.push("Assignment source reconstruction must use scoped document maps.");
  for (const field of ["docxStructures", "localizationStructures"]) {
    if (pkg.project?.[field] !== undefined && !isObject(pkg.project[field]))
      errors.push("Source reconstruction map must be an object.");
    else if (Object.keys(pkg.project?.[field] || {}).some((id) => !pkg.assignment.documentIds.includes(id)))
      errors.push("Source reconstruction includes an unassigned file.");
  }
  if (new Set(segments.map((segment) => segment?.id)).size !== segments.length)
    errors.push("Duplicate translation segment identity.");
  if (
    documents.length !== files.length ||
    documents.some((document) => !files.some((file) => file?.documentId === document?.id)) ||
    files.length !== pkg.assignment?.documentIds?.length
  )
    errors.push("Translation files must exactly match the assigned scope.");
  if (errors.length) return { ok: false, errors, warnings: [] };
  const documentsById = new Map(documents.map((document) => [document.id, document]));
  const rowsByDocument = new Map();
  for (const segment of segments) {
    if (!rowsByDocument.has(segment.documentId)) rowsByDocument.set(segment.documentId, []);
    rowsByDocument.get(segment.documentId).push(segment);
  }
  for (const file of files) {
    const report = await validateFileBaseline(file);
    errors.push(...report.errors);
    if (!report.ok) continue;
    const document = documentsById.get(file.documentId);
    const rows = rowsByDocument.get(file.documentId) || [];
    const originals = new Map(file.segments.map((segment) => [segment.id, segment]));
    const fingerprints = await fingerprintSegments(rows);
    if (document && documentSourceVersion(pkg.project.id, document) !== file.sourceVersionId)
      errors.push("Translation source version does not match its baseline.");
    if (document) {
      const sourceStructure = {
        docxStructure: pkg.project.docxStructures?.[file.documentId] || null,
        localizationStructure: pkg.project.localizationStructures?.[file.documentId] || null
      };
      if (
        (await sha256(sourceStructure)) !== file.sourceStructureFingerprint ||
        (await fileSourceFingerprint({
          projectId: pkg.project.id,
          document,
          segments: rows,
          sourceStructure,
          fingerprints
        })) !== file.sourceFingerprint
      )
        errors.push("Translation source reconstruction differs from its dispatch baseline.");
    }
    if (rows.length !== file.segments.length) errors.push("Translation segments do not match the file baseline.");
    for (const row of rows) {
      const original = originals.get(row.id);
      if (
        !original ||
        row.projectId !== pkg.project?.id ||
        fingerprints.get(row) !== original.sourceFingerprint ||
        canonicalStringify(editableSegmentState(row)) !== canonicalStringify(editableSegmentState(original))
      )
        errors.push("Translation segment differs from its immutable dispatch baseline.");
    }
  }
  if (segments.some((segment) => !files.some((file) => file?.documentId === segment?.documentId)))
    errors.push("Translation package includes segments outside its assigned files.");
  if (!isObject(pkg.resources)) errors.push("Packaged resources must be an object.");
  else {
    for (const [key, value] of Object.entries(pkg.resources)) {
      if (!RESOURCE_STORES.has(key) || !Array.isArray(value)) errors.push("Unsupported packaged resource collection.");
      else if (
        value.some((record) => !isObject(record) || !identifier(record.id)) ||
        new Set(value.map((record) => record?.id)).size !== value.length
      )
        errors.push(`Packaged ${key} identities must be unique.`);
    }
    if (errors.length) return { ok: false, errors, warnings: [] };
    const resources = new Map(
      (Array.isArray(pkg.resources.resources) ? pkg.resources.resources : []).map((resource) => [
        resource?.id,
        resource
      ])
    );
    const links = Array.isArray(pkg.project?.resourceLinks) ? pkg.project.resourceLinks : [];
    if (
      links.some((link) => !resources.has(link?.resourceId) || resources.get(link?.resourceId)?.type !== link?.type) ||
      [...resources.keys()].some((id) => !links.some((link) => link?.resourceId === id))
    )
      errors.push("Packaged resource links must exactly match their included definitions.");
    for (const [store, type] of [
      ["tmEntries", "tm"],
      ["terms", "termbase"],
      ["termConcepts", "termbase"],
      ["termDesignations", "termbase"]
    ]) {
      for (const row of Array.isArray(pkg.resources[store]) ? pkg.resources[store] : [])
        if (resources.get(row?.resourceId)?.type !== type)
          errors.push(`Packaged ${store} record refers to an unavailable resource.`);
    }
    const entries = new Set(
      (Array.isArray(pkg.resources.tmEntries) ? pkg.resources.tmEntries : []).map((entry) => entry?.id)
    );
    const segmentIds = new Set(segments.map((segment) => segment?.id));
    for (const row of Array.isArray(pkg.resources.tmContributions) ? pkg.resources.tmContributions : [])
      if (
        row?.projectId !== pkg.project?.id ||
        !segmentIds.has(row?.segmentId) ||
        !entries.has(row?.tmEntryId) ||
        resources.get(row?.resourceId)?.type !== "tm"
      )
        errors.push("Packaged TM contribution is outside its assigned scope.");
    const concepts = new Map(
      (Array.isArray(pkg.resources.termConcepts) ? pkg.resources.termConcepts : []).map((concept) => [
        concept?.id,
        concept
      ])
    );
    for (const row of Array.isArray(pkg.resources.termDesignations) ? pkg.resources.termDesignations : [])
      if (!concepts.has(row?.conceptId) || concepts.get(row.conceptId).resourceId !== row.resourceId)
        errors.push("Packaged designation refers to an unavailable concept.");
    for (const row of Array.isArray(pkg.resources.terms) ? pkg.resources.terms : [])
      if (row?.conceptId && (!concepts.has(row.conceptId) || concepts.get(row.conceptId).resourceId !== row.resourceId))
        errors.push("Packaged term refers to an unavailable concept.");
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}

export function validateReturnPackage(pkg, translationPackage = null) {
  const errors = [];
  validateEnvelope(pkg, "return-package", errors);
  if (!isObject(pkg)) return { ok: false, errors, warnings: [] };
  if (translationPackage) {
    for (const key of ["id", "revision", "projectId"])
      if (pkg.assignment?.[key] !== translationPackage.assignment?.[key])
        errors.push("Return does not belong to this assignment revision.");
  }
  for (const file of Array.isArray(pkg.files) ? pkg.files : []) {
    const baseline = translationPackage?.files?.find((item) => item.dispatchId === file?.dispatchId);
    if (translationPackage && !baseline) errors.push("Return contains an unknown file dispatch.");
    if (translationPackage && file?.spellingAdditions !== undefined && !translationPackage.project?.spelling)
      errors.push("This dispatch does not support spelling additions.");
    errors.push(...validateReturnedFile(file, baseline).errors);
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}
