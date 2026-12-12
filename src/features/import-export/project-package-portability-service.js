import { remapResourceOriginals, verifyResourceOriginals } from "./resource-originals.js";

/**
 * Owns project-package validation delegation, preserved-structure detection,
 * portable cloning, copy naming, record-ID collision policy, and import
 * preparation. Package persistence and application/session effects remain
 * behind their existing orchestration boundaries.
 *
 * @param {{
 *   validation: { validate: (pkg: any) => any },
 *   storage: { getAll: (storeName: string) => Promise<any[]>, getMany?: (storeName: string, keys: string[]) => Promise<any[]> },
 *   records: { sanitize: (value: any) => any },
 *   ids: { make: (prefix: string) => string },
 *   projects: { getAll: () => any[] },
 *   clock: { now: () => string }
 * }} options
 */
export function createProjectPackagePortabilityService(options) {
  const validation = options?.validation;
  const storage = options?.storage;
  const records = options?.records;
  const ids = options?.ids;
  const projects = options?.projects;
  function remapEditorLinks(project, segments, oldRows, copy) {
    const ids = new Map(segments.map((row, i) => [oldRows[i].id, row.id]));
    if (copy) delete project.wordReviews;
    if (project.contextReferences)
      project.contextReferences = project.contextReferences
        .filter((ref) => ids.has(ref.segmentId))
        .map((ref) => ({ ...ref, segmentId: ids.get(ref.segmentId) }));
    if (project.contextLimits?.bySegment)
      project.contextLimits.bySegment = Object.fromEntries(
        Object.entries(project.contextLimits.bySegment)
          .filter(([id]) => ids.has(id))
          .map(([id, value]) => [ids.get(id), value])
      );
    for (const row of segments)
      if (row.reuseOrigin?.seedId) row.reuseOrigin.seedId = ids.get(row.reuseOrigin.seedId) || "";
  }
  const clock = options?.clock;

  if (
    typeof validation?.validate !== "function" ||
    typeof storage?.getAll !== "function" ||
    typeof records?.sanitize !== "function" ||
    typeof ids?.make !== "function" ||
    typeof projects?.getAll !== "function" ||
    typeof clock?.now !== "function"
  ) {
    throw new TypeError(
      "ProjectPackagePortabilityService requires validation, storage, record, ID, project, and clock boundaries."
    );
  }

  function validate(pkg) {
    return validation.validate(pkg);
  }

  function hasOriginalLocalizationStructure(structure) {
    return Boolean(
      structure?.source ||
      structure?.originalFile?.bytesBase64 ||
      structure?.sourceLines ||
      structure?.sourceJson !== undefined ||
      structure?.rows ||
      structure?.packageBase64
    );
  }

  function cloneRecord(record) {
    return records.sanitize(record || {});
  }

  function importedCopyName(name) {
    const base = `${String(name || "Imported project").trim() || "Imported project"} (copy)`;
    const usedNames = new Set(
      projects
        .getAll()
        .map((project) => project.name)
        .filter(Boolean)
    );
    if (!usedNames.has(base)) return base;
    let counter = 2;
    while (usedNames.has(`${base} ${counter}`)) counter += 1;
    return `${base} ${counter}`;
  }

  function storeIds(storeRecords, ignoredProjectId = "") {
    return new Set(
      (storeRecords || [])
        .filter((record) => !ignoredProjectId || record.projectId !== ignoredProjectId)
        .map((record) => record.id)
        .filter(Boolean)
    );
  }

  function remapRecordId(record, prefix, existingIds, reservedIds, forceNewId = false) {
    const next = cloneRecord(record);
    const currentId = String(next.id || "");
    if (forceNewId || !currentId || existingIds.has(currentId) || reservedIds.has(currentId)) {
      next.id = ids.make(prefix);
    }
    reservedIds.add(next.id);
    return next;
  }

  function comparableRecord(record) {
    return JSON.stringify(
      Object.fromEntries(
        Object.entries(record || {})
          .filter(([key]) => !["storageVersion", "storageWriter", "storageGeneration", "updatedAt"].includes(key))
          .sort(([left], [right]) => left.localeCompare(right))
      )
    );
  }

  function sameResourceIdentity(left, right) {
    if (!left || !right || left.type !== right.type) return false;
    if (left.type === "tm") {
      return left.sourceLang === right.sourceLang && left.targetLang === right.targetLang;
    }
    const languages = (value) => [...new Set(value?.languages || [])].sort().join("::");
    return languages(left) === languages(right);
  }

  function remapPackageRecords(
    recordsToMap,
    prefix,
    existingRecords,
    reservedIds,
    idMap,
    transform = (value) => value
  ) {
    const existingById = new Map((existingRecords || []).map((record) => [record.id, record]));
    return (recordsToMap || []).map((record) => {
      const transformed = transform(cloneRecord(record));
      const oldId = String(transformed.id || "");
      const existing = existingById.get(oldId);
      let next = transformed;
      if (
        !oldId ||
        reservedIds.has(oldId) ||
        (existing && comparableRecord(existing) !== comparableRecord(transformed))
      ) {
        next = { ...transformed, id: ids.make(prefix) };
      }
      reservedIds.add(next.id);
      if (oldId) idMap.set(oldId, next.id);
      return next;
    });
  }

  async function prepare(pkg, { replaceProjectId = "", importAsCopy = false } = {}) {
    const collisions = (storeName, records) =>
      storage.getMany
        ? storage
            .getMany(storeName, records.map((record) => record.id).filter(Boolean))
            .then((values) => values.filter(Boolean))
        : storage.getAll(storeName);
    pkg = { ...pkg };
    const copiedAssignmentResources = new Set(
      (pkg.resources?.resources || [])
        .filter((resource) => resource.assignmentId || resource.assignmentWorking)
        .map((resource) => resource.id)
    );
    const stripAssignmentCopyState = (value, key = "") => {
      if (
        [
          "structure",
          "docxStructure",
          "localizationStructure",
          "docxStructures",
          "localizationStructures",
          "sourceDescriptor"
        ].includes(key)
      )
        return value;
      if (Array.isArray(value)) return value.map((item) => stripAssignmentCopyState(item));
      if (!value || typeof value !== "object") return value;
      const assigned = Boolean(value.assignmentId || value.assignmentWorking || value.originResourceId);
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([name]) =>
              !["assignmentContext", "assignmentProvenance", "assignmentRecords", "allowTermProposals"].includes(
                name
              ) &&
              !(
                assigned &&
                [
                  "assignmentId",
                  "assignmentWorking",
                  "originId",
                  "originResourceId",
                  "originName",
                  "readOnly"
                ].includes(name)
              )
          )
          .map(([name, item]) => [name, stripAssignmentCopyState(item, name)])
      );
    };
    if (importAsCopy) pkg = { ...stripAssignmentCopyState(pkg), assignmentRecords: [] };
    const historyNames = [
      "documentVersions",
      "versionSegments",
      "fileLifecycleReceipts",
      "assignmentRecords",
      "trashEntries"
    ];
    const historicalMap = new Map();
    if (importAsCopy) {
      for (const name of historyNames)
        for (const row of pkg[name] || []) if (row.id) historicalMap.set(row.id, ids.make(name));
      for (const entry of pkg.trashEntries || []) {
        for (const row of entry.payload?.segments || []) if (row.id) historicalMap.set(row.id, ids.make("segment"));
        const versionId = entry.payload?.documentInfo?.sourceVersionId;
        if (versionId && !historicalMap.has(versionId)) historicalMap.set(versionId, ids.make("version"));
      }
      for (const d of pkg.project.documents || [])
        if (d.sourceVersionId && !historicalMap.has(d.sourceVersionId))
          historicalMap.set(d.sourceVersionId, ids.make("version"));
    }
    const remapHistory = (value) => {
      if (Array.isArray(value)) return value.map(remapHistory);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          [
            "structure",
            "docxStructures",
            "localizationStructures",
            "docxStructure",
            "localizationStructure",
            "sourceDescriptor"
          ].includes(key)
            ? item
            : typeof item === "string" &&
                [
                  "id",
                  "segmentId",
                  "sourceVersionId",
                  "previousVersionId",
                  "previousSegmentId",
                  "restoredFromVersionId"
                ].includes(key)
              ? historicalMap.get(item) || item
              : remapHistory(item)
        ])
      );
    };
    if (importAsCopy) pkg = remapHistory(pkg);
    const assignHistoryProject = (projectId) => {
      for (const name of historyNames)
        if (Array.isArray(pkg[name]))
          pkg[name] = pkg[name].map((row) => ({
            ...row,
            projectId,
            ...(name === "trashEntries" && row.payload?.segments
              ? {
                  payload: {
                    ...row.payload,
                    segments: row.payload.segments.map((segment) => ({ ...segment, projectId }))
                  }
                }
              : {})
          }));
    };
    const packagedResources = pkg.resources || {};
    for (const resource of packagedResources.resources || []) await verifyResourceOriginals(resource);
    const modernResourceGraph = ["resources", "tmContributions", "termConcepts", "termDesignations"].some((field) =>
      Object.hasOwn(packagedResources, field)
    );
    if (!modernResourceGraph) {
      const [existingSegments, existingActivityEvents, existingTmEntries, existingTerms] = await Promise.all([
        collisions("segments", pkg.segments || []),
        collisions("activityEvents", pkg.activityEvents || []),
        collisions("tmEntries", packagedResources.tmEntries || []),
        collisions("terms", packagedResources.terms || [])
      ]);
      const project = cloneRecord(pkg.project);
      if (importAsCopy) {
        project.id = ids.make("project");
        project.name = importedCopyName(project.name);
        project.createdAt = clock.now();
        project.updatedAt = project.createdAt;
        project.exportHistory = [];
      }
      const segmentIds = storeIds(existingSegments, replaceProjectId);
      const activityIds = storeIds(existingActivityEvents, replaceProjectId);
      const tmIds = storeIds(existingTmEntries);
      const termIds = storeIds(existingTerms);
      const reservedSegmentIds = new Set();
      const reservedActivityIds = new Set();
      const reservedTmIds = new Set();
      const reservedTermIds = new Set();
      const segments = (pkg.segments || []).map((segment) => ({
        ...remapRecordId(segment, "segment", segmentIds, reservedSegmentIds, importAsCopy),
        projectId: project.id
      }));
      remapEditorLinks(project, segments, pkg.segments, importAsCopy);
      const activityEvents = (pkg.activityEvents || []).map((event) => ({
        ...remapRecordId(event, "activity", activityIds, reservedActivityIds, importAsCopy),
        projectId: project.id
      }));
      assignHistoryProject(project.id);
      return {
        ...pkg,
        project,
        segments,
        resources: {
          ...packagedResources,
          tmEntries: (packagedResources.tmEntries || []).map((entry) =>
            remapRecordId(entry, "tm", tmIds, reservedTmIds)
          ),
          terms: (packagedResources.terms || []).map((term) => remapRecordId(term, "term", termIds, reservedTermIds))
        },
        activityEvents
      };
    }
    const [
      existingSegments,
      existingActivityEvents,
      existingResources,
      existingTmEntries,
      existingTmContributions,
      existingTerms,
      existingTermConcepts,
      existingTermDesignations
    ] = await Promise.all([
      collisions("segments", pkg.segments || []),
      collisions("activityEvents", pkg.activityEvents || []),
      collisions("resources", packagedResources.resources || []),
      collisions("tmEntries", packagedResources.tmEntries || []),
      collisions("tmContributions", packagedResources.tmContributions || []),
      collisions("terms", packagedResources.terms || []),
      collisions("termConcepts", packagedResources.termConcepts || []),
      collisions("termDesignations", packagedResources.termDesignations || [])
    ]);
    const project = cloneRecord(pkg.project);
    if (importAsCopy) {
      project.id = ids.make("project");
      project.name = importedCopyName(project.name);
      project.createdAt = clock.now();
      project.updatedAt = project.createdAt;
      project.exportHistory = [];
    }

    const segmentIds = storeIds(existingSegments, replaceProjectId);
    const activityIds = storeIds(existingActivityEvents, replaceProjectId);
    const reservedSegmentIds = new Set();
    const reservedActivityIds = new Set();
    const reservedResourceIds = new Set();
    const reservedTmIds = new Set();
    const reservedContributionIds = new Set();
    const reservedTermIds = new Set();
    const reservedConceptIds = new Set();
    const reservedDesignationIds = new Set();
    const resourceIdMap = new Map();
    const tmEntryIdMap = new Map();
    const termIdMap = new Map();
    const segmentIdMap = new Map();
    const conceptIdMap = new Map();
    const segments = (pkg.segments || [])
      .map((segment) => ({
        ...remapRecordId(segment, "segment", segmentIds, reservedSegmentIds, importAsCopy),
        projectId: project.id
      }))
      .map((segment, index) => {
        const oldId = pkg.segments?.[index]?.id;
        if (oldId) segmentIdMap.set(oldId, segment.id);
        return segment;
      });
    const activityEvents = (pkg.activityEvents || []).map((event) => ({
      ...remapRecordId(event, "activity", activityIds, reservedActivityIds, importAsCopy),
      projectId: project.id
    }));
    remapEditorLinks(project, segments, pkg.segments, importAsCopy);
    const existingResourceById = new Map((existingResources || []).map((resource) => [resource.id, resource]));
    const copiedResourceNames = new Map();
    const editedResources = new Set();
    for (const [incomingRows, localRows] of [
      [packagedResources.tmEntries, existingTmEntries],
      [packagedResources.terms, existingTerms]
    ]) {
      const local = new Map((localRows || []).map((row) => [row.id, row]));
      for (const row of incomingRows || []) {
        const other = local.get(row.id);
        if (other && comparableRecord(other) !== comparableRecord(row)) editedResources.add(row.resourceId);
      }
    }
    const stableResources = (packagedResources.resources || []).map((resource) => {
      const incoming = cloneRecord(resource);
      const oldId = String(incoming.id || "");
      const existing = existingResourceById.get(oldId);
      let next = incoming;
      // Reusing an unrelated or differently edited local resource would attach
      // portable occurrence links to the wrong translations. Fork that graph.
      const forkOriginals =
        incoming.originalFiles?.length &&
        (importAsCopy ||
          (existing &&
            (editedResources.has(oldId) ||
              JSON.stringify(incoming.originalFiles) !== JSON.stringify(existing.originalFiles))));
      if ((importAsCopy && copiedAssignmentResources.has(oldId)) || forkOriginals) {
        const name = `${incoming.name} (copy ${project.id})`;
        next = { ...incoming, id: ids.make("resource"), name, cachedName: name };
        copiedResourceNames.set(oldId, name);
      } else if (existing && sameResourceIdentity(existing, incoming)) next = cloneRecord(existing);
      else if (!oldId || existing || reservedResourceIds.has(oldId)) next = { ...incoming, id: ids.make("resource") };
      reservedResourceIds.add(next.id);
      if (oldId) resourceIdMap.set(oldId, next.id);
      return next;
    });
    project.resourceLinks = (project.resourceLinks || []).map((link) => {
      const resourceId = resourceIdMap.get(link.resourceId) || link.resourceId;
      const resource =
        stableResources.find((candidate) => candidate.id === resourceId) || existingResourceById.get(resourceId);
      return {
        ...link,
        resourceId,
        name: resource?.name || link.name || link.cachedName,
        cachedName: resource?.name || link.cachedName || link.name
      };
    });
    if (project.activeTermBaseId) {
      project.activeTermBaseId = resourceIdMap.get(project.activeTermBaseId) || project.activeTermBaseId;
    }
    if (copiedResourceNames.size) {
      const main = project.resourceLinks.find((link) => link.type === "tm" && link.role === "main");
      if (main) project.mainTmName = project.tmName = main.name;
      const originalTb = (pkg.project.resourceLinks || []).find(
        (link) => link.type === "termbase" && (link.name || link.cachedName) === pkg.project.termBaseName
      );
      const activeTb = project.resourceLinks.find(
        (link) => link.type === "termbase" && link.resourceId === project.activeTermBaseId
      );
      if (activeTb) project.termBaseName = activeTb.name;
      else if (originalTb && copiedResourceNames.has(originalTb.resourceId))
        project.termBaseName = copiedResourceNames.get(originalTb.resourceId);
    }
    const tmEntries = remapPackageRecords(
      packagedResources.tmEntries,
      "tm",
      existingTmEntries,
      reservedTmIds,
      tmEntryIdMap,
      (entry) => ({
        ...entry,
        resourceId: resourceIdMap.get(entry.resourceId) || entry.resourceId,
        ...(copiedResourceNames.has(entry.resourceId) ? { tmName: copiedResourceNames.get(entry.resourceId) } : {})
      })
    );
    const termConcepts = remapPackageRecords(
      packagedResources.termConcepts,
      "concept",
      existingTermConcepts,
      reservedConceptIds,
      conceptIdMap,
      (concept) => ({ ...concept, resourceId: resourceIdMap.get(concept.resourceId) || concept.resourceId })
    );
    const designationIdMap = new Map();
    const termDesignations = remapPackageRecords(
      packagedResources.termDesignations,
      "designation",
      existingTermDesignations,
      reservedDesignationIds,
      designationIdMap,
      (designation) => ({
        ...designation,
        resourceId: resourceIdMap.get(designation.resourceId) || designation.resourceId,
        conceptId: conceptIdMap.get(designation.conceptId) || designation.conceptId
      })
    );
    const terms = remapPackageRecords(
      packagedResources.terms,
      "term",
      existingTerms,
      reservedTermIds,
      termIdMap,
      (term) => ({
        ...term,
        resourceId: resourceIdMap.get(term.resourceId) || term.resourceId,
        ...(copiedResourceNames.has(term.resourceId) ? { termBaseName: copiedResourceNames.get(term.resourceId) } : {}),
        conceptId: conceptIdMap.get(term.conceptId) || term.conceptId,
        ...(term.sourceDesignationId
          ? { sourceDesignationId: designationIdMap.get(term.sourceDesignationId) || term.sourceDesignationId }
          : {}),
        ...(term.targetDesignationId
          ? { targetDesignationId: designationIdMap.get(term.targetDesignationId) || term.targetDesignationId }
          : {})
      })
    );
    const tmContributions = remapPackageRecords(
      packagedResources.tmContributions,
      "contribution",
      existingTmContributions,
      reservedContributionIds,
      new Map(),
      (contribution) => ({
        ...contribution,
        projectId: project.id,
        segmentId: segmentIdMap.get(contribution.segmentId) || contribution.segmentId,
        tmEntryId: tmEntryIdMap.get(contribution.tmEntryId) || contribution.tmEntryId,
        resourceId: resourceIdMap.get(contribution.resourceId) || contribution.resourceId
      })
    );
    const entryMaps = new Map();
    for (const [rows, mapped] of [
      [packagedResources.tmEntries, tmEntryIdMap],
      [packagedResources.terms, termIdMap]
    ]) {
      for (const row of rows || []) {
        if (!entryMaps.has(row.resourceId)) entryMaps.set(row.resourceId, new Map());
        entryMaps.get(row.resourceId).set(row.id, mapped.get(row.id));
      }
    }
    for (const [index, original] of (packagedResources.resources || []).entries()) {
      const resource = stableResources[index];
      if (!original.originalFiles?.length || existingResourceById.has(resource.id)) continue;
      stableResources[index] = remapResourceOriginals(resource, entryMaps.get(original.id) || new Map());
    }
    if (
      !importAsCopy &&
      pkg.assignmentRecords?.length &&
      [...segmentIdMap, ...resourceIdMap].some(([before, after]) => before !== after)
    )
      throw new Error(
        "Assignment identities collide with local records. Import this project as a separate copy to remove assignment ownership safely."
      );
    assignHistoryProject(project.id);
    return {
      ...pkg,
      project,
      segments,
      resources: {
        ...packagedResources,
        resources: stableResources,
        tmEntries,
        tmContributions,
        terms,
        termConcepts,
        termDesignations
      },
      activityEvents
    };
  }

  return Object.freeze({
    cloneRecord,
    hasOriginalLocalizationStructure,
    importedCopyName,
    prepare,
    remapRecordId,
    storeIds,
    validate
  });
}
