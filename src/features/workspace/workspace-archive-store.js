import { digest as sha256 } from "../import-export/record-assets.js";
import { readArchive as readPackage, writeArchive as writePackage } from "../import-export/archive-worker-client.js";

export function retainedGenerations(backups, now = Date.now()) {
  const verified = backups.filter((item) => item.verified).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const keep = new Set(verified.slice(0, 10).map((item) => item.id));
  const days = new Set();
  for (const item of verified) {
    const day = item.createdAt.slice(0, 10);
    if (Date.parse(item.createdAt) >= now - 7 * 86400000 && !days.has(day)) {
      keep.add(item.id);
      days.add(day);
    }
    if (item.rollback) keep.add(item.id);
  }
  return backups.filter((item) => keep.has(item.id) || !item.verified);
}

export function createWorkspaceArchiveStore(root, { read = readPackage, write = writePackage } = {}) {
  const HISTORY_LIMIT = 64;
  let current;
  let divergent = false;
  let tail = Promise.resolve();
  let identity;
  const packageIdentity = (reference, workspaceId) =>
    reference
      ? {
          workspaceId,
          packagePath: reference.packagePath,
          digest: reference.digest
        }
      : null;
  function verifiedLineage(reference, workspaceId) {
    if (!Array.isArray(reference.ancestors) || reference.ancestors.length > HISTORY_LIMIT) return [];
    const entries = reference.ancestors;
    if (
      entries.some(
        (entry) =>
          !entry ||
          entry.workspaceId !== workspaceId ||
          typeof entry.digest !== "string" ||
          !/^[a-f0-9]{64}$/.test(entry.digest) ||
          typeof entry.packagePath !== "string" ||
          !/^loopcat-v2\/projects\/[a-f0-9]{64}\/[a-f0-9-]+\.loopcat\.zip$/.test(entry.packagePath)
      )
    )
      return [];
    return entries.map((entry) => packageIdentity(entry, workspaceId));
  }
  function provenReference(reference, workspaceId) {
    return {
      ...reference,
      workspaceId,
      ancestors: verifiedLineage(reference, workspaceId),
      lineageVerified: !divergent,
      historyDiverged: divergent
    };
  }
  const safe = (parts) => {
    if (
      !Array.isArray(parts) ||
      parts[0] !== "loopcat-v2" ||
      parts.some(
        (part) => typeof part !== "string" || !part || part === "." || part === ".." || /[\\/:\x00-\x1f]/.test(part)
      )
    )
      throw new Error("Invalid archive workspace path.");
    return parts;
  };
  async function file(parts, create = false) {
    safe(parts);
    let directory = root;
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create });
    return directory.getFileHandle(parts.at(-1), { create });
  }
  async function readJson(parts) {
    const value = await (await file(parts)).getFile();
    if (value.size > 16 * 1024 * 1024) throw new Error("Workspace generation metadata is too large.");
    return JSON.parse(await value.text());
  }
  async function writeJson(parts, value) {
    const handle = await file(parts, true);
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const writable = await handle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (error) {
      await writable.abort?.().catch(() => {});
      throw error;
    }
    if ((await sha256(await (await handle.getFile()).arrayBuffer())) !== (await sha256(bytes)))
      throw new Error("Workspace metadata readback failed.");
  }
  async function head() {
    try {
      return await readJson(["loopcat-v2", "current.json"]);
    } catch (error) {
      if (error.name === "NotFoundError") return null;
      throw error;
    }
  }
  async function workspaceIdentity(create = false) {
    if (identity) return identity;
    try {
      const value = await readJson(["loopcat-v2", "workspace.json"]);
      if (value.version !== 1 || typeof value.id !== "string" || !/^[a-f0-9-]+$/.test(value.id))
        throw new Error("Workspace identity is damaged. Existing packages were preserved.");
      return (identity = value.id);
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
      if (!create) return "";
      const value = { version: 1, id: crypto.randomUUID() };
      await writeJson(["loopcat-v2", "workspace.json"], value);
      return (identity = value.id);
    }
  }
  const metadataDigest = (value) => sha256(new TextEncoder().encode(JSON.stringify(value)));
  async function ancestryCheckpoint() {
    try {
      const value = await readJson(["loopcat-v2", "history", "ancestry.json"]);
      if (
        value.proof?.version !== 1 ||
        value.digest !== (await metadataDigest(value.proof)) ||
        value.proof.headDigest !== (await metadataDigest(value.proof.manifest)) ||
        value.proof.headId !== value.proof.manifest.id
      )
        throw new Error("Workspace ancestry checkpoint is damaged. Existing generations were preserved.");
      return value;
    } catch (error) {
      if (error.name === "NotFoundError") return null;
      throw error;
    }
  }
  async function generationHeads() {
    let directory;
    try {
      directory = await (await root.getDirectoryHandle("loopcat-v2")).getDirectoryHandle("generations");
    } catch (error) {
      if (error.name === "NotFoundError") return { rows: [], heads: [] };
      throw error;
    }
    const rows = [];
    const parents = new Set();
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind !== "file" || !/^[a-f0-9-]+\.json$/.test(name)) continue;
      const generation = await readJson(["loopcat-v2", "generations", name]);
      if (generation.version !== 1 || name !== `${generation.id}.json`)
        throw new Error("Unsupported workspace history.");
      rows.push(generation);
      if (generation.parentId) parents.add(generation.parentId);
    }
    return { rows, heads: rows.filter((row) => !parents.has(row.id)) };
  }
  async function compactHistory(pointer, history) {
    const checkpoint = await ancestryCheckpoint();
    if (history.heads.length !== 1 || history.heads[0].id !== pointer.id) return;
    const byId = new Map(history.rows.map((row) => [row.id, row]));
    const chain = [];
    const seen = new Set();
    let node = byId.get(pointer.id);
    while (node && !seen.has(node.id)) {
      seen.add(node.id);
      chain.push(node);
      node = byId.get(node.parentId);
    }
    const anchor = checkpoint && chain.find((row) => row.id === checkpoint.proof.headId);
    if (
      chain.length !== history.rows.length ||
      node ||
      (chain.at(-1)?.parentId && !anchor) ||
      (anchor && (await metadataDigest(anchor)) !== checkpoint.proof.headDigest)
    )
      throw new Error("Workspace ancestry is incomplete. Recover a retained package before changing this folder.");
    if (history.rows.length <= HISTORY_LIMIT) return;
    const unchanged = async () => {
      const latest = await head();
      return latest?.id === pointer.id && latest?.digest === pointer.digest;
    };
    if (!(await unchanged())) return;
    const proof = {
      version: 1,
      headId: pointer.id,
      headDigest: pointer.digest,
      manifest: chain[0],
      ancestorCount: chain.length - 1 + (checkpoint?.proof.ancestorCount || 0),
      previousCheckpointDigest: checkpoint?.digest || null,
      chainDigest: await metadataDigest(chain),
      createdAt: new Date().toISOString()
    };
    await writeJson(["loopcat-v2", "history", "ancestry.json"], { proof, digest: await metadataDigest(proof) });
    const verified = await ancestryCheckpoint();
    if (verified.proof.headId !== pointer.id || !(await unchanged())) return;
    const directory = await (await root.getDirectoryHandle("loopcat-v2")).getDirectoryHandle("generations");
    // Oldest first is essential: interruption leaves one contiguous suffix and one head.
    // v1 readers/writers already work with that suffix; no active/branch manifest is removed.
    for (const obsolete of chain.slice(1).reverse()) {
      if (!(await unchanged())) break;
      try {
        await directory.removeEntry(`${obsolete.id}.json`);
      } catch {
        break; /* Retain the remaining ancestry after a failed cleanup. */
      }
    }
  }
  async function discoverBackups() {
    await load();
    const refs = new Map();
    for (const branch of (await generationHeads()).heads) {
      const generation = await readJson(["loopcat-v2", "generations", `${branch.id}.json`]);
      for (const backup of generation.backups || []) {
        safe(backup.path.split("/"));
        refs.set(backup.path, { ...backup, branch: branch.id });
      }
    }
    return [...refs.values()];
  }
  async function load({ writing = false, refresh = false } = {}) {
    if (current && !refresh) return current;
    const pointer = await head();
    if (!pointer) {
      divergent = (await generationHeads()).rows.length > 0;
      return (current = {
        version: 1,
        id: null,
        projects: [],
        backups: [],
        ...(divergent
          ? {
              recoveryWarning:
                "The folder generation pointer is missing. Recover a retained generation as copies, then choose a new backup folder."
            }
          : {})
      });
    }
    if (pointer.version !== 1 || typeof pointer.id !== "string" || !/^[a-f0-9-]+$/.test(pointer.id))
      throw new Error("Unsupported workspace generation.");
    const generation = await readJson(["loopcat-v2", "generations", `${pointer.id}.json`]);
    if (
      generation.version !== 1 ||
      generation.id !== pointer.id ||
      (await sha256(new TextEncoder().encode(JSON.stringify(generation)))) !== pointer.digest
    )
      throw new Error("Workspace generation integrity check failed. Existing packages have been preserved.");
    const history = await generationHeads();
    divergent = history.heads.length !== 1 || history.heads[0]?.id !== pointer.id;
    if (!divergent) {
      if (writing) await compactHistory(pointer, history);
      else await serialized(() => compactHistory(pointer, history));
    }
    const workspaceId = await workspaceIdentity();
    const latestPointer = await head();
    if (latestPointer?.id !== pointer.id || latestPointer?.digest !== pointer.digest)
      return load({ writing, refresh: true });
    current = {
      ...generation,
      projects: generation.projects.map((reference) => provenReference(reference, workspaceId)),
      ...(divergent
        ? {
            recoveryWarning:
              "Folder histories diverged. Recover the desired generation as copies, then choose a new backup folder."
          }
        : {})
    };
    return current;
  }
  async function writeArchive(parts, value, previous, generationOnly = false) {
    const handle = await file(parts, true);
    const writable = await handle.createWritable();
    const result = await write(value, writable, {
      generation: value.generation ?? (previous.generation || 0) + 1,
      parentGeneration: previous.id,
      ...(generationOnly ? { externalRoot: root } : {})
    });
    const checked = await read(await handle.getFile(), {
      verifyOnly: true,
      ...(generationOnly ? { externalRoot: root } : {})
    });
    if (checked.digest !== result.digest) throw new Error("Backup readback did not match the written generation.");
    return { digest: result.digest, verified: true, written: true };
  }
  function serialized(action) {
    const run = () =>
      globalThis.navigator?.locks ? navigator.locks.request("loopcat-external-workspace", action) : action();
    const operation = tail.then(run);
    tail = operation.catch(() => {});
    return operation;
  }
  async function advance(previous, next) {
    if (divergent) throw new Error(current.recoveryWarning);
    const pointer = await head();
    if ((pointer?.id || null) !== previous.id)
      throw new Error("Workspace folder histories diverged. Reconnect and review the generations or import as copies.");
    const history = await generationHeads();
    if (previous.id && (history.heads.length !== 1 || history.heads[0]?.id !== previous.id))
      throw new Error("Folder histories diverged. Both generations were retained for recovery.");
    if (pointer) await compactHistory(pointer, history);
    const generation = {
      ...next,
      version: 1,
      id: crypto.randomUUID(),
      parentId: previous.id,
      generation: (previous.generation || 0) + 1,
      createdAt: new Date().toISOString()
    };
    await writeJson(["loopcat-v2", "generations", `${generation.id}.json`], generation);
    if (((await head())?.id || null) !== previous.id)
      throw new Error("Another writer advanced the folder. Both generations were retained for recovery.");
    await writeJson(["loopcat-v2", "current.json"], {
      version: 1,
      id: generation.id,
      digest: await sha256(new TextEncoder().encode(JSON.stringify(generation)))
    });
    current = generation;
    return generation;
  }
  /** @param {any} pkg @param {{expectedReference?: any}} options */
  function saveProjectPackage(pkg, options = {}) {
    return serialized(async () => {
      const previous = await load({ writing: true, refresh: true });
      const workspaceId = await workspaceIdentity(true);
      if (divergent) throw new Error(previous.recoveryWarning);
      const priorPackage = previous.projects.find((reference) => reference.id === pkg.project.id);
      if (
        Object.prototype.hasOwnProperty.call(options, "expectedReference") &&
        JSON.stringify(packageIdentity(priorPackage, workspaceId)) !==
          JSON.stringify(packageIdentity(options.expectedReference, options.expectedReference?.workspaceId))
      )
        throw new Error(
          "The folder package changed before this save. Sync or review the newer package; both copies were preserved."
        );
      const id = crypto.randomUUID();
      const projectKey = await sha256(new TextEncoder().encode(pkg.project.id));
      const parts = ["loopcat-v2", "projects", projectKey, `${id}.loopcat.zip`];
      const checked = await writeArchive(parts, pkg, previous);
      const savedAt = new Date().toISOString();
      const ref = {
        id: pkg.project.id,
        name: pkg.project.name,
        packagePath: parts.join("/"),
        lastSavedAt: savedAt,
        segmentCount: pkg.segments.length,
        workspaceId,
        ancestors: priorPackage?.verified
          ? [packageIdentity(priorPackage, workspaceId), ...verifiedLineage(priorPackage, workspaceId)].slice(
              0,
              HISTORY_LIMIT
            )
          : [],
        ...checked
      };
      const manifest = await advance(previous, {
        ...previous,
        projects: [...previous.projects.filter((item) => item.id !== ref.id), ref]
      });
      current = {
        ...manifest,
        projects: manifest.projects.map((reference) => provenReference(reference, workspaceId))
      };
      return { ...provenReference(ref, workspaceId), manifest: current, savedAt, validationReportSaved: true };
    });
  }
  function exportFullBackup(value, { generationOnly = false } = {}) {
    return serialized(async () => {
      const previous = await load({ writing: true });
      const id = crypto.randomUUID();
      const parts = [
        "loopcat-v2",
        "backups",
        `${id}${generationOnly ? ".loopcat-workspace-state.zip" : ".loopcat-backup.zip"}`
      ];
      const checked = await writeArchive(parts, value, previous, generationOnly);
      const ref = {
        id,
        path: parts.join("/"),
        createdAt: new Date().toISOString(),
        generationOnly,
        localGeneration: value.generation,
        projectCount: value.projects.length,
        segmentCount: value.counts?.segments ?? value.segments.length,
        ...checked
      };
      const all = [...previous.backups, ref];
      const retained = retainedGenerations(all);
      await advance(previous, { ...previous, backups: retained });
      // A verified replacement and its pointer must both exist before pruning.
      // Shared source assets and legacy files are never removed here.
      const obsolete = all.filter((item) => !retained.some((keep) => keep.id === item.id));
      for (const item of obsolete) {
        const parts = item.path.split("/");
        if (
          parts.length !== 3 ||
          parts[0] !== "loopcat-v2" ||
          parts[1] !== "backups" ||
          !/^[a-f0-9-]+\.loopcat-(?:backup|workspace-state)\.zip$/.test(parts[2])
        )
          continue;
        try {
          await (
            await root.getDirectoryHandle("loopcat-v2")
          )
            .getDirectoryHandle("backups")
            .then((folder) => folder.removeEntry(parts[2]));
        } catch {
          /* A failed cleanup retains extra recovery files. */
        }
      }
      return { ...ref, manifestSaved: true };
    });
  }
  return Object.freeze({
    saveProjectPackage,
    exportFullBackup,
    load,
    discoverBackups,
    file: async (path) => (await file(path.split("/"))).getFile(),
    root,
    read: async (path, expectedDigest) => {
      const checked = await read(await (await file(path.split("/"))).getFile(), { externalRoot: root });
      if (expectedDigest && checked.digest !== expectedDigest)
        throw new Error("Workspace package does not match its verified manifest. Existing local work was preserved.");
      return checked.value;
    }
  });
}
