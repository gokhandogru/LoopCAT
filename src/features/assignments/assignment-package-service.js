import { createFileBaseline, sha256, validateTranslationPackage } from "./assignment-contract.js";
import { spellingSnapshot } from "./assignment-spelling.js";
import { remapResourceOriginals, verifyResourceOriginals } from "../import-export/resource-originals.js";

const RESOURCE_STORES = ["resources", "tmEntries", "terms", "termConcepts", "termDesignations"];
const PROJECT_FIELDS = [
  "id",
  "workspaceId",
  "ownerId",
  "name",
  "sourceLang",
  "targetLang",
  "domain",
  "creatorName",
  "creatorOrigin",
  "qaSettings",
  "qualityProfile",
  "createdAt",
  "updatedAt"
];
const SEGMENT_FIELDS = [
  "id",
  "workspaceId",
  "ownerId",
  "projectId",
  "documentId",
  "documentName",
  "documentType",
  "index",
  "documentIndex",
  "source",
  "target",
  "status",
  "reviewState",
  "reviewNote",
  "comment",
  "comments",
  "revision",
  "tags",
  "targetCleared",
  "subtitle",
  "structure",
  "sourceDescriptor",
  "createdAt",
  "updatedAt"
];
const DOCUMENT_FIELDS = [
  "id",
  "name",
  "type",
  "sourceVersionId",
  "sourceRevision",
  "originalFilename",
  "importOptions",
  "createdAt",
  "updatedAt",
  "segmentCount",
  "wordCount"
];
const pick = (value, fields) =>
  Object.fromEntries(fields.filter((field) => value?.[field] !== undefined).map((field) => [field, value[field]]));
const pairMatches = (value, project) =>
  (value.sourceLang === project.sourceLang && value.targetLang === project.targetLang) ||
  (!value.sourceLang && !value.targetLang && value.languagePair === `${project.sourceLang}::${project.targetLang}`);
const plain = (record) => {
  const { storageVersion: _version, storageGeneration: _generation, storageWriter: _writer, ...value } = record;
  return value;
};
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

/** Scoped, portable assignment snapshots. Persistence and enforcement of read-only records stay with storage. */
export function createAssignmentPackageService({ sanitize, makeId, now = () => new Date().toISOString() }) {
  if (typeof sanitize !== "function" || typeof makeId !== "function")
    throw new TypeError("Assignment packages require portable sanitization and an ID generator.");
  const clone = (value) => structuredClone(sanitize(value));

  function selectResources(snapshot, project, selectedResourceIds) {
    const definitions = snapshot.resources || [];
    const definitionsById = new Map(definitions.map((resource) => [resource.id, resource]));
    const rawLinks = project.resourceLinks || [];
    if (
      selectedResourceIds !== undefined &&
      (!Array.isArray(selectedResourceIds) ||
        selectedResourceIds.some((id) => !rawLinks.some((link) => link.resourceId === id)))
    )
      throw new Error("Selected resources must be linked to this project.");
    const requestedIds = selectedResourceIds === undefined ? null : new Set(selectedResourceIds);
    const links = rawLinks.filter((link) =>
      requestedIds
        ? requestedIds.has(link.resourceId) || (link.type === "tm" && link.role === "main")
        : link.type === "tm"
          ? link.lookup !== false || link.role === "main"
          : link.type === "termbase" && (link.lookup !== false || link.qa !== false || link.contribute)
    );
    const used = new Set();
    const selected = [];
    const normalizedLinks = links.map((link) => {
      const name = link.cachedName || link.name;
      const definition = link.resourceId
        ? definitionsById.get(link.resourceId)
        : definitions.find(
            (item) =>
              item.type === link.type && item.name === name && (item.type !== "tm" || pairMatches(item, project))
          );
      if (link.resourceId && !definition)
        throw new Error(`Linked resource is unavailable: ${name || link.resourceId}.`);
      if (definition && (definition.type !== link.type || (link.type === "tm" && !pairMatches(definition, project))))
        throw new Error(`Linked resource has an incompatible language pair or type: ${name || link.resourceId}.`);
      const resource = definition || {
        id: makeId("resource"),
        type: link.type,
        name,
        ...(link.type === "tm"
          ? {
              sourceLang: project.sourceLang,
              targetLang: project.targetLang,
              languagePair: `${project.sourceLang}::${project.targetLang}`
            }
          : { languages: [project.sourceLang, project.targetLang] })
      };
      if (!used.has(resource.id)) {
        selected.push(plain(resource));
        used.add(resource.id);
      }
      return {
        ...link,
        id: link.id || makeId("resource-link"),
        resourceId: resource.id,
        name: resource.name,
        cachedName: resource.name,
        lookup: link.lookup !== false,
        priority: Number(link.priority) || 0,
        ...(link.type === "tm"
          ? { penalty: Number(link.penalty) || 0 }
          : { qa: link.qa !== false, contribute: Boolean(link.contribute) })
      };
    });
    const linksById = new Map();
    const linksByName = new Map();
    for (const link of normalizedLinks) {
      const idKey = `${link.type}:${link.resourceId}`;
      const nameKey = `${link.type}:${link.name}`;
      if (!linksById.has(idKey)) linksById.set(idKey, link);
      if (!linksByName.has(nameKey)) linksByName.set(nameKey, link);
    }
    const resourceFor = (record, type) =>
      record.resourceId
        ? linksById.get(`${type}:${record.resourceId}`)
        : linksByName.get(`${type}:${record.tmName || record.termBaseName}`);
    const entries = (snapshot.tmEntries || [])
      .filter((record) => pairMatches(record, project) && resourceFor(record, "tm"))
      .map((record) => ({ ...plain(record), resourceId: resourceFor(record, "tm").resourceId }));
    const terms = (snapshot.terms || [])
      .filter((record) => pairMatches(record, project) && resourceFor(record, "termbase"))
      .map((record) => ({ ...plain(record), resourceId: resourceFor(record, "termbase").resourceId }));
    const tbIds = new Set(normalizedLinks.filter((link) => link.type === "termbase").map((link) => link.resourceId));
    const concepts = (snapshot.termConcepts || []).filter((record) => tbIds.has(record.resourceId)).map(plain);
    const conceptIds = new Set(concepts.map((record) => record.id));
    const designations = (snapshot.termDesignations || [])
      .filter((record) => conceptIds.has(record.conceptId) && tbIds.has(record.resourceId))
      .map(plain);
    return {
      links: normalizedLinks,
      resources: {
        resources: selected,
        tmEntries: entries,
        terms,
        termConcepts: concepts,
        termDesignations: designations,
        tmContributions: []
      }
    };
  }

  async function buildTranslationPackage({ snapshot, assignment, packageId = makeId("translation-package") }) {
    if (!snapshot?.project?.id || !assignment?.id) throw new Error("A project and assignment are required.");
    const ownerProject = snapshot.project;
    if (assignment.projectId && assignment.projectId !== ownerProject.id)
      throw new Error("Assignment belongs to another project.");
    const documentIds = assignment.documentIds || [];
    if (!documentIds.length || new Set(documentIds).size !== documentIds.length)
      throw new Error("Select unique files for the assignment.");
    const documentsById = new Map((ownerProject.documents || []).map((document) => [document.id, document]));
    const documents = documentIds.map((id) => documentsById.get(id));
    if (documents.some((document) => !document)) throw new Error("An assigned file is no longer in the project.");
    const resourceScope = selectResources(snapshot, ownerProject, assignment.resourceIds);
    for (const resource of resourceScope.resources.resources) await verifyResourceOriginals(resource);
    const selected = new Set(documentIds);
    const project = {
      ...pick(ownerProject, PROJECT_FIELDS),
      spelling: spellingSnapshot(ownerProject.spelling),
      documents: documents.map((document) => pick(document, DOCUMENT_FIELDS)),
      resourceLinks: resourceScope.links,
      sourceFileName: documents[0].name,
      docxStructures: {},
      localizationStructures: {}
    };
    for (const document of documents) {
      const docx =
        ownerProject.docxStructures?.[document.id] ||
        (ownerProject.legacyDocxDocumentId === document.id ||
        (ownerProject.documents?.length === 1 && document.type === "docx")
          ? ownerProject.docxStructure
          : null);
      if (docx) project.docxStructures[document.id] = docx;
      if (ownerProject.localizationStructures?.[document.id])
        project.localizationStructures[document.id] = ownerProject.localizationStructures[document.id];
    }
    const main = resourceScope.links.find((link) => link.type === "tm" && link.role === "main");
    const firstTb = resourceScope.links.find((link) => link.type === "termbase");
    Object.assign(project, {
      mainTmName: main?.name || "",
      tmName: main?.name || "",
      termBaseName: firstTb?.name || "",
      activeTermBaseId: resourceScope.links.some(
        (link) => link.resourceId === ownerProject.activeTermBaseId && link.type === "termbase"
      )
        ? ownerProject.activeTermBaseId
        : null
    });
    const segments = (snapshot.segments || [])
      .filter((segment) => selected.has(segment.documentId))
      // IndexedDB returns this project index in segment-ID order. Translation
      // locations and their fingerprints must follow document reading order.
      .sort((left, right) => (left.index ?? left.documentIndex ?? 0) - (right.index ?? right.documentIndex ?? 0))
      .map((segment) => pick(segment, SEGMENT_FIELDS));
    const pkg = clone({
      app: "LoopCAT",
      type: "translation-package",
      version: 1,
      id: packageId,
      exportedAt: now(),
      assignment: {
        ...assignment,
        revision: assignment.revision || 1,
        projectId: ownerProject.id,
        documentIds,
        reviewPolicy: assignment.reviewPolicy || "needs-review"
      },
      project,
      segments,
      resources: resourceScope.resources
    });
    const files = [];
    const segmentsByDocument = new Map();
    for (const segment of pkg.segments) {
      if (!segmentsByDocument.has(segment.documentId)) segmentsByDocument.set(segment.documentId, []);
      segmentsByDocument.get(segment.documentId).push(segment);
    }
    for (const document of pkg.project.documents) {
      const fileSegments = segmentsByDocument.get(document.id) || [];
      if (!fileSegments.length) throw new Error(`The assigned file has no translatable segments: ${document.name}.`);
      files.push(
        await createFileBaseline({
          dispatchId: makeId("dispatch"),
          projectId: ownerProject.id,
          document,
          segments: fileSegments,
          sourceStructure: {
            docxStructure: pkg.project.docxStructures[document.id] || null,
            localizationStructure: pkg.project.localizationStructures[document.id] || null
          }
        })
      );
    }
    const result = { ...pkg, files };
    const validation = await validateTranslationPackage(result);
    if (!validation.ok) throw new Error(validation.errors.join(" "));
    return result;
  }

  async function validatedInput(pkg) {
    const validation = await validateTranslationPackage(pkg);
    if (!validation.ok) throw new Error(validation.errors.join(" "));
    const input = clone(pkg);
    for (const resource of input.resources.resources || []) await verifyResourceOriginals(resource);
    const sanitizedValidation = await validateTranslationPackage(input);
    if (!sanitizedValidation.ok) throw new Error(sanitizedValidation.errors.join(" "));
    return input;
  }

  // The validated snapshot stays private to this operation. It cannot be mutated
  // by a caller between validation and isolation, unlike a cached validation flag.
  async function prepareTranslationImport(pkg) {
    const original = structuredClone(pkg);
    let input = await validatedInput(original);
    return Object.freeze({
      packageId: input.id,
      packageDigest: await sha256(original),
      isolate: () => {
        if (!input) throw new TypeError("Assignment is unavailable.");
        const snapshot = input;
        input = null;
        return isolateValidatedInput(snapshot);
      }
    });
  }

  async function isolateTranslationPackage(pkg) {
    return isolateValidatedInput(await validatedInput(pkg));
  }

  function isolateValidatedInput(input) {
    const originMap = {
      projectId: input.project.id,
      documents: Object.create(null),
      segments: Object.create(null),
      resources: Object.create(null),
      termConcepts: Object.create(null),
      tmEntries: Object.create(null),
      terms: Object.create(null),
      termDesignations: Object.create(null)
    };
    for (const document of input.project.documents) originMap.documents[document.id] = makeId("document");
    for (const segment of input.segments) originMap.segments[segment.id] = makeId("segment");
    for (const name of RESOURCE_STORES)
      for (const record of input.resources?.[name] || [])
        originMap[name][record.id] = makeId(name === "resources" ? "resource" : name);
    const projectId = makeId("project");
    const assignmentId = input.assignment.id;
    // Legacy name-based queries still exist alongside stable-ID matching. Give
    // snapshots private names so unrelated local resources cannot join them.
    const resourceNames = new Map(
      (input.resources.resources || []).map((resource) => [resource.id, `${resource.name} [${projectId}]`])
    );
    const entryIds = new Map();
    for (const name of ["tmEntries", "terms"]) {
      for (const record of input.resources[name] || []) {
        if (!entryIds.has(record.resourceId)) entryIds.set(record.resourceId, new Map());
        entryIds.get(record.resourceId).set(record.id, originMap[name][record.id]);
      }
    }
    const resources = Object.fromEntries(
      RESOURCE_STORES.map((name) => [
        name,
        (input.resources?.[name] || []).map((record) => ({
          ...plain(
            name === "resources" ? remapResourceOriginals(record, entryIds.get(record.id) || new Map()) : record
          ),
          id: originMap[name][record.id],
          originId: record.id,
          assignmentId,
          readOnly: true,
          ...(name === "resources"
            ? { name: resourceNames.get(record.id), cachedName: resourceNames.get(record.id), originName: record.name }
            : {}),
          ...(name === "tmEntries" ? { tmName: resourceNames.get(record.resourceId) } : {}),
          ...(name === "terms" ? { termBaseName: resourceNames.get(record.resourceId) } : {}),
          ...(record.resourceId ? { resourceId: originMap.resources[record.resourceId] } : {}),
          ...(record.conceptId ? { conceptId: originMap.termConcepts[record.conceptId] } : {}),
          ...(record.sourceDesignationId
            ? { sourceDesignationId: originMap.termDesignations[record.sourceDesignationId] }
            : {}),
          ...(record.targetDesignationId
            ? { targetDesignationId: originMap.termDesignations[record.targetDesignationId] }
            : {})
        }))
      ])
    );
    const workingTm = {
      id: makeId("resource"),
      type: "tm",
      name: `${input.project.name} — assignment TM [${projectId}]`,
      sourceLang: input.project.sourceLang,
      targetLang: input.project.targetLang,
      languagePair: `${input.project.sourceLang}::${input.project.targetLang}`,
      assignmentId,
      assignmentWorking: true,
      readOnly: false,
      createdAt: now(),
      updatedAt: now()
    };
    resources.resources.push(workingTm);
    resources.tmContributions = [];
    const project = {
      ...pick(input.project, PROJECT_FIELDS),
      ...(input.project.spelling ? { spelling: spellingSnapshot(input.project.spelling) } : {}),
      id: projectId,
      name: `${input.project.name} — ${input.assignment.assignee || input.assignment.recipientName || "assignment"}`,
      sourceFileName: input.project.documents[0]?.name || "",
      documents: input.project.documents.map((document) => ({
        ...pick(document, DOCUMENT_FIELDS),
        id: originMap.documents[document.id],
        sourceVersionId: makeId("source-version")
      })),
      docxStructures: Object.fromEntries(
        Object.entries(input.project.docxStructures || {})
          .filter(([id]) => own(originMap.documents, id))
          .map(([id, value]) => [originMap.documents[id], value])
      ),
      localizationStructures: Object.fromEntries(
        Object.entries(input.project.localizationStructures || {})
          .filter(([id]) => own(originMap.documents, id))
          .map(([id, value]) => [originMap.documents[id], value])
      ),
      resourceLinks: [
        {
          id: makeId("resource-link"),
          type: "tm",
          resourceId: workingTm.id,
          name: workingTm.name,
          cachedName: workingTm.name,
          role: "main",
          lookup: true,
          priority: 0,
          penalty: 0
        },
        ...input.project.resourceLinks.map((link) => ({
          ...link,
          id: makeId("resource-link"),
          resourceId: originMap.resources[link.resourceId],
          originResourceId: link.resourceId,
          name: resourceNames.get(link.resourceId),
          cachedName: resourceNames.get(link.resourceId),
          role: link.type === "tm" ? "reference" : "termbase",
          allowTermProposals: link.type === "termbase" && Boolean(link.contribute),
          contribute: false,
          priority: (Number(link.priority) || 0) + (link.type === "tm" ? 1 : 0),
          readOnly: true
        }))
      ],
      mainTmName: workingTm.name,
      tmName: workingTm.name,
      termBaseName:
        resourceNames.get(input.project.resourceLinks.find((link) => link.type === "termbase")?.resourceId) || "",
      activeTermBaseId: null,
      assignmentContext: {
        role: "translator",
        assignmentId,
        assignmentRevision: input.assignment.revision,
        packageId: input.id,
        ownerProjectId: input.project.id
      },
      createdAt: now(),
      updatedAt: now(),
      exportHistory: []
    };
    const segments = input.segments.map((segment, index) => ({
      ...pick(segment, SEGMENT_FIELDS),
      id: originMap.segments[segment.id],
      projectId,
      documentId: originMap.documents[segment.documentId],
      index,
      originId: segment.id
    }));
    return {
      project,
      segments,
      resources,
      assignment: input.assignment,
      files: input.files,
      originMap,
      packageId: input.id
    };
  }

  return Object.freeze({ buildTranslationPackage, isolateTranslationPackage, prepareTranslationImport });
}
