(() => {
const { bulkPut, commitMutation, countByIndex, deleteByKey, deleteStoresWhereAtomically, deleteWhere, get, getMany, getAll, getAllByIndex, getAllByIndexMany, makeId, put, constants } = window.CatHan.storage;
const LOCAL_WORKSPACE_ID = constants?.LOCAL_WORKSPACE_ID || "local-workspace";
const LOCAL_USER_ID = constants?.LOCAL_USER_ID || "local-user";
const TM_INDEX_META_PREFIX = "tm-token-index:";
const MAX_INDEX_TOKENS = 96;
const MAX_INDEX_CANDIDATES = 600;
const TM_RETRIEVAL_VERSION = 1;
const RESOURCE_IMPORT_CHUNK_SIZE = 1000;
const SENSITIVE_TEXT_VALUE_PATTERN = /(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|npm_[A-Za-z0-9_]{8,}|(?:session|cookie)[=:][A-Za-z0-9._~+/=-]{8,})/i;
let tmSignatureIndexAvailable = true;
let confirmationTail = Promise.resolve();

function redactSensitiveText(value) {
  return String(value || "").replace(new RegExp(SENSITIVE_TEXT_VALUE_PATTERN.source, "gi"), "[redacted secret]");
}

function cleanText(value) {
  return String(value ?? "").trim();
}

function cleanPortableLabel(value) {
  return redactSensitiveText(cleanText(value)).trim();
}

function requiredText(value, message) {
  const text = cleanText(value);
  if (!text) throw new Error(message);
  return text;
}

function requiredPortableLabel(value, message) {
  const text = cleanPortableLabel(value);
  if (!text) throw new Error(message);
  return text;
}

function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text) {
  return tokensFromNormalized(normalizeText(text));
}

function tokensFromNormalized(text) {
  return Array.from(new Set(String(text || "").split(" ").filter((token) => token.length > 2)));
}

function tokenSignature(text) {
  return tokens(text).slice(0, MAX_INDEX_TOKENS).join("|");
}

function tokenOverlap(source, candidate) {
  return tokenOverlapTokens(tokens(source), tokens(candidate));
}

function tokenOverlapTokens(sourceTokens, candidateTokens) {
  const a = sourceTokens;
  const b = new Set(candidateTokens);
  if (!a.length || !b.size) return 0;
  return a.filter((token) => b.has(token)).length / Math.max(a.length, b.size);
}

function memoryKey(entry = {}) {
  return [
    languagePairOf(entry),
    entry.resourceId || entry.tmName || "",
    normalizeText(entry.source),
    normalizeText(entry.target)
  ].join("::");
}

function languagePairOf(entry = {}) {
  return cleanPortableLabel(entry.languagePair) || languagePairFromFields(entry.sourceLang, entry.targetLang);
}

function languagePairFromFields(sourceLang, targetLang) {
  const source = cleanPortableLabel(sourceLang);
  const target = cleanPortableLabel(targetLang);
  return source && target ? `${source}::${target}` : "";
}

function tmEntryRecord(entry = {}, { existing = null, requireId = false, preserveUpdatedAt = false } = {}) {
  const now = new Date().toISOString();
  const source = requiredText(entry.source, "TM source text is required.");
  const target = requiredText(entry.target, "TM target text is required.");
  const sourceLang = requiredPortableLabel(entry.sourceLang, "TM source language is required.");
  const targetLang = requiredPortableLabel(entry.targetLang, "TM target language is required.");
  const tmName = requiredPortableLabel(entry.tmName, "TM name is required.");
  const id = existing?.id || cleanText(entry.id) || (requireId ? "" : makeId("tm"));
  if (!id) throw new Error("TM entry ID is required.");
  return {
    ...entry,
    ...(existing ? { storageVersion: existing.storageVersion || 0 } : {}),
    id,
    workspaceId: cleanText(entry.workspaceId) || existing?.workspaceId || LOCAL_WORKSPACE_ID,
    ownerId: cleanText(entry.ownerId) || existing?.ownerId || LOCAL_USER_ID,
    source,
    target,
    sourceLang,
    targetLang,
    languagePair: `${sourceLang}::${targetLang}`,
    projectName: redactSensitiveText(entry.projectName || "").trim(),
    domain: redactSensitiveText(entry.domain || existing?.domain || "").trim(),
    tmName,
    resourceId: cleanText(entry.resourceId) || existing?.resourceId || "",
    normalizedSource: normalizeText(source),
    normalizedTarget: normalizeText(target),
    isSeeded: entry.isSeeded === undefined ? existing?.isSeeded !== false : Boolean(entry.isSeeded),
    signature: tokenSignature(source),
    createdBy: cleanText(entry.createdBy) || existing?.createdBy || LOCAL_USER_ID,
    updatedBy: LOCAL_USER_ID,
    createdAt: existing?.createdAt || cleanText(entry.createdAt) || now,
    updatedAt: preserveUpdatedAt ? cleanText(entry.updatedAt) || now : now
  };
}

function tmIndexMetaKey(languagePair) {
  return `${TM_INDEX_META_PREFIX}${languagePair}`;
}

function entryTokens(entry) {
  const projection = globalThis.LoopCATLinguistics.projectionFor(entry);
  return [...(projection.known ? [`@${projection.canonical}`] : []), ...globalThis.LoopCATLinguistics.retrievalTokens(entry.source)].slice(0, MAX_INDEX_TOKENS);
}

function indexRecordsForEntry(entry) {
  const languagePair = languagePairOf(entry);
  if (!languagePair) return [];
  return entryTokens(entry).map((token) => ({
    id: `${entry.id}::${token}`,
    tmEntryId: entry.id,
    resourceId: entry.resourceId || "",
    languagePair,
    tmName: entry.tmName || "",
    token,
    updatedAt: entry.updatedAt || entry.createdAt || new Date().toISOString()
  }));
}

function latestEntryTimestamp(entries) {
  return (entries || []).reduce((latest, entry) => {
    const value = entry.updatedAt || entry.createdAt || "";
    return value > latest ? value : latest;
  }, "");
}

async function writeIndexMeta(languagePair, entries) {
  await put("appMeta", {
    key: tmIndexMetaKey(languagePair),
    languagePair,
    entryCount: entries.length,
    latestEntryUpdatedAt: latestEntryTimestamp(entries),
    dirty: false,
    matchingVersion: globalThis.LoopCATLinguistics.MATCHING_VERSION,
    retrievalVersion: TM_RETRIEVAL_VERSION,
    updatedAt: new Date().toISOString()
  });
}

async function writeIndexMetaClean(languagePair) {
  if (!languagePair) return;
  const existing = await get("appMeta", tmIndexMetaKey(languagePair));
  await put("appMeta", {
    ...(existing || {}),
    key: tmIndexMetaKey(languagePair),
    languagePair,
    dirty: false,
    matchingVersion: globalThis.LoopCATLinguistics.MATCHING_VERSION,
    retrievalVersion: TM_RETRIEVAL_VERSION,
    updatedAt: new Date().toISOString()
  });
}

async function bulkPutInChunks(storeName, records, options = {}) {
  const chunkSize = Math.max(100, Number(options.chunkSize || RESOURCE_IMPORT_CHUNK_SIZE));
  let saved = 0;
  for (let index = 0; index < records.length; index += chunkSize) {
    const chunk = records.slice(index, index + chunkSize);
    if (chunk.length) await bulkPut(storeName, chunk);
    saved += chunk.length;
    if (typeof options.onProgress === "function") {
      await options.onProgress({ saved, total: records.length, chunkSize: chunk.length, storeName });
    }
  }
  return saved;
}

async function markTmIndexDirty(languagePair) {
  await put("appMeta", {
    key: tmIndexMetaKey(languagePair),
    languagePair,
    dirty: true,
    updatedAt: new Date().toISOString()
  });
}

async function rebuildTmIndex(languagePair, entries = null, options = {}) {
  const sourceEntries = entries || await getAllByIndex("tmEntries", "languagePair", languagePair);
  await deleteWhere("tmTokenIndex", (record) => record.languagePair === languagePair);
  const records = sourceEntries.flatMap(indexRecordsForEntry);
  if (records.length) {
    await bulkPutInChunks("tmTokenIndex", records, {
      chunkSize: options.chunkSize,
      onProgress: options.onProgress
    });
  }
  await writeIndexMeta(languagePair, sourceEntries);
  return sourceEntries.length;
}

async function rebuildAllTmIndexes(options = {}) {
  const entries = await getAll("tmEntries");
  const byPair = new Map();
  entries.forEach((entry) => {
    const languagePair = languagePairOf(entry);
    if (!languagePair) return;
    if (!byPair.has(languagePair)) byPair.set(languagePair, []);
    byPair.get(languagePair).push(entry);
  });
  await deleteWhere("tmTokenIndex", () => true);
  for (const [languagePair, pairEntries] of byPair) {
    const records = pairEntries.flatMap(indexRecordsForEntry);
    if (records.length) {
      await bulkPutInChunks("tmTokenIndex", records, {
        chunkSize: options.chunkSize,
        onProgress: options.onProgress
      });
    }
    await writeIndexMeta(languagePair, pairEntries);
  }
  return entries.length;
}

async function ensureTmIndex(languagePair) {
  const meta = await get("appMeta", tmIndexMetaKey(languagePair));
  if (meta && !meta.dirty && meta.matchingVersion === globalThis.LoopCATLinguistics.MATCHING_VERSION && meta.retrievalVersion === TM_RETRIEVAL_VERSION) return;
  await rebuildTmIndex(languagePair);
}

async function putTmIndexRecords(entries) {
  const records = (entries || []).flatMap(indexRecordsForEntry);
  if (records.length) await bulkPut("tmTokenIndex", records);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function similarity(source,candidate) { return globalThis.LoopCATLinguistics.scoreSource(String(candidate||''),String(source||''), "en", {}, {}, false).rawScore; }

function similarityNormalized(a, b) {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const max = Math.max(a.length, b.length);
  return Math.max(0, Math.round((1 - levenshtein(a, b) / max) * 100));
}

function orderedTokenSimilarity(aTokens, bTokens) {
  if (!aTokens.length || !bTokens.length) return 0;
  let cursor = 0;
  let inOrder = 0;
  for (const token of aTokens) {
    const index = bTokens.indexOf(token, cursor);
    if (index < 0) continue;
    inOrder += 1;
    cursor = index + 1;
  }
  return inOrder / Math.max(aTokens.length, bTokens.length);
}

function sourceDifferences(source, candidate) {
  const sourceTokens = String(source || "").match(/[\p{L}\p{N}]+|[^\p{L}\p{N}\s]+/gu) || [];
  const candidateTokens = String(candidate || "").match(/[\p{L}\p{N}]+|[^\p{L}\p{N}\s]+/gu) || [];
  const maximum = Math.max(sourceTokens.length, candidateTokens.length);
  const differences = [];
  for (let index = 0; index < maximum; index += 1) {
    if (sourceTokens[index] === candidateTokens[index]) continue;
    differences.push({ index, source: sourceTokens[index] || "", candidate: candidateTokens[index] || "" });
  }
  return differences;
}

function adaptableParts(value) {
  const pattern = /(?:\{\{?[\p{L}\p{N}_.-]+\}?\}|%\d*\$?[sdif]|<\/?[\p{L}][^>]*>|[-+]?\d+(?:[.,]\d+)*)/gu;
  const parts = [];
  const skeleton = String(value || "").replace(pattern, (text) => {
    const type = /^[-+]?\d/.test(text) ? "number" : "placeholder";
    parts.push({ text, type });
    return ` ${type.toUpperCase()} `;
  });
  return { parts, skeleton: normalizeText(skeleton) };
}

function adaptedMatch(source, entry) {
  const current = adaptableParts(source);
  const remembered = adaptableParts(entry.source);
  if (!current.parts.length || current.skeleton !== remembered.skeleton || current.parts.length !== remembered.parts.length) return null;
  if (current.parts.some((part, index) => part.type !== remembered.parts[index]?.type)) return null;
  let target = String(entry.target || "");
  const replacements = [];
  remembered.parts.forEach((part, index) => {
    const replacement = current.parts[index].text;
    if (part.text === replacement || !target.includes(part.text)) return;
    target = target.split(part.text).join(replacement);
    replacements.push({ from: part.text, to: replacement, type: part.type });
  });
  return replacements.length ? { target, replacements, safe: true } : null;
}

function contextMatches(entry, context = {}) {
  const previous = normalizeText(context.previousSource || "");
  const next = normalizeText(context.nextSource || "");
  const documentKey = cleanText(context.documentKey);
  const previousMatch = previous && previous === normalizeText(entry.previousSource || "");
  const nextMatch = next && next === normalizeText(entry.nextSource || "");
  const documentMatch = documentKey && documentKey === cleanText(entry.documentKey);
  return Boolean(documentMatch || previousMatch && nextMatch || previousMatch && !next || nextMatch && !previous);
}

function segmentDocumentKey(segment = {}, context = {}) {
  const explicit = cleanText(context.documentKey || segment.contextKey);
  if (explicit) return explicit;
  const documentName = cleanText(segment.documentName || segment.documentId);
  const stableIndex = Number.isFinite(Number(segment.index)) ? Number(segment.index) : -1;
  return documentName && stableIndex >= 0 ? `${documentName}#${stableIndex}` : documentName;
}

function resourceLinkMap(options = {}) {
  return new Map((options.resourceLinks || [])
    .filter((link) => link?.type === "tm" && link.lookup !== false)
    .map((link, index) => [link.resourceId || link.name, {
      ...link,
      priority: Number.isFinite(Number(link.priority)) ? Number(link.priority) : index,
      penalty: Math.max(0, Math.min(30, Math.round(Number(link.penalty) || 0)))
    }]));
}

async function matchingTmResourceId(input = {}) {
  if (cleanText(input.resourceId)) return cleanText(input.resourceId);
  const tmName = cleanPortableLabel(input.tmName);
  const languagePair = languagePairFromFields(input.sourceLang, input.targetLang);
  if (!tmName || !languagePair) return "";
  const matches = (await getAllByIndex("resources", "typeName", ["tm", tmName])).filter(
    (resource) => languagePairOf(resource) === languagePair
  );
  return matches.length === 1 ? matches[0].id : "";
}

async function saveTmEntry(input = {}) {
  const { source, target, sourceLang, targetLang, projectName, tmName } = input || {};
  const resourceId = await matchingTmResourceId(input);
  const candidate = tmEntryRecord({ ...input, source, target, sourceLang, targetLang, projectName, tmName, resourceId });
  const languagePair = candidate.languagePair;
  await ensureTmIndex(languagePair);
  let existingCandidates;
  if (tmSignatureIndexAvailable) {
    try {
      existingCandidates = await getAllByIndex("tmEntries", "signature", candidate.signature);
    } catch (error) {
      if (error?.name !== "NotFoundError") throw error;
      tmSignatureIndexAvailable = false;
    }
  }
  if (!existingCandidates) {
    existingCandidates = await getTmMatchCandidates({
      source: candidate.source,
      sourceLang: candidate.sourceLang,
      targetLang: candidate.targetLang,
      tmName: candidate.tmName
    });
  }
  const existing = existingCandidates.find((entry) =>
    languagePairOf(entry) === languagePair &&
    (candidate.resourceId ? entry.resourceId === candidate.resourceId : entry.tmName === candidate.tmName) &&
    normalizeText(entry.source) === normalizeText(candidate.source) &&
    normalizeText(entry.target) === normalizeText(candidate.target)
  );
  const entry = tmEntryRecord(candidate, { existing });
  Object.assign(entry, await put("tmEntries", entry));
  // An exact existing unit keeps the same language, resource, source, and token rows.
  // Rewriting those rows would turn every confirmation into a full index deletion scan.
  if (!existing) await putTmIndexRecords([entry]);
  if (entry.resourceId) {
    const resource = await get("resources", entry.resourceId);
    if (resource) await put("resources", { ...resource, updatedAt: entry.updatedAt });
  }
  await writeIndexMetaClean(languagePair);
  return entry;
}

async function confirmSegmentWithMainTm(project, segment, context = {}) {
  const snapshot = structuredClone(segment);
  const result = await serializeConfirmation(() => commitSegmentWithMainTm(project, snapshot, context));
  acknowledgeSegmentCommit(segment, result.segment);
  return result;
}

async function updateConfirmedSegmentWithMainTm(project, segment, context = {}) {
  const snapshot = structuredClone(segment);
  const result = await serializeConfirmation(async () => {
    if (!globalThis.LoopCATLinguistics.eligibleForTmUpdate(snapshot) || snapshot.projectId !== project?.id) {
      throw new Error("Only eligible confirmed segments from this project can update the TM. Complete required review first.");
    }
    const link = (project.resourceLinks || []).find((item) => item.type === "tm" && item.role === "main");
    const resource = link?.resourceId ? await get("resources", link.resourceId) : null;
    if (!resource || resource.type !== "tm") throw new Error("Choose a main translation memory in project settings.");
    if (languagePairOf(resource) !== languagePairFromFields(project.sourceLang, project.targetLang)) {
      throw new Error("The main translation memory languages do not match this project.");
    }
    return commitSegmentWithMainTm(project, snapshot, { ...context, bulkUpdate: true });
  });
  acknowledgeSegmentCommit(segment, result.segment);
  return result;
}

function serializeConfirmation(action) {
  // Two rapid confirmations can both read the same resource/contribution
  // versions before either commits. Keep their read/modify/write phases ordered.
  const operation = confirmationTail.then(action);
  confirmationTail = operation.catch(() => {});
  return operation;
}

function sameContributedEntry(entry, contribution) {
  if (!contribution?.entrySnapshot) return false;
  const plain = (record) => JSON.stringify(Object.fromEntries(Object.entries(record || {})
    .filter(([key]) => !["storageVersion", "storageWriter", "storageGeneration"].includes(key))
    .sort(([left], [right]) => left.localeCompare(right))));
  return plain(entry) === plain(contribution.entrySnapshot);
}

async function prepareSegmentTmMutation(project, segment, context = {}) {
  if (!project?.id || !segment?.id || !cleanText(segment.source) || !cleanText(segment.target)) {
    throw new Error("A project and a translated segment are required for TM confirmation.");
  }
  if (!globalThis.LoopCATLinguistics.eligibleForTmUpdate(segment)) {
    throw new Error("This translation is not eligible for the TM. Complete required review and resolve blockers first.");
  }
  if (segment.projectId !== project.id) throw new Error("The segment does not belong to this project.");
  const language = (value) => String(value || "").trim().toLowerCase().replace(/_/g, "-");
  if (["sourceLang", "targetLang"].some((field) => segment.structure?.[field] && language(segment.structure[field]) !== language(project[field])))
    throw new Error("The segment languages do not match this project.");
  const currentProject = await get("projects", project.id);
  if (!currentProject) throw new Error("The project is no longer available.");
  if (currentProject.sourceLang !== project.sourceLang || currentProject.targetLang !== project.targetLang)
    throw new Error("The project languages changed. Review the operation again.");
  project = currentProject;
  const mainLink = (project.resourceLinks || []).find((link) => link.type === "tm" && link.role === "main");
  if (!mainLink) throw new Error("This project has no main translation memory. Review Optional Resource Settings.");
  const resourceId = cleanText(mainLink.resourceId);
  if (!resourceId) throw new Error("The main translation memory has no stable resource identity. Review project resources.");
  const now = new Date().toISOString();
  const mainResource = await get("resources", resourceId);
  if (!mainResource || mainResource.type !== "tm" || mainResource.archived || mainResource.readOnly)
    throw new Error("The main translation memory is missing, archived, or read-only.");
  const resourcePair = languagePairOf(mainResource);
  if (resourcePair && resourcePair !== languagePairFromFields(project.sourceLang, project.targetLang))
    throw new Error("The main translation memory languages do not match this project.");
  const stage = context.staging || { entries: new Map(), changes: new Map(), snapshots: new Map() };
  const snapshots = [
    { store: "projects", key: project.id, record: project },
    { store: "resources", key: mainResource.id, record: mainResource }
  ];
  const normalizedSource = normalizeText(segment.source);
  let candidates = [];
  let candidateIndex = "resourceSource", candidateKey = [resourceId, normalizedSource];
  try {
    candidates = await getAllByIndex("tmEntries", "resourceSource", [resourceId, normalizedSource]);
  } catch (error) {
    if (error?.name !== "NotFoundError") throw error;
    candidateIndex = "resourceId"; candidateKey = resourceId;
    candidates = await getAllByIndex("tmEntries", "resourceId", resourceId);
  }
  snapshots.push({ store: "tmEntries", index: candidateIndex, value: candidateKey, records: candidates });
  const existingEntry = [...candidates, ...stage.entries.values()].find((entry) => entry.resourceId === resourceId &&
    cleanText(entry.source) === cleanText(segment.source) && cleanText(entry.target) === cleanText(segment.target));
  const entry = tmEntryRecord({
    source: segment.source,
    sourceDescriptor: globalThis.LoopCATLinguistics.descriptorFor(segment),
    previousBoundary: context.previousBoundary === true, nextBoundary: context.nextBoundary === true,
    target: segment.target,
    sourceLang: project.sourceLang,
    targetLang: project.targetLang,
    projectName: project.name,
    domain: project.domain || "",
    tmName: mainLink.cachedName || mainLink.name || project.mainTmName,
    resourceId,
    isSeeded: existingEntry ? existingEntry.isSeeded !== false : false,
    documentKey: segmentDocumentKey(segment, context),
    previousSource: cleanText(context.previousSource),
    nextSource: cleanText(context.nextSource),
    updatedAt: now
  }, { existing: existingEntry });
  const previousContributions = await getAllByIndex("tmContributions", "projectSegment", [project.id, segment.id]);
  snapshots.push({ store: "tmContributions", index: "projectSegment", value: [project.id, segment.id], records: previousContributions });
  const existingContribution = previousContributions.find((item) => item.resourceId === resourceId) || previousContributions[0];
  const contribution = {
    ...(existingContribution || {}),
    id: existingContribution?.id || makeId("tm-contribution"),
    resourceId,
    tmEntryId: entry.id,
    projectId: project.id,
    documentId: segment.documentId || "",
    segmentId: segment.id,
    segmentRevision: Number(segment.revision) || 0,
    entrySnapshot: structuredClone(entry),
    documentKey: segmentDocumentKey(segment, context),
    previousSource: cleanText(context.previousSource),
    nextSource: cleanText(context.nextSource),
    confirmedAt: now,
    updatedAt: now,
    createdAt: existingContribution?.createdAt || now
  };
  if (segment.assignmentProvenance) contribution.assignmentProvenance = structuredClone(segment.assignmentProvenance);
  const segmentRecord = context.bulkUpdate ? { ...segment } : { ...segment, updatedAt: now };
  const indexRecords = existingEntry ? [] : indexRecordsForEntry(entry);
  const changes = [
    { store: "segments", value: segmentRecord },
    { store: "tmEntries", value: entry },
    { store: "tmContributions", value: contribution },
    ...indexRecords.map((value) => ({ store: "tmTokenIndex", value })),
    ...(mainResource ? [{ store: "resources", value: { ...mainResource, updatedAt: now } }] : [])
  ];
  if (existingContribution?.tmEntryId && existingContribution.tmEntryId !== entry.id) {
    const [previousEntry, previousEntryContributions] = await Promise.all([
      get("tmEntries", existingContribution.tmEntryId),
      getAllByIndex("tmContributions", "tmEntryId", existingContribution.tmEntryId)
    ]);
    const stillReferenced = previousEntryContributions.some((item) => item.id !== existingContribution.id);
    snapshots.push({ store: "tmEntries", key: existingContribution.tmEntryId, record: previousEntry || null });
    snapshots.push({ store: "tmContributions", index: "tmEntryId", value: existingContribution.tmEntryId, records: previousEntryContributions });
    if (!context.staging && previousEntry && previousEntry.isSeeded === false && !stillReferenced && sameContributedEntry(previousEntry, existingContribution)) {
      changes.push(
        { store: "tmEntries", value: previousEntry, delete: true },
        { store: "tmTokenIndex", where: { tmEntryId: previousEntry.id } }
      );
    }
  }
  if (segment.assignmentProvenance && context.recordReviewReceipt !== false) {
    const receiptId = `tm-review:${project.id}:${segment.id}:${Number(segment.revision) || 0}`;
    const previousReceipt = await get("assignmentRecords", receiptId);
    if (!previousReceipt) {
      changes.push({ store: "assignmentRecords", insertOnly: true, value: {
        id: receiptId, kind: "tm-review", projectId: project.id, documentId: segment.documentId,
        assignmentId: segment.assignmentProvenance.assignmentId, dispatchId: segment.assignmentProvenance.dispatchId,
        segmentId: segment.id, segmentRevision: Number(segment.revision) || 0,
        target: segment.target, resourceId, tmEntryId: entry.id, contributionId: contribution.id,
        createdAt: now
      }});
    }
  }
  stage.entries.set(entry.id, entry);
  for (const change of changes) {
    const key = `${change.store}:${change.value?.id || JSON.stringify(change.where)}`;
    stage.changes.set(key, change);
  }
  for (const snapshot of snapshots) {
    const key = `${snapshot.store}:${snapshot.key || snapshot.index + ":" + JSON.stringify(snapshot.value)}`;
    if (!stage.snapshots.has(key)) stage.snapshots.set(key, snapshot);
  }
  return { changes: [...stage.changes.values()], snapshots: [...stage.snapshots.values()], segment: segmentRecord, entry, contribution, created: !existingEntry };
}

async function prepareSegmentsTmMutation(project, segments, context = {}) {
  const staging = { entries: new Map(), changes: new Map(), snapshots: new Map() };
  const contributions = [];
  for (const segment of segments) {
    const prepared = await prepareSegmentTmMutation(project, segment, { ...context, staging });
    contributions.push(prepared.contribution);
  }
  return { changes: [...staging.changes.values()], snapshots: [...staging.snapshots.values()], entries: [...staging.entries.values()], contributions };
}

async function commitSegmentWithMainTm(project, segment, context) {
  const prepared = await prepareSegmentTmMutation(project, segment, context);
  const { changes, snapshots, entry, contribution, created } = prepared;
  const committed = await commitMutation(null, null, { changes, snapshots, rebaseLocal: !context.bulkUpdate });
  const savedSegment = committed.values[0] || prepared.segment;
  return { segment: savedSegment, entry: committed.values[1] || entry, contribution: committed.values[2] || contribution, created };
}

async function restoreSegmentWithMainTm(project, segment, context = {}) {
  if (!project?.id || !segment?.id) throw new Error("A project and segment are required for TM-aware restoration.");
  if (globalThis.LoopCATLinguistics.eligibleForTmUpdate(segment)) {
    return confirmSegmentWithMainTm(project, segment, context);
  }
  const snapshot = structuredClone(segment);
  const result = await serializeConfirmation(() => commitRestoredSegmentWithMainTm(project, snapshot));
  acknowledgeSegmentCommit(segment, result.segment);
  return result;
}

async function reviewSegmentWithMainTm(project, segment) {
  if (globalThis.LoopCATLinguistics.eligibleForTmUpdate(segment))
    return confirmSegmentWithMainTm(project, segment);
  // Removing review approval withdraws only this segment's contribution.
  return restoreSegmentWithMainTm(project, segment);
}

async function commitRestoredSegmentWithMainTm(project, segment) {
  const contributions = await getAllByIndex("tmContributions", "projectSegment", [project.id, segment.id]);
  const changes = [{ store: "segments", value: segment }];
  const snapshots = [{ store: "tmContributions", index: "projectSegment", value: [project.id, segment.id], records: contributions }];
  const now = new Date().toISOString();
  const resources = await Promise.all(
    Array.from(new Set(contributions.map((item) => item.resourceId).filter(Boolean)), (resourceId) =>
      get("resources", resourceId)
    )
  );
  resources.filter(Boolean).forEach((resource) => {
    changes.push({ store: "resources", value: { ...resource, updatedAt: now } });
  });
  const contributionIds = new Set(contributions.map((item) => item.id));
  for (const contribution of contributions) changes.push({ store: "tmContributions", value: contribution, delete: true });
  for (const tmEntryId of new Set(contributions.map((item) => item.tmEntryId).filter(Boolean))) {
    const [entry, linked] = await Promise.all([
      get("tmEntries", tmEntryId),
      getAllByIndex("tmContributions", "tmEntryId", tmEntryId)
    ]);
    snapshots.push({ store: "tmContributions", index: "tmEntryId", value: tmEntryId, records: linked });
    snapshots.push({ store: "tmEntries", key: tmEntryId, record: entry || null });
    if (entry?.isSeeded === false && !linked.some((item) => !contributionIds.has(item.id)) &&
        contributions.some((contribution) => contribution.tmEntryId === tmEntryId && sameContributedEntry(entry, contribution))) {
      changes.push(
        { store: "tmEntries", value: entry, delete: true },
        { store: "tmTokenIndex", where: { tmEntryId } }
      );
    }
  }
  const committed = await commitMutation(null, null, { changes, snapshots, rebaseLocal: true });
  const savedSegment = committed.values[0] || segment;
  return { segment: savedSegment, removedContributions: contributions.length };
}

function acknowledgeSegmentCommit(segment, saved) {
  if (Number(segment.revision || 0) === Number(saved.revision || 0)) {
    Object.assign(segment, saved);
  } else if (Number(segment.storageVersion || 0) <= Number(saved.storageVersion || 0)) {
    // Newer typing retains its own target, status, history, and timestamp.
    for (const key of ["storageVersion", "storageWriter", "storageGeneration"]) {
      if (saved[key] !== undefined) segment[key] = saved[key];
    }
  }
}

async function importTmEntries(entries, options = {}) {
  const byKey = new Map();
  (entries || []).map((entry) => tmEntryRecord(entry, { preserveUpdatedAt: true })).forEach((entry) => {
    byKey.set(memoryKey(entry), entry);
  });
  const uniqueEntries = Array.from(byKey.values());
  const pairs = new Set(uniqueEntries.map(languagePairOf).filter(Boolean));
  const pairIndexModes = new Map();
  await Promise.all(Array.from(pairs, async (languagePair) => {
    const [meta, existingCount] = await Promise.all([
      get("appMeta", tmIndexMetaKey(languagePair)),
      countByIndex ? countByIndex("tmEntries", "languagePair", languagePair) : Promise.resolve(0)
    ]);
    pairIndexModes.set(languagePair, { rebuild: existingCount > 0 && (
      !meta || meta.dirty || meta.matchingVersion !== globalThis.LoopCATLinguistics.MATCHING_VERSION || meta.retrievalVersion !== TM_RETRIEVAL_VERSION
    ) });
  }));
  const chunkSize = Math.max(100, Number(options.chunkSize || RESOURCE_IMPORT_CHUNK_SIZE));
  let saved = 0;
  for (let index = 0; index < uniqueEntries.length; index += chunkSize) {
    const chunk = uniqueEntries.slice(index, index + chunkSize);
    await bulkPut("tmEntries", chunk);
    const indexRecords = chunk.flatMap(indexRecordsForEntry);
    if (indexRecords.length) await bulkPutInChunks("tmTokenIndex", indexRecords, { chunkSize });
    saved += chunk.length;
    if (typeof options.onProgress === "function") {
      await options.onProgress({ saved, total: uniqueEntries.length, chunkSize: chunk.length });
    }
  }
  for (const languagePair of pairs) {
    if (pairIndexModes.get(languagePair)?.rebuild) {
      await rebuildTmIndex(languagePair, null, {
        chunkSize,
        onProgress: options.onIndexProgress
      });
    } else {
      await writeIndexMetaClean(languagePair);
    }
  }
  for (const resourceId of options.originalPending ? [] : new Set(uniqueEntries.map((entry) => entry.resourceId).filter(Boolean))) {
    const resource = await get("resources", resourceId);
    if (resource) await put("resources", { ...resource, updatedAt: new Date().toISOString() });
  }
  return uniqueEntries.length;
}

async function prepareTmEntryMutation(entry = {}, { isNew = false } = {}) {
  const previous = entry?.id ? await get("tmEntries", entry.id) : null;
  if (!isNew && !previous) throw new Error("TM entry no longer exists. Your draft was preserved.");
  const previousLanguagePair = languagePairOf(previous || entry);
  const updated = tmEntryRecord(entry, { requireId: !isNew });
  // An explicit version belongs to the user's draft, never the fresh read above.
  updated.storageVersion = Object.hasOwn(entry, "storageVersion") ? entry.storageVersion : previous?.storageVersion || 0;
  const languagePairsToEnsure = new Set([previousLanguagePair, updated.languagePair].filter(Boolean));
  for (const languagePair of languagePairsToEnsure) await ensureTmIndex(languagePair);
  const resource = updated.resourceId ? await get("resources", updated.resourceId) : null;
  if (updated.resourceId && (!resource || resource.archived || resource.type !== "tm")) {
    throw new Error("The translation memory was removed or archived. Your draft was preserved.");
  }
  return { record: updated, changes: [
    { store: "tmEntries", value: updated, ...(isNew ? { insertOnly: true } : {}) },
    { store: "tmTokenIndex", where: { tmEntryId: updated.id } },
    ...indexRecordsForEntry(updated).map((value) => ({ store: "tmTokenIndex", value })),
    ...(resource ? [{ store: "resources", value: { ...resource, updatedAt: updated.updatedAt } }] : [])
  ], previousLanguagePair };
}

async function updateTmEntry(entry = {}) {
  const { record: updated, changes, previousLanguagePair } = await prepareTmEntryMutation(entry);
  const result = await commitMutation(null, null, { changes });
  Object.assign(updated, result.values[0] || updated);
  if (previousLanguagePair && previousLanguagePair !== updated.languagePair) await writeIndexMetaClean(previousLanguagePair);
  await writeIndexMetaClean(updated.languagePair);
  return updated;
}

async function deleteTmEntry(id) {
  await deleteTmEntries([id]);
}

async function deleteTmEntries(ids) {
  const idSet = new Set((ids || []).map((id) => String(id || "")).filter(Boolean));
  if (!idSet.size) return 0;
  const existingEntries = (await Promise.all(Array.from(idSet, (id) => get("tmEntries", id)))).filter(Boolean);
  const existingIds = new Set(existingEntries.map((entry) => entry.id));
  if (!existingIds.size) return 0;
  if (deleteStoresWhereAtomically) {
    await deleteStoresWhereAtomically({
      tmEntries: (entry) => existingIds.has(entry.id),
      tmTokenIndex: (record) => existingIds.has(record.tmEntryId)
    });
  } else {
    for (const id of existingIds) {
      await deleteByKey("tmEntries", id);
      await deleteWhere("tmTokenIndex", (record) => record.tmEntryId === id);
    }
  }
  const languagePairs = new Set(existingEntries.map(languagePairOf).filter(Boolean));
  for (const languagePair of languagePairs) await ensureTmIndex(languagePair);
  for (const languagePair of languagePairs) await writeIndexMetaClean(languagePair);
  for (const resourceId of new Set(existingEntries.map((entry) => entry.resourceId).filter(Boolean))) {
    const resource = await get("resources", resourceId);
    if (resource) await put("resources", { ...resource, updatedAt: new Date().toISOString() });
  }
  return existingIds.size;
}

function resourceNameSet(names, legacyName) {
  return new Set([...(Array.isArray(names) ? names : []), legacyName].map((name) => String(name || "").trim()).filter(Boolean));
}

function scoreTmEntries(entries, options = {}) { return globalThis.LoopCATLinguistics.scoreEntries(entries, options); }

// Keep the public array API while making retrieval coverage an explicit contract.
// Worker transport copies this metadata into scoring options before deduplicating rows.
function tmCandidateBatch(entries, retrieval) {
  Object.defineProperty(entries, "retrieval", { value: Object.freeze(retrieval), enumerable: false });
  return entries;
}

function tmQueryProjection(options) {
  const linguistics = globalThis.LoopCATLinguistics;
  const source = String(options.source || "");
  return linguistics.projectSource(
    source,
    options.context?.sourceDescriptor ||
      options.sourceDescriptor ||
      linguistics.descriptorFor(options.segment || { source })
  );
}

function tmCandidateScope(options) {
  const names = new Set([...(options.tmNames || []), options.tmName].filter(Boolean));
  // Match scoreEntries' scope exactly, including mixed modern and legacy links.
  // Otherwise a name-only contender can disappear before ambiguity scoring.
  const keys = new Set(
    (options.resourceLinks || [])
      .filter((link) => link?.type === "tm" && link.lookup !== false)
      .map((link) => link.resourceId || link.name)
  );
  return (entry) => (keys.size ? keys.has(entry.resourceId || entry.tmName) : !names.size || names.has(entry.tmName));
}

function boundedFallbackCandidates(entries, options) {
  const scoped = entries.filter(tmCandidateScope(options));
  const projection = tmQueryProjection(options);
  const exact = globalThis.LoopCATLinguistics.createSearchIndex(scoped).exactCandidates(projection);
  const chosen = new Map(exact.map((entry) => [entry.id, entry]));
  scoped
    .slice()
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
    .filter((entry) => !chosen.has(entry.id))
    .slice(0, MAX_INDEX_CANDIDATES)
    .forEach((entry) => chosen.set(entry.id, entry));
  return tmCandidateBatch([...chosen.values()], {
    complete: chosen.size === scoped.length,
    exactSourceCoverage: true,
    reason: chosen.size === scoped.length ? "exhaustive" : "candidate-limit"
  });
}

async function getTmMatchCandidates(options = {}) {
  const [entries] = await getTmMatchCandidateBatches([options]);
  return entries;
}

async function getTmMatchCandidateBatches(optionsList = []) {
  const requests = Array.isArray(optionsList) ? optionsList : [];
  const results = requests.map(() => []);
  const groups = new Map();
  requests.forEach((value, index) => {
    const options = value || {};
    const languagePair = languagePairFromFields(options.sourceLang, options.targetLang);
    if (!languagePair || !normalizeText(options.source)) return;
    if (
      Object.hasOwn(options, "resourceLinks") &&
      !(options.resourceLinks || []).some((link) => link?.type === "tm" && link.lookup !== false)
    )
      return;
    const projection = tmQueryProjection(options);
    const sourceTokens = [
      ...(projection.known ? [`@${projection.canonical}`] : []),
      ...globalThis.LoopCATLinguistics.retrievalTokens(options.source)
    ].slice(0, MAX_INDEX_TOKENS);
    if (!groups.has(languagePair)) groups.set(languagePair, []);
    groups.get(languagePair).push({ index, options, sourceTokens, projection });
  });

  await Promise.all(
    Array.from(groups, async ([languagePair, group]) => {
      await ensureTmIndex(languagePair);
      // Count the whole language pair, not just token hits. A heuristic search
      // must not claim exhaustive coverage merely because it stayed below a cap.
      const pairCount = countByIndex ? await countByIndex("tmEntries", "languagePair", languagePair) : null;
      // Small memories can be searched exhaustively within the normal fuzzy
      // budget, preserving certified fuzzy pretranslation as well as exact reuse.
      if (pairCount !== null && pairCount <= MAX_INDEX_CANDIDATES) {
        const entries = await getAllByIndex("tmEntries", "languagePair", languagePair);
        for (const request of group) results[request.index] = boundedFallbackCandidates(entries, request.options);
        return;
      }
      const rowsByToken = new Map();
      async function readTokens(tokens) {
        const missing = [...new Set(tokens)].filter((token) => !rowsByToken.has(token));
        if (!missing.length) return;
        const rows = getAllByIndexMany
          ? await getAllByIndexMany(
              "tmTokenIndex",
              "languagePairToken",
              missing.map((token) => [languagePair, token])
            )
          : await Promise.all(
              missing.map((token) => getAllByIndex("tmTokenIndex", "languagePairToken", [languagePair, token]))
            );
        missing.forEach((token, index) => rowsByToken.set(token, rows[index] || []));
      }
      await readTokens(group.flatMap((request) => request.sourceTokens));
      const plans = [];
      let allPairEntries;
      for (const request of group) {
        const accepts = tmCandidateScope(request.options);
        const hits = new Map(),
          exactIds = new Set(),
          canonicalIds = new Set();
        for (const token of request.sourceTokens) {
          for (const record of rowsByToken.get(token) || []) {
            if (!accepts(record)) continue;
            hits.set(
              record.tmEntryId,
              (hits.get(record.tmEntryId) || 0) + (token.startsWith("=") || token.startsWith("@") ? 100000 : 1)
            );
            if (token.startsWith("=") || token.startsWith("@")) exactIds.add(record.tmEntryId);
            if (token.startsWith("@")) canonicalIds.add(record.tmEntryId);
          }
        }
        if (!hits.size) {
          allPairEntries ||= await getAllByIndex("tmEntries", "languagePair", languagePair);
          results[request.index] = boundedFallbackCandidates(allPairEntries, request.options);
          continue;
        }
        // All exact/lexical variants are retained; only fuzzy suggestions are capped.
        const ids = new Set(exactIds);
        [...hits]
          .sort((a, b) => b[1] - a[1])
          .filter(([id]) => !ids.has(id))
          .slice(0, MAX_INDEX_CANDIDATES)
          .forEach(([id]) => ids.add(id));
        plans.push({ ...request, accepts, ids, canonicalIds, completeExact: request.projection.known });
      }
      const entriesById = new Map();
      async function readEntries(ids) {
        const missing = [...new Set(ids)].filter((id) => !entriesById.has(id));
        if (!missing.length) return;
        const entries = getMany
          ? await getMany("tmEntries", missing)
          : await Promise.all(missing.map((id) => get("tmEntries", id)));
        missing.forEach((id, index) => entriesById.set(id, entries[index] || null));
      }
      await readEntries(plans.flatMap((plan) => [...plan.ids]));
      // Exact candidates can use a descriptor whose projection differs from its
      // raw-source lexical key. Include every translation of each such raw source
      // before applying the ambiguity penalty, even if its descriptor differs.
      for (const plan of plans) {
        plan.alternativeTokens = [
          ...new Set(
            [...plan.canonicalIds]
              .map((id) => entriesById.get(id))
              .filter(Boolean)
              .map((entry) => "=" + globalThis.LoopCATLinguistics.lexicalKey(entry.source))
          )
        ];
      }
      await readTokens(plans.flatMap((plan) => plan.alternativeTokens));
      for (const plan of plans) {
        for (const token of plan.alternativeTokens) {
          for (const row of rowsByToken.get(token) || []) if (plan.accepts(row)) plan.ids.add(row.tmEntryId);
        }
      }
      await readEntries(plans.flatMap((plan) => [...plan.ids]));
      for (const plan of plans) {
        const entries = [...plan.ids].map((id) => entriesById.get(id)).filter(Boolean);
        const missing = entries.length !== plan.ids.size;
        const complete = !missing && pairCount !== null && entries.length === pairCount;
        results[plan.index] = tmCandidateBatch(entries, {
          complete,
          exactSourceCoverage: plan.completeExact && !missing,
          reason: complete ? "exhaustive" : "indexed-candidates"
        });
      }
    })
  );
  return results;
}

async function findTmMatches(options = {}) {
  const { source, sourceLang, targetLang, tmName, tmNames, resourceLinks, context, limit = 6 } = options || {};
  const request = {
    source,
    sourceLang,
    targetLang,
    tmName,
    tmNames,
    context,
    limit,
    ...(resourceLinks === undefined ? {} : { resourceLinks })
  };
  const candidates = await getTmMatchCandidates(request);
  return scoreTmEntries(candidates, request);
}

async function findTmMatchesBatch(optionsList = []) {
  const requests = Array.isArray(optionsList) ? optionsList : [];
  const candidates = await getTmMatchCandidateBatches(requests);
  return candidates.map((entries, index) => scoreTmEntries(entries, requests[index] || {}));
}

// Phrase search asks whether an entire TM source occurs inside the active
// segment. It never infers an alignment inside a longer bilingual unit.
async function findTmFragments(options = {}) {
  const { source = "", sourceLang, targetLang, signal } = options;
  const languagePair = languagePairFromFields(sourceLang, targetLang);
  const links = options.resourceLinks?.filter((link) => link.type === "tm" && link.lookup !== false);
  if (!languagePair || !source || signal?.aborted || (links && !links.length)) return [];
  const core = globalThis.LoopCATLinguistics;
  const projection = tmQueryProjection(options);
  if (!projection.known) return [];
  const words = core.resourceWords(projection.text, sourceLang);
  if (words.length < 2) return [];
  const spans = new Map();
  const isPlain = (value) => !/[<>\[\]{}\u0000]|%(?:\d+\$)?[a-z]/iu.test(value);
  // Use projected offsets, excluding opaque codes and spans across inline boundaries.
  for (let i = 0; i < Math.min(96, words.length); i++) {
    for (let length = 2; length <= 6 && i + length <= words.length && spans.size < 384; length++) {
      if (length === words.length) continue;
      const start = words[i].start, end = words[i + length - 1].end;
      if (end - start > 160 || projection.codes.some((code) => code.offset > start && code.offset < end)) break;
      const value = projection.text.slice(start, end);
      if (!isPlain(value)) break;
      const token = "=" + core.lexicalKey(value);
      if (!spans.has(token)) spans.set(token, []);
      spans.get(token).push({ start, end, length });
    }
  }
  if (!spans.size) return [];
  await ensureTmIndex(languagePair);
  const accepts = tmCandidateScope(options);
  const ids = new Set();
  const tokens = [...spans.keys()];
  for (let i = 0; i < tokens.length && ids.size < 256; i += 64) {
    if (signal?.aborted) return [];
    const keys = tokens.slice(i, i + 64).map((token) => [languagePair, token]);
    const batches = await getAllByIndexMany("tmTokenIndex", "languagePairToken", keys, 32);
    for (const batch of batches) {
      for (const hit of batch) if (ids.size < 256 && accepts(hit)) ids.add(hit.tmEntryId);
    }
  }
  if (!ids.size || signal?.aborted) return [];
  const entries = await getMany("tmEntries", [...ids]);
  const ranked = [];
  for (const entry of entries) {
    if (!entry || !accepts(entry) || languagePairOf(entry) !== languagePair || !entry.target?.trim() ||
        entry.forbidden || entry.isForbidden || entry.status === "forbidden" ||
        !isPlain(entry.source) || !isPlain(entry.target)) continue;
    const positions = spans.get("=" + core.lexicalKey(entry.source));
    if (!positions || core.projectionFor(entry).codes.length) continue;
    const link = links?.find((item) => (item.resourceId || item.name) === (entry.resourceId || entry.tmName));
    ranked.push({
      id: entry.id, source: entry.source, target: entry.target, tmName: entry.tmName,
      resourceId: entry.resourceId, resourcePriority: link?.priority ?? 999,
      positions, score: 100 - Math.max(0, Math.min(30, Number(link?.penalty) || 0)),
      matchKind: "subsegment", safeToApply: true
    });
  }
  ranked.sort((a, b) => b.positions[0].length - a.positions[0].length || b.score - a.score ||
    a.resourcePriority - b.resourcePriority || a.positions[0].start - b.positions[0].start || a.id.localeCompare(b.id));
  const unique = new Map();
  for (const match of ranked) {
    const key = JSON.stringify([match.source, match.target]);
    if (!unique.has(key)) unique.set(key, match);
  }
  return signal?.aborted ? [] : [...unique.values()].slice(0, 8);
}

// A renderer may retain one bounded, text-only index of a completed search
// scope. Full TM records are fetched only for the current page. Any committed
// edit, replacement, or workspace change invalidates the search snapshot.
let concordanceIndex;
let concordanceEpoch = 0;
function forgetConcordance() {
  concordanceIndex = undefined;
  concordanceEpoch++;
}
window.addEventListener?.("pagehide", forgetConcordance);
window.addEventListener?.("loopcat-resources-changed", forgetConcordance);
window.addEventListener?.("loopcat-committed", (event) => {
  if (event.detail?.checkpointNow) forgetConcordance();
});

async function searchTmEntries({ sourceLang, targetLang, resourceLinks = [], resourceId, query, side = "both", cursor, signal, limit = 50 }) {
  const languagePair = languagePairFromFields(sourceLang, targetLang);
  const links = resourceLinks.filter((link) => link.type === "tm" && link.lookup !== false &&
    (!resourceId || link.resourceId === resourceId));
  const resourceIds = new Set(links.map((link) => link.resourceId).filter(Boolean));
  const legacyNames = new Set(links.filter((link) => !link.resourceId).map((link) => link.name || link.cachedName).filter(Boolean));
  const scopes = [...resourceIds, ...(legacyNames.size ? [""] : [])];
  const items = [];
  const size = Math.max(1, Math.min(100, Number(limit) || 50));
  const normalize = (value) => String(value || "").normalize("NFC").toLowerCase();
  const needle = normalize(query).trim();
  if (signal?.aborted) return { items: [] };
  if (!languagePair || !needle || !scopes.length) {
    forgetConcordance();
    return { items };
  }
  const storage = window.CatHan.storage;
  const stamp = await storage.readProjectCacheStamp?.();
  const scopeKey = JSON.stringify([stamp, languagePair, scopes, [...legacyNames]]);
  if (concordanceIndex && concordanceIndex.key !== scopeKey) forgetConcordance();
  const epoch = concordanceEpoch;
  let next, hasMore = false;
  function collect(entry, scope, source, target) {
    if ((side !== "target" && source.includes(needle)) || (side !== "source" && target.includes(needle))) {
      if (items.length >= size) {
        hasMore = true;
        return false;
      }
      items.push(entry);
      next = { scope, after: entry.id };
    }
  }
  const cached = concordanceIndex?.rows;
  if (cached) {
    for (let j = 0; j < cached.length; j++) {
      if (signal?.aborted || epoch !== concordanceEpoch) return { items: [] };
      if (j && j % 8192 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      const row = cached[j];
      if (cursor && (row.scope < cursor.scope || (row.scope === cursor.scope && row.id <= cursor.after))) continue;
      if (collect(row, row.scope, row.source, row.target) === false) break;
    }
    if (signal?.aborted) return { items: [] };
    const records = await getMany("tmEntries", items.map((item) => item.id));
    if (await storage.readProjectCacheStamp() !== stamp || epoch !== concordanceEpoch || signal?.aborted) return { items: [] };
    return { items: records.filter(Boolean), ...(hasMore ? { next } : {}) };
  }
  let projected = cursor || !stamp ? null : [];
  let budget = 24 * 1024 * 1024;
  for (let i = cursor?.scope || 0; i < scopes.length; i++) {
    const after = i === cursor?.scope ? cursor.after : "";
    await storage.visitTmRows({ resourceId: scopes[i], languagePair, after, signal }, (entry) => {
      if ((entry.languagePair || languagePairOf(entry)) !== languagePair || entry.forbidden || entry.isForbidden || entry.status === "forbidden") return;
      if (!scopes[i] && (entry.resourceId || !legacyNames.has(entry.tmName))) return;
      const source = normalize(entry.source), target = normalize(entry.target);
      if (projected) {
        budget -= 160 + 2 * (entry.id.length + source.length + target.length);
        if (budget < 0 || projected.length >= 125000) projected = null;
        else projected.push({ scope: i, id: entry.id, source, target });
      }
      return collect(entry, i, source, target);
    });
    if (signal?.aborted || epoch !== concordanceEpoch) return { items: [] };
    if (hasMore) return { items, next };
  }
  if (projected) {
    if (await storage.readProjectCacheStamp() !== stamp || epoch !== concordanceEpoch || signal?.aborted) return { items: [] };
    concordanceIndex = { key: scopeKey, rows: projected };
  }
  return { items };
}

async function listTmEntries(options = {}) {
  const { sourceLang, targetLang, tmName, tmNames } = options || {};
  const languagePair = languagePairFromFields(sourceLang, targetLang);
  const hasLanguageFilter = Boolean(cleanText(sourceLang) || cleanText(targetLang));
  if (hasLanguageFilter && !languagePair) return [];
  const entries = languagePair ? await getAllByIndex("tmEntries", "languagePair", languagePair) : await getAll("tmEntries");
  const allowedNames = resourceNameSet(tmNames, tmName);
  return entries.filter((entry) => !allowedNames.size || allowedNames.has(entry.tmName));
}

  window.CatHan.tm = {
  normalizeText,
  similarity,
  tokenSignature,
  scoreTmEntries,
  getTmMatchCandidates,
  getTmMatchCandidateBatches,
  findTmFragments,
  searchTmEntries,
  rebuildTmIndex,
  rebuildAllTmIndexes,
  saveTmEntry,
  updateConfirmedSegmentWithMainTm,
  prepareSegmentTmMutation,
  prepareSegmentsTmMutation,
  reviewSegmentWithMainTm,
    confirmSegmentWithMainTm,
    restoreSegmentWithMainTm,
  importTmEntries,
  listTmEntries,
  updateTmEntry,
  prepareTmEntryMutation,
  deleteTmEntry,
  deleteTmEntries,
  findTmMatches,
  findTmMatchesBatch
};
})();
