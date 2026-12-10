export function createUndoStore(limit = 100) {
  const boundedLimit = Math.max(1, Math.min(500, Number(limit) || 100));
  const undoByProject = new Map();
  const redoByProject = new Map();
  const branches = new Map();
  const positions = new WeakMap();
  const detached = new Map();
  const invalidated = new WeakSet();
  let position = 0;

  const projectKey = (projectId) => projectId || "workspace";
  const branch = (projectId) => branches.get(projectKey(projectId)) || 0;

  function insertUndo(projectId, item, order = positions.get(item) ?? ++position) {
    detached.delete(item);
    if (invalidated.has(item)) return;
    positions.set(item, order);
    const undo = stack(undoByProject, projectId);
    const index = undo.findIndex((other) => positions.get(other) > order);
    undo.splice(index < 0 ? undo.length : index, 0, item);
    if (undo.length > boundedLimit) undo.splice(0, undo.length - boundedLimit);
  }

  function pop(map, projectId) {
    const item = stack(map, projectId).pop() || null;
    if (item) detached.set(item, projectKey(projectId));
    return item;
  }

  function stack(map, projectId) {
    const key = projectId || "workspace";
    if (!map.has(key)) map.set(key, []);
    return map.get(key);
  }

  return Object.freeze({
    invalidateAffected(projectId, ids) {
      const affected = new Set(ids);
      if (!affected.size) return;
      branches.set(projectKey(projectId), branch(projectId) + 1);
      for (const [item, key] of detached) {
        if (key === projectKey(projectId) && (item.command.affectedIds || []).some((id) => affected.has(id))) {
          invalidated.add(item);
          detached.delete(item);
        }
      }
      for (const map of [undoByProject, redoByProject])
        map.set(
          projectId || "workspace",
          stack(map, projectId).filter((item) => !(item.command.affectedIds || []).some((id) => affected.has(id)))
        );
    },
    push(projectId, item, order = ++position) {
      branches.set(projectKey(projectId), branch(projectId) + 1);
      insertUndo(projectId, item, order);
      redoByProject.set(projectId || "workspace", []);
    },
    popUndo(projectId) {
      return pop(undoByProject, projectId);
    },
    pushRedo(projectId, item) {
      detached.delete(item);
      if (invalidated.has(item)) return;
      stack(redoByProject, projectId).push(item);
    },
    restoreUndo(projectId, item) {
      insertUndo(projectId, item);
    },
    popRedo(projectId) {
      return pop(redoByProject, projectId);
    },
    discard: (item) => detached.delete(item),
    reservePosition: () => ++position,
    getBranch: branch,
    canUndo(projectId) {
      return stack(undoByProject, projectId).length > 0;
    },
    canRedo(projectId) {
      return stack(redoByProject, projectId).length > 0;
    }
  });
}
