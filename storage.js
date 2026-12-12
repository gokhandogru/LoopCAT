(() => {
  const DB_NAME = "cathan-local-cat";
  const DB_VERSION = 12;
  const PROJECT_PACKAGE_SCHEMA_VERSION = 11;
  const BACKUP_SCHEMA_VERSION = 12;
  const LOCAL_WORKSPACE_ID = "local-workspace";
  const LOCAL_USER_ID = "local-user";
  const APP_NAME = "LoopCAT";
  const LEGACY_APP_NAME = "CatHan";
  const SECRET_FIELD_PATTERN = /(api[_-]?key|secret|token|authorization|bearer|password|cookie|session)/i;
  const RUNTIME_HANDLE_FIELD_PATTERN = /^(?:file|directory|browser|workspace|native|fileSystem)?[_-]?handle$/i;
  const PROVIDER_TRACE_FIELD_PATTERN =
    /^(?:responseId|requestId|prompt|promptTemplate|providerRequestId|providerResponseId|customEndpoint)$/i;
  const SENSITIVE_TEXT_VALUE_PATTERN =
    /(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|npm_[A-Za-z0-9_]{8,}|(?:session|cookie)[=:][A-Za-z0-9._~+/=-]{8,})/i;
  const TM_INDEX_META_PREFIX = "tm-token-index:";
  const TERM_INDEX_META_PREFIX = "term-token-index:";
  const RESOURCE_LINK_TYPES = new Set(["tm", "termbase"]);
  const PORTABLE_LABEL_VALUE_KEYS = new Set([
    "createdByName",
    "creatorName",
    "creatorOrigin",
    "documentName",
    "fileName",
    "filename",
    "projectName",
    "sourceFileName",
    "sourceLang",
    "targetLang",
    "termBaseName",
    "tmName"
  ]);
  const PORTABLE_LABEL_CONTAINER_KEYS = new Set([
    "documents",
    "project",
    "projects",
    "resourceLinks",
    "resourceReferences",
    "sourceAssets"
  ]);
  const PORTABLE_RECORD_ID_KEYS = new Set([
    "id",
    "projectId",
    "documentId",
    "segmentId", "sourceVersionId", "previousVersionId", "previousSegmentId", "restoredFromVersionId",
    "entryId",
    "workspaceId",
    "ownerId",
    "createdBy"
  ]);

  let dbPromise;
  const CATALOG_KEY = "workspace-catalog:v1";
  let catalogJob = null;
  let catalogTimer = null;
  function invalidateCatalog(tx) {
    tx.objectStore("appMeta").delete(CATALOG_KEY);
    tx.objectStore("appMeta").put({ key: "catalog-epoch", value: makeId("catalog") });
    tx.addEventListener("complete", () => {
      try { window.localStorage?.removeItem(CATALOG_KEY); } catch { /* Optional preview. */ }
    });
  }
  function catalogProject(project) {
    const fields = ["id", "name", "domain", "sourceLang", "targetLang", "sourceFileName", "createdAt", "updatedAt", "tmName", "mainTmName", "termBaseName", "activeTermBaseId", "resourceLinks"];
    return { ...Object.fromEntries(fields.filter(key => project[key] !== undefined).map(key => [key, project[key]])),
      documents: (Array.isArray(project.documents) ? project.documents : []).filter(value => value && typeof value === "object").map(({ id, name, fileName, sourceFileName, format }) => ({ id, name, fileName, sourceFileName, format })) };
  }
  function emptyProgress() { return { total: 0, confirmed: 0, draft: 0, words: 0, percent: 0 }; }
  // The catalog is copied to localStorage for fast cold starts. Resource bytes
  // and occurrence mappings belong only in the authoritative resource record.
  function catalogResource(resource) {
    const { originalFiles, ...summary } = resource;
    if (originalFiles?.length) summary.originalFileCount = originalFiles.length;
    return summary;
  }
  function catalogDelta(catalog, changes, generation, rebuilding = false) {
    const projects = new Map(catalog.projects.map(value => [value.id, value]));
    const resources = new Map(catalog.resources.map(value => [value.id, value]));
    for (const change of changes) {
      if (change.store === "projects") {
        if (!change.after) projects.delete(change.key);
        else projects.set(change.key, { ...catalogProject(change.after), catalogProgress: projects.get(change.key)?.catalogProgress || emptyProgress() });
      }
      if (change.store === "resources") {
        if (!change.after) resources.delete(change.key);
        else resources.set(change.key, { ...catalogResource(change.after), entryCount: resources.get(change.key)?.entryCount || 0 });
      }
    }
    for (const change of changes) {
      for (const [record, sign] of [[change.before, -1], [change.after, 1]]) {
        if (!record) continue;
        if (change.store === "segments") {
          const summary = projects.get(record.projectId)?.catalogProgress;
          if (summary) {
            summary.total += sign;
            summary.confirmed += sign * Number(record.status === "confirmed");
            summary.draft += sign * Number(record.status === "draft");
            summary.words += sign * (globalThis.LoopCATLinguistics?.metricsForSegment(record,projects.get(record.projectId)?.sourceLang || "en").words ?? String(record.source || "").trim().split(/\s+/).filter(Boolean).length);
            summary.percent = summary.total ? Math.round(100 * summary.confirmed / summary.total) : 0;
          }
        }
        if (change.store === "tmEntries" || change.store === "terms") {
          const resource = resources.get(record.resourceId);
          if (resource) {
            resource.entryCount += sign;
            const updatedAt = record.updatedAt || record.createdAt || "";
            resource.updatedAt = rebuilding ? [resource.updatedAt || "", updatedAt].sort().at(-1) : new Date().toISOString();
          }
        }
      }
    }
    return { version: 1, database: DB_NAME, workspaceId: LOCAL_WORKSPACE_ID, generation, projects: [...projects.values()], resources: [...resources.values()] };
  }
  function saveCatalogPreview(catalog) {
    try {
      const text = JSON.stringify({ ...catalog, database: DB_NAME, workspaceId: LOCAL_WORKSPACE_ID });
      if (text.length < 512000) window.localStorage?.setItem(CATALOG_KEY, text);
      else window.localStorage?.removeItem(CATALOG_KEY);
    } catch { /* The verified IndexedDB catalog remains available. */ }
  }
  function readCatalogPreview() {
    try {
      const value = JSON.parse(window.localStorage?.getItem(CATALOG_KEY) || "null");
      return value?.version === 1 && value.database === DB_NAME && value.workspaceId === LOCAL_WORKSPACE_ID && Number.isSafeInteger(value.generation) && Array.isArray(value.projects) && value.projects.every(project => typeof project?.id === "string" && typeof project?.name === "string" && project.catalogProgress) && Array.isArray(value.resources) ? value : null;
    } catch { return null; }
  }
  function rebuildCatalog() {
    if (catalogJob) return catalogJob;
    catalogJob = (async () => {
      const db = await openDatabase();
      const generation = Number((await get("appMeta", "committed-generation"))?.value || 0);
      const epoch = (await get("appMeta", "catalog-epoch"))?.value;
      let catalog = { version: 1, database: DB_NAME, workspaceId: LOCAL_WORKSPACE_ID, generation, projects: (await getAll("projects")).map(project => ({ ...catalogProject(project), catalogProgress: emptyProgress() })), resources: (await getAll("resources")).map(resource => ({ ...catalogResource(resource), entryCount: 0 })) };
      // Short transactions let editing proceed during a summary rebuild.
      for (const name of ["segments", "tmEntries", "terms"]) {
        let last;
        while (true) {
          const tx = db.transaction(name, "readonly");
          const rows = await requestToPromise(tx.objectStore(name).getAll(last === undefined ? undefined : IDBKeyRange.lowerBound(last, true), 512));
          if (!rows.length) break;
          catalog = catalogDelta(catalog, rows.map(after => ({ store: name, key: after.id, after })), generation, true);
          last = rows.at(-1).id;
          await new Promise(resolve => { setTimeout(resolve, 0); });
        }
      }
      const tx = strictTransaction(db, ["appMeta"]);
      const done = txDone(tx);
      const current = Number((await requestToPromise(tx.objectStore("appMeta").get("committed-generation")))?.value || 0);
      const currentEpoch = (await requestToPromise(tx.objectStore("appMeta").get("catalog-epoch")))?.value;
      if (current !== generation || currentEpoch !== epoch) { await done; return null; }
      tx.objectStore("appMeta").put({ key: CATALOG_KEY, value: catalog });
      await done;
      saveCatalogPreview(catalog);
      if (typeof CustomEvent === "function") window.dispatchEvent?.(new CustomEvent("loopcat-catalog-ready"));
      return catalog;
    })().finally(() => { catalogJob = null; });
    return catalogJob;
  }
  function scheduleCatalogRebuild() {
    if (catalogTimer || catalogJob) return;
    catalogTimer = setTimeout(() => {
      catalogTimer = null;
      rebuildCatalog().then(value => { if (!value) scheduleCatalogRebuild(); }).catch(error => console.warn("Catalog refresh failed", error));
    }, 1000);
  }
  async function readCatalog() {
    const db = await openDatabase();
    const meta = db.transaction("appMeta", "readonly").objectStore("appMeta");
    const [stored, committed] = await Promise.all([requestToPromise(meta.get(CATALOG_KEY)), requestToPromise(meta.get("committed-generation"))]);
    if (stored?.value?.version === 1 && stored.value.generation === Number(committed?.value || 0)) { saveCatalogPreview(stored.value); return stored.value; }
    const [projects, resources] = await Promise.all([getAll("projects"), getAll("resources")]);
    scheduleCatalogRebuild();
    return { version: 1, pending: true, projects: projects.map(project => ({ ...catalogProject(project), catalogPending: true })), resources: resources.map(resource => ({ ...catalogResource(resource), catalogPending: true })) };
  }
  // Display only. Export, import commits and all other mutations still use the
  // full resource record. Read the generation and catalog in the same snapshot.
  async function readResourceSummaries(resourceId = "") {
    const db = await openDatabase();
    const tx = db.transaction(["appMeta", "resources"], "readonly");
    const meta = tx.objectStore("appMeta");
    const [stored, committed] = await Promise.all([
      requestToPromise(meta.get(CATALOG_KEY)),
      requestToPromise(meta.get("committed-generation"))
    ]);
    const catalog = stored?.value;
    if (catalog?.version === 1 && catalog.generation === Number(committed?.value || 0) && Array.isArray(catalog.resources)) {
      const selected = resourceId ? catalog.resources.filter(resource => resource.id === resourceId) : catalog.resources;
      return selected.map(catalogResource);
    }
    // A rebuild can be pending immediately after a restore. Read only the
    // requested resource instead of loading every original to open one editor.
    const store = tx.objectStore("resources");
    const records = resourceId
      ? [await requestToPromise(store.get(resourceId))].filter(Boolean)
      : await requestToPromise(store.getAll());
    return records.map(catalogResource);
  }
  async function resourceEntries(type, resource, { after = null, limit = 100 } = {}) {
    const db = await openDatabase();
    const store = type === "tm" ? "tmEntries" : "terms";
    const tx = db.transaction(store, "readonly");
    const index = tx.objectStore(store).index(type === "tm" ? "tmName" : "termBaseName");
    const rows = [];
    return await new Promise((resolve, reject) => {
      const request = index.openCursor(IDBKeyRange.only(resource.name));
      let sought = false;
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve({ rows, next: null }); return; }
        if (after !== null && !sought && indexedDB.cmp(cursor.primaryKey, after) < 0) {
          sought = true; cursor.continuePrimaryKey(resource.name, after); return;
        }
        const record = cursor.value;
        if ((after === null || indexedDB.cmp(cursor.primaryKey, after) > 0) &&
          (record.resourceId === resource.id || ((!resource.id || !record.resourceId) && record.sourceLang === resource.sourceLang && record.targetLang === resource.targetLang))) {
          if (rows.length === limit) { resolve({ rows, next: rows.at(-1).id }); return; }
          rows.push(record);
        }
        cursor.continue();
      };
    });
  }
  const AUTHORITATIVE_STORES = [
    "projects",
    "segments",
    "resources",
    "tmEntries",
    "tmContributions",
    "terms",
    "termConcepts",
    "termDesignations",
    "activityEvents",
    "trashEntries", "documentVersions", "versionSegments", "fileLifecycleReceipts", "assignmentRecords"
  ];
  const writerId = makeId("writer");
  let resourceChannel = null;
  try {
    if (typeof window.BroadcastChannel === "function") {
      resourceChannel = new window.BroadcastChannel("loopcat-resource-commits-v1");
      resourceChannel.onmessage = ({ data }) => {
        if (data?.sender === writerId || !Number.isSafeInteger(data?.generation) || !Array.isArray(data?.resourceIds)) return;
        window.dispatchEvent?.(new CustomEvent("loopcat-resources-changed", { detail: { ...data, external: true } }));
      };
    }
  } catch { /* Focus-time generation checks remain available without BroadcastChannel. */ }
  async function getCommittedGeneration() {
    return Number((await get("appMeta", "committed-generation"))?.value || 0);
  }
  async function projectResourceGeneration(project, meta) {
    const ids = [...new Set((project?.resourceLinks || []).map((link) => link.resourceId).filter(Boolean))];
    const generations = await Promise.all(ids.map((id) => requestToPromise(meta.get(`resource-generation:${id}`))));
    return Math.max(0, ...generations.map((record) => Number(record?.value) || 0));
  }
  async function getProjectResourceGeneration(projectId) {
    const db = await openDatabase();
    const tx = db.transaction(["projects", "appMeta"], "readonly");
    return projectResourceGeneration(await requestToPromise(tx.objectStore("projects").get(projectId)), tx.objectStore("appMeta"));
  }
  async function listResourceDirtyProjects() {
    const db = await openDatabase();
    const tx = db.transaction(["projects", "appMeta"], "readonly");
    const projects = await requestToPromise(tx.objectStore("projects").getAll());
    const meta = tx.objectStore("appMeta");
    const records = await Promise.all(projects.map(async (project) => {
      const [generation, acknowledged] = await Promise.all([
        projectResourceGeneration(project, meta), requestToPromise(meta.get(`resource-package-generation:${project.id}`))
      ]);
      return generation > (Number(acknowledged?.value) || 0) ? { projectId: project.id, generation } : null;
    }));
    return records.filter(Boolean);
  }
  async function acknowledgeProjectResourceGeneration(projectId, expectedGeneration) {
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) throw new TypeError("A package generation is required.");
    const db = await openDatabase();
    const tx = strictTransaction(db, ["projects", "appMeta"]);
    const done = txDone(tx);
    const project = await requestToPromise(tx.objectStore("projects").get(projectId));
    const meta = tx.objectStore("appMeta");
    const generation = await projectResourceGeneration(project, meta);
    if (!project || generation !== expectedGeneration) { await done; return false; }
    meta.put({ key: `resource-package-generation:${projectId}`, value: generation, updatedAt: new Date().toISOString() });
    await done;
    return true;
  }

  async function packageSnapshotInTransaction(tx, projectId) {
    const meta = tx.objectStore("appMeta");
    const project = await requestToPromise(tx.objectStore("projects").get(projectId));
    const [content, legacy, observed, epoch, resources] = await Promise.all([
      requestToPromise(meta.get(`project-content-generation:${projectId}`)),
      requestToPromise(meta.get(`project-generation:${projectId}`)),
      requestToPromise(meta.get(`project-content-observed-generation:${projectId}`)),
      requestToPromise(meta.get("package-restore-epoch")),
      projectResourceGeneration(project, meta)
    ]);
    return { version: 1, projectId, exists: Boolean(project),
      projectGeneration: Number(observed?.value === legacy?.value ? (content?.value ?? legacy?.value) : legacy?.value) || 0,
      resourceGeneration: resources, restoreEpoch: epoch?.value || "initial" };
  }

  async function getProjectPackageSnapshot(projectId) {
    const db = await openDatabase();
    return packageSnapshotInTransaction(db.transaction(["projects", "appMeta"], "readonly"), projectId);
  }

  function packageAcknowledgementKey(projectId, reference) {
    return `project-package-ack:${JSON.stringify([projectId, reference.workspaceId])}`;
  }

  function verifiedPackageReference(reference) {
    return Boolean(reference?.verified === true && typeof reference.workspaceId === "string" && reference.workspaceId &&
      typeof reference.packagePath === "string" && reference.packagePath && typeof reference.digest === "string" && reference.digest);
  }

  function packageReferenceIdentity(reference) {
    return { workspaceId: reference.workspaceId, packagePath: reference.packagePath, digest: reference.digest };
  }

  function packageReferenceEvidence(reference) {
    if (!verifiedPackageReference(reference)) return null;
    const ancestors = reference.lineageVerified === true && Array.isArray(reference.ancestors) && reference.ancestors.length <= 64
      ? reference.ancestors.filter(ancestor => verifiedPackageReference({ ...ancestor, verified: true }) && ancestor.workspaceId === reference.workspaceId).map(packageReferenceIdentity)
      : [];
    return { ...packageReferenceIdentity(reference), verified: true, ancestors,
      lineageVerified: reference.lineageVerified === true, historyDiverged: reference.historyDiverged === true };
  }

  async function acknowledgeProjectPackage(snapshot, reference) {
    if (!snapshot?.exists || !verifiedPackageReference(reference)) return false;
    const db = await openDatabase();
    const tx = strictTransaction(db, ["projects", "appMeta"]);
    const done = txDone(tx);
    const current = await packageSnapshotInTransaction(tx, snapshot.projectId);
    if (stableJson(current) !== stableJson(snapshot)) { await done; return false; }
    tx.objectStore("appMeta").put({ key: packageAcknowledgementKey(snapshot.projectId, reference),
      snapshot: current, reference: packageReferenceIdentity(reference) });
    await done;
    return true;
  }

  async function packageFreshnessInTransaction(tx, projectId, reference) {
    const snapshot = await packageSnapshotInTransaction(tx, projectId);
    const referenceKnown = verifiedPackageReference(reference);
    const ack = referenceKnown ? await requestToPromise(tx.objectStore("appMeta").get(packageAcknowledgementKey(projectId, reference))) : null;
    const evidence = packageReferenceEvidence(reference);
    const samePackage = Boolean(ack && stableJson(ack.reference) === stableJson(packageReferenceIdentity(reference)));
    const descendant = Boolean(ack && evidence?.lineageVerified && evidence.ancestors.some(ancestor => stableJson(ancestor) === stableJson(ack.reference)));
    const localDirty = Boolean(snapshot.exists && (!ack || stableJson(ack.snapshot) !== stableJson(snapshot)));
    const remoteChanged = Boolean(reference && (!samePackage || reference.historyDiverged));
    const clean = snapshot.exists && ack && !localDirty && (samePackage || descendant);
    // Missing projects with prior local mutations are deletions, not permission to resurrect an old package.
    const allowed = !reference?.historyDiverged && Boolean(clean || (!snapshot.exists && snapshot.projectGeneration === 0));
    const canSave = Boolean(snapshot.exists && !reference?.historyDiverged && (!reference || samePackage));
    const reason = reference?.historyDiverged
      ? "Folder histories diverged. Recover the desired package as a copy before saving or syncing."
      : remoteChanged
        ? "The folder package changed or has no verified common baseline. Sync a verified newer package, or review it through explicit import/recovery before saving. Local and folder copies were preserved."
        : "Local work changed since its folder baseline. Save the project before syncing from the folder.";
    return { allowed, canSave, localDirty, remoteChanged, snapshot, reference: evidence,
      reason: allowed && canSave ? "" : reason };
  }

  async function checkProjectPackageFreshness(projectId, reference) {
    const db = await openDatabase();
    return packageFreshnessInTransaction(db.transaction(["projects", "appMeta"], "readonly"), projectId, reference);
  }

  async function listProjectPackageDirtyProjects(references = []) {
    const db = await openDatabase();
    const tx = db.transaction(["projects", "appMeta"], "readonly");
    const projects = await requestToPromise(tx.objectStore("projects").getAll());
    const refs = new Map(references.map(reference => [reference.id, reference]));
    const states = await Promise.all(projects.map(project => packageFreshnessInTransaction(tx, project.id, refs.get(project.id))));
    // A changed remote package is never an instruction to overwrite it with
    // this device's older content. Save preflight independently rechecks this.
    return states.filter(state => state.localDirty && state.canSave).map(state => state.snapshot.projectId);
  }
  async function deleteResourceDraftIfUnchanged(draft) {
    const db = await openDatabase();
    const tx = strictTransaction(db, ["resourceDrafts"]);
    const done = txDone(tx);
    const store = tx.objectStore("resourceDrafts");
    const current = await requestToPromise(store.get(draft.id));
    const fields = ["sessionId", "resourceId", "entryId", "before", "values", ...(draft.updatedAt ? ["updatedAt"] : [])];
    const unchanged = Boolean(current && fields.every((field) => stableJson(current[field]) === stableJson(draft[field])));
    if (unchanged) store.delete(draft.id);
    await done;
    return unchanged;
  }
  const ownedProjects = new Map();
  const ownershipRequests = new Map();
  const knownVersions = new Map();
  const LEASE_MS = 60000;
  let workspaceBarrier = null;
  let checkpointJob = null;
  /** @type {Promise<any>} */
  let mutationTail = Promise.resolve(undefined);
  function serializeMutation(action) {
    const operation = mutationTail.then(action);
    mutationTail = operation.catch(() => {});
    return operation;
  }

  function throwIfAborted(signal) {
    if (!signal?.aborted) return;
    const error = new Error("Operation canceled.");
    error.name = "AbortError";
    throw error;
  }

  function storagePolicyError(message, name = "StorageValidationError") {
    const error = new Error(message);
    error.name = name;
    return error;
  }

  function cancelTransaction(tx, signal) {
    const abort = () => { try { tx.abort(); } catch { /* A completed commit wins cancellation. */ } };
    const cleanup = () => signal?.removeEventListener("abort", abort);
    signal?.addEventListener("abort", abort, { once: true });
    tx.addEventListener("complete", cleanup, { once: true });
    tx.addEventListener("abort", cleanup, { once: true });
    if (signal?.aborted) abort();
  }

  function withWorkspaceBarrier(action) {
    return serializeMutation(() => globalThis.navigator?.locks
      ? navigator.locks.request("loopcat-workspace-mutation", () => runWorkspaceBarrier(action))
      : runWorkspaceBarrier(action));
  }

  async function runWorkspaceBarrier(action) {
    while (workspaceBarrier) await workspaceBarrier;
    let release;
    workspaceBarrier = new Promise((resolve) => { release = resolve; });
    let db;
    let heartbeat;
    let token;
    try {
      db = await openDatabase();
      const heldLocks = globalThis.navigator?.locks?.query ? new Set((await navigator.locks.query()).held.map((lock) => lock.name)) : null;
      const tx = strictTransaction(db, ["ownershipLeases"]);
      const done = txDone(tx);
      const store = tx.objectStore("ownershipLeases");
      const leases = await requestToPromise(store.getAll());
      if (leases.some((lease) => lease.owner !== writerId && (heldLocks && lease.mechanism === "web-lock"
        ? heldLocks.has("loopcat-project:" + lease.id.slice("project:".length)) : lease.expiresAt > Date.now()))) {
        await done;
        throw new Error("Close other editing windows before replacing the workspace. No records were changed.");
      }
      token = (Number(leases.find((lease) => lease.id === "workspace")?.token) || 0) + 1;
      store.put({ id: "workspace", owner: writerId, token, expiresAt: Date.now() + LEASE_MS });
      await done;
      heartbeat = setInterval(async () => {
        try {
          const renew = strictTransaction(db, ["ownershipLeases"]);
          const finished = txDone(renew);
          const leases = renew.objectStore("ownershipLeases");
          const current = await requestToPromise(leases.get("workspace"));
          if (current?.owner === writerId && current.token === token) leases.put({ ...current, expiresAt: Date.now() + LEASE_MS });
          await finished;
        } catch { /* The final transaction checks the fence again. */ }
      }, LEASE_MS / 3);
      /** @type {any} */ (heartbeat).unref?.();
      return await action({ token });
    } finally {
      clearInterval(heartbeat);
      try {
        if (token) {
          const tx = strictTransaction(db, ["ownershipLeases"]);
          const done = txDone(tx);
          const store = tx.objectStore("ownershipLeases");
          const current = await requestToPromise(store.get("workspace"));
          if (current?.owner === writerId && current.token === token) store.put({ ...current, expiresAt: 0 });
          await done;
        }
      } finally { workspaceBarrier = null; release(); }
    }
  }

  async function digestBlob(blob) {
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  const checkpointText = (asset) => asset.json !== undefined ? Promise.resolve(asset.json) : asset.blob.text();
  async function checkpointDigest(asset) {
    if (asset.json === undefined) return digestBlob(asset.blob);
    const bytes = new TextEncoder().encode(asset.json);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function createCheckpoint(reason = "automatic") {
    const action = () => window.document && window.CatHan?.archive?.createCheckpoint
      ? window.CatHan.archive.createCheckpoint(reason) : globalThis.navigator?.locks
        ? navigator.locks.request("loopcat-checkpoint-writer", () => captureCheckpoint(reason)) : captureCheckpoint(reason);
    const operation = (checkpointJob || Promise.resolve()).catch(() => {}).then(action);
    checkpointJob = operation;
    operation.finally(() => { if (checkpointJob === operation) checkpointJob = null; }).catch(() => {});
    return operation;
  }

  async function captureCheckpoint(reason) {
    const db = await openDatabase();
    const id = makeId("checkpoint");
    const checkpoint = { id, format: 2, reason, rollback: reason === "pre-restore", verified: false,
      createdAt: new Date().toISOString(), counts: {}, projects: [], recordCount: 0 };
    const tx = strictTransaction(db, [...AUTHORITATIVE_STORES, "appMeta", "checkpoints", "restoreStaging", "binaryAssets"]);
    const done = txDone(tx);
    // A failed preparatory read can reject before capture callbacks are queued.
    done.catch(() => {});
    const generationRead = requestToPromise(tx.objectStore("appMeta").get("committed-generation"));
    const [, assetCount] = await Promise.all([generationRead, requestToPromise(tx.objectStore("binaryAssets").count())]);
    const hasAssets = assetCount > 0;
    const captures = AUTHORITATIVE_STORES.map((storeName) => new Promise((resolve, reject) => {
      checkpoint.counts[storeName] = 0;
      // Queue bounded reads together: a cursor followed by an awaited asset read
      // makes every record require two serial browser/database round trips.
      // Enqueue the next batch from the final request callback to keep this one
      // atomic snapshot transaction active. Source document records stay single.
      function captureBatch(after) {
        const request = tx.objectStore(storeName).getAll(after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), storeName === "projects" ? 1 : 128);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const records = request.result;
          if (!records.length) { resolve(undefined); return; }
          let remaining = records.length;
          for (const record of records) {
            const asset = "record:" + JSON.stringify([storeName, record.id, record.storageGeneration || 0, record.storageVersion || 0, record.storageWriter || "legacy"]);
            const capture = (existing) => {
              const rawJson = existing ? null : JSON.stringify(record);
              const rawBlob = rawJson && rawJson.length > 256 * 1024 ? new Blob([rawJson], { type: "application/json" }) : null;
              if (rawJson !== null) tx.objectStore("binaryAssets").put({ id: asset, ...(rawBlob ? { rawBlob } : { rawJson }) });
              tx.objectStore("restoreStaging").put({ id: id + ":" + String(checkpoint.recordCount++).padStart(12, "0"), checkpointId: id, store: storeName, key: record.id, asset, bytes: rawBlob?.size || (rawJson?.length || existing?.json?.length || existing?.rawJson?.length || 0) * 4 || existing?.blob?.size || existing?.rawBlob?.size || 0 });
              checkpoint.counts[storeName]++;
              if (storeName === "projects") checkpoint.projects.push({ id: record.id, name: record.name, documents: Array.isArray(record.documents) ? record.documents.map((document) => ({ id: document.id })) : record.documents });
              if (--remaining === 0) captureBatch(records.at(-1).id);
            };
            if (!hasAssets) capture(null);
            else {
              const found = tx.objectStore("binaryAssets").get(asset);
              found.onerror = () => reject(found.error);
              found.onsuccess = () => capture(found.result);
            }
          }
        };
      }
      captureBatch();
    }));
    try {
      await Promise.race([Promise.all(captures), done]);
      checkpoint.generation = Number((await generationRead)?.value) || 0;
      tx.objectStore("checkpoints").put(checkpoint);
      await done;
    } catch (error) {
      try { tx.abort(); } catch { /* The transaction may already be aborted. */ }
      await done.catch(() => {});
      throw error;
    }
    const hashes = [];
    const verifiedParts = new Set();
    const exportErrors = [];
    const assetMigrations = [];
    const projectMap = new Map(checkpoint.projects.map((project) => [project.id, project]));
    for await (const batch of checkpointAssetBatches(id)) {
      const converted = [];
      for (const { row, asset: captured } of batch) {
      let asset = captured;
      if (!asset.digest) {
        const raw = asset.rawJson !== undefined ? JSON.parse(asset.rawJson) : asset.rawBlob ? JSON.parse(await asset.rawBlob.text()) : asset.raw;
        let legacyDocxDocumentId;
        if (row.store === "projects" && raw.docxStructure && raw.docxStructures) {
          const original = JSON.stringify(raw.docxStructure);
          legacyDocxDocumentId = Object.keys(raw.docxStructures).find((key) => JSON.stringify(raw.docxStructures[key]) === original);
        }
        const separated = window.CatHan?.archiveAssets
          ? await window.CatHan.archiveAssets.separateAssets(raw, async (hash, bytes) => {
              const partId = "part:" + hash;
              if (!await get("binaryAssets", partId)) await put("binaryAssets", { id: partId, blob: new Blob([bytes]) });
            }) : { value: raw, assets: [] };
        const json = JSON.stringify(separated);
        asset = { id: row.asset, ...(json.length <= 256 * 1024 ? { json } : { blob: new Blob([json], { type: "application/json" }) }), partIds: separated.assets.flatMap((source) => source.parts.map((part) => "part:" + part.sha256)) };
        asset.digest = await checkpointDigest(asset);
        if (legacyDocxDocumentId) asset.legacyDocxDocumentId = legacyDocxDocumentId;
        converted.push(asset);
      }
      hashes.push(JSON.stringify([row.store, row.key, asset.digest]));
      }
      if (converted.length) await bulkPut("binaryAssets", converted);
      const savedRecords = await getMany("binaryAssets", batch.map(({ row }) => row.asset));
      for (let index = 0; index < savedRecords.length; index++) {
      const readback = savedRecords[index];
      const expected = converted.find((asset) => asset.id === batch[index].row.asset) || batch[index].asset;
      if (!readback || await checkpointDigest(readback) !== expected.digest) throw new Error("Checkpoint record verification failed. Existing work was preserved.");
      const separatedRecord = JSON.parse(await checkpointText(readback));
      const record = separatedRecord.value;
      if (batch[index].row.store === "projects" && readback.legacyDocxDocumentId)
        assetMigrations.push({ projectId: record.id, expectedVersion: record.storageVersion || 0, documentId: readback.legacyDocxDocumentId });
      try {
        if (batch[index].row.store === "projects") {
          projectDocumentIdMap([record], "backup"); assertProjectResourceLinks([record], "backup");
        } else if (batch[index].row.store === "segments") {
          const project = projectMap.get(record.projectId);
          assertSegmentsBelongToRestoredProjects([record], project ? [project] : []);
          assertSegmentsBelongToProjectDocuments([record], project ? [project] : [], "backup");
        } else if (batch[index].row.store === "activityEvents") {
          assertActivityEventsBelongToRestoredProjects([record], checkpoint.projects);
        }
      } catch (error) { if (exportErrors.length < 100) exportErrors.push(error.message); }
      for (const sourceAsset of separatedRecord.assets || []) for (const part of sourceAsset.parts) {
        if (verifiedParts.has(part.sha256)) continue;
        const saved = await get("binaryAssets", "part:" + part.sha256);
        if (!saved || saved.blob.size !== part.bytes || await digestBlob(saved.blob) !== part.sha256) throw new Error("Checkpoint source asset verification failed.");
        verifiedParts.add(part.sha256);
      }
      }
    }
    const manifest = new Blob(hashes, { type: "application/json" });
    const verified = { ...checkpoint, digest: await digestBlob(manifest), verified: true, exportErrors, assetMigrations };
    await put("checkpoints", verified);
    await pruneCheckpoints();
    await compactRecoveryStorage();
    return verified;
  }

  function verifiedDocxMigration(checkpoint, projectId) {
    return checkpoint?.verified && !checkpoint.exportErrors?.length &&
      checkpoint.assetMigrations?.find((item) => item.projectId === projectId);
  }

  function migrateCheckpointAssets(checkpointId, projectId) {
    return serializeMutation(async () => {
      if (!ownedProjects.has(projectId)) {
        if (!verifiedDocxMigration(await get("checkpoints", checkpointId), projectId)) return null;
        if (await acquireProject(projectId) === null) return null;
      }
      const db = await openDatabase();
      const tx = strictTransaction(db, ["checkpoints", "projects", "ownershipLeases"]);
      const done = txDone(tx);
      try {
        await assertMutationOwnership(tx, [projectId]);
        const checkpoint = await requestToPromise(tx.objectStore("checkpoints").get(checkpointId));
        const candidate = verifiedDocxMigration(checkpoint, projectId);
        const store = tx.objectStore("projects");
        const project = candidate && await requestToPromise(store.get(projectId));
        if (!project?.docxStructure || project.storageVersion !== candidate.expectedVersion || !project.docxStructures?.[candidate.documentId]) {
          await done;
          return null;
        }
        // The verified checkpoint established that both fields represent the same source.
        // This physical compaction must not invalidate pending edits to the logical project.
        const compacted = { ...project, legacyDocxDocumentId: candidate.documentId };
        delete compacted.docxStructure;
        store.put(compacted);
        await done;
        return compacted;
      } catch (error) {
        try { tx.abort(); } catch { /* Already aborted or completed. */ }
        await done.catch(() => {});
        throw error;
      }
    });
  }

  function preserveCompactedDocx(project, previous) {
    const documentId = previous?.legacyDocxDocumentId;
    if (!documentId || !previous?.docxStructures?.[documentId] || project.legacyDocxDocumentId ||
      !project.docxStructure || !project.docxStructures?.[documentId]) return project;
    // A save prepared before compaction still carries both copies. Keep an independently
    // edited original or mapping verbatim unless both match the verified source.
    const verified = JSON.stringify(previous.docxStructures[documentId]);
    if (JSON.stringify(project.docxStructure) !== verified || JSON.stringify(project.docxStructures[documentId]) !== verified) return project;
    const compacted = { ...project, legacyDocxDocumentId: documentId };
    delete compacted.docxStructure;
    return compacted;
  }

  async function* checkpointRows(id) {
    const db = await openDatabase();
    let after = id + ":";
    while (true) {
      const tx = db.transaction("restoreStaging", "readonly");
      const rows = await requestToPromise(tx.objectStore("restoreStaging").getAll(IDBKeyRange.bound(after, id + ":\uffff", true), 100));
      if (!rows.length) return;
      for (const row of rows) { if (row.checkpointId !== id) throw new Error("Invalid checkpoint reference."); yield row; }
      after = rows.at(-1).id;
    }
  }

  async function* checkpointAssetBatches(id) {
    let rows = [];
    let bytes = 0;
    async function loadRows() {
      const assets = await getMany("binaryAssets", rows.map((row) => row.asset));
      return rows.map((row, index) => ({ row, asset: assets[index] }));
    }
    for await (const row of checkpointRows(id)) {
      // Project records may contain large original documents; process each alone.
      const size = row.bytes || 4 * 1024 * 1024;
      if (rows.length && (row.store === "projects" || bytes + size > 4 * 1024 * 1024)) { yield await loadRows(); rows = []; bytes = 0; }
      rows.push(row);
      bytes += size;
      if (row.store === "projects" || rows.length >= 256) { yield await loadRows(); rows = []; bytes = 0; }
    }
    if (rows.length) yield await loadRows();
  }

  async function* checkpointRecords(id, { portable = false } = {}) {
    const checkpoint = await get("checkpoints", id);
    if (!checkpoint?.verified) throw new Error("Checkpoint is missing or unverified.");
    if (checkpoint.format !== 2) {
      if (await digestBlob(checkpoint.blob) !== checkpoint.digest) throw new Error("Checkpoint integrity check failed.");
      const records = JSON.parse(await checkpoint.blob.text());
      const context = portable ? createPortableSanitizerContext() : null;
      for (const store of AUTHORITATIVE_STORES) for (const value of records[store] || []) yield { store, value: portable ? sanitizePortableValue(value, "", [], context) : value };
      return;
    }
    const hashes = [];
    const context = createPortableSanitizerContext();
    let count = 0;
    for await (const batch of checkpointAssetBatches(id)) for (const { row, asset } of batch) {
      if (!asset || await checkpointDigest(asset) !== asset.digest) throw new Error("Checkpoint record integrity check failed.");
      hashes.push(JSON.stringify([row.store, row.key, asset.digest]));
      const separated = JSON.parse(await checkpointText(asset));
      const value = window.CatHan?.archiveAssets ? await window.CatHan.archiveAssets.combineAssets(separated, async (hash) => {
        const part = await get("binaryAssets", "part:" + hash);
        if (!part) throw new Error("Checkpoint source asset is missing.");
        return new Uint8Array(await part.blob.arrayBuffer());
      }) : separated.value;
      count++;
      yield { store: row.store, value: portable ? sanitizePortableValue(value, "", [], context) : value };
    }
    if (count !== checkpoint.recordCount || await digestBlob(new Blob(hashes)) !== checkpoint.digest) throw new Error("Checkpoint manifest integrity check failed.");
  }

  async function checkpointArchiveSource(id) {
    const checkpoint = await get("checkpoints", id);
    if (!checkpoint?.verified) throw new Error("Choose a verified checkpoint.");
    return { checkpointId: id, projects: checkpoint.projects, counts: checkpoint.counts, archiveSource: { async *records() {
      yield { store: "metadata", value: { app: APP_NAME, schemaVersion: BACKUP_SCHEMA_VERSION, exportedAt: checkpoint.createdAt } };
      yield* checkpointRecords(id, { portable: true });
    } } };
  }

  async function createArchiveExport() {
    const generation = Number((await get("appMeta", "committed-generation"))?.value) || 0;
    const latest = (await getAll("checkpoints")).filter((item) => item.verified && item.generation === generation).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const checkpoint = latest || await createCheckpoint("export");
    if (checkpoint.exportErrors?.length) {
      const error = /** @type {Error & { validation: any }} */ (new Error("Cannot export backup: " + checkpoint.exportErrors.join(" ")));
      error.validation = { ok: false, errors: checkpoint.exportErrors, warnings: [], preserved: [], simplified: [], skipped: [], risky: [] };
      throw error;
    }
    return { checkpointId: checkpoint.id, app: APP_NAME, schemaVersion: BACKUP_SCHEMA_VERSION, projects: checkpoint.projects, counts: checkpoint.counts, generation: checkpoint.generation };
  }

  async function pruneCheckpoints() {
    const allCheckpoints = await getAll("checkpoints");
    const checkpoints = allCheckpoints.filter((item) => item.verified).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const keep = new Set(checkpoints.slice(0, 10).map((item) => item.id));
    const days = new Set();
    const oldestDaily = Date.now() - 7 * 86400000;
    for (const item of checkpoints) {
      const day = item.createdAt.slice(0, 10);
      if (item.rollback) keep.add(item.id);
      if (days.size < 7 && Date.parse(item.createdAt) >= oldestDaily && !days.has(day)) { keep.add(item.id); days.add(day); }
    }
    // Under the checkpoint Web Lock, an unverified predecessor is an interrupted
    // job. Remove its references only after this replacement has verified.
    for (const item of allCheckpoints) if (!keep.has(item.id) && (item.verified || globalThis.navigator?.locks)) {
      const db = await openDatabase();
      const tx = strictTransaction(db, ["checkpoints", "restoreStaging"]);
      const done = txDone(tx);
      tx.objectStore("checkpoints").delete(item.id);
      tx.objectStore("restoreStaging").delete(IDBKeyRange.bound(item.id + ":", item.id + ":\uffff"));
      await done;
    }
  }

  async function compactRecoveryStorage() {
    const checkpoints = (await getAll("checkpoints")).filter((item) => item.verified).sort((a, b) => b.generation - a.generation);
    if (checkpoints.length < 2) return;
    const floor = Math.min(checkpoints[0].generation, checkpoints[1].generation);
    const db = await openDatabase();
    const tx = strictTransaction(db, ["journal", "restoreStaging", "binaryAssets"]);
    const done = txDone(tx);
    await new Promise((resolve, reject) => {
      const request = tx.objectStore("journal").index("generation").openCursor(IDBKeyRange.upperBound(floor));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(undefined); return; }
        const id = cursor.value.restoreStageId;
        if (id) {
          tx.objectStore("restoreStaging").delete(id);
          tx.objectStore("restoreStaging").delete(IDBKeyRange.bound(id + ":", id + ":\uffff"));
        }
        cursor.delete(); cursor.continue();
      };
    });
    // All retained checkpoint references are inspected in the same transaction
    // as deletion. The checkpoint Web Lock excludes an unfinished asset conversion.
    if (globalThis.navigator?.locks) {
      const used = new Set();
      await new Promise((resolve, reject) => {
        const request = tx.objectStore("restoreStaging").openCursor();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(undefined); return; }
          if (cursor.value.checkpointId && cursor.value.asset) used.add(cursor.value.asset);
          cursor.continue();
        };
      });
      const references = [...used];
      for (let start = 0; start < references.length; start += 256) {
        const assets = await Promise.all(references.slice(start, start + 256).map((id) => requestToPromise(tx.objectStore("binaryAssets").get(id))));
        for (const asset of assets) for (const part of asset?.partIds || []) used.add(part);
      }
      await deleteWhereInStore(tx.objectStore("binaryAssets"), (record) => /^(record:|part:)/.test(record.id) && !used.has(record.id));
    }
    await done;
  }

  function strictTransaction(db, stores) {
    try { return db.transaction(stores, "readwrite", { durability: "strict" }); }
    catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return db.transaction(stores, "readwrite");
    }
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      // Request errors bubble before tx.error is populated. Wait for the abort
      // event so callers receive the actual failure and never a null rejection.
      tx.onabort = () => reject(tx.error || new Error("Database transaction aborted."));
    });
  }

  function ensureIndex(store, name, keyPath, options = {}) {
    if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, options);
  }

  function ensureStores(db) {
    for (const name of ["resourceDrafts", "resourceOperations"]) {
      if (!db.objectStoreNames.contains(name)) {
        const store = db.createObjectStore(name, { keyPath: "id" });
        store.createIndex("resourceId", "resourceId");
        store.createIndex("sessionId", "sessionId");
        store.createIndex("operationId", "operationId");
        store.createIndex("updatedAt", "updatedAt");
      }
    }
    for (const name of ["documentVersions", "versionSegments", "fileLifecycleReceipts", "assignmentRecords"]) {
      if (!db.objectStoreNames.contains(name)) { const store = db.createObjectStore(name, {keyPath:"id"}); store.createIndex("projectId","projectId"); store.createIndex("documentId","documentId"); if(name === "versionSegments") store.createIndex("sourceVersionId","sourceVersionId"); }
    }
    if (!db.objectStoreNames.contains("projects")) {
      const projects = db.createObjectStore("projects", { keyPath: "id" });
      projects.createIndex("updatedAt", "updatedAt");
    }
    if (!db.objectStoreNames.contains("segments")) {
      const segments = db.createObjectStore("segments", { keyPath: "id" });
      segments.createIndex("projectId", "projectId");
    }
    if (!db.objectStoreNames.contains("resources")) {
      const resources = db.createObjectStore("resources", { keyPath: "id" });
      resources.createIndex("type", "type");
      resources.createIndex("name", "name");
      resources.createIndex("typeName", ["type", "name"]);
      resources.createIndex("languagePair", "languagePair");
      resources.createIndex("languages", "languages", { multiEntry: true });
      resources.createIndex("updatedAt", "updatedAt");
    }
    if (!db.objectStoreNames.contains("tmEntries")) {
      const tm = db.createObjectStore("tmEntries", { keyPath: "id" });
      tm.createIndex("languagePair", "languagePair");
      tm.createIndex("tmName", "tmName");
    }
    if (!db.objectStoreNames.contains("tmTokenIndex")) {
      const tmTokenIndex = db.createObjectStore("tmTokenIndex", { keyPath: "id" });
      tmTokenIndex.createIndex("languagePair", "languagePair");
      tmTokenIndex.createIndex("languagePairToken", ["languagePair", "token"]);
      tmTokenIndex.createIndex("tmEntryId", "tmEntryId");
      tmTokenIndex.createIndex("tmName", "tmName");
      tmTokenIndex.createIndex("tmNameToken", ["languagePair", "tmName", "token"]);
    }
    if (!db.objectStoreNames.contains("terms")) {
      const terms = db.createObjectStore("terms", { keyPath: "id" });
      terms.createIndex("languagePair", "languagePair");
      terms.createIndex("termBaseName", "termBaseName");
    }
    if (!db.objectStoreNames.contains("tmContributions")) {
      const contributions = db.createObjectStore("tmContributions", { keyPath: "id" });
      contributions.createIndex("resourceId", "resourceId");
      contributions.createIndex("tmEntryId", "tmEntryId");
      contributions.createIndex("projectId", "projectId");
      contributions.createIndex("segmentId", "segmentId");
      contributions.createIndex("projectSegment", ["projectId", "segmentId"]);
      contributions.createIndex("resourceSegment", ["resourceId", "segmentId"]);
      contributions.createIndex("confirmedAt", "confirmedAt");
    }
    if (!db.objectStoreNames.contains("termConcepts")) {
      const concepts = db.createObjectStore("termConcepts", { keyPath: "id" });
      concepts.createIndex("resourceId", "resourceId");
      concepts.createIndex("updatedAt", "updatedAt");
    }
    if (!db.objectStoreNames.contains("termDesignations")) {
      const designations = db.createObjectStore("termDesignations", { keyPath: "id" });
      designations.createIndex("resourceId", "resourceId");
      designations.createIndex("conceptId", "conceptId");
      designations.createIndex("language", "language");
      designations.createIndex("resourceLanguage", ["resourceId", "language"]);
      designations.createIndex("normalizedText", "normalizedText");
      designations.createIndex("updatedAt", "updatedAt");
    }
    if (!db.objectStoreNames.contains("termTokenIndex")) {
      const termTokenIndex = db.createObjectStore("termTokenIndex", { keyPath: "id" });
      termTokenIndex.createIndex("languagePair", "languagePair");
      termTokenIndex.createIndex("languagePairToken", ["languagePair", "token"]);
      termTokenIndex.createIndex("termId", "termId");
      termTokenIndex.createIndex("termBaseName", "termBaseName");
      termTokenIndex.createIndex("termBaseNameToken", ["languagePair", "termBaseName", "token"]);
    }
    if (!db.objectStoreNames.contains("appMeta")) {
      db.createObjectStore("appMeta", { keyPath: "key" });
    }
    if (!db.objectStoreNames.contains("activityEvents")) {
      const activity = db.createObjectStore("activityEvents", { keyPath: "id" });
      activity.createIndex("projectId", "projectId");
      activity.createIndex("type", "type");
      activity.createIndex("createdAt", "createdAt");
    }
    if (!db.objectStoreNames.contains("trashEntries")) {
      const trash = db.createObjectStore("trashEntries", { keyPath: "id" });
      trash.createIndex("entityType", "entityType");
      trash.createIndex("projectId", "projectId");
      trash.createIndex("deletedAt", "deletedAt");
    }

  }

  function backfillStore(store, mapper) {
    store.openCursor().onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      const next = mapper(cursor.value);
      if (next) cursor.update(next);
      cursor.continue();
    };
  }

  function migrateToVersion2(db, tx) {
    const projects = tx.objectStore("projects");
    ensureIndex(projects, "languagePair", ["sourceLang", "targetLang"]);

    const segments = tx.objectStore("segments");
    ensureIndex(segments, "documentId", "documentId");
    ensureIndex(segments, "projectDocumentId", ["projectId", "documentId"]);
    ensureIndex(segments, "projectStatus", ["projectId", "status"]);
    ensureIndex(segments, "updatedAt", "updatedAt");
    backfillStore(segments, (segment) => ({
      ...segment,
      documentId: segment.documentId || "default-document",
      documentName: segment.documentName || "Imported document",
      documentType: segment.documentType || "docx",
      status: segment.status || (segment.target ? "draft" : "empty"),
      updatedAt: segment.updatedAt || segment.createdAt || new Date().toISOString()
    }));

    const tm = tx.objectStore("tmEntries");
    ensureIndex(tm, "signature", "signature");
    ensureIndex(tm, "updatedAt", "updatedAt");

    const terms = tx.objectStore("terms");
    ensureIndex(terms, "sourceTerm", "sourceTerm");
    ensureIndex(terms, "updatedAt", "updatedAt");

    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function addTmsMetadata(value) {
    const now = new Date().toISOString();
    return {
      ...value,
      workspaceId: value.workspaceId || LOCAL_WORKSPACE_ID,
      ownerId: value.ownerId || LOCAL_USER_ID,
      createdBy: value.createdBy || LOCAL_USER_ID,
      updatedBy: value.updatedBy || LOCAL_USER_ID,
      createdAt: value.createdAt || now,
      updatedAt: value.updatedAt || value.createdAt || now
    };
  }

  function defaultAiSettings(settings = {}) {
    /** @type {any} */
    const source = settings && typeof settings === "object" ? settings : {};
    const localProvider =
      redactSensitiveText(source.localProvider || source.localProviderId || "ollama").trim() || "ollama";
    const localBaseUrl =
      redactSensitiveText(source.localBaseUrl || "http://localhost:11434").trim() || "http://localhost:11434";
    const localModel = redactSensitiveText(source.localModel || "translategemma").trim() || "translategemma";
    const localSourceCode = redactSensitiveText(source.localSourceCode || "").trim();
    const localTargetCode = redactSensitiveText(source.localTargetCode || "").trim();
    const localConcurrency = Number(source.localConcurrency);
    const localTimeoutMs = Number(source.localTimeoutMs);
    const localPretranslateMode = ["selected", "selection", "document", "untranslated", "visible", "project"].includes(
      String(source.localPretranslateMode || "").trim()
    )
      ? String(source.localPretranslateMode).trim()
      : "untranslated";
    const localVariantMode = ["standard", "formal", "concise", "locale", "plain"].includes(
      String(source.localVariantMode || "").trim()
    )
      ? String(source.localVariantMode).trim()
      : "standard";
    const localAdaptMode = ["simplify", "formalize", "localize", "shorten"].includes(
      String(source.localAdaptMode || "").trim()
    )
      ? String(source.localAdaptMode).trim()
      : "simplify";
    return {
      enabled: Boolean(source.enabled),
      provider: redactSensitiveText(source.provider || "OpenAI").trim() || "OpenAI",
      model: redactSensitiveText(source.model || "gpt-5.5").trim() || "gpt-5.5",
      apiKeyMode: "bring-your-own",
      sendSourceToAi: Boolean(source.sendSourceToAi),
      useTmContext: source.useTmContext !== false,
      useTermbaseContext: source.useTermbaseContext !== false,
      styleGuide: redactSensitiveText(source.styleGuide || "").trim(),
      localProvider,
      localBaseUrl,
      localModel,
      localSourceLang: redactSensitiveText(source.localSourceLang || "").trim(),
      localSourceCode,
      localTargetLang: redactSensitiveText(source.localTargetLang || "").trim(),
      localTargetCode,
      localPretranslateMode,
      localVariantMode,
      localAdaptMode,
      localConcurrency: Number.isFinite(localConcurrency) ? Math.min(2, Math.max(1, Math.round(localConcurrency))) : 1,
      localTimeoutMs: Number.isFinite(localTimeoutMs)
        ? Math.min(600000, Math.max(5000, Math.round(localTimeoutMs)))
        : 120000,
      localOverwrite: Boolean(source.localOverwrite),
      localIncludeNearbyContext: source.localIncludeNearbyContext !== false,
      localPreserveConfirmedLocked: source.localPreserveConfirmedLocked !== false
    };
  }

  const QUALITY_STANDARDS = new Set(["student-review", "freelance-delivery", "agency-delivery", "regulated"]);
  const QUALITY_REVIEW_DEPTHS = new Set(["targeted", "full", "lqa"]);
  const QUALITY_RISK_TOLERANCES = new Set(["balanced", "strict", "regulated"]);
  const QUALITY_TERMINOLOGY_STRICTNESS = new Set(["standard", "strict"]);
  const QUALITY_AI_DISCLOSURE_MODES = new Set(["not-used", "local-only", "hosted-disclosed", "client-approved"]);

  function qualityChoice(value, allowed, fallback) {
    const clean = cleanText(value);
    return allowed.has(clean) ? clean : fallback;
  }

  function defaultQualityProfile(profile = {}) {
    /** @type {any} */
    const source = profile && typeof profile === "object" ? profile : {};
    return {
      standard: qualityChoice(source.standard, QUALITY_STANDARDS, "freelance-delivery"),
      reviewDepth: qualityChoice(source.reviewDepth, QUALITY_REVIEW_DEPTHS, "targeted"),
      riskTolerance: qualityChoice(source.riskTolerance, QUALITY_RISK_TOLERANCES, "balanced"),
      terminologyStrictness: qualityChoice(source.terminologyStrictness, QUALITY_TERMINOLOGY_STRICTNESS, "standard"),
      aiDisclosure: qualityChoice(source.aiDisclosure, QUALITY_AI_DISCLOSURE_MODES, "local-only"),
      audience: redactSensitiveText(cleanText(source.audience)).slice(0, 120),
      tone: redactSensitiveText(cleanText(source.tone, "Neutral")).slice(0, 80)
    };
  }

  function sanitizedAiSuggestion(suggestion = {}, context = null) {
    const activeContext = context || createPortableSanitizerContext();
    /** @type {any} */
    const source = suggestion && typeof suggestion === "object" ? suggestion : {};
    const confidence = Number(source.confidence);
    return {
      id: cleanPortableRecordId(source.id, "", activeContext) || makeId("ai-suggestion"),
      provider: redactSensitiveText(source.provider || "AI").trim() || "AI",
      model: redactSensitiveText(source.model || "").trim(),
      segmentId: cleanPortableRecordId(source.segmentId, "", activeContext),
      suggestedTarget: String(source.suggestedTarget || ""),
      confidence: Number.isFinite(confidence) ? confidence : 0,
      explanation: Array.isArray(source.explanation)
        ? source.explanation
            .map((item) => redactSensitiveText(item || "").trim())
            .filter(Boolean)
            .slice(0, 8)
        : [],
      status: redactSensitiveText(source.status || "review").trim() || "review",
      createdAt: String(source.createdAt || "").trim()
    };
  }

  function isAiActivityType(type = "") {
    return /^ai(?:$|-)/i.test(String(type || "").trim());
  }

  function isActivityEventLike(value) {
    return Boolean(
      value &&
      typeof value === "object" &&
      typeof value.type === "string" &&
      Object.prototype.hasOwnProperty.call(value, "summary") &&
      Object.prototype.hasOwnProperty.call(value, "projectId")
    );
  }

  function redactSensitiveText(value) {
    return String(value || "").replace(new RegExp(SENSITIVE_TEXT_VALUE_PATTERN.source, "gi"), "[redacted secret]");
  }

  function redactSensitivePortableStrings(value) {
    if (typeof value === "string") return redactSensitiveText(value);
    if (Array.isArray(value)) return value.map((item) => redactSensitivePortableStrings(item));
    if (value && typeof value === "object") {
      const clean = {};
      Object.entries(value).forEach(([key, item]) => {
        clean[key] = redactSensitivePortableStrings(item);
      });
      return clean;
    }
    return value;
  }

  function isTermRecordLike(value) {
    return Boolean(
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, "notes") &&
      (Object.prototype.hasOwnProperty.call(value, "sourceTerm") ||
        Object.prototype.hasOwnProperty.call(value, "targetTerm"))
    );
  }

  function sanitizedTermRecord(term = {}, path = [], context = null) {
    const clean = {};
    Object.entries(term || {}).forEach(([itemKey, itemValue]) => {
      if (itemKey === "notes") {
        clean.notes = redactSensitiveText(itemValue || "").trim();
        return;
      }
      const sanitized = sanitizePortableValue(itemValue, itemKey, path, context);
      if (sanitized !== undefined) clean[itemKey] = sanitized;
    });
    return clean;
  }

  function isTmEntryLike(value) {
    return Boolean(
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, "projectName") &&
      Object.prototype.hasOwnProperty.call(value, "source") &&
      Object.prototype.hasOwnProperty.call(value, "target")
    );
  }

  function sanitizedTmEntryRecord(entry = {}, path = [], context = null) {
    const clean = {};
    Object.entries(entry || {}).forEach(([itemKey, itemValue]) => {
      if (itemKey === "projectName") {
        clean.projectName = redactSensitiveText(itemValue || "").trim();
        return;
      }
      const sanitized = sanitizePortableValue(itemValue, itemKey, path, context);
      if (sanitized !== undefined) clean[itemKey] = sanitized;
    });
    return clean;
  }

  function cleanText(value, fallback = "") {
    if (typeof value !== "string" && typeof value !== "number") return fallback;
    const clean = String(value).trim();
    return clean || fallback;
  }

  function cleanPortableLabel(value, fallback = "") {
    const clean = redactSensitiveText(cleanText(value, fallback)).trim();
    return clean || fallback;
  }

  function createPortableSanitizerContext() {
    return {
      recordIdMap: new Map()
    };
  }

  function portableRecordIdReplacement(value, context) {
    const activeContext = context || createPortableSanitizerContext();
    const key = String(value || "");
    if (!activeContext.recordIdMap.has(key)) {
      activeContext.recordIdMap.set(key, makeId("redacted-id"));
    }
    return activeContext.recordIdMap.get(key);
  }

  function cleanPortableRecordId(value, fallback = "", context = null) {
    const clean = cleanText(value);
    if (!clean) return fallback;
    if (SENSITIVE_TEXT_VALUE_PATTERN.test(clean)) return portableRecordIdReplacement(clean, context);
    return clean;
  }

  function sanitizedActivityEvent(event = {}, context = null) {
    const activeContext = context || createPortableSanitizerContext();
    /** @type {any} */
    const source = event && typeof event === "object" ? event : {};
    const type = redactSensitiveText(source.type || "activity").trim() || "activity";
    const summary = isAiActivityType(type)
      ? "AI activity recorded"
      : redactSensitiveText(source.summary || type).trim() || type;
    return {
      id: cleanPortableRecordId(source.id, "", activeContext) || makeId("activity"),
      workspaceId: cleanPortableRecordId(source.workspaceId, "", activeContext) || LOCAL_WORKSPACE_ID,
      ownerId: cleanPortableRecordId(source.ownerId, "", activeContext) || LOCAL_USER_ID,
      projectId: cleanPortableRecordId(source.projectId, "", activeContext),
      type,
      summary,
      detail: redactSensitivePortableStrings(sanitizePortableValue(source.detail || {}, "", [], activeContext)),
      createdBy: cleanPortableRecordId(source.createdBy, "", activeContext) || LOCAL_USER_ID,
      createdAt: String(source.createdAt || "").trim()
    };
  }

  function sanitizedActivityDetail(detail = {}) {
    /** @type {any} */
    const source = detail && typeof detail === "object" ? detail : {};
    const clean = redactSensitivePortableStrings(sanitizePortableValue(source));
    return clean && typeof clean === "object" && !Array.isArray(clean) ? clean : {};
  }

  function localActivityEventRecord({ projectId = "", type = "", summary = "", detail = {} } = {}) {
    const safeType = redactSensitiveText(type || "activity").trim() || "activity";
    return {
      id: makeId("activity"),
      workspaceId: LOCAL_WORKSPACE_ID,
      ownerId: LOCAL_USER_ID,
      projectId: String(projectId || "").trim(),
      type: safeType,
      summary: redactSensitiveText(summary || safeType).trim() || safeType,
      detail: sanitizedActivityDetail(detail),
      createdBy: LOCAL_USER_ID,
      createdAt: new Date().toISOString()
    };
  }

  function normalizeProjectDocuments(project = {}) {
    const seen = new Set();
    return (Array.isArray(project.documents) ? project.documents : [])
      .map((document) => {
        if (!document || typeof document !== "object" || Array.isArray(document)) return null;
        const id = cleanText(document.id);
        if (!id || seen.has(id)) return null;
        seen.add(id);
        return addTmsMetadata({
          ...document,
          id,
          name: cleanPortableLabel(document.name, "Document"),
          type: cleanText(document.type, "file"),
          workspaceId: document.workspaceId || project.workspaceId || LOCAL_WORKSPACE_ID,
          ownerId: document.ownerId || project.ownerId || LOCAL_USER_ID
        });
      })
      .filter(Boolean);
  }

  function normalizeProjectResourceLinks(project = {}, mainTmName = "Default TM") {
    const rawLinks = Array.isArray(project.resourceLinks) ? project.resourceLinks : [];
    const links = [];
    const seen = new Set();
    rawLinks.forEach((link, index) => {
      if (!link || typeof link !== "object" || Array.isArray(link)) return;
      const type = String(link.type || "").trim();
      const name = cleanPortableLabel(link.name);
      if (!RESOURCE_LINK_TYPES.has(type) || !name) return;
      const key = `${type}::${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      links.push({
        ...link,
        id:
          typeof link.id === "string" && link.id.trim()
            ? link.id
            : `${project.id || "project"}-${type}-link-${index + 1}`,
        type,
        name,
        role: type === "tm" && name === mainTmName ? "main" : type === "tm" ? "reference" : link.role
      });
    });
    if (!links.some((link) => link.type === "tm" && link.name === mainTmName)) {
      links.unshift({ id: `${project.id || "project"}-main-tm-link`, type: "tm", name: mainTmName, role: "main" });
    }
    if (!links.some((link) => link.type === "termbase")) {
      links.push({
        id: `${project.id || "project"}-tb-link`,
        type: "termbase",
        name: cleanPortableLabel(project.termBaseName, "Default TB")
      });
    }
    return links;
  }

  /** @param {any} project */
  function normalizeProject(project = {}) {
    const { academicMetadata: _academicMetadata, ...projectWithoutAcademicMetadata } = project || {};
    const mainTmName = cleanPortableLabel(
      projectWithoutAcademicMetadata.mainTmName,
      cleanPortableLabel(projectWithoutAcademicMetadata.tmName, "Default TM")
    );
    const resourceLinks = normalizeProjectResourceLinks(projectWithoutAcademicMetadata, mainTmName);
    return {
      ...addTmsMetadata(projectWithoutAcademicMetadata),
      domain: redactSensitiveText(projectWithoutAcademicMetadata.domain || "").trim(),
      tmName: mainTmName,
      mainTmName,
      termBaseName:
        resourceLinks.find((link) => link.type === "termbase")?.name ||
        cleanPortableLabel(projectWithoutAcademicMetadata.termBaseName, "Default TB"),
      sourceFileName: cleanPortableLabel(projectWithoutAcademicMetadata.sourceFileName || ""),
      documents: normalizeProjectDocuments(projectWithoutAcademicMetadata),
      resourceLinks,
      qaSettings: projectWithoutAcademicMetadata.qaSettings || {
        enabledChecks: ["empty", "tag", "copy", "number", "punctuation", "term"]
      },
      aiSettings: defaultAiSettings(projectWithoutAcademicMetadata.aiSettings),
      qualityProfile: defaultQualityProfile(projectWithoutAcademicMetadata.qualityProfile),
      exportHistory: projectWithoutAcademicMetadata.exportHistory || []
    };
  }

  function normalizeSegment(segment) {
    return {
      ...addTmsMetadata(segment),
      reviewState: segment.reviewState || "",
      reviewNote: segment.reviewNote || "",
      comment: segment.comment || "",
      comments: segment.comments || [],
      aiSuggestions: Array.isArray(segment.aiSuggestions)
        ? segment.aiSuggestions.map((item) => sanitizedAiSuggestion(item))
        : [],
      targetHistory: segment.targetHistory || []
    };
  }

  function normalizeResource(item) {
    return addTmsMetadata(item);
  }

  function migrateToVersion3(db, tx) {
    ensureStores(db);
    const projects = tx.objectStore("projects");
    backfillStore(projects, normalizeProject);

    const segments = tx.objectStore("segments");
    backfillStore(segments, normalizeSegment);

    const tm = tx.objectStore("tmEntries");
    ensureIndex(tm, "workspaceId", "workspaceId");
    backfillStore(tm, normalizeResource);

    const terms = tx.objectStore("terms");
    ensureIndex(terms, "workspaceId", "workspaceId");
    backfillStore(terms, normalizeResource);

    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function migrateToVersion4(db, tx) {
    ensureStores(db);
    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function migrateToVersion5(db, tx) {
    ensureStores(db);
    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function migrateToVersion6(db, tx) {
    ensureStores(db);
    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function migrateToVersion8(db, tx) {
    ensureStores(db);
    const resources = tx.objectStore("resources");
    ensureIndex(resources, "type", "type");
    ensureIndex(resources, "name", "name");
    ensureIndex(resources, "typeName", ["type", "name"]);
    ensureIndex(resources, "languagePair", "languagePair");
    ensureIndex(resources, "languages", "languages", { multiEntry: true });
    ensureIndex(resources, "updatedAt", "updatedAt");

    const tm = tx.objectStore("tmEntries");
    ensureIndex(tm, "resourceId", "resourceId");
    ensureIndex(tm, "resourceSource", ["resourceId", "normalizedSource"]);

    const tmTokens = tx.objectStore("tmTokenIndex");
    ensureIndex(tmTokens, "resourceId", "resourceId");
    ensureIndex(tmTokens, "resourceToken", ["resourceId", "token"]);

    const terms = tx.objectStore("terms");
    ensureIndex(terms, "resourceId", "resourceId");
    ensureIndex(terms, "conceptId", "conceptId");

    const termTokens = tx.objectStore("termTokenIndex");
    ensureIndex(termTokens, "resourceId", "resourceId");
    ensureIndex(termTokens, "resourceToken", ["resourceId", "token"]);

    tx.objectStore("appMeta").put({
      key: "schema",
      version: DB_VERSION,
      updatedAt: new Date().toISOString()
    });
  }

  function runMigrations(db, tx, oldVersion) {
    ensureStores(db);
    if (oldVersion < 2) migrateToVersion2(db, tx);
    if (oldVersion < 3) migrateToVersion3(db, tx);
    if (oldVersion < 4) migrateToVersion4(db, tx);
    if (oldVersion < 5) migrateToVersion5(db, tx);
    if (oldVersion < 6) migrateToVersion6(db, tx);
    if (oldVersion < 7) {
      for (const name of ["journal", "checkpoints", "ownershipLeases", "conflictCopies", "restoreStaging", "binaryAssets"]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
      }
      ensureIndex(tx.objectStore("journal"), "projectId", "projectId");
      ensureIndex(tx.objectStore("journal"), "generation", "generation");
      for (const name of AUTHORITATIVE_STORES) {
        backfillStore(tx.objectStore(name), (value) => ({ ...value, storageVersion: Number(value.storageVersion) || 0 }));
      }
      tx.objectStore("appMeta").put({ key: "schema", version: DB_VERSION });
    }
    if (oldVersion < 8) migrateToVersion8(db, tx);
    if (oldVersion < 12) tx.objectStore("appMeta").put({ key: "schema", version: DB_VERSION });
  }

  function normalizedResourceText(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("en-US")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function resourceIdentityKey(type, name, sourceLang = "", targetLang = "") {
    return [type, cleanText(name).toLocaleLowerCase("en-US"), cleanText(sourceLang), cleanText(targetLang)].join("::");
  }

  function reportInitialization(message = "") {
    if (typeof CustomEvent === "function") {
      window.dispatchEvent?.(new CustomEvent("loopcat-storage-initialization", { detail: { message } }));
    }
  }

  async function ensureResourceMigration(db) {
    const markerKey = "resources-v2-migration";
    const read = db.transaction("appMeta", "readonly");
    const existingMarker = await requestToPromise(read.objectStore("appMeta").get(markerKey));
    if (existingMarker?.complete) return existingMarker;

    const storeNames = [
      "projects",
      "resources",
      "tmEntries",
      "terms",
      "termConcepts",
      "termDesignations",
      "appMeta"
    ];
    const tx = strictTransaction(db, storeNames);
    const done = txDone(tx);
    reportInitialization("Updating existing local translation resources. This can take a few minutes for a large library.");
    try {
      const [projects, existingResources, existingConceptIds, existingDesignationIds] =
        await Promise.all([
          requestToPromise(tx.objectStore("projects").getAll()),
          requestToPromise(tx.objectStore("resources").getAll()),
          requestToPromise(tx.objectStore("termConcepts").getAllKeys()),
          requestToPromise(tx.objectStore("termDesignations").getAllKeys())
        ]);
      // Keep the upgrade atomic without retaining every entry/token or queuing
      // hundreds of thousands of writes in the renderer. Each next IDB request
      // keeps the transaction alive and waits for the preceding batch's writes.
      async function migrateBatches(storeName, migrate) {
        const store = tx.objectStore(storeName);
        let after;
        let count = 0;
        while (true) {
          const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
          const records = await requestToPromise(store.getAll(range, 128));
          if (!records.length) return count;
          for (const record of records) migrate(record);
          count += records.length;
          if (count % 1024 === 0) reportInitialization(`Updating local resources: ${count} ${storeName === "tmEntries" ? "translation-memory entries" : "terms"} processed...`);
          after = records[records.length - 1].id;
        }
      }
      const resourcesByIdentity = new Map();
      const resourcesById = new Map();
      const warnings = [];
      const identitiesByResourceName = new Map();
      const warnedResourceNames = new Set();
      const now = new Date().toISOString();
      const resourceStore = tx.objectStore("resources");

      function noteResourceIdentity(type, name, identityKey) {
        const nameKey = `${type}::${cleanText(name).toLocaleLowerCase("en-US")}`;
        const identities = identitiesByResourceName.get(nameKey) || new Set();
        identities.add(identityKey);
        identitiesByResourceName.set(nameKey, identities);
        if (identities.size > 1 && !warnedResourceNames.has(nameKey)) {
          warnings.push(
            `Ambiguous legacy resource name kept as separate language identities: ${cleanPortableLabel(name, "Unnamed resource")}`
          );
          warnedResourceNames.add(nameKey);
        }
      }

      function registerResource(type, name, sourceLang, targetLang, preferredId = "") {
        const cleanName = cleanPortableLabel(name, type === "tm" ? "Default TM" : "Default terminology");
        const source = cleanPortableLabel(sourceLang, "und");
        const target = cleanPortableLabel(targetLang, "und");
        const key = resourceIdentityKey(type, cleanName, source, target);
        noteResourceIdentity(type, cleanName, key);
        const known = resourcesByIdentity.get(key);
        if (known) return known;
        const preferred = preferredId && resourcesById.get(preferredId);
        if (preferred) return preferred;
        const id = preferredId && !resourcesById.has(preferredId) ? preferredId : makeId("resource");
        const record = addTmsMetadata({
          id,
          type,
          name: cleanName,
          cachedName: cleanName,
          ...(type === "tm"
            ? { sourceLang: source, targetLang: target, languagePair: `${source}::${target}` }
            : { languages: [...new Set([source, target])], languagePair: `${source}::${target}` }),
          createdAt: now,
          updatedAt: now
        });
        resourcesByIdentity.set(key, record);
        resourcesById.set(record.id, record);
        resourceStore.put(record);
        return record;
      }

      for (const resource of existingResources) {
        const source = resource.sourceLang || resource.languages?.[0] || "und";
        const target = resource.targetLang || resource.languages?.[1] || "und";
        const key = resourceIdentityKey(resource.type, resource.name, source, target);
        noteResourceIdentity(resource.type, resource.name, key);
        if (resourcesByIdentity.has(key) && resourcesByIdentity.get(key).id !== resource.id) {
          continue;
        }
        resourcesByIdentity.set(key, resource);
        resourcesById.set(resource.id, resource);
      }

      const tmLanguagePairs = new Set();
      const tmEntryCount = await migrateBatches("tmEntries", (entry) => {
        const resource = registerResource("tm", entry.tmName, entry.sourceLang, entry.targetLang, entry.resourceId);
        tmLanguagePairs.add(entry.languagePair || `${entry.sourceLang}::${entry.targetLang}`);
        tx.objectStore("tmEntries").put({
          ...entry,
          resourceId: resource.id,
          normalizedSource: entry.normalizedSource || normalizedResourceText(entry.source),
          normalizedTarget: entry.normalizedTarget || normalizedResourceText(entry.target),
          isSeeded: entry.isSeeded !== false
        });
      });
      // Search indexes are derived data. Existing query paths rebuild dirty
      // language pairs before using resource-scoped tokens. Do not rewrite a
      // potentially huge token index while opening the application database.
      for (const languagePair of tmLanguagePairs) {
        tx.objectStore("appMeta").put({ key: TM_INDEX_META_PREFIX + languagePair, languagePair, dirty: true, updatedAt: now });
      }

      const conceptIds = new Set(existingConceptIds);
      const designationIds = new Set(existingDesignationIds);
      const termLanguagePairs = new Set();
      const legacyTermCount = await migrateBatches("terms", (term) => {
        const resource = registerResource(
          "termbase",
          term.termBaseName,
          term.sourceLang,
          term.targetLang,
          term.resourceId
        );
        const conceptId = term.conceptId || `concept-${term.id}`;
        termLanguagePairs.add(term.languagePair || `${term.sourceLang}::${term.targetLang}`);
        const sourceDesignationId = term.sourceDesignationId || `designation-source-${term.id}`;
        const targetDesignationId = term.targetDesignationId || `designation-target-${term.id}`;
        tx.objectStore("terms").put({
          ...term,
          resourceId: resource.id,
          conceptId,
          sourceDesignationId,
          targetDesignationId
        });
        if (!conceptIds.has(conceptId)) {
          tx.objectStore("termConcepts").put(
            addTmsMetadata({
              id: conceptId,
              resourceId: resource.id,
              definition: term.definition || "",
              subject: term.subject || "",
              domain: term.domain || "",
              notes: term.notes || "",
              createdAt: term.createdAt || now,
              updatedAt: term.updatedAt || now
            })
          );
          conceptIds.add(conceptId);
        }
        const designations = [
          {
            id: sourceDesignationId,
            language: term.sourceLang,
            text: term.sourceTerm,
            status: "preferred"
          },
          {
            id: targetDesignationId,
            language: term.targetLang,
            text: term.targetTerm,
            status: term.isForbidden ? "forbidden" : term.status || "preferred"
          }
        ];
        for (const designation of designations) {
          if (!designation.text || designationIds.has(designation.id)) continue;
          tx.objectStore("termDesignations").put(
            addTmsMetadata({
              ...designation,
              conceptId,
              resourceId: resource.id,
              normalizedText: normalizedResourceText(designation.text),
              caseSensitivity: term.caseSensitivity || "insensitive",
              matchMode: term.matchMode || "exact",
              fuzzyThreshold: Number(term.fuzzyThreshold) || 85,
              partOfSpeech: term.partOfSpeech || "",
              usageExample: term.usageExample || "",
              createdAt: term.createdAt || now,
              updatedAt: term.updatedAt || now
            })
          );
          designationIds.add(designation.id);
        }
      });
      for (const languagePair of termLanguagePairs) {
        tx.objectStore("appMeta").put({ key: TERM_INDEX_META_PREFIX + languagePair, languagePair, dirty: true, updatedAt: now });
      }

      for (const project of projects) {
        const rawLinks = Array.isArray(project.resourceLinks) ? project.resourceLinks : [];
        const mainName = cleanPortableLabel(project.mainTmName, cleanPortableLabel(project.tmName, `${project.name || "Project"} TM`));
        const sourceLang = cleanPortableLabel(project.sourceLang, "und");
        const targetLang = cleanPortableLabel(project.targetLang, "und");
        const incoming = rawLinks.length
          ? rawLinks
          : [
              { type: "tm", name: mainName, role: "main" },
              ...(project.termBaseName ? [{ type: "termbase", name: project.termBaseName }] : [])
            ];
        const deduped = [];
        const seen = new Set();
        for (const rawLink of incoming) {
          const type = rawLink.type === "tb" ? "termbase" : rawLink.type;
          if (!RESOURCE_LINK_TYPES.has(type)) continue;
          const name = cleanPortableLabel(rawLink.cachedName || rawLink.name);
          if (!name) continue;
          const resource = registerResource(type, name, sourceLang, targetLang, rawLink.resourceId);
          const key = `${type}::${resource.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          deduped.push({ ...rawLink, type, name: resource.name, cachedName: resource.name, resourceId: resource.id });
        }
        if (!deduped.some((link) => link.type === "tm")) {
          const resource = registerResource("tm", mainName, sourceLang, targetLang);
          deduped.unshift({ type: "tm", name: resource.name, cachedName: resource.name, resourceId: resource.id });
        }
        const requestedMain = deduped.find((link) => link.type === "tm" && link.role === "main") ||
          deduped.find((link) => link.type === "tm" && link.name === mainName) ||
          deduped.find((link) => link.type === "tm");
        let tmPriority = 0;
        let tbPriority = 0;
        let firstWritableTermbaseId = "";
        const links = deduped.map((link) => {
          if (link.type === "tm") {
            return {
              ...link,
              id: link.id || makeId("resource-link"),
              role: link.resourceId === requestedMain.resourceId ? "main" : "reference",
              lookup: link.lookup !== false,
              priority: Number.isFinite(Number(link.priority)) ? Number(link.priority) : tmPriority++,
              penalty: Math.max(0, Math.min(30, Number(link.penalty) || 0))
            };
          }
          const contribute = link.contribute === undefined ? !firstWritableTermbaseId : Boolean(link.contribute);
          if (contribute && !firstWritableTermbaseId) firstWritableTermbaseId = link.resourceId;
          return {
            ...link,
            id: link.id || makeId("resource-link"),
            role: "termbase",
            lookup: link.lookup !== false,
            qa: link.qa !== false,
            contribute,
            priority: Number.isFinite(Number(link.priority)) ? Number(link.priority) : tbPriority++
          };
        });
        const activeCandidate = links.find(
          (link) => link.type === "termbase" && link.contribute && link.resourceId === project.activeTermBaseId
        );
        const activeTermBaseId = activeCandidate?.resourceId || firstWritableTermbaseId || null;
        const main = links.find((link) => link.type === "tm" && link.role === "main");
        const firstTb = links.find((link) => link.type === "termbase");
        tx.objectStore("projects").put({
          ...project,
          resourceLinks: links,
          activeTermBaseId,
          tmName: main.name,
          mainTmName: main.name,
          termBaseName: firstTb?.name || ""
        });
      }

      const report = {
        key: markerKey,
        complete: true,
        resourceCount: resourcesById.size,
        tmEntryCount,
        legacyTermCount,
        conceptCount: conceptIds.size,
        designationCount: designationIds.size,
        warnings,
        updatedAt: now
      };
      tx.objectStore("appMeta").put(report);
      invalidateCatalog(tx);
      await done;
      return report;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Preserve the migration error.
      }
      await done.catch(() => {});
      throw error;
    } finally {
      // Package imports also run migration after the database is already open.
      // Own the entire notice lifetime here, not just in openDatabase.
      reportInitialization();
    }
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        reportInitialization("Updating the local database. Please keep LoopCAT open...");
        const db = request.result;
        runMigrations(db, request.transaction, event.oldVersion);
      };
      request.onblocked = () => {
        window.dispatchEvent?.(new CustomEvent("loopcat-storage-status", { detail: "Database upgrade is waiting for another LoopCAT window to close." }));
      };
      request.onsuccess = async () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); dbPromise = undefined; };
        db.onclose = () => { dbPromise = undefined; };
        try {
          await ensureResourceMigration(db);
          reportInitialization();
          resolve(db);
        } catch (error) {
          db.close();
          reject(error);
        }
      };
      request.onerror = () => reject(request.error);
    }).catch((error) => { dbPromise = undefined; reportInitialization(); throw error; });
    return dbPromise;
  }

  function makeId(prefix = "id") {
    if (crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function isBrowserHandle(value) {
    return Boolean(
      value &&
      typeof value === "object" &&
      (typeof value.getFile === "function" ||
        typeof value.getFileHandle === "function" ||
        typeof value.getDirectoryHandle === "function" ||
        (["file", "directory"].includes(value.kind) && typeof value.queryPermission === "function"))
    );
  }

  function isSourceJsonPath(path = []) {
    const segments = path.map((item) => String(item || "")).filter(Boolean);
    if(segments.some((part,index)=>part==="sourceJson" && segments[index-1]==="localizationStructure"))return true;
    return segments.some((segment, index) => {
      if (segment !== "sourceJson" || index < 2 || segments[index - 2] !== "localizationStructures") return false;
      const prefix = segments.slice(0, index - 2);
      if (!prefix.length) return true;
      if (prefix.length === 1 && (prefix[0] === "project" || prefix[0] === "projects")) return true;
      return prefix.length === 2 && prefix[0] === "projects" && /^\d+$/.test(prefix[1]);
    });
  }

  function isPortableLabelPath(path = []) {
    const segments = path.map((item) => String(item || "")).filter(Boolean);
    const key = segments[segments.length - 1] || "";
    if (!key || isSourceJsonPath(segments)) return false;
    if (PORTABLE_LABEL_VALUE_KEYS.has(key)) return true;
    return key === "name" && segments.some((segment) => PORTABLE_LABEL_CONTAINER_KEYS.has(segment));
  }

  function isPortableRecordIdPath(path = []) {
    const segments = path.map((item) => String(item || "")).filter(Boolean);
    const key = segments[segments.length - 1] || "";
    return Boolean(key && PORTABLE_RECORD_ID_KEYS.has(key) && !isSourceJsonPath(segments));
  }

  /** @returns {any} */
  function sanitizePortableValue(value, key = "", path = [], context = null) {
    const activeContext = context || createPortableSanitizerContext();
    const currentPath = key ? [...path, key] : path;
    // A validated v2 envelope is immutable document data. Applying configuration-field
    // redaction to its native source keys or code tokens would corrupt its digest and mappings.
    // Continue sanitizing the surrounding application record, including all credentials.
    if (["owner", "recipient"].includes(value?.kind) && value.wirePackage?.format === "loopcat-translation-package" &&
        value.wirePackage.schemaVersion === 2 && value.assignment?.id === value.wirePackage.assignment?.id &&
        /^[a-f0-9]{64}$/.test(value.wirePackage.digest || "")) {
      const { wirePackage, lastWireReturn, legacyPackage, ...record } = value;
      const clean = sanitizePortableValue(record, key, path, activeContext);
      clean.wirePackage = structuredClone(wirePackage);
      if (lastWireReturn?.format === "loopcat-return-package" && lastWireReturn.dispatchDigest === wirePackage.digest)
        clean.lastWireReturn = structuredClone(lastWireReturn);
      if (legacyPackage?.type === "translation-package" && legacyPackage.assignment?.id === value.assignment.id)
        clean.legacyPackage = sanitizePortableValue(legacyPackage, "", [], activeContext);
      return clean;
    }
    if (key === "sourceDescriptor" && value?.version === 1 && Array.isArray(value.codes) &&
        Object.keys(value).every(field => ["version", "codes"].includes(field)) && value.codes.every(code =>
          code && ["open", "close", "opaque"].includes(code.kind) && typeof code.token === "string" &&
          typeof code.identity === "string" && typeof code.known === "boolean" &&
          Object.keys(code).every(field => ["token", "kind", "pair", "identity", "known"].includes(field))))
      return structuredClone(value);
    if (key === "exchangeSource" && value?.file?.engine && typeof value.file.sourceDigest === "string")
      return structuredClone(value);
    // An owner dispatch stores one real, immutable translation package. Its
    // original JSON shell has the same content exception as a top-level project.
    // Lift only that validated envelope's project into the existing project path;
    // arbitrary nested sourceJson objects remain subject to normal stripping.
    if (value?.kind === "owner" && value.package?.app === APP_NAME && value.package?.type === "translation-package" && value.package.project && value.assignment?.id === value.package.assignment?.id) {
      const { project: dispatchProject, ...dispatchMetadata } = value.package;
      const sanitized = sanitizePortableValue({ ...value, package: dispatchMetadata }, key, path, activeContext);
      sanitized.package.project = sanitizePortableValue(dispatchProject, "project", [], activeContext);
      return sanitized;
    }
    if (key === "aiSettings") return defaultAiSettings(value);
    if (key === "qualityProfile") return defaultQualityProfile(value);
    if (key === "aiSuggestions")
      return Array.isArray(value) ? value.map((item) => sanitizedAiSuggestion(item, activeContext)) : [];
    if (key === "activityEvents")
      return Array.isArray(value) ? value.map((item) => sanitizedActivityEvent(item, activeContext)) : [];
    if (isActivityEventLike(value)) return sanitizedActivityEvent(value, activeContext);
    if (key === "apiKeyMode") return "bring-your-own";
    if (key === "domain" && !isSourceJsonPath(currentPath)) return redactSensitiveText(value);
    if (key === "academicMetadata" && !isSourceJsonPath(currentPath)) return undefined;
    if (key === "exchangeLocalBinding" && !isSourceJsonPath(currentPath)) return undefined;
    if (key === "exchangeRequirements" && !isSourceJsonPath(currentPath)) {
      if (!Array.isArray(value) || value.length > 128) throw new Error("Invalid Exchange requirements.");
      const seen = new Set();
      return value.map(r => {
        if (!r || typeof r !== "object" || typeof r.id !== "string" || r.id.length > 96 || !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(r.id) ||
            seen.has(r.id) || typeof r.version !== "string" || r.version.length > 64 || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/.test(r.version) ||
            typeof r.digest !== "string" || !/^[0-9a-f]{64}$/.test(r.digest) || !["qa","terminology","lesson","client","ai"].includes(r.kind) ||
            typeof r.required !== "boolean" || (r.priority !== undefined && (!Number.isSafeInteger(r.priority) || r.priority < 0 || r.priority > 100)) ||
            Object.keys(r).some(k => !["id","version","digest","kind","required","priority"].includes(k)))
          throw new Error("Invalid Exchange requirement in portable data.");
        seen.add(r.id);
        return {id:r.id, version:r.version, digest:r.digest, kind:r.kind, required:r.required, ...(r.priority===undefined?{}:{priority:r.priority})};
      });
    }
    if (isPortableLabelPath(currentPath) && (typeof value === "string" || typeof value === "number"))
      return redactSensitiveText(value);
    if (isPortableRecordIdPath(currentPath) && (typeof value === "string" || typeof value === "number"))
      return cleanPortableRecordId(value, "", activeContext);
    if (key !== "apiKeyMode" && SECRET_FIELD_PATTERN.test(key) && !isSourceJsonPath(currentPath)) return undefined;
    if (["storageVersion", "storageWriter", "storageGeneration", "legacyDocxDocumentId"].includes(key) && !isSourceJsonPath(currentPath)) return undefined;
    if (PROVIDER_TRACE_FIELD_PATTERN.test(key) && !isSourceJsonPath(currentPath)) return undefined;
    if (RUNTIME_HANDLE_FIELD_PATTERN.test(key) && !isSourceJsonPath(currentPath)) return undefined;
    if (isBrowserHandle(value) || typeof value === "function" || typeof value === "symbol") return undefined;
    if (Array.isArray(value)) {
      return value
        .map((item) => sanitizePortableValue(item, "", currentPath, activeContext))
        .filter((item) => item !== undefined);
    }
    if (isTmEntryLike(value) && !isSourceJsonPath(currentPath))
      return sanitizedTmEntryRecord(value, currentPath, activeContext);
    if (isTermRecordLike(value) && !isSourceJsonPath(currentPath))
      return sanitizedTermRecord(value, currentPath, activeContext);
    if (value && typeof value === "object") {
      if (!isSourceJsonPath(currentPath) && value.legacyDocxDocumentId && value.docxStructures?.[value.legacyDocxDocumentId])
        value = { ...value, docxStructure: value.docxStructure || value.docxStructures[value.legacyDocxDocumentId] };
      const clean = {};
      Object.entries(value).forEach(([itemKey, itemValue]) => {
        const sanitized = sanitizePortableValue(itemValue, itemKey, currentPath, activeContext);
        if (sanitized !== undefined) clean[itemKey] = sanitized;
      });
      return clean;
    }
    return value;
  }

  function portableRecordArray(value, label, context = null) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
    return sanitizePortableValue(value, "", [], context);
  }

  function assertUniqueRecordIds(records, label) {
    const seen = new Set();
    records.forEach((record, index) => {
      if (!record || typeof record !== "object") return;
      if (!record.id) return;
      if (typeof record.id !== "string") throw new Error(`${label} record ${index + 1} ID must be a string.`);
      if (seen.has(record.id)) throw new Error(`${label} contain duplicate ID: ${record.id}.`);
      seen.add(record.id);
    });
  }

  function assertNoProjectScopedCollisions(records, existingRecords, label, ignoredProjectId = "") {
    const existingById = new Map((existingRecords || []).map((record) => [record.id, record]));
    records.forEach((record) => {
      const id = record?.id;
      if (!id) return;
      const existing = existingById.get(id);
      if (existing && (!ignoredProjectId || existing.projectId !== ignoredProjectId)) {
        throw new Error(`${label} ID ${id} already exists in another local project.`);
      }
    });
  }

  function assertSegmentsBelongToRestoredProjects(segments = [], projects = []) {
    const projectIds = new Set((projects || []).map((project) => project?.id).filter(Boolean));
    const orphaned = (segments || []).filter((segment) => segment?.projectId && !projectIds.has(segment.projectId));
    if (!orphaned.length) return;
    const preview = orphaned
      .slice(0, 3)
      .map((segment) => segment.id || segment.projectId)
      .join(", ");
    throw new Error(
      `${orphaned.length} segment${orphaned.length === 1 ? "" : "s"} belong to projects not present in the backup${preview ? `: ${preview}` : ""}.`
    );
  }

  function assertActivityEventsBelongToRestoredProjects(activityEvents = [], projects = []) {
    const projectIds = new Set((projects || []).map((project) => project?.id).filter(Boolean));
    const orphaned = (activityEvents || []).filter((event) => event?.projectId && !projectIds.has(event.projectId));
    if (!orphaned.length) return;
    const preview = orphaned
      .slice(0, 3)
      .map((event) => event.id || event.projectId)
      .join(", ");
    throw new Error(
      `${orphaned.length} activity event${orphaned.length === 1 ? "" : "s"} belong to projects not present in the backup${preview ? `: ${preview}` : ""}.`
    );
  }

  function projectDocumentIdMap(projects = [], label = "Project") {
    const byProjectId = new Map();
    (projects || []).forEach((project, projectIndex) => {
      if (!project?.id) return;
      if (project.documents === undefined) return;
      if (!Array.isArray(project.documents)) {
        throw new Error(`${label} ${project.id || projectIndex + 1} document manifest must be an array.`);
      }
      const documentIds = new Set();
      project.documents.forEach((documentInfo, documentIndex) => {
        if (!documentInfo || typeof documentInfo !== "object") {
          throw new Error(
            `${label} ${project.id || projectIndex + 1} document ${documentIndex + 1} manifest entry must be an object.`
          );
        }
        if (!documentInfo.id) return;
        if (documentIds.has(documentInfo.id))
          throw new Error(`Duplicate document ID in project manifest: ${documentInfo.id}.`);
        documentIds.add(documentInfo.id);
      });
      byProjectId.set(project.id, documentIds);
    });
    return byProjectId;
  }

  function assertProjectResourceLinks(projects = [], label = "Project") {
    (projects || []).forEach((project, projectIndex) => {
      if (!project?.id) return;
      const projectLabel = `${label} ${project.id || projectIndex + 1}`;
      if (project.resourceLinks === undefined) return;
      if (!Array.isArray(project.resourceLinks)) {
        throw new Error(`${projectLabel} resource links must be an array.`);
      }
      const linkIds = new Set();
      const linkKeys = new Set();
      let mainTmLinks = 0;
      project.resourceLinks.forEach((link, linkIndex) => {
        const linkLabel = `${projectLabel} resource link ${linkIndex + 1}`;
        if (!link || typeof link !== "object" || Array.isArray(link)) {
          throw new Error(`${linkLabel} must be an object.`);
        }
        const type = String(link.type || "").trim();
        const name = String(link.name || "").trim();
        if (!type) throw new Error(`${linkLabel} type is missing.`);
        if (!RESOURCE_LINK_TYPES.has(type)) throw new Error(`${linkLabel} uses unknown resource type "${link.type}".`);
        if (!name) throw new Error(`${linkLabel} name is missing.`);
        if (link.id !== undefined) {
          if (typeof link.id !== "string" || !link.id.trim())
            throw new Error(`${linkLabel} ID must be a non-empty string.`);
          if (linkIds.has(link.id)) throw new Error(`Duplicate resource link ID in project manifest: ${link.id}.`);
          linkIds.add(link.id);
        }
        const linkKey = `${type}::${name}`;
        if (linkKeys.has(linkKey)) throw new Error(`Duplicate resource link in project manifest: ${type}/${name}.`);
        linkKeys.add(linkKey);
        if (type === "tm" && link.role === "main") mainTmLinks += 1;
      });
      if (mainTmLinks > 1)
        throw new Error(`${projectLabel} resource links contain multiple main translation memories.`);
    });
  }

  function assertSegmentsBelongToProjectDocuments(segments = [], projects = [], label = "backup") {
    const documentIdsByProject = projectDocumentIdMap(projects, label);
    const orphaned = (segments || []).filter(
      (segment) =>
        segment?.projectId &&
        segment?.documentId &&
        documentIdsByProject.has(segment.projectId) &&
        !documentIdsByProject.get(segment.projectId).has(segment.documentId)
    );
    if (!orphaned.length) return;
    const preview = orphaned
      .slice(0, 3)
      .map((segment) => segment.id || segment.documentId)
      .join(", ");
    throw new Error(
      `${orphaned.length} ${label} segment${orphaned.length === 1 ? "" : "s"} refer to documents not present in their project manifest${preview ? `: ${preview}` : ""}.`
    );
  }

  function assertPackageRecordsBelongToProject(project, segments = [], activityEvents = []) {
    const projectId = project?.id || "";
    if (!projectId) throw new Error("Project package is missing project metadata.");
    const mismatchedSegments = (segments || []).filter(
      (segment) => segment?.projectId && segment.projectId !== projectId
    );
    if (mismatchedSegments.length) {
      const preview = mismatchedSegments
        .slice(0, 3)
        .map((segment) => segment.id || segment.projectId)
        .join(", ");
      throw new Error(
        `${mismatchedSegments.length} project package segment${mismatchedSegments.length === 1 ? "" : "s"} belong to a different project${preview ? `: ${preview}` : ""}.`
      );
    }
    const mismatchedEvents = (activityEvents || []).filter(
      (event) => event?.projectId && event.projectId !== projectId
    );
    if (mismatchedEvents.length) {
      const preview = mismatchedEvents
        .slice(0, 3)
        .map((event) => event.id || event.projectId)
        .join(", ");
      throw new Error(
        `${mismatchedEvents.length} project package activity event${mismatchedEvents.length === 1 ? "" : "s"} belong to a different project${preview ? `: ${preview}` : ""}.`
      );
    }
    assertSegmentsBelongToProjectDocuments(segments, [project], "project package");
    assertProjectResourceLinks([project], "project package");
  }

  function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
        .join(",")}}`;
    }
    return JSON.stringify(value);
  }

  function assertNoGlobalResourceConflicts(records, existingRecords, label) {
    const existingById = new Map((existingRecords || []).map((record) => [record.id, record]));
    records.forEach((record) => {
      const id = record?.id;
      if (!id) return;
      const existing = existingById.get(id);
      const comparable = (value) => Object.fromEntries(Object.entries(value).filter(([key]) => !["storageVersion", "storageWriter", "storageGeneration"].includes(key)));
      if (existing && stableJson(comparable(existing)) !== stableJson(comparable(record))) {
        throw new Error(`${label} ID ${id} already exists with different local content.`);
      }
    });
  }

  function languagePairOf(entry) {
    return entry.languagePair || `${entry.sourceLang || ""}::${entry.targetLang || ""}`;
  }

  /** @param {string} projectId @param {{signal?: AbortSignal}} options */
  function acquireProject(projectId, { signal } = {}) {
    throwIfAborted(signal);
    if (signal) return acquireProjectCancelable(projectId, signal);
    if (ownershipRequests.has(projectId)) return ownershipRequests.get(projectId);
    const pending = globalThis.navigator?.locks
      ? navigator.locks.request("loopcat-workspace-mutation", { mode: "shared" }, () => acquireProjectOnce(projectId))
      : acquireProjectOnce(projectId);
    ownershipRequests.set(projectId, pending);
    const cleanup = () => ownershipRequests.delete(projectId);
    pending.then(cleanup, cleanup);
    return pending;
  }

  async function acquireProjectCancelable(projectId, signal) {
    throwIfAborted(signal);
    const pending = ownershipRequests.get(projectId);
    if (pending) { await pending; throwIfAborted(signal); }
    const run = () => { throwIfAborted(signal); return acquireProjectOnce(projectId, signal); };
    const operation = globalThis.navigator?.locks
      ? navigator.locks.request("loopcat-workspace-mutation", { mode: "shared", signal }, run) : run();
    ownershipRequests.set(projectId, operation);
    try { return await operation; }
    finally { if (ownershipRequests.get(projectId) === operation) ownershipRequests.delete(projectId); }
  }

  async function acquireProjectOnce(projectId, signal) {
    throwIfAborted(signal);
    if (!projectId) throw new Error("Project ownership requires an ID.");
    if (ownedProjects.has(projectId)) return ownedProjects.get(projectId).token;
    let releaseLock = null;
    if (globalThis.navigator?.locks) {
      const acquired = await new Promise((resolve, reject) => {
        navigator.locks.request(`loopcat-project:${projectId}`, { ifAvailable: true }, async (lock) => {
          if (!lock) { resolve(false); return; }
          await new Promise((release) => { releaseLock = release; resolve(true); });
        }).catch(reject);
      });
      if (!acquired) return null;
    }
    try {
      const db = await openDatabase();
      throwIfAborted(signal);
      const tx = strictTransaction(db, ["ownershipLeases"]);
      const done = txDone(tx);
      cancelTransaction(tx, signal);
      const store = tx.objectStore("ownershipLeases");
      const id = `project:${projectId}`;
      const barrier = await requestToPromise(store.get("workspace"));
      if (barrier?.owner !== writerId && barrier?.expiresAt > Date.now()) {
        await done;
        releaseLock?.();
        return null;
      }
      const existing = await requestToPromise(store.get(id));
      if (existing?.owner !== writerId && existing?.expiresAt > Date.now() && !(releaseLock && existing.mechanism === "web-lock")) {
        await done;
        releaseLock?.();
        return null;
      }
      const token = (Number(existing?.token) || 0) + 1;
      store.put({ id, owner: writerId, token, mechanism: releaseLock ? "web-lock" : "lease", expiresAt: Date.now() + LEASE_MS });
      await done;
      const heartbeat = setInterval(() => renewProject(projectId).catch(() => {}), LEASE_MS / 3);
      /** @type {any} */ (heartbeat).unref?.();
      ownedProjects.set(projectId, { token, releaseLock, heartbeat });
      if (signal?.aborted) { await releaseProject(projectId, token); throwIfAborted(signal); }
      return token;
    } catch (error) { releaseLock?.(); throw error; }
  }

  async function renewProject(projectId) {
    const held = ownedProjects.get(projectId);
    if (!held) return false;
    const db = await openDatabase();
    const tx = strictTransaction(db, ["ownershipLeases"]);
    const done = txDone(tx);
    const store = tx.objectStore("ownershipLeases");
    const lease = await requestToPromise(store.get(`project:${projectId}`));
    if (lease?.owner === writerId && lease.token === held.token) {
      store.put({ ...lease, expiresAt: Date.now() + LEASE_MS });
      await done;
      return true;
    }
    await done;
    clearInterval(held.heartbeat);
    held.releaseLock?.();
    if (ownedProjects.get(projectId) === held) ownedProjects.delete(projectId);
    window.dispatchEvent?.(new CustomEvent("loopcat-ownership-lost", { detail: { projectId } }));
    return false;
  }

  async function releaseProject(projectId, expectedToken) {
    const held = ownedProjects.get(projectId);
    if (!held || (expectedToken !== undefined && held.token !== expectedToken)) return;
    const db = await openDatabase();
    const tx = strictTransaction(db, ["ownershipLeases"]);
    const done = txDone(tx);
    const store = tx.objectStore("ownershipLeases");
    const lease = await requestToPromise(store.get(`project:${projectId}`));
    if (lease?.owner === writerId && lease.token === held.token) store.put({ ...lease, expiresAt: 0 });
    await done;
    clearInterval(held.heartbeat);
    if (ownedProjects.get(projectId) === held) ownedProjects.delete(projectId);
    held.releaseLock?.();
  }

  async function assertMutationOwnership(tx, projectIds, fencingToken = null) {
    const leases = tx.objectStore("ownershipLeases");
    const workspaceLease = await requestToPromise(leases.get("workspace"));
    if (workspaceLease?.expiresAt > Date.now() && workspaceLease.owner !== writerId) {
      throw new Error("Workspace replacement is in progress. Your changes remain pending.");
    }
    for (const projectId of projectIds) {
      const lease = await requestToPromise(leases.get(`project:${projectId}`));
      const expectedToken = fencingToken ?? ownedProjects.get(projectId)?.token;
      if (lease?.owner !== writerId || lease.token !== expectedToken || (lease.expiresAt <= Date.now() && !ownedProjects.get(projectId)?.releaseLock)) {
        throw storagePolicyError("Project ownership expired. Your changes remain pending; reopen the project to recover ownership.", "StorageOwnershipError");
      }
    }
  }

  // All record checks, edits, generations, and recovery entries share one commit.
  /** @param {any} expectedVersion @param {any} fencingToken @param {any} mutation @param {{signal?: AbortSignal, assertCurrent?: () => void}} options */
  function commitMutation(expectedVersion, fencingToken, mutation, { signal, assertCurrent } = {}) {
    throwIfAborted(signal);
    const snapshot = structuredClone(mutation);
    return serializeMutation(() => commitMutationNow(expectedVersion, fencingToken, snapshot, { signal, assertCurrent }));
  }

  /** @param {any} expectedVersion @param {any} fencingToken @param {any} mutation @param {{signal?: AbortSignal, assertCurrent?: () => void}} options */
  async function commitMutationNow(expectedVersion, fencingToken, mutation, { signal, assertCurrent } = {}) {
    throwIfAborted(signal);
    assertCurrent?.();
    let changes = structuredClone(mutation.changes || []);
    const projectIds = [...new Set(changes.map((change) => change.projectId ||
      (change.store === "projects" ? change.value?.id || change.key : change.value?.projectId)).filter(Boolean))];
    for (const projectId of projectIds) {
      throwIfAborted(signal);
      if (!ownedProjects.has(projectId) && await acquireProject(projectId, { signal }) === null) {
        throw storagePolicyError("This project is read-only: another LoopCAT window owns it.", "StorageOwnershipError");
      }
    }
    const db = await openDatabase();
    throwIfAborted(signal);
    assertCurrent?.();
    const stores = [...new Set([...changes.map((change) => change.store), ...(mutation.snapshots || []).map((guard)=>guard.store), ...(mutation.resourceOperation || mutation.resourceOperationUndo ? ["resourceOperations"] : []), "projects", "resources", "assignmentRecords", "versionSegments", "journal", "appMeta", "ownershipLeases"])];
    const tx = strictTransaction(db, stores);
    const done = txDone(tx);
    cancelTransaction(tx, signal);
    const values = [];
    let generation = 0;
    let touchedResourceIds = [];
    try {
      await assertMutationOwnership(tx, projectIds, fencingToken);
      if (mutation.workspaceImportGuard) {
        const guard = mutation.workspaceImportGuard;
        const current = await packageFreshnessInTransaction(tx, guard.snapshot.projectId, guard.reference);
        if (!current.allowed || stableJson(current.snapshot) !== stableJson(guard.snapshot))
          throw new Error("Local work changed while workspace sync was running. Existing work was preserved.");
      }
      const meta = tx.objectStore("appMeta");
      const current = await requestToPromise(meta.get("committed-generation"));
      const catalog = await requestToPromise(meta.get(CATALOG_KEY));
      generation = (Number(current?.value) || 0) + 1;
      let undoReceipt = null;
      if (mutation.resourceOperationUndo) {
        undoReceipt = await requestToPromise(tx.objectStore("resourceOperations").get(mutation.resourceOperationUndo));
        if (!undoReceipt || undoReceipt.undone) throw new Error("This operation step has already been undone or is unavailable.");
      }
      const expanded = [];
      for (const guard of mutation.snapshots || []) {
        if (guard.all === true) {
          const records = await requestToPromise(tx.objectStore(guard.store).getAll());
          const ordered = (rows) => rows.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
          if (stableJson(ordered(records)) !== stableJson(ordered(guard.records))) throw new Error("The records changed after review. Review the operation again.");
          continue;
        }
        if (Object.hasOwn(guard, "key")) {
          const record = await requestToPromise(tx.objectStore(guard.store).get(guard.key));
          if (stableJson(record || null) !== stableJson(guard.record || null)) throw new Error("A record changed after review. Review the operation again.");
          continue;
        }
        const records = (await requestToPromise(tx.objectStore(guard.store).index(guard.index).getAll(guard.value))).filter((record)=>Object.entries(guard.where || {}).every(([key,value])=>record[key]===value));
        const ordered = (rows)=>rows.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        if (stableJson(ordered(records)) !== stableJson(ordered(guard.records))) throw new Error("The file changed after review. Review the operation again.");
      }
      for (const guard of mutation.guards || []) {
        const records = await requestToPromise(tx.objectStore(guard.store).index(guard.index).getAll(guard.value));
        if (records.some((record) => languagePairOf(record) === guard.languagePair)) throw new Error("A resource with the same name and language pair already exists. The Trash item was preserved.");
      }
      for (const change of changes) {
        if (!change.where) { expanded.push(change); continue; }
        const store = tx.objectStore(change.store);
        const indexed = Object.entries(change.where).find(([name]) => store.indexNames.contains(name));
        const records = indexed
          ? await requestToPromise(store.index(indexed[0]).getAll(indexed[1]))
          : await requestToPromise(store.getAll());
        const excluded = new Set(change.excludeIds || []);
        for (const value of records) if (!excluded.has(value.id) && Object.entries(change.where).every(([key, expected]) => value[key] === expected)) {
          expanded.push({ store: change.store, key: value.id, value, delete: true });
        }
      }
      // Large derived-index rebuilds can delete hundreds of thousands of rows.
      // Keep the expanded array directly instead of spreading it into a call,
      // which exceeds the engine's argument limit before the transaction writes.
      changes = expanded;
      const journal = [];
      const operationChanges = [];
      // Avoid reading a potentially large immutable original once per imported
      // entry. Invalidate this cache on any change to the resource itself.
      const readOnlyResources = new Map();
      for (const change of changes) {
        const store = tx.objectStore(change.store);
        const key = change.key ?? change.value?.id;
        if (!AUTHORITATIVE_STORES.includes(change.store)) {
          if (mutation.resourceOperation) operationChanges.push({ store: change.store, key, before: await requestToPromise(store.get(key)) || null, after: change.delete ? null : change.value });
          if (change.delete) store.delete(key); else store.put(change.value);
          values.push(change.value || null);
          continue;
        }
        const previous = await requestToPromise(store.get(key));
        if (!mutation.assignmentOperation) {
          const projectId = change.store === "projects" ? key : change.value?.projectId || previous?.projectId;
          const project = projectId ? await requestToPromise(tx.objectStore("projects").get(projectId)) : null;
          if (project?.assignmentContext?.role === "translator") {
            if (change.store === "projects") {
              const immutable = ["assignmentContext", "documents", "sourceLang", "targetLang", "resourceLinks", "docxStructures", "docxStructure", "localizationStructures"];
              if (change.delete || immutable.some((field) => stableJson(previous?.[field]) !== stableJson(change.value?.[field])))
                throw storagePolicyError("Assigned source files and supplied resource settings cannot be changed in a translator workspace.");
            }
            if (change.store === "segments") {
              if (!previous || change.delete || ["source", "structure", "sourceDescriptor", "documentId", "projectId"].some((field) => stableJson(previous[field]) !== stableJson(change.value?.[field])))
                throw storagePolicyError("Assigned source segments cannot be added, removed, split, or changed.");
              if (previous.structure?.format === "exchange-view" && previous.structure.editable === false && ["target", "status", "reviewState", "tags", "comment", "comments", "reviewNote"].some(field => stableJson(previous[field]) !== stableJson(change.value?.[field])))
                throw storagePolicyError("Protected assignment content cannot be translated or reviewed.");
              const records = await requestToPromise(tx.objectStore("assignmentRecords").index("projectId").getAll(projectId));
              const recipient = records.find((record) => record.kind === "recipient");
              const origin = Object.entries(recipient?.originMap?.documents || {}).find(([, local]) => local === previous.documentId)?.[0];
              const dispatch = recipient?.files?.find((file) => file.documentId === origin)?.dispatchId;
              if (dispatch && recipient.submissions?.[dispatch]) throw storagePolicyError("This completed file was already returned. Corrections need a new assignment revision.");
            }
          }
          const resourceId = change.store === "resources" ? key : change.value?.resourceId || previous?.resourceId;
          if (resourceId && !readOnlyResources.has(resourceId)) {
            const resource = change.store === "resources" ? previous : await requestToPromise(tx.objectStore("resources").get(resourceId));
            readOnlyResources.set(resourceId, Boolean(resource?.readOnly && resource?.assignmentId));
          }
          if ((previous?.readOnly && previous?.assignmentId) || readOnlyResources.get(resourceId))
            throw storagePolicyError("Supplied assignment resources are read-only. Add a new term proposal instead.");
        }
        if (change.store === "resources") readOnlyResources.delete(key);
        if (change.store === "assignmentRecords" && !change.delete && change.value?.kind === "owner") {
          const next = change.value;
          const owners = await requestToPromise(store.index("projectId").getAll(next.projectId));
          const active = (file) => ["prepared", "sent", "pending"].includes(file.status);
          for (const owner of owners) if (owner.id !== key && owner.kind === "owner" && owner.assignment?.targetLang === next.assignment?.targetLang) {
            if ((owner.files || []).some((file) => active(file) && next.files.some((other) => active(other) && other.documentId === file.documentId)))
              throw new Error("A file already has an active translator for this target language. Supersede its assignment before reassigning it.");
          }
        }
        if(change.store === "segments" && !change.delete && await requestToPromise(tx.objectStore("versionSegments").get(key))) throw storagePolicyError("This segment belongs to a historical source version. Reopen the current file.");
        if (change.assertValue && stableJson(previous) !== stableJson(change.assertValue)) throw new Error("A record changed before this operation. Existing work was preserved.");
        if (change.identicalOrInsert && previous) {
          assertNoGlobalResourceConflicts([change.value], [previous], "Shared resource");
          values.push(previous);
          continue;
        }
        const version = Number(previous?.storageVersion) || 0;
        const expected = expectedVersion ?? change.expectedVersion ?? change.value?.storageVersion ?? 0;
        const deletedVersion = !previous && expected !== 0 ? await requestToPromise(meta.get(`deleted-record:${change.store}:${key}`)) : null;
        const knownLocal = mutation.rebaseLocal && previous?.storageWriter === writerId &&
          knownVersions.get(`${change.store}:${key}`) === version &&
          change.store === "segments" && Number(change.value?.revision || 0) > Number(previous.revision || 0);
        if ((!previous && deletedVersion && expected !== 0 && !change.delete) || (previous && (change.insertOnly || (expected !== version && !knownLocal)))) {
          const error = new Error(`Save conflict in ${change.store} (${redactSensitiveText(String(key)).slice(0, 80)}; expected ${expected}, stored ${version}). Your output was preserved as a conflict copy.`);
          error.name = "StorageConflictError";
          throw error;
        }
        if (change.delete) { store.delete(key); meta.put({ key: `deleted-record:${change.store}:${key}`, value: generation }); values.push(null); }
        else {
          let value = change.store === "projects" ? preserveCompactedDocx(change.value, previous) : change.value;
          if (change.store === "resources") {
            value = { ...value };
            if (previous?.originalFiles?.length && value.originalFiles === undefined) value.originalFiles = previous.originalFiles;
            delete value.originalFileCount;
          }
          const next = { ...value, storageVersion: generation, storageWriter: writerId, storageGeneration: generation };
          store.put(next);
          values.push(next);
        }
        journal.push({ store: change.store, key, before: previous || null, after: values.at(-1) });
      }
      assertCurrent?.();
      touchedResourceIds = [...new Set(journal.filter((change) => ["resources", "tmEntries", "terms", "termConcepts", "termDesignations"].includes(change.store))
        .map((change) => change.store === "resources" ? change.key : (change.after || change.before)?.resourceId).filter(Boolean))];
      for (const resourceId of touchedResourceIds) meta.put({ key: `resource-generation:${resourceId}`, value: generation });
      if (mutation.resourceOperation) {
        const descriptor = mutation.resourceOperation;
        const operations = tx.objectStore("resourceOperations");
        const operation = await requestToPromise(operations.get(descriptor.operationId));
        if (!operation || operation.resourceId !== descriptor.resourceId) throw new Error("Resource operation receipt is unavailable.");
        const receiptId = `${descriptor.operationId}:${descriptor.step}`;
        if (await requestToPromise(operations.get(receiptId))) throw new Error("This resource operation step was already committed.");
        operations.put({ id: receiptId, operationId: descriptor.operationId, resourceId: descriptor.resourceId,
          kind: "batch", step: descriptor.step, generation, changes: [...journal, ...operationChanges], updatedAt: new Date().toISOString() });
        operations.put({ ...operation, applied: Number(operation.applied || 0) + Number(descriptor.count || 1), updatedAt: new Date().toISOString() });
      }
      if (undoReceipt) tx.objectStore("resourceOperations").put({ ...undoReceipt, undone: true, undoGeneration: generation, updatedAt: new Date().toISOString() });
      for (const projectId of projectIds) {
        const contentChanged = journal.some((change) => (change.store === "projects" ? change.key : (change.after || change.before)?.projectId) === projectId &&
          !(change.store === "activityEvents" && (change.after || change.before)?.type === "workspace-save"));
        if (contentChanged) meta.put({ key: `project-content-generation:${projectId}`, value: generation });
        else {
          const [content, previous, observed] = await Promise.all([
            requestToPromise(meta.get(`project-content-generation:${projectId}`)),
            requestToPromise(meta.get(`project-generation:${projectId}`)),
            requestToPromise(meta.get(`project-content-observed-generation:${projectId}`))
          ]);
          // An older writer advances only the legacy generation. Preserve that
          // change before excluding this save event from the content generation.
          if (!content || observed?.value !== previous?.value)
            meta.put({ key: `project-content-generation:${projectId}`, value: Number(previous?.value) || 0 });
        }
        meta.put({ key: `project-generation:${projectId}`, value: generation });
        meta.put({ key: `project-content-observed-generation:${projectId}`, value: generation });
      }
      if (mutation.workspaceImportGuard?.reference) {
        const guard = mutation.workspaceImportGuard;
        const snapshot = await packageSnapshotInTransaction(tx, guard.snapshot.projectId);
        meta.put({ key: packageAcknowledgementKey(snapshot.projectId, guard.reference), snapshot,
          reference: packageReferenceIdentity(guard.reference) });
      }
      assertCurrent?.();
      meta.put({ key: "committed-generation", value: generation });
      tx.objectStore("journal").put({ id: makeId("journal"), generation, projectId: projectIds[0] || "", projectIds,
        createdAt: new Date().toISOString(), changes: journal });
      const nextCatalog = catalog?.value?.version === 1 ? catalogDelta(catalog.value, journal, generation) : null;
      if (nextCatalog) meta.put({ key: CATALOG_KEY, value: nextCatalog });
      await done;
      if (nextCatalog) saveCatalogPreview(nextCatalog);
    } catch (error) {
      try { tx.abort(); } catch { /* Already aborted or completed. */ }
      await done.catch(() => {});
      if (error.name === "StorageConflictError") {
        const conflictTx = strictTransaction(db, ["conflictCopies"]);
        const conflictDone = txDone(conflictTx);
        conflictTx.objectStore("conflictCopies").put({ id: makeId("conflict"), createdAt: new Date().toISOString(), changes });
        await conflictDone;
        window.dispatchEvent?.(new CustomEvent("loopcat-storage-status", { detail: {
          message: error.message,
          code: "conflict",
          recordKeys: changes.filter((change) => AUTHORITATIVE_STORES.includes(change.store))
            .map((change) => JSON.stringify([change.store, change.key ?? change.value?.id]))
        } }));
      }
      throw error;
    }
    changes.forEach((change, index) => {
      if (values[index]) knownVersions.set(`${change.store}:${values[index].id}`, values[index].storageVersion);
    });
    window.dispatchEvent?.(new CustomEvent("loopcat-committed", { detail: { generation, projectIds, resourceIds: touchedResourceIds,
      recordKeys: changes.filter((change) => AUTHORITATIVE_STORES.includes(change.store))
        .map((change) => JSON.stringify([change.store, change.key ?? change.value?.id]))
    } }));
    const resourceChanges = changes.filter((change) => ["resources", "tmEntries", "terms", "termConcepts", "termDesignations"].includes(change.store));
    if (resourceChanges.length) {
      const detail = { sender: writerId, generation,
        resourceIds: touchedResourceIds,
        entryIds: resourceChanges.filter((change) => ["tmEntries", "terms"].includes(change.store)).map((change) => change.key || change.value?.id) };
      window.dispatchEvent?.(new CustomEvent("loopcat-resources-changed", { detail: { ...detail, external: false } }));
      try { resourceChannel?.postMessage(detail); } catch { /* A closing window must not turn a committed save into a failure. */ }
    }
    return { generation, values };
  }

  async function put(storeName, value, options = {}) {
    throwIfAborted(options.signal);
    if (AUTHORITATIVE_STORES.includes(storeName)) {
      return (await commitMutation(null, null, { changes: [{ store: storeName, value }], rebaseLocal: true }, options)).values[0];
    }
    const db = await openDatabase();
    throwIfAborted(options.signal);
    const tx = db.transaction(storeName, "readwrite");
    cancelTransaction(tx, options.signal);
    tx.objectStore(storeName).put(value);
    await txDone(tx);
    return value;
  }

  async function putIfRevisionNotOlder(storeName, value, revisionField = "revision", options = {}) {
    throwIfAborted(options.signal);
    if (AUTHORITATIVE_STORES.includes(storeName)) {
      return { value: await put(storeName, value, options), stale: false };
    }
    const db = await openDatabase();
    throwIfAborted(options.signal);
    const tx = db.transaction(storeName, "readwrite");
    cancelTransaction(tx, options.signal);
    const store = tx.objectStore(storeName);
    let saved = value;
    let stale = false;
    await new Promise((resolve, reject) => {
      const read = store.get(value.id);
      read.onsuccess = () => {
        const existing = read.result;
        const existingRevision = Number(existing?.[revisionField] || 0);
        const nextRevision = Number(value?.[revisionField] || 0);
        if (existing && existingRevision > nextRevision) {
          saved = existing;
          stale = true;
          resolve(undefined);
          return;
        }
        store.put(value);
        resolve(undefined);
      };
      read.onerror = () => reject(read.error);
    });
    await txDone(tx);
    return { value: saved, stale };
  }

  async function bulkPutIfRevisionNotOlder(storeName, values = [], revisionField = "revision", options = {}) {
    throwIfAborted(options.signal);
    if (!values.length) return { values: [], staleIndexes: [] };
    if (AUTHORITATIVE_STORES.includes(storeName)) return { values: await bulkPut(storeName, values, options), staleIndexes: [] };
    const db = await openDatabase();
    throwIfAborted(options.signal);
    const tx = db.transaction(storeName, "readwrite");
    cancelTransaction(tx, options.signal);
    const store = tx.objectStore(storeName);
    const saved = new Array(values.length);
    const staleIndexes = [];

    await Promise.all(
      values.map(
        (value, index) =>
          new Promise((resolve, reject) => {
            const read = store.get(value.id);
            read.onsuccess = () => {
              const existing = read.result;
              const existingRevision = Number(existing?.[revisionField] || 0);
              const nextRevision = Number(value?.[revisionField] || 0);
              if (existing && existingRevision > nextRevision) {
                saved[index] = existing;
                staleIndexes.push(index);
                resolve(undefined);
                return;
              }
              const write = store.put(value);
              write.onsuccess = () => {
                saved[index] = value;
                resolve(undefined);
              };
              write.onerror = () => reject(write.error);
            };
            read.onerror = () => reject(read.error);
          })
      )
    );

    await txDone(tx);
    return { values: saved, staleIndexes };
  }

  async function bulkPut(storeName, values, options = {}) {
    throwIfAborted(options.signal);
    if (AUTHORITATIVE_STORES.includes(storeName)) {
      return (await commitMutation(null, null, {
        changes: values.map((value, i) => ({ store: storeName, value, ...(options.expectedRows ? { assertValue: options.expectedRows[i] } : {}) })),
        snapshots: options.snapshots || [], rebaseLocal: !options.expectedRows
      }, options)).values;
    }
    const db = await openDatabase();
    throwIfAborted(options.signal);
    const tx = db.transaction(storeName, "readwrite");
    cancelTransaction(tx, options.signal);
    const store = tx.objectStore(storeName);
    values.forEach((value) => store.put(value));
    await txDone(tx);
    return values;
  }

  async function writeSegmentStructureAtomically({ segments = [], deleteSegmentIds = [] } = {}) {
    const ids = new Set();
    for (const segment of segments) {
      if (!segment?.id || ids.has(segment.id)) throw new Error("Every structural segment requires a unique ID.");
      ids.add(segment.id);
    }
    if (deleteSegmentIds.some((id) => ids.has(id))) throw new Error("A structural segment cannot be written and deleted in the same transaction.");
    const deleted = (await getMany("segments", [...new Set(deleteSegmentIds)])).filter(Boolean);
    const result = await commitMutation(null, null, { rebaseLocal: true, changes: [
      ...segments.map((value) => ({ store: "segments", value })),
      ...deleted.map((value) => ({ store: "segments", value, delete: true }))
    ] });
    return { segments: result.values.slice(0, segments.length), deletedSegmentIds: [...new Set(deleteSegmentIds)] };
  }

  function deleteWhereInStore(store, predicate) {
    return new Promise((resolve, reject) => {
      const request = store.openCursor();
      request.onsuccess = () => {
        try {
          const cursor = request.result;
          if (!cursor) {
            resolve(undefined);
            return;
          }
          if (predicate(cursor.value)) cursor.delete();
          cursor.continue();
        } catch (error) {
          try {
            store.transaction.abort();
          } catch {
            // The transaction may already be aborting; the original error is the useful one.
          }
          reject(error);
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  async function writeStoresAtomically(recordsByStore, options = {}) {
    throwIfAborted(options.signal);
    const storeNames = Object.keys(recordsByStore).filter((storeName) => recordsByStore[storeName]);
    if (!storeNames.length) return recordsByStore;
    const changes = storeNames.flatMap((store) =>
      recordsByStore[store].map((value) => ({ store, key: value.id ?? value.key, value })));
    const committed = await commitMutation(null, null, { changes, rebaseLocal: true }, options);
    let valueIndex = 0;
    return Object.fromEntries(storeNames.map((storeName) => [
      storeName,
      recordsByStore[storeName].map(() => committed.values[valueIndex++])
    ]));
  }

  async function replaceStoresAtomically(recordsByStore) {
    const storeNames = Object.keys(recordsByStore).filter((storeName) => recordsByStore[storeName]);
    if (!storeNames.length) return recordsByStore;
    return await withWorkspaceBarrier(async ({ token }) => {
      const rollback = await createCheckpoint("pre-restore");
      const db = await openDatabase();
      const restoreStageId = makeId("restore-image");
      const tx = strictTransaction(db, [...new Set([...storeNames, "ownershipLeases", "journal", "appMeta", "restoreStaging"])]);
      const done = txDone(tx);
      try {
        const lease = await requestToPromise(tx.objectStore("ownershipLeases").get("workspace"));
        if (lease?.owner !== writerId || lease.token !== token || lease.expiresAt <= Date.now()) throw new Error("Restore ownership expired; retry restore.");
        const meta = tx.objectStore("appMeta");
        const previous = await requestToPromise(meta.get("committed-generation"));
        const generation = (Number(previous?.value) || 0) + 1;
        storeNames.forEach((storeName) => {
          const store = tx.objectStore(storeName);
          store.clear();
          (recordsByStore[storeName] || []).forEach((value) => store.put(AUTHORITATIVE_STORES.includes(storeName)
            ? { ...value, storageVersion: generation, storageWriter: writerId, storageGeneration: generation } : value));
          if (AUTHORITATIVE_STORES.includes(storeName)) for (const value of recordsByStore[storeName] || []) {
            tx.objectStore("restoreStaging").put({ id: `${restoreStageId}:record:${storeName}:${JSON.stringify(value.id)}`, store: storeName, value });
          }
        });
        tx.objectStore("restoreStaging").put({ id: restoreStageId, journalPinned: true, format: 2 });
        invalidateCatalog(tx);
        meta.put({ key: "committed-generation", value: generation });
        meta.put({ key: "package-restore-epoch", value: makeId("restore-epoch") });
        tx.objectStore("journal").put({ id: makeId("restore"), generation, createdAt: new Date().toISOString(),
          type: "restore", mode: "replace", restoreStageId, rollbackCheckpoint: rollback.id });
        await done;
        knownVersions.clear();
        return recordsByStore;
      } catch (error) {
        try { tx.abort(); } catch { /* Retain original error. */ }
        await done.catch(() => {});
        throw error;
      }
    });
  }

  async function deleteStoresWhereAtomically(predicatesByStore) {
    const changes = [];
    for (const [store, predicate] of Object.entries(predicatesByStore)) {
      if (typeof predicate !== "function") continue;
      for (const value of await getAll(store)) if (predicate(value)) changes.push({ store, value, delete: true });
    }
    if (changes.length) await commitMutation(null, null, { changes, rebaseLocal: true });
    return predicatesByStore;
  }

  async function moveProjectToTrash(projectId, trashEntry) {
    const project = await get("projects", projectId);
    if (!project) throw new Error("Project no longer exists.");
    const assignments = await getAllByIndex("assignmentRecords", "projectId", projectId);
    trashEntry.payload = { ...trashEntry.payload, assignmentRecords: assignments };
    await commitMutation(null, null, { rebaseLocal: true, assignmentOperation: "trash-project", snapshots: [{store:"assignmentRecords",index:"projectId",value:projectId,records:assignments}], changes: [
      { store: "trashEntries", value: trashEntry },
      { store: "assignmentRecords", projectId, where: { projectId } },
      { store: "segments", projectId, where: { projectId } },
      { store: "activityEvents", projectId, where: { projectId } },
      { store: "projects", value: project, delete: true }
    ] });
    return trashEntry;
  }

  async function moveProjectDocumentToTrash(project, documentId, trashEntry) {
    const result = await commitMutation(null, null, { snapshots: [{store:"segments",index:"projectId",value:project.id,where:{documentId},records:trashEntry.payload.segments}], changes: [
      { store: "trashEntries", value: trashEntry },
      { store: "projects", value: project },
      ...trashEntry.payload.segments.map(segment=>({store:"segments",key:segment.id,delete:true,expectedVersion:segment.storageVersion||0,projectId:project.id}))
    ] });
    Object.assign(project, result.values[1]);
    return trashEntry;
  }

  async function restoreTrashRecords({ entryId, project = null, segments = [], activityEvents = [] }) {
    const entry = await get("trashEntries", entryId);
    const existing = project && await get("projects", project.id);
    if (existing && entry?.entityType !== "document" && entry?.entityType !== "project-document") throw new Error("Project already exists. The Trash item was preserved.");
    const reordered=[];
    if(existing) {
      const current=await getAllByIndex("segments","projectId",project.id);
      const incoming=new Set(segments.map(s=>s.id));let ordinal=0;
      for(const document of project.documents || []) for(const row of [...current,...segments].filter(s=>s.documentId===document.id).sort((a,b)=>a.index-b.index)) {
        if(incoming.has(row.id))row.index=ordinal;
        else if(row.index!==ordinal)reordered.push({store:"segments",value:{...row,index:ordinal}});
        ordinal++;
      }
      if(project.storageVersion!==existing.storageVersion)throw new Error("The project changed while restoring the file. Retry from Trash.");
    }
    const assignments = entry?.entityType === "project" ? entry.payload?.assignmentRecords || [] : [];
    if (entry?.entityType === "project") assertAssignmentGraph([project], assignments);
    await commitMutation(null, null, { ...(entry?.entityType === "project" ? {assignmentOperation:"restore-project"} : {}), changes: [
      ...reordered,
      ...(project ? [{ store: "projects", value: { ...project, storageVersion: existing?.storageVersion || 0 }, insertOnly: !existing }] : []),
      ...segments.map((value) => ({ store: "segments", value: { ...value, storageVersion: 0 }, insertOnly: true })),
      ...activityEvents.map((value) => ({ store: "activityEvents", value: { ...value, storageVersion: 0 }, insertOnly: true })),
      ...assignments.map((value) => ({ store: "assignmentRecords", value: { ...value, storageVersion: 0 }, insertOnly: true })),
      ...(entry ? [{ store: "trashEntries", value: entry, delete: true }] : [])
    ] });
    return { project, segments, activityEvents };
  }

  function resourceTrashStorageConfig(resourceType) {
    if (resourceType === "tm") {
      return {
        entityStore: "tmEntries",
        indexStore: "tmTokenIndex",
        indexRecordId: "tmEntryId",
        nameField: "tmName",
        metaPrefix: TM_INDEX_META_PREFIX
      };
    }
    if (resourceType === "tb") {
      return {
        entityStore: "terms",
        indexStore: "termTokenIndex",
        indexRecordId: "termId",
        nameField: "termBaseName",
        metaPrefix: TERM_INDEX_META_PREFIX
      };
    }
    throw new Error(`Unsupported Trash resource type: ${resourceType}`);
  }

  function resourceTrashPayload(trashEntry, config) {
    const records = Array.isArray(trashEntry?.payload?.records) ? trashEntry.payload.records : [];
    if (!records.length) throw new Error("The resource Trash item has no records to preserve.");
    assertUniqueRecordIds(records, "Resource Trash records");
    records.forEach((record) => {
      if (!record?.id || !record?.[config.nameField]) {
        throw new Error("The resource Trash item is missing required record metadata.");
      }
    });
    return records;
  }

  async function moveResourceRecordsToTrash(resourceType, trashEntry) {
    const config = resourceTrashStorageConfig(resourceType);
    const records = resourceTrashPayload(trashEntry, config);
    await commitMutation(null, null, { changes: [
      { store: "trashEntries", value: trashEntry, insertOnly: true },
      ...records.map((value) => ({ store: config.entityStore, value, delete: true, assertValue: value })),
      ...records.map((value) => ({ store: config.indexStore, where: { [config.indexRecordId]: value.id } })),
      ...[...new Set(records.map(languagePairOf))].map((languagePair) => ({ store: "appMeta", key: config.metaPrefix + languagePair,
        value: { key: config.metaPrefix + languagePair, languagePair, dirty: true, updatedAt: new Date().toISOString() } }))
    ] });
    return trashEntry;
  }

  async function restoreResourceTrashRecords(entryId) {
    const entry = await get("trashEntries", entryId);
    if (!entry) throw new Error("Trash item no longer exists.");
    const config = resourceTrashStorageConfig(entry.resourceType);
    const records = resourceTrashPayload(entry, config);
    await commitMutation(null, null, {
      guards: ["translation-memory", "termbase"].includes(entry.entityType) ? [{ store: config.entityStore,
        index: config.nameField, value: entry.resourceName, languagePair: entry.languagePair }] : [],
      changes: [
        ...records.map((value) => ({ store: config.entityStore, value: { ...value, storageVersion: 0 }, insertOnly: true })),
        ...[...new Set(records.map(languagePairOf))].map((languagePair) => ({ store: "appMeta", key: config.metaPrefix + languagePair,
          value: { key: config.metaPrefix + languagePair, languagePair, dirty: true, updatedAt: new Date().toISOString() } })),
        { store: "trashEntries", value: entry, delete: true }
      ]
    });
    return entry;
  }

  function assertFileHistoryGraph(projects, segments, history) {
    projectDocumentIdMap(projects, "Project history");
    const trash=history.trashEntries || [];
    const parents=new Map([...projects,...trash.filter(e=>e.entityType==="project").map(e=>e.payload?.project).filter(Boolean)].map(p=>[p.id,p]));
    const versions=new Map((history.documentVersions || []).map(v=>[v.id,v]));
    const liveIds=new Set([...segments,...trash.flatMap(e=>e.payload?.segments || [])].map(s=>s.id));
    const counts=new Map();
    const files=new Map();
    for(const project of parents.values())for(const document of project.documents || [])files.set(project.id+"\u0000"+document.id,document);
    for(const entry of trash)if(entry.entityType==="document" && entry.payload?.documentInfo)files.set(entry.projectId+"\u0000"+entry.entityId,entry.payload.documentInfo);
    for(const version of versions.values()) {
      if(!parents.has(version.projectId) || !version.documentId || version.documentInfo?.id!==version.documentId || !Number.isInteger(version.version) || version.version<1) throw new Error("Invalid historical file version.");
      const head=files.get(version.projectId+"\u0000"+version.documentId);
      if(head && (head.sourceVersionId===version.id || (head.sourceRevision && version.version>=head.sourceRevision)))throw new Error("A historical version conflicts with the current file head.");
    }
    for(const segment of history.versionSegments || []) {
      const version=versions.get(segment.sourceVersionId);
      if(!version || version.projectId!==segment.projectId || version.documentId!==segment.documentId || liveIds.has(segment.id)) throw new Error("Historical segments must belong to an archived version and remain separate from current segments.");
      counts.set(version.id,(counts.get(version.id)||0)+1);
    }
    for(const version of versions.values()) if(version.segmentCount!==(counts.get(version.id)||0)) throw new Error("A historical file version is missing segments.");
    for(const receipt of history.fileLifecycleReceipts || []) if(!parents.has(receipt.projectId)) throw new Error("A file action receipt belongs to an unknown project.");
    assertAssignmentGraph([...parents.values()], [...(history.assignmentRecords || []), ...trash.flatMap(entry=>entry.payload?.assignmentRecords || [])]);
  }

  let exchangeBackupValidator;
  async function checkStoredResource(resource) {
    if (resource?.originalFiles === undefined) return;
    const verify = window.CatHan.verifyResourceOriginals;
    if (!verify) throw new Error("Open this backup with a version of LoopCAT that supports original resource files.");
    await verify(resource);
  }

  function setExchangeBackupValidator(validate) {
    if (typeof validate !== "function") throw new TypeError("Exchange backup validation requires a function.");
    exchangeBackupValidator = validate;
  }

  function needsExchangeValidation(row) {
    return row.wirePackage || row.package?.project?.spelling !== undefined || row.spellingBaseline !== undefined ||
      row.spellingClaims !== undefined || row.files?.some(file => file?.returnedFile?.spellingAdditions !== undefined) ||
      Object.values(row.submissions || {}).some(file => file?.spellingAdditions !== undefined);
  }

  async function assertExchangeBackup(projects, segments, history) {
    const trash = history.trashEntries || [];
    const allProjects = [...projects, ...trash.filter(row => row.entityType === "project").map(row => row.payload?.project).filter(Boolean)];
    const records = [...(history.assignmentRecords || []), ...trash.flatMap(row => row.payload?.assignmentRecords || [])];
    const exchange = records.some(needsExchangeValidation) || allProjects.some(project => project.assignmentContext?.exchangeVersion === 2 ||
        Object.values(project.localizationStructures || {}).some(value => value?.exchangeSource));
    const dictionaries = exchange ? [] : allProjects.filter(project => project.spelling !== undefined)
      .map(({ id, spelling }) => ({ id, spelling }));
    if (!exchange && !dictionaries.length) return;
    const validate = exchangeBackupValidator;
    if (!validate) throw new Error("Update Loopcat to restore this translation-package backup.");
    if (!exchange) return validate({ projects: dictionaries, segments: [], records: [] });
    await validate({ projects: allProjects, segments: [...segments, ...trash.flatMap(row => row.payload?.segments || [])], records });
  }

  async function assertStagedExchangeBackup(id) {
    // Read one project's exchange graph at a time. Ordinary backup rows remain streamed.
    const candidates = new Set();
    const dictionaries = [];
    let words = 0;
    for await (const row of stagingRows(id)) {
      if (row.store === "assignmentRecords" && needsExchangeValidation(row.value)) candidates.add(row.value.projectId);
      if (row.store === "projects" && (row.value.assignmentContext?.exchangeVersion === 2 ||
          Object.values(row.value.localizationStructures || {}).some(value => value?.exchangeSource))) candidates.add(row.value.id);
      else if (row.store === "projects" && row.value.spelling !== undefined) {
        // Validate standalone dictionaries in bounded batches without loading their segment graphs.
        dictionaries.push({ id: row.value.id, spelling: row.value.spelling });
        if (Array.isArray(row.value.spelling?.words)) words += row.value.spelling.words.length;
        if (dictionaries.length >= 128 || words >= 50000) {
          await assertExchangeBackup(dictionaries, [], {});
          dictionaries.length = 0;
          words = 0;
        }
      }
      if (row.store === "trashEntries") await assertExchangeBackup([], [], { trashEntries: [row.value] });
    }
    if (dictionaries.length) await assertExchangeBackup(dictionaries, [], {});
    for (const projectId of candidates) {
      const projects = [], segments = [], assignmentRecords = [];
      for await (const row of stagingRows(id)) {
        if (row.store === "projects" && row.value.id === projectId) projects.push(row.value);
        if (row.value.projectId !== projectId) continue;
        if (row.store === "segments") segments.push(row.value);
        if (row.store === "assignmentRecords") assignmentRecords.push(row.value);
      }
      await assertExchangeBackup(projects, segments, { assignmentRecords });
    }
  }

  function assignmentGraphRecord(record) {
    return { id: record.id, kind: record.kind, projectId: record.projectId, assignment: record.assignment,
      package: record.package ? { id: record.package.id, app: record.package.app, type: record.package.type, version: record.package.version, assignment: record.package.assignment, project: { id: record.package.project?.id } } : undefined,
      packageId: record.packageId, originMap: record.originMap, files: record.files?.map(file=>({documentId:file.documentId,dispatchId:file.dispatchId})) };
  }

  function assertAssignmentGraph(projects, records) {
    const parents = new Map(projects.map(project=>[project.id,project]));
    const kinds = new Set(["owner", "recipient", "term-proposal", "merge-receipt", "term-receipt", "tm-review"]);
    for (const row of records) {
      if (!row || !row.id || !parents.has(row.projectId) || !kinds.has(row.kind)) throw new Error("Assignment records must belong to an existing project and have a supported kind.");
      if (row.package !== undefined && (row.kind !== "owner" || row.package?.app !== APP_NAME || row.package?.type !== "translation-package" || row.package?.version !== 1)) throw new Error("Only an owner assignment may contain its original translation package.");
      if (["owner", "recipient"].includes(row.kind) && (!row.assignment?.id || !Number.isSafeInteger(row.assignment.revision) || row.assignment.revision < 1 || !Array.isArray(row.files))) throw new Error("Assignment identity, revision and files are required.");
      if (row.kind === "owner" && (row.assignment.projectId !== row.projectId || row.package?.project?.id !== row.projectId || row.package?.assignment?.id !== row.assignment.id || !row.package?.id)) throw new Error("Owner assignment baseline belongs to a different project.");
      if (row.kind === "recipient") {
        const project = parents.get(row.projectId);
        if (project.assignmentContext?.role !== "translator" || project.assignmentContext.assignmentId !== row.assignment.id || !row.packageId || !row.originMap?.documents || !row.originMap?.segments) throw new Error("Recipient assignment binding is incomplete.");
        const documentIds = new Set((project.documents || []).map(document=>document.id));
        if (Object.values(row.originMap.documents).some(id=>!documentIds.has(id))) throw new Error("Recipient assignment refers to a missing local document.");
      }
    }
    for (const project of projects) if (project.assignmentContext?.role === "translator" && !records.some(row=>row.kind === "recipient" && row.projectId === project.id && row.assignment?.id === project.assignmentContext.assignmentId)) throw new Error("Translator project is missing its assignment binding.");
  }

  async function importProjectPackageRecords({
    project,
    segments = [],
    resources = [],
    tmEntries = [],
    tmContributions = [],
    terms = [],
    termConcepts = [],
    termDesignations = [],
    activityEvents = [],
    replaceProjectId = "",
    documentVersions = [], versionSegments = [], fileLifecycleReceipts = [], trashEntries = [], assignmentRecords = [], workspaceImportGuard = null
  }) {
    const portableContext = createPortableSanitizerContext();
    const importedProject = sanitizePortableValue(project || {}, "", [], portableContext);
    await window.CatHan.verifyDocumentOriginals?.(importedProject);
    const importedSegments = portableRecordArray(segments, "Project package segments", portableContext);
    const historyRecords = Object.fromEntries(Object.entries({documentVersions,versionSegments,fileLifecycleReceipts,trashEntries,assignmentRecords}).map(([name,rows])=>[name,portableRecordArray(rows,name,portableContext)]));
    assertFileHistoryGraph([importedProject],importedSegments,historyRecords);
    for (const version of historyRecords.documentVersions) await window.CatHan.verifyDocumentOriginals?.(version);
    await assertExchangeBackup([importedProject], importedSegments, historyRecords);
    const historyChanges=[];
    for(const [store,rows] of Object.entries(historyRecords)) { assertUniqueRecordIds(rows,store); if(rows.some(row=>row.projectId!==importedProject.id)) throw new Error("Historical records belong to another project."); const existing = await getAllByIndex(store,"projectId",importedProject.id); if(replaceProjectId) for(const row of existing) historyChanges.push({store,key:row.id,delete:true,expectedVersion:row.storageVersion||0,projectId:replaceProjectId}); for(const row of rows) historyChanges.push({store,value:{...row,storageVersion:0},insertOnly:true}); }
    const importedResources = portableRecordArray(resources, "Project package resources", portableContext);
    for (const resource of importedResources) await checkStoredResource(resource);
    const importedTmEntries = portableRecordArray(tmEntries, "Project package TM resources", portableContext);
    const importedTmContributions = portableRecordArray(
      tmContributions,
      "Project package TM contributions",
      portableContext
    );
    const importedTerms = portableRecordArray(terms, "Project package termbase resources", portableContext);
    const importedTermConcepts = portableRecordArray(termConcepts, "Project package term concepts", portableContext);
    const importedTermDesignations = portableRecordArray(
      termDesignations,
      "Project package term designations",
      portableContext
    );
    const importedActivityEvents = portableRecordArray(
      activityEvents,
      "Project package activity events",
      portableContext
    );
    if (!importedProject?.id) throw new Error("Project package is missing project metadata.");
    assertUniqueRecordIds([importedProject], "Project package project");
    assertUniqueRecordIds(importedSegments, "Project package segments");
    assertUniqueRecordIds(importedResources, "Project package resources");
    assertUniqueRecordIds(importedTmEntries, "Project package TM resources");
    assertUniqueRecordIds(importedTmContributions, "Project package TM contributions");
    assertUniqueRecordIds(importedTerms, "Project package termbase resources");
    assertUniqueRecordIds(importedTermConcepts, "Project package term concepts");
    assertUniqueRecordIds(importedTermDesignations, "Project package term designations");
    assertUniqueRecordIds(importedActivityEvents, "Project package activity events");
    assertPackageRecordsBelongToProject(importedProject, importedSegments, importedActivityEvents);
    const [
      _segmentKeysToDelete,
      _activityKeysToDelete,
      existingProject,
      existingSegments,
      existingActivityEvents,
      existingResources,
      existingTmEntries,
      existingTmContributions,
      existingTerms,
      existingTermConcepts,
      existingTermDesignations
    ] = replaceProjectId
      ? await Promise.all([
          Promise.resolve([]),
          Promise.resolve([]),
          get("projects", importedProject.id),
          getMany("segments", importedSegments.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("activityEvents", importedActivityEvents.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("resources", importedResources.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("tmEntries", importedTmEntries.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("tmContributions", importedTmContributions.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("terms", importedTerms.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("termConcepts", importedTermConcepts.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("termDesignations", importedTermDesignations.map((record) => record.id)).then((records) => records.filter(Boolean))
        ])
      : await Promise.all([
          Promise.resolve([]),
          Promise.resolve([]),
          get("projects", importedProject.id),
          getMany("segments", importedSegments.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("activityEvents", importedActivityEvents.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("resources", importedResources.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("tmEntries", importedTmEntries.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("tmContributions", importedTmContributions.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("terms", importedTerms.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("termConcepts", importedTermConcepts.map((record) => record.id)).then((records) => records.filter(Boolean)),
          getMany("termDesignations", importedTermDesignations.map((record) => record.id)).then((records) => records.filter(Boolean))
        ]);
    if (existingProject && existingProject.id !== replaceProjectId) {
      throw new Error(`Project ID ${importedProject.id} already exists locally.`);
    }
    assertNoProjectScopedCollisions(importedSegments, existingSegments, "Segment", replaceProjectId);
    assertNoProjectScopedCollisions(importedActivityEvents, existingActivityEvents, "Activity event", replaceProjectId);
    assertNoProjectScopedCollisions(importedTmContributions, existingTmContributions, "TM contribution", replaceProjectId);
    assertNoGlobalResourceConflicts(importedResources, existingResources, "Resource");
    assertNoGlobalResourceConflicts(importedTmEntries, existingTmEntries, "TM resource");
    assertNoGlobalResourceConflicts(importedTerms, existingTerms, "Termbase resource");
    assertNoGlobalResourceConflicts(importedTermConcepts, existingTermConcepts, "Term concept");
    assertNoGlobalResourceConflicts(importedTermDesignations, existingTermDesignations, "Term designation");
    const byId = (records) => new Map(records.map((record) => [record.id, record]));
    const segmentVersions = byId(existingSegments);
    const eventVersions = byId(existingActivityEvents);
    const existingResourceRecords = byId(existingResources);
    const existingTm = byId(existingTmEntries);
    const contributionVersions = byId(existingTmContributions);
    const existingTb = byId(existingTerms);
    const existingConceptRecords = byId(existingTermConcepts);
    const existingDesignationRecords = byId(existingTermDesignations);
    const changes = [
      ...historyChanges,
      ...(replaceProjectId ? [
        { store: "segments", projectId: replaceProjectId, where: { projectId: replaceProjectId }, excludeIds: importedSegments.map((record) => record.id) },
        { store: "activityEvents", projectId: replaceProjectId, where: { projectId: replaceProjectId }, excludeIds: importedActivityEvents.map((record) => record.id) },
        { store: "tmContributions", projectId: replaceProjectId, where: { projectId: replaceProjectId }, excludeIds: importedTmContributions.map((record) => record.id) }
      ] : []),
      { store: "projects", value: { ...importedProject, storageVersion: existingProject?.storageVersion || 0 }, insertOnly: !existingProject },
      ...importedSegments.map((value) => ({ store: "segments", value: { ...value, storageVersion: segmentVersions.get(value.id)?.storageVersion || 0 }, insertOnly: !segmentVersions.has(value.id) })),
      ...importedActivityEvents.map((value) => ({ store: "activityEvents", value: { ...value, storageVersion: eventVersions.get(value.id)?.storageVersion || 0 }, insertOnly: !eventVersions.has(value.id) })),
      ...importedResources.map((value) => ({ store: "resources", value, identicalOrInsert: true, assertValue: existingResourceRecords.get(value.id) })),
      ...importedTmEntries.map((value) => ({ store: "tmEntries", value, identicalOrInsert: true, assertValue: existingTm.get(value.id) })),
      ...importedTmContributions.map((value) => ({ store: "tmContributions", value: { ...value, storageVersion: contributionVersions.get(value.id)?.storageVersion || 0 }, insertOnly: !contributionVersions.has(value.id) })),
      ...importedTerms.map((value) => ({ store: "terms", value, identicalOrInsert: true, assertValue: existingTb.get(value.id) })),
      ...importedTermConcepts.map((value) => ({ store: "termConcepts", value, identicalOrInsert: true, assertValue: existingConceptRecords.get(value.id) })),
      ...importedTermDesignations.map((value) => ({ store: "termDesignations", value, identicalOrInsert: true, assertValue: existingDesignationRecords.get(value.id) }))
    ];
    await serializeMutation(async () => {
      if (replaceProjectId) {
        if (await acquireProject(replaceProjectId) === null) throw new Error("Project is read-only in this window.");
        await createCheckpoint("pre-restore");
      }
      await commitMutationNow(null, null, { changes, assignmentOperation: "restore-project-package", workspaceImportGuard });
    });
    await ensureResourceMigration(await openDatabase());
    return {
      project: importedProject,
      segments: importedSegments,
      resources: importedResources,
      tmEntries: importedTmEntries,
      tmContributions: importedTmContributions,
      terms: importedTerms,
      termConcepts: importedTermConcepts,
      termDesignations: importedTermDesignations,
      activityEvents: importedActivityEvents
    };
  }

  async function get(storeName, key) {
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    return requestToPromise(tx.objectStore(storeName).get(key));
  }

  async function getMany(storeName, keys = []) {
    if (!keys.length) return [];
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    return Promise.all(keys.map((key) => requestToPromise(store.get(key))));
  }

  async function getAll(storeName) {
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    return requestToPromise(tx.objectStore(storeName).getAll());
  }

  async function getAllByIndex(storeName, indexName, value) {
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    const index = tx.objectStore(storeName).index(indexName);
    return requestToPromise(index.getAll(value));
  }

  async function getAllByIndexMany(storeName, indexName, values = [], limit = undefined) {
    if (!values.length) return [];
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    const index = tx.objectStore(storeName).index(indexName);
    return Promise.all(values.map((value) => requestToPromise(index.getAll(value, limit))));
  }

  // Use one read snapshot and bounded windows. IndexedDB does a round-trip
  // for every cursor continuation, which is too slow for a rare substring.
  // Only release records in scope to the caller, in stable primary-key order.
  async function visitTmRows({ resourceId, languagePair, after, signal }, visit) {
    const db = await openDatabase();
    if (signal?.aborted) return;
    const tx = db.transaction("tmEntries", "readonly");
    const store = tx.objectStore("tmEntries");
    const field = resourceId ? "resourceId" : "languagePair";
    const index = store.index(field);
    const key = resourceId || languagePair;
    const only = IDBKeyRange.only(key);
    // The usual first page needs neither a full scan nor a key list.
    if (!after) {
      const first = await requestToPromise(index.getAll(only, 128));
      for (const row of first) if (signal?.aborted || visit(row) === false) return;
      if (first.length < 128) return;
      after = first.at(-1).id;
    }
    let size = 128;
    let seek = false;
    while (!signal?.aborted) {
      let start = after;
      // Jump over gaps between resources, including noncontiguous keys.
      if (seek) {
        const request = index.openKeyCursor(only);
        let cursor = await requestToPromise(request);
        if (cursor && cursor.primaryKey < after) {
          cursor.continuePrimaryKey(key, after);
          cursor = await requestToPromise(request);
        }
        if (!cursor) return;
        start = cursor.primaryKey;
      }
      const rows = await requestToPromise(store.getAll(IDBKeyRange.lowerBound(start, start === after), size));
      if (!rows.length) return;
      let inScope = 0;
      for (const row of rows) {
        if (row[field] !== key) continue;
        if (signal?.aborted || visit(row) === false) return;
        inScope++;
      }
      if (rows.length < size) return;
      after = rows.at(-1).id;
      seek = inScope < size / 8;
      size = 1024;
    }
  }

  async function countByIndex(storeName, indexName, value) {
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readonly");
    const index = tx.objectStore(storeName).index(indexName);
    return requestToPromise(index.count(value));
  }

  async function deleteByKey(storeName, key) {
    if (AUTHORITATIVE_STORES.includes(storeName)) {
      const value = await get(storeName, key);
      if (!value) return;
      await commitMutation(null, null, { changes: [{ store: storeName, key, value, delete: true }], rebaseLocal: true });
      return;
    }
    const db = await openDatabase();
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    await txDone(tx);
  }

  async function deleteWhere(storeName, predicate) {
    return await deleteStoresWhereAtomically({ [storeName]: predicate });
  }

  async function deleteProjectRecords(projectId) {
    if (!projectId) throw new Error("Project ID is required for deletion.");
    const project = await get("projects", projectId);
    await commitMutation(null, null, { rebaseLocal: true, assignmentOperation: "delete-project", changes: [
      { store: "segments", projectId, where: { projectId } },
      { store: "activityEvents", projectId, where: { projectId } },
      { store: "assignmentRecords", projectId, where: { projectId } },
      { store: "documentVersions", projectId, where: { projectId } },
      { store: "versionSegments", projectId, where: { projectId } },
      { store: "fileLifecycleReceipts", projectId, where: { projectId } },
      ...(project ? [{ store: "projects", value: project, delete: true }] : [])
    ] });
  }

  async function updateProjectAndDeleteDocumentSegments(project, documentId) {
    if (!project?.id) throw new Error("Project metadata is required for file deletion.");
    if (!documentId) throw new Error("Document ID is required for file deletion.");
    const result = await commitMutation(null, null, { rebaseLocal: true, changes: [
      { store: "projects", value: project },
      { store: "segments", projectId: project.id, where: { projectId: project.id, documentId } }
    ] });
    return result.values[0];
  }

  async function updateProjectAndPutSegments(project, segments = []) {
    if (!project?.id) throw new Error("Project metadata is required for segment import.");
    const result = await commitMutation(null, null, { rebaseLocal: true, changes: [
      { store: "projects", value: project }, ...segments.map((value) => ({ store: "segments", value }))
    ] });
    return { project: result.values[0], segments: result.values.slice(1) };
  }

  async function recordActivityEvent(activity = {}, options = {}) {
    if (!activity?.type) return null;
    const event = localActivityEventRecord(activity);
    return await put("activityEvents", event, options);
  }

  async function listActivityEvents(projectId) {
    const events = projectId
      ? await getAllByIndex("activityEvents", "projectId", projectId)
      : await getAll("activityEvents");
    return events.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }

  async function readProjectCacheStamp() {
    const db = await openDatabase();
    const tx = db.transaction("appMeta", "readonly");
    const done = txDone(tx);
    const meta = tx.objectStore("appMeta");
    const [generation, epoch] = await Promise.all([
      requestToPromise(meta.get("committed-generation")),
      requestToPromise(meta.get("catalog-epoch"))
    ]);
    await done;
    return JSON.stringify([DB_NAME, LOCAL_WORKSPACE_ID, generation?.value || 0, epoch?.value || ""]);
  }

  async function getAssignmentPreviewSnapshot(projectId) {
    await mutationTail;
    const db = await openDatabase();
    const tx = db.transaction(["projects", "segments"], "readonly");
    const done = txDone(tx);
    const [project, segments] = await Promise.all([
      requestToPromise(tx.objectStore("projects").get(projectId)),
      requestToPromise(tx.objectStore("segments").index("projectId").getAll(projectId))
    ]);
    await done;
    return { project, segments };
  }

  // Preparation needs the live source and resource records, but no backups,
  // previous packages, history, search indexes, or other projects' libraries.
  async function getAssignmentPackageSnapshot(projectId, resourceIds) {
    await mutationTail;
    const db = await openDatabase();
    const stores = ["projects", "segments", "resources", "tmEntries", "terms", "termConcepts", "termDesignations"];
    const tx = db.transaction(stores, "readonly");
    const project = await requestToPromise(tx.objectStore("projects").get(projectId));
    if (!project) throw new Error("Project no longer exists. Export canceled.");
    const requested = Array.isArray(resourceIds) ? new Set(resourceIds) : null;
    const links = (project.resourceLinks || []).filter((link) => {
      if (link.type === "tm" && link.role === "main") return true;
      if (requested) return requested.has(link.resourceId);
      return link.lookup !== false || (link.type === "termbase" && (link.qa !== false || link.contribute));
    });
    // Old name-only project links retain the original export reconciliation path.
    if (links.some((link) => !link.resourceId)) return exportProjectSnapshot(projectId);
    const unique = (values) => [...new Set(values.filter(Boolean))];
    const ids = unique(links.map((link) => link.resourceId));
    const tmLinks = links.filter((link) => link.type === "tm");
    const tbLinks = links.filter((link) => link.type === "termbase");
    const tbIds = unique(tbLinks.map((link) => link.resourceId));
    const byResource = async (name, resourceKeys) => {
      const index = tx.objectStore(name).index("resourceId");
      const groups = await Promise.all(resourceKeys.map((key) => requestToPromise(index.getAll(key))));
      return groups.flat();
    };
    const bilingualRows = async (name, nameIndex, resourceLinks) => {
      const store = tx.objectStore(name);
      const names = unique(resourceLinks.map((link) => link.name || link.cachedName));
      const [rows, nameKeys] = await Promise.all([
        byResource(name, unique(resourceLinks.map((link) => link.resourceId))),
        Promise.all(names.map((key) => requestToPromise(store.index(nameIndex).getAllKeys(key))))
      ]);
      const known = new Set(rows.map((row) => row.id));
      const extra = unique(nameKeys.flat()).filter((key) => !known.has(key));
      const legacy = await Promise.all(extra.map((key) => requestToPromise(store.get(key))));
      return rows.concat(legacy.filter((row) => row && !row.resourceId));
    };
    const [segments, definitions, tmEntries, terms, termConcepts, termDesignations] = await Promise.all([
      requestToPromise(tx.objectStore("segments").index("projectId").getAll(projectId)),
      Promise.all(ids.map((id) => requestToPromise(tx.objectStore("resources").get(id)))),
      bilingualRows("tmEntries", "tmName", tmLinks),
      bilingualRows("terms", "termBaseName", tbLinks),
      byResource("termConcepts", tbIds),
      byResource("termDesignations", tbIds)
    ]);
    return { project, segments, resources: definitions.filter(Boolean), tmEntries, terms, termConcepts, termDesignations };
  }

  async function exportProjectSnapshot(projectId) {
    await mutationTail;
    const db = await openDatabase();
    const tx = db.transaction([...AUTHORITATIVE_STORES, "appMeta"], "readonly");
    const done = txDone(tx);
    const project = await requestToPromise(tx.objectStore("projects").get(projectId));
    if (!project) { await done; throw new Error("Project no longer exists. Export canceled."); }
    const pair = `${project.sourceLang}::${project.targetLang}`;
    const links = Array.isArray(project.resourceLinks) ? project.resourceLinks : [];
    const linkedResourceIds = new Set(links.map((link) => link.resourceId).filter(Boolean));
    const definitions = tx.objectStore("resources");
    // Load complete originals only for linked resources. Older name-only links
    // may be resolved only if their type and language pair identify one owner.
    const linkedDefinitions = links.map(async (link) => {
      if (link.resourceId) return requestToPromise(definitions.get(link.resourceId));
      const name = link.name || link.cachedName;
      if (!name || !link.type) return null;
      const matches = (await requestToPromise(definitions.index("typeName").getAll([link.type, name])))
        .filter(row => languagePairOf(row) === pair ||
          (row.type === "termbase" && row.languages?.includes(project.sourceLang) && row.languages?.includes(project.targetLang)));
      if (matches.length > 1) throw new Error("Ambiguous resource link. Select a unique project resource before export.");
      return matches[0];
    });
    const [segments, allResources, allTmEntries, allTerms, allConcepts, allDesignations, contributions, activityEvents, generation, documentVersions, versionSegments, fileLifecycleReceipts, trashEntries, assignmentRecords] = await Promise.all([
      requestToPromise(tx.objectStore("segments").index("projectId").getAll(projectId)),
      Promise.all(linkedDefinitions),
      requestToPromise(tx.objectStore("tmEntries").index("languagePair").getAll(pair)),
      requestToPromise(tx.objectStore("terms").index("languagePair").getAll(pair)),
      requestToPromise(tx.objectStore("termConcepts").getAll()),
      requestToPromise(tx.objectStore("termDesignations").getAll()),
      requestToPromise(tx.objectStore("tmContributions").index("projectId").getAll(projectId)),
      requestToPromise(tx.objectStore("activityEvents").index("projectId").getAll(projectId)),
      requestToPromise(tx.objectStore("appMeta").get("committed-generation")),
      ...["documentVersions","versionSegments","fileLifecycleReceipts","trashEntries","assignmentRecords"].map(name=>requestToPromise(tx.objectStore(name).index("projectId").getAll(projectId)))
    ]);
    await done;
    const legacyTmNames = new Set(
      (project.resourceLinks || []).filter((link) => link.type === "tm").map((link) => link.name || link.cachedName)
    );
    const legacyTbNames = new Set(
      (project.resourceLinks || []).filter((link) => link.type === "termbase").map((link) => link.name || link.cachedName)
    );
    const resources = [...new Map(allResources.filter(Boolean).map(resource => [resource.id, resource])).values()];
    for (const resource of resources) linkedResourceIds.add(resource.id);
    const tmEntries = allTmEntries.filter(
      (entry) => linkedResourceIds.has(entry.resourceId) || (!entry.resourceId && legacyTmNames.has(entry.tmName))
    );
    const terms = allTerms.filter(
      (term) => linkedResourceIds.has(term.resourceId) || (!term.resourceId && legacyTbNames.has(term.termBaseName))
    );
    const termConcepts = allConcepts.filter((concept) => linkedResourceIds.has(concept.resourceId));
    const conceptIds = new Set(termConcepts.map((concept) => concept.id));
    const termDesignations = allDesignations.filter(
      (designation) => conceptIds.has(designation.conceptId) || linkedResourceIds.has(designation.resourceId)
    );
    return {
      project,
      segments,
      resources,
      tmEntries,
      tmContributions: contributions,
      terms,
      termConcepts,
      termDesignations,
      activityEvents,
      documentVersions, versionSegments, fileLifecycleReceipts, trashEntries, assignmentRecords,
      generation: generation?.value || 0
    };
  }

  async function exportAllData() {
    const db = await openDatabase();
    const tx = db.transaction(AUTHORITATIVE_STORES, "readonly");
    const done = txDone(tx);
    const values = await Promise.all(AUTHORITATIVE_STORES.map((name) => requestToPromise(tx.objectStore(name).getAll())));
    await done;
    const portableContext = createPortableSanitizerContext();
    const records = Object.fromEntries(AUTHORITATIVE_STORES.map((name, index) => [name, values[index]]));
    for (const resource of records.resources) await checkStoredResource(resource);
    for (const project of [...records.projects, ...records.documentVersions]) await window.CatHan.verifyDocumentOriginals?.(project);
    return {
      app: APP_NAME,
      version: 2,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      ...Object.fromEntries(
        AUTHORITATIVE_STORES.map((name) => [name, sanitizePortableValue(records[name], "", [], portableContext)])
      )
    };
  }

  async function importAllData(data, { prepareOnly = false } = {}) {
    if (!data || ![APP_NAME, LEGACY_APP_NAME].includes(data.app)) throw new Error("This is not a LoopCAT backup file.");
    const schemaVersion = Number(data.schemaVersion);
    if (Number.isFinite(schemaVersion) && schemaVersion > BACKUP_SCHEMA_VERSION) {
      throw new Error(
        `Backup schema version ${schemaVersion} is newer than this LoopCAT build supports. Update LoopCAT before restoring this backup.`
      );
    }
    const portableContext = createPortableSanitizerContext();
    const resources = portableRecordArray(data.resources || [], "Resources", portableContext);
    for (const resource of resources) await checkStoredResource(resource);
    const tmEntries = portableRecordArray(data.tmEntries, "Translation memory entries", portableContext);
    const tmContributions = portableRecordArray(data.tmContributions || [], "TM contributions", portableContext);
    const projects = portableRecordArray(data.projects, "Projects", portableContext);
    const segments = portableRecordArray(data.segments, "Segments", portableContext);
    const terms = portableRecordArray(data.terms, "Termbase entries", portableContext);
    const termConcepts = portableRecordArray(data.termConcepts || [], "Term concepts", portableContext);
    const termDesignations = portableRecordArray(data.termDesignations || [], "Term designations", portableContext);
    const activityEvents = portableRecordArray(data.activityEvents, "Activity events", portableContext);
    const trashEntries = portableRecordArray(data.trashEntries || [], "Trash entries", portableContext);
    const historical = Object.fromEntries(["documentVersions","versionSegments","fileLifecycleReceipts","assignmentRecords"].map(name=>[name,portableRecordArray(data[name] || [],name,portableContext)]));
    for(const [name,rows] of Object.entries(historical)) assertUniqueRecordIds(rows,name);
    assertFileHistoryGraph(projects,segments,{...historical,trashEntries});
    for (const project of [...projects, ...historical.documentVersions]) await window.CatHan.verifyDocumentOriginals?.(project);
    await assertExchangeBackup(projects, segments, {...historical, trashEntries});
    assertUniqueRecordIds(resources, "Resources");
    assertUniqueRecordIds(projects, "Projects");
    assertUniqueRecordIds(segments, "Segments");
    assertUniqueRecordIds(tmEntries, "Translation memory entries");
    assertUniqueRecordIds(tmContributions, "TM contributions");
    assertUniqueRecordIds(terms, "Termbase entries");
    assertUniqueRecordIds(termConcepts, "Term concepts");
    assertUniqueRecordIds(termDesignations, "Term designations");
    assertUniqueRecordIds(activityEvents, "Activity events");
    assertUniqueRecordIds(trashEntries, "Trash entries");
    projectDocumentIdMap(projects, "backup");
    assertProjectResourceLinks(projects, "backup");
    assertSegmentsBelongToRestoredProjects(segments, projects);
    assertSegmentsBelongToProjectDocuments(segments, projects, "backup");
    assertActivityEventsBelongToRestoredProjects(activityEvents, projects);
    const tmLanguagePairs = Array.from(new Set(tmEntries.map(languagePairOf).filter((pair) => pair !== "::")));
    const termLanguagePairs = Array.from(new Set(terms.map(languagePairOf).filter((pair) => pair !== "::")));
    const existingAppMeta = await getAll("appMeta");
    const preservedAppMeta = existingAppMeta.filter((item) => {
      const key = String(item?.key || "");
      return !key.startsWith(TM_INDEX_META_PREFIX) &&
        !key.startsWith(TERM_INDEX_META_PREFIX) &&
        key !== "resources-v2-migration";
    });
    const now = new Date().toISOString();
    const records = {
      projects,
      segments,
      resources,
      tmEntries,
      tmContributions,
      terms,
      termConcepts,
      termDesignations,
      activityEvents,
      trashEntries,
      ...historical,
      tmTokenIndex: [],
      termTokenIndex: [],
      appMeta: [
        ...preservedAppMeta,
        ...tmLanguagePairs.map((languagePair) => ({
          key: `${TM_INDEX_META_PREFIX}${languagePair}`,
          languagePair,
          dirty: true,
          updatedAt: now
        })),
        ...termLanguagePairs.map((languagePair) => ({
          key: `${TERM_INDEX_META_PREFIX}${languagePair}`,
          languagePair,
          dirty: true,
          updatedAt: now
        }))
      ]
    };
    if (prepareOnly) return records;
    await replaceStoresAtomically(records);
    await ensureResourceMigration(await openDatabase());
  }

  async function* stagingRows(id, prefix = "record") {
    const db = await openDatabase();
    let after = id + ":" + prefix + ":";
    const upper = after + "\uffff";
    while (true) {
      const tx = db.transaction("restoreStaging", "readonly");
      const rows = await requestToPromise(tx.objectStore("restoreStaging").getAll(IDBKeyRange.bound(after, upper, true), 50));
      if (!rows.length) return;
      for (const row of rows) yield row;
      after = rows.at(-1).id;
    }
  }

  async function stageBackupRecords(read) {
    const locks = globalThis.navigator?.locks;
    if (!locks) return stageBackupRecordsUnlocked(read);
    // A killed archive worker releases this lock. Sweep only unfinished jobs,
    // and only while no other tab/worker is currently staging a backup.
    await locks.request("loopcat-restore-staging", { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      const db = await openDatabase();
      const tx = strictTransaction(db, ["restoreStaging"]);
      const done = txDone(tx);
      const store = tx.objectStore("restoreStaging");
      const request = store.openCursor(IDBKeyRange.bound("archive-stage-", "archive-stage-\uffff"));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const id = String(cursor.key).split(":")[0];
        if (cursor.key === id && cursor.value.inProgress && !cursor.value.journalPinned) {
          cursor.delete();
          store.delete(IDBKeyRange.bound(id + ":", id + ":\uffff"));
        }
        cursor.continue(id + ":\uffff");
      };
      await done;
    });
    return locks.request("loopcat-restore-staging", { mode: "shared" }, () => stageBackupRecordsUnlocked(read));
  }

  async function stageBackupRecordsUnlocked(read) {
    const id = makeId("archive-stage");
    const context = createPortableSanitizerContext();
    const counts = Object.fromEntries(AUTHORITATIVE_STORES.map((store) => [store, 0]));
    const projects = [];
    const historyGraph={documentVersions:[],versionSegments:[],fileLifecycleReceipts:[],trashEntries:[],assignmentRecords:[]};
    const currentSegmentIds=[];
    let metadata;
    let totalBytes = 0;
    const capacity = await globalThis.navigator?.storage?.estimate?.();
    const freeBytes = capacity?.quota ? Math.max(0, capacity.quota - capacity.usage) : Infinity;
    const db = await openDatabase();
    await put("restoreStaging", { id, inProgress: true, createdAt: new Date().toISOString() });
    try {
    await read(async ({ store, value }) => {
      if (store === "metadata") {
        if (metadata || ![APP_NAME, LEGACY_APP_NAME].includes(value?.app) || !Number.isInteger(value.schemaVersion) || value.schemaVersion > BACKUP_SCHEMA_VERSION || value.schemaVersion < 1) throw new Error("Unsupported or duplicate backup metadata.");
        metadata = value;
        return;
      }
      if (!metadata || !AUTHORITATIVE_STORES.includes(store)) throw new Error("Backup metadata must precede its records.");
      const record = portableRecordArray([value], store, context)[0];
      if (store === "resources") await checkStoredResource(record);
      if (store === "projects" || store === "documentVersions") await window.CatHan.verifyDocumentOriginals?.(record);
      assertUniqueRecordIds([record], store);
      if(store==="segments")currentSegmentIds.push({id:record.id});
      if(store==="documentVersions")historyGraph.documentVersions.push({id:record.id,projectId:record.projectId,documentId:record.documentId,version:record.version,documentInfo:{id:record.documentInfo?.id},segmentCount:record.segmentCount});
      if(store==="versionSegments")historyGraph.versionSegments.push({id:record.id,projectId:record.projectId,documentId:record.documentId,sourceVersionId:record.sourceVersionId});
      if(store==="fileLifecycleReceipts")historyGraph.fileLifecycleReceipts.push({projectId:record.projectId});
      if(store==="assignmentRecords")historyGraph.assignmentRecords.push(assignmentGraphRecord(record));
      if(store==="trashEntries")historyGraph.trashEntries.push({entityType:record.entityType,payload:{project:record.payload?.project?{id:record.payload.project.id,documents:record.payload.project.documents,assignmentContext:record.payload.project.assignmentContext}:null,segments:(record.payload?.segments||[]).map(s=>({id:s.id})),assignmentRecords:(record.payload?.assignmentRecords||[]).map(assignmentGraphRecord)}});
      if (store === "projects") {
        projectDocumentIdMap([record], "backup");
        assertProjectResourceLinks([record], "backup");
        projects.push({ id: record.id, name: record.name, assignmentContext: record.assignmentContext, documents: (record.documents || []).map((document) => ({ id: document.id })) });
      }
      const blob = new Blob([JSON.stringify(record)]);
      totalBytes += blob.size;
      if (totalBytes > 32 * 1024 * 1024 * 1024 || totalBytes * 3 > freeBytes) throw new Error("Insufficient staging capacity for this backup and a rollback copy.");
      const tx = strictTransaction(db, ["restoreStaging"]);
      const done = txDone(tx);
      tx.objectStore("restoreStaging").add({ id: id + ":record:" + store + ":" + JSON.stringify(record.id), store, value: record });
      await done;
      counts[store]++;
    });
    if (!metadata) throw new Error("Backup metadata is missing.");
    assertFileHistoryGraph(projects,currentSegmentIds,historyGraph);
    await assertStagedExchangeBackup(id);
    const projectMap = new Map(projects.map((project) => [project.id, project]));
    const hashes = [];
    for await (const row of stagingRows(id)) {
      const value = row.value;
      if (["segments", "activityEvents"].includes(row.store)) {
        const project = projectMap.get(value.projectId);
        if (value.projectId && !project) throw new Error("A staged record refers to a missing project.");
        if (row.store === "segments") {
          assertSegmentsBelongToRestoredProjects([value], project ? [project] : []);
          if (project) assertSegmentsBelongToProjectDocuments([value], [project], "backup");
        }
      }
      hashes.push(await digestBlob(new Blob([JSON.stringify([row.store, row.value])])));
    }
    const header = { id, format: 2, verified: true, projects, counts, bytes: totalBytes, metadata,
      digest: await digestBlob(new Blob(hashes)), createdAt: new Date().toISOString() };
    await put("restoreStaging", header);
    return { archiveStagingId: id, app: APP_NAME, schemaVersion: BACKUP_SCHEMA_VERSION, projects, counts,
      validation: { ok: true, errors: [], warnings: [], preserved: ["Archive integrity and record relationships verified."], simplified: [], skipped: [], risky: [] } };
    } catch (error) {
      await removeStaging(id).catch(() => {});
      throw error;
    }
  }

  async function stageCheckpoint(id) {
    return await stageBackupRecords(async (accept) => {
      await accept({ store: "metadata", value: { app: APP_NAME, schemaVersion: BACKUP_SCHEMA_VERSION } });
      for await (const record of checkpointRecords(id, { portable: true })) await accept(record);
    });
  }

  async function prepareJournalBase() {
    const checkpoints = (await getAll("checkpoints")).filter((item) => item.verified).sort((a, b) => b.generation - a.generation);
    if (!checkpoints.length) return null;
    for (const checkpoint of checkpoints) {
      const id = makeId("journal-base");
      await put("restoreStaging", { id, inProgress: true, createdAt: new Date().toISOString() });
      try {
        for await (const record of checkpointRecords(checkpoint.id)) {
          await put("restoreStaging", { id: id + ":record:" + record.store + ":" + JSON.stringify(record.value.id), ...record });
        }
        return { id, generation: checkpoint.generation };
      } catch { await removeStaging(id); }
    }
    throw new Error("Recovery checkpoints failed verification. Current records were preserved; restore a verified external backup.");
  }

  async function removeStaging(id) {
    const db = await openDatabase();
    const tx = strictTransaction(db, ["restoreStaging"]);
    const done = txDone(tx);
    tx.objectStore("restoreStaging").delete(id);
    tx.objectStore("restoreStaging").delete(IDBKeyRange.bound(id + ":", id + ":\uffff"));
    await done;
  }

  async function replayCommittedJournal() {
    return await withWorkspaceBarrier(async ({ token }) => {
      const base = window.document && window.CatHan?.archive?.prepareJournalBase
        ? await window.CatHan.archive.prepareJournalBase() : await prepareJournalBase();
      const db = await openDatabase();
      const tx = strictTransaction(db, [...AUTHORITATIVE_STORES, "journal", "appMeta", "restoreStaging", "ownershipLeases"]);
      const done = txDone(tx);
      let repaired = 0;
      try {
        const lease = await requestToPromise(tx.objectStore("ownershipLeases").get("workspace"));
        if (lease?.owner !== writerId || lease.token !== token) throw new Error("Recovery ownership was lost.");
        invalidateCatalog(tx);
        async function applyChange(change, generation) {
          if (!AUTHORITATIVE_STORES.includes(change.store)) throw new Error("Journal contains an unsupported store.");
          const store = tx.objectStore(change.store);
          const current = await requestToPromise(store.get(change.key));
          if (current && Number(current.storageGeneration || 0) >= generation) return;
          if (change.after) store.put({ ...change.after, storageVersion: change.after.storageVersion || generation, storageGeneration: generation });
          else if (current) store.delete(change.key);
          repaired++;
        }
        if (base) {
          for (const name of AUTHORITATIVE_STORES) await deleteWhereInStore(tx.objectStore(name), (value) => Number(value.storageGeneration || 0) <= base.generation);
          await new Promise((resolve, reject) => {
            const rows = tx.objectStore("restoreStaging").openCursor(IDBKeyRange.bound(base.id + ":record:", base.id + ":record:\uffff"));
            rows.onerror = () => reject(rows.error);
            rows.onsuccess = () => {
              const row = rows.result;
              if (!row) { resolve(undefined); return; }
              applyChange({ store: row.value.store, key: row.value.value.id, after: row.value.value }, Number(row.value.value.storageGeneration || 0)).then(() => row.continue(), reject);
            };
          });
        }
        await new Promise((resolve, reject) => {
          const request = tx.objectStore("journal").index("generation").openCursor();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) { resolve(undefined); return; }
            const entry = cursor.value;
            if (base && entry.generation <= base.generation) { cursor.continue(); return; }
            const apply = async () => {
              if (!Number.isSafeInteger(entry.generation) || entry.generation < 1) throw new Error("Journal generation is invalid.");
              if (entry.type === "restore" && entry.restoreStageId) {
                const staged = await requestToPromise(tx.objectStore("restoreStaging").get(entry.restoreStageId));
                if (!staged?.journalPinned) throw new Error("The journal needs a retained restore checkpoint.");
                if (entry.mode === "replace") for (const name of AUTHORITATIVE_STORES) {
                  await deleteWhereInStore(tx.objectStore(name), (value) => Number(value.storageGeneration || 0) <= entry.generation);
                }
                await new Promise((finish, fail) => {
                  const rows = tx.objectStore("restoreStaging").openCursor(IDBKeyRange.bound(staged.id + ":record:", staged.id + ":record:\uffff"));
                  rows.onerror = () => fail(rows.error);
                  rows.onsuccess = () => {
                    const row = rows.result;
                    if (!row) { finish(undefined); return; }
                    applyChange({ store: row.value.store, key: row.value.value.id, after: row.value.value }, entry.generation).then(() => row.continue(), fail);
                  };
                });
              } else for (const change of entry.changes || []) await applyChange(change, entry.generation);
              cursor.continue();
            };
            apply().catch(reject);
          };
        });
        await done;
        if (base) await removeStaging(base.id).catch(() => {});
        knownVersions.clear();
        return { repaired };
      } catch (error) { try { tx.abort(); } catch { /* Preserve the recovery error. */ } await done.catch(() => {}); throw error; }
    });
  }

  function addFileCopyIds(record, ids, create) {
    const add=(id)=>{if(id && !ids.has(id))ids.set(id,create(id));};
    for(const document of record.documents || [])add(document.sourceVersionId);
    add(record.payload?.documentInfo?.sourceVersionId);
    for(const row of record.payload?.segments || [])add(row.id);
    for(const document of record.payload?.project?.documents || [])add(document.sourceVersionId);
  }

  function rememberResourceOwner(owners, store, row) {
    if ((store === "tmEntries" || store === "terms") && row.resourceId) owners[store].set(row.id, row.resourceId);
  }

  // Occurrence IDs are scoped to a single resource and store. A deleted entry
  // must never bind to a different resource on the receiving device.
  function relinkCopiedOriginals(before, after, ids, owners) {
    if (!before.originalFiles?.length) return;
    const byId = before.type === "tm" ? owners.tmEntries : owners.terms;
    after.originalFiles = before.originalFiles.map(file => ({
      ...file,
      occurrences: file.occurrences.map(row => ({
        ...row,
        entryId: byId.get(row.entryId) === before.id ? ids.get(row.entryId) || null : null
      }))
    }));
  }

  function remapEditorCopy(value, store, ids) {
    if (store === "projects") {
      // An independent project cannot accept a review addressed to the original.
      delete value.wordReviews;
      if (value.contextLimits?.bySegment) {
        value.contextLimits.bySegment = Object.fromEntries(Object.entries(value.contextLimits.bySegment)
          .filter(([id]) => ids.has(id)).map(([id, limit]) => [ids.get(id), limit]));
      }
    } else if (store === "segments" && value.reuseOrigin?.seedId) {
      value.reuseOrigin.seedId = ids.get(value.reuseOrigin.seedId) || "";
    }
    return value;
  }

  function stripAssignmentCopyState(value, key = "") {
    if (["structure", "docxStructure", "localizationStructure", "docxStructures", "localizationStructures", "sourceDescriptor"].includes(key)) return value;
    if (Array.isArray(value)) return value.map(item=>stripAssignmentCopyState(item));
    if (!value || typeof value !== "object") return value;
    const assigned = Boolean(value.assignmentId || value.assignmentWorking || value.originResourceId);
    return Object.fromEntries(Object.entries(value).filter(([name])=>
      !["assignmentContext", "assignmentProvenance", "assignmentRecords", "allowTermProposals"].includes(name) &&
      !(assigned && ["assignmentId", "assignmentWorking", "originId", "originResourceId", "originName", "readOnly"].includes(name))
    ).map(([name,item])=>[name,stripAssignmentCopyState(item,name)]));
  }

  async function prepareStagedRestore(data, mode) {
    const original = await get("restoreStaging", data.archiveStagingId);
    if (!original?.verified || original.format !== 2) throw new Error("Restore staging is missing or unverified.");
    const id = makeId("restore-plan");
    const ids = new Map();
    const namespace = makeId("copy");
    const owners = { tmEntries: new Map(), terms: new Map() };
    const hashes = [];
    for await (const row of stagingRows(original.id)) {
      ids.set(row.value.id, namespace + ":" + row.value.id);
      if (mode === "copy") rememberResourceOwner(owners, row.store, row.value);
      addFileCopyIds(row.value,ids,id=>namespace+":"+id);
      hashes.push(await digestBlob(new Blob([JSON.stringify([row.store, row.value])])));
    }
    if (await digestBlob(new Blob(hashes)) !== original.digest) throw new Error("Restore staging integrity check failed.");
    function remap(value, key = "", path = []) {
      if(["structure","docxStructure","localizationStructure","docxStructures","localizationStructures","sourceDescriptor"].includes(key))return value;
      if (isSourceJsonPath(path)) return value;
      if (typeof value === "string") {
        if (((key === "id" && (path.length === 1 || path.includes("segments") || path.includes("project"))) || /^(projectId|segmentId|segmentIds|ownerProjectId|tmEntryId|termId|resourceId|activeTermBaseId|conceptId|designationId|sourceDesignationId|targetDesignationId|contributionId|parentSegmentId|linkedSegmentId|sourceVersionId|previousVersionId|previousSegmentId|restoredFromVersionId|entryIds)$/.test(key)) && ids.has(value)) return ids.get(value);
        if (/^(tmName|mainTmName|tmNames|termBaseName|termBaseNames)$/.test(key)) return value + " (restored " + namespace.slice(-8) + ")";
        return value;
      }
      if (Array.isArray(value)) return value.map((item) => remap(item, key, path));
      if (!value || typeof value !== "object") return value;
      const result = {};
      for (const [name, item] of Object.entries(value)) {
        if (["storageVersion", "storageWriter", "storageGeneration"].includes(name)) continue;
        let next = remap(item, name, [...path, name]);
        if (name === "name" && (path.includes("resourceLinks") || path.length === 0) && ["tm", "termbase"].includes(value.type)) next += " (restored " + namespace.slice(-8) + ")";
        if (name === "cachedName" && path.includes("resourceLinks") && ["tm", "termbase"].includes(value.type)) next += " (restored " + namespace.slice(-8) + ")";
        Object.defineProperty(result, name, { value: next, enumerable: true, configurable: true, writable: true });
      }
      return result;
    }
    const readyHashes = [];
    const projects = [];
    const counts = { ...original.counts, ...(mode === "copy" ? { assignmentRecords: 0 } : {}) };
    for await (const row of stagingRows(original.id)) {
      if (mode === "copy" && row.store === "assignmentRecords") continue;
      const value = mode === "copy" ? remapEditorCopy(remap(stripAssignmentCopyState(row.value)), row.store, ids) : row.value;
      if (mode === "copy" && row.store === "resources") relinkCopiedOriginals(row.value, value, ids, owners);
      if (row.store === "projects") {
        if (mode === "copy") value.name += " (restored copy)";
        projects.push({ id: value.id, name: value.name });
      }
      await put("restoreStaging", { id: id + ":record:" + row.store + ":" + JSON.stringify(value.id), store: row.store, value });
      readyHashes.push(await digestBlob(new Blob([JSON.stringify([row.store, value])])));
    }
    const header = { id, format: 2, mode, verified: true, projects, counts,
      digest: await digestBlob(new Blob(readyHashes)), sourceStageId: original.id, createdAt: new Date().toISOString() };
    await put("restoreStaging", header);
    return { id, mode, projects, affectedProjects: (await getAll("projects")).map((project) => ({ id: project.id, name: project.name })) };
  }

  async function commitStagedRestore(plan) {
    return await withWorkspaceBarrier(async ({ token }) => {
      const staged = await get("restoreStaging", plan.id);
      if (!staged?.verified || staged.format !== 2) throw new Error("Restore staging is missing or unverified.");
      const hashes = [];
      for await (const row of stagingRows(staged.id)) hashes.push(await digestBlob(new Blob([JSON.stringify([row.store, row.value])])));
      if (await digestBlob(new Blob(hashes)) !== staged.digest) throw new Error("Prepared restore integrity check failed.");
      const rollback = staged.mode === "replace" ? await createCheckpoint("pre-restore") : null;
      const db = await openDatabase();
      const tx = strictTransaction(db, [...AUTHORITATIVE_STORES, "restoreStaging", "appMeta", "journal", "ownershipLeases", "tmTokenIndex", "termTokenIndex"]);
      const done = txDone(tx);
      let generation;
      try {
        const lease = await requestToPromise(tx.objectStore("ownershipLeases").get("workspace"));
        if (lease?.owner !== writerId || lease.token !== token || lease.expiresAt <= Date.now()) throw new Error("Restore ownership expired. No records were replaced.");
        const meta = tx.objectStore("appMeta");
        generation = (Number((await requestToPromise(meta.get("committed-generation")))?.value) || 0) + 1;
        if (staged.mode === "replace") AUTHORITATIVE_STORES.forEach((store) => tx.objectStore(store).clear());
        tx.objectStore("tmTokenIndex").clear();
        tx.objectStore("termTokenIndex").clear();
        await new Promise((resolve, reject) => {
          const cursor = tx.objectStore("restoreStaging").openCursor(IDBKeyRange.bound(staged.id + ":record:", staged.id + ":record:\uffff"));
          cursor.onerror = () => reject(cursor.error);
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) { resolve(undefined); return; }
            const record = row.value;
            const next = { ...record.value, storageVersion: generation, storageWriter: writerId, storageGeneration: generation };
            tx.objectStore(record.store).add(next);
            if (["tmEntries", "terms"].includes(record.store)) {
              const languagePair = languagePairOf(next);
              const prefix = record.store === "tmEntries" ? TM_INDEX_META_PREFIX : TERM_INDEX_META_PREFIX;
              meta.put({ key: prefix + languagePair, languagePair, dirty: true, updatedAt: new Date().toISOString() });
            }
            row.continue();
          };
        });
        for (const project of staged.projects) meta.put({ key: "project-generation:" + project.id, value: generation });
        meta.put({ key: "committed-generation", value: generation });
        if (staged.mode === "replace") meta.put({ key: "package-restore-epoch", value: makeId("restore-epoch") });
        for (const project of staged.projects) meta.put({ key: `project-content-generation:${project.id}`, value: generation });
        tx.objectStore("journal").put({ id: makeId("restore"), generation, createdAt: new Date().toISOString(), type: "restore",
          mode: staged.mode, restoreStageId: staged.id, rollbackCheckpoint: rollback?.id || null });
        tx.objectStore("restoreStaging").put({ ...staged, journalPinned: true });
        invalidateCatalog(tx);
        await done;
      } catch (error) { try { tx.abort(); } catch { /* Preserve original error. */ } await done.catch(() => {}); throw error; }
      knownVersions.clear();
      window.dispatchEvent?.(new CustomEvent("loopcat-committed", { detail: { generation, projectIds: staged.projects.map((project) => project.id), checkpointNow: true } }));
      return { mode: staged.mode, projectIds: staged.projects.map((project) => project.id), rollbackCheckpoint: rollback?.id || null };
    });
  }

  async function prepareRestore(data, { mode = "copy" } = {}) {
    if (!["copy", "replace"].includes(mode)) throw new Error("Choose import as copies or full replacement.");
    if (data.archiveStagingId) return window.document && window.CatHan?.archive?.prepareRestore
      ? window.CatHan.archive.prepareRestore(data, mode) : prepareStagedRestore(data, mode);
    const records = await importAllData(data, { prepareOnly: true });
    const blob = new Blob([JSON.stringify(records)], { type: "application/json" });
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (estimate?.quota && estimate.quota - estimate.usage < blob.size * 3) throw new Error("Insufficient storage for staging, replacement and rollback. Free space or import into a fresh profile.");
    const plan = { id: makeId("restore-plan"), mode, digest: await digestBlob(blob), blob,
      projects: records.projects.map((project) => ({ id: project.id, name: project.name })),
      affectedProjects: (await getAll("projects")).map((project) => ({ id: project.id, name: project.name })) };
    await put("restoreStaging", plan);
    return { id: plan.id, mode, projects: plan.projects, affectedProjects: plan.affectedProjects };
  }

  async function commitRestore(plan) {
    const staged = await get("restoreStaging", plan.id);
    if (staged?.format === 2) return commitStagedRestore(plan);
    if (!staged || await digestBlob(staged.blob) !== staged.digest) throw new Error("Restore staging is missing or damaged. Select the backup again.");
    let records = JSON.parse(await staged.blob.text());
    if (staged.mode === "copy") {
      records.assignmentRecords = [];
      for (const store of AUTHORITATIVE_STORES) records[store] = records[store].map(record=>stripAssignmentCopyState(record));
      const ids = new Map(AUTHORITATIVE_STORES.flatMap((store) => records[store].map((record) => [record.id, makeId(store)])));
      for(const store of AUTHORITATIVE_STORES)for(const record of records[store])addFileCopyIds(record,ids,()=>makeId("file-copy"));
      const suffix = " (restored " + makeId("copy").slice(-8) + ")";
      const remap = (value, key = "", path = []) => {
        if(["structure","docxStructure","localizationStructure","docxStructures","localizationStructures","sourceDescriptor"].includes(key))return value;
        if (isSourceJsonPath(path)) return value;
        if (typeof value === "string") {
          if (((key === "id" && (path.length === 1 || path.includes("segments") || path.includes("project"))) || /^(projectId|segmentId|segmentIds|ownerProjectId|tmEntryId|termId|resourceId|activeTermBaseId|conceptId|designationId|sourceDesignationId|targetDesignationId|contributionId|parentSegmentId|linkedSegmentId|sourceVersionId|previousVersionId|previousSegmentId|restoredFromVersionId|entryIds)$/.test(key)) && ids.has(value)) return ids.get(value);
          if (/^(tmName|mainTmName|tmNames|termBaseName|termBaseNames)$/.test(key)) return value + suffix;
          return value;
        }
        if (Array.isArray(value)) return value.map((item) => remap(item, key, path));
        if (!value || typeof value !== "object") return value;
        return Object.fromEntries(Object.entries(value).filter(([name]) => !["storageVersion", "storageWriter", "storageGeneration"].includes(name))
          .map(([name, item]) => [name,
            ((name === "name" && (path.includes("resourceLinks") || path.length === 0)) ||
              (name === "cachedName" && path.includes("resourceLinks"))) && ["tm", "termbase"].includes(value.type)
              ? item + suffix
              : remap(item, name, [...path, name])
          ]));
      };
      const owners = { tmEntries: new Map(), terms: new Map() };
      for (const store of ["tmEntries", "terms"]) for (const row of records[store]) rememberResourceOwner(owners, store, row);
      for (const store of AUTHORITATIVE_STORES) records[store] = records[store].map((record) => {
        const copy = remapEditorCopy(remap(record), store, ids);
        if (store === "resources") relinkCopiedOriginals(record, copy, ids, owners);
        return copy;
      });
      records.projects.forEach((project) => { project.name = `${project.name} (restored copy)`; });
      await writeStoresAtomically(Object.fromEntries(AUTHORITATIVE_STORES.map((store) => [store, records[store]])));
    } else await replaceStoresAtomically(records);
    await deleteByKey("restoreStaging", plan.id).catch(() => {});
    return { mode: staged.mode, projectIds: records.projects.map((project) => project.id) };
  }

  window.CatHan = window.CatHan || {};
  window.CatHan.storage = {
    setExchangeBackupValidator,
    readCatalog,
    readResourceSummaries,
    readCatalogPreview,
    rebuildCatalog,
    resourceEntries,
    getCommittedGeneration,
    getProjectResourceGeneration,
    listResourceDirtyProjects,
    acknowledgeProjectResourceGeneration,
    getProjectPackageSnapshot,
    acknowledgeProjectPackage,
    checkProjectPackageFreshness,
    listProjectPackageDirtyProjects,
    deleteResourceDraftIfUnchanged,
    openDatabase,
    commitMutation,
    acquireProject,
    releaseProject,
    renewProject,
    withWorkspaceBarrier,
    createCheckpoint,
    checkpointRecords,
    migrateCheckpointAssets,
    checkpointArchiveSource,
    createArchiveExport,
    flushMutations: async () => {
      if (dbPromise) await dbPromise;
      await mutationTail;
    },
    prepareRestore,
    stageBackupRecords,
    stageCheckpoint,
    replayCommittedJournal,
    prepareJournalBase,
    commitRestore,
    makeId,
    put,
    putIfRevisionNotOlder,
    bulkPutIfRevisionNotOlder,
    bulkPut,
    writeSegmentStructureAtomically,
    writeStoresAtomically,
    replaceStoresAtomically,
    deleteStoresWhereAtomically,
    moveProjectToTrash,
    moveProjectDocumentToTrash,
    moveResourceRecordsToTrash,
    restoreTrashRecords,
    restoreResourceTrashRecords,
    importProjectPackageRecords,
    get,
    getMany,
    getAll,
    getAllByIndex,
    getAllByIndexMany,
    visitTmRows,
    countByIndex,
    deleteByKey,
    deleteWhere,
    deleteProjectRecords,
    updateProjectAndDeleteDocumentSegments,
    updateProjectAndPutSegments,
    recordActivityEvent,
    listActivityEvents,
    readProjectCacheStamp,
    createPortableSanitizerContext,
    sanitizePortableValue,
    constants: {
      LOCAL_WORKSPACE_ID,
      LOCAL_USER_ID,
      SCHEMA_VERSION: DB_VERSION,
      PROJECT_PACKAGE_SCHEMA_VERSION,
      BACKUP_SCHEMA_VERSION
    },
    exportAllData,
    exportProjectSnapshot,
    getAssignmentPreviewSnapshot,
    getAssignmentPackageSnapshot,
    importAllData
  };
})();
