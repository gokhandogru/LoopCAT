function commandReceipt(command, result) {
  return Object.freeze({
    id: globalThis.crypto?.randomUUID?.() || `command-${Date.now()}`,
    commandId: command.id,
    projectId: command.projectId || null,
    scope: command.scope || "workspace",
    affectedIds: Object.freeze(
      command.provenance?.affectedIdsTruncated ? command.affectedIds.slice(0, 100) : [...(command.affectedIds || [])]
    ),
    provenance: Object.freeze({ ...(command.provenance || { origin: "user" }) }),
    reversible: typeof command.undo === "function",
    undoLabel: String(command.undoLabel || `Undo ${command.label || command.id}`),
    executedAt: new Date().toISOString(),
    recoveryToken: result?.recoveryToken || null
  });
}

export function createCommandBus({ undoStore }) {
  if (!undoStore?.push) throw new TypeError("CommandBus requires an UndoStore.");
  const pendingByProject = new Map();

  // Keep the first operation synchronous up to its first await. Subsequent
  // mutations wait for the same project's history publication, not other projects.
  function serialize(projectId, action) {
    const key = projectId || "workspace";
    const previous = pendingByProject.get(key);
    const operation = previous ? previous.then(action) : action();
    const settled = Promise.resolve(operation).catch(() => {});
    pendingByProject.set(key, settled);
    void settled.then(() => {
      if (pendingByProject.get(key) === settled) pendingByProject.delete(key);
    });
    return operation;
  }

  function recordApplied(command, result = {}, position = undefined) {
    if (!command?.id || typeof command.execute !== "function") {
      throw new TypeError("A previously applied command still requires an ID and redo function.");
    }
    const receipt = commandReceipt(command, result);
    if (receipt.reversible) undoStore.push(command.projectId, { command, receipt }, position);
    return { result, receipt };
  }

  async function execute(command, options = {}) {
    if (!command?.id || typeof command.execute !== "function")
      throw new TypeError("A command ID and execute function are required.");
    return await serialize(command.projectId, async () => {
      globalThis.window?.CatHan?.ownership?.assertWritable(command.projectId);
      const position = undoStore.reservePosition();
      const result = await command.execute();
      if (options.record === false) return { result, receipt: commandReceipt(command, result) };
      return recordApplied(command, result, position);
    });
  }

  return Object.freeze({
    execute,
    recordApplied,
    async undo(projectId) {
      return await serialize(projectId, async () => {
        globalThis.window?.CatHan?.ownership?.assertWritable(projectId);
        const branch = undoStore.getBranch(projectId);
        const item = undoStore.popUndo(projectId);
        if (!item) return null;
        try {
          const result = await item.command.undo(item.receipt);
          const superseded = Boolean(result?.superseded || undoStore.getBranch(projectId) !== branch);
          if (!superseded) undoStore.pushRedo(projectId, item);
          else undoStore.discard(item);
          return { result, receipt: item.receipt, ...(superseded ? { superseded: true } : {}) };
        } catch (error) {
          undoStore.restoreUndo(projectId, item);
          throw error;
        }
      });
    },
    async redo(projectId) {
      return await serialize(projectId, async () => {
        globalThis.window?.CatHan?.ownership?.assertWritable(projectId);
        const branch = undoStore.getBranch(projectId);
        const item = undoStore.popRedo(projectId);
        if (!item) return null;
        try {
          const result = await item.command.execute();
          const receipt = commandReceipt(item.command, result);
          item.receipt = receipt;
          undoStore.restoreUndo(projectId, item);
          return {
            result,
            receipt,
            ...(result?.superseded || undoStore.getBranch(projectId) !== branch ? { superseded: true } : {})
          };
        } catch (error) {
          if (undoStore.getBranch(projectId) === branch) undoStore.pushRedo(projectId, item);
          else undoStore.discard(item);
          throw error;
        }
      });
    },
    canUndo: undoStore.canUndo,
    canRedo: undoStore.canRedo
  });
}
