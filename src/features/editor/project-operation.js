export function projectOperationCanceled() {
  return new DOMException("Project operation canceled.", "AbortError");
}

/** A session changes at navigation start, including A -> B -> A navigation. */
export function createProjectOperationRegistry(getProject) {
  let generation = 0;
  let navigating = false;
  const operations = new Set();
  const writes = new Set();

  function begin() {
    const origin = generation;
    const projectId = getProject()?.id;
    const controller = new AbortController();
    const isCurrent = () =>
      !navigating && !controller.signal.aborted && origin === generation && getProject()?.id === projectId;
    const assertCurrent = () => {
      if (!isCurrent()) throw projectOperationCanceled();
    };
    const operation = Object.freeze({
      projectId,
      signal: controller.signal,
      isCurrent,
      assertCurrent,
      cancel: () => controller.abort(),
      async wait(promise) {
        // Observe the original rejection even if cancellation wins the race.
        const result = await new Promise((resolve, reject) => {
          const abort = () => reject(projectOperationCanceled());
          Promise.resolve(promise)
            .then(resolve, reject)
            .finally(() => controller.signal.removeEventListener("abort", abort));
          if (controller.signal.aborted) abort();
          else controller.signal.addEventListener("abort", abort, { once: true });
        });
        assertCurrent();
        return result;
      },
      async commit(action) {
        assertCurrent();
        // Register synchronously before invoking the repository. Navigation
        // drains these writes before flushing human edits and releasing leases.
        const promise = Promise.resolve().then(() => {
          assertCurrent();
          return action({ signal: controller.signal });
        });
        writes.add(promise);
        try {
          // A successful transaction wins even if navigation has just started.
          return await promise;
        } finally {
          writes.delete(promise);
        }
      },
      finish: () => operations.delete(operation)
    });
    operations.add(operation);
    return operation;
  }

  function beginNavigation() {
    navigating = true;
    generation += 1;
    for (const operation of operations) operation.cancel();
    const origin = generation;
    return Object.freeze({
      isCurrent: () => origin === generation,
      complete: () => {
        if (origin === generation) navigating = false;
      },
      settle: () => Promise.allSettled([...writes])
    });
  }

  function captureNavigation() {
    const origin = generation;
    return () => !navigating && origin === generation;
  }

  return Object.freeze({ begin, beginNavigation, captureNavigation });
}

export async function runProjectOperation(session, action) {
  const operation = session.beginOperation?.() || createProjectOperationRegistry(session.getProject).begin();
  try {
    operation.assertCurrent();
    return await action(operation);
  } catch (error) {
    if (!operation.isCurrent() || error?.name === "AbortError") return false;
    throw error;
  } finally {
    operation.finish();
  }
}

/** Carry a completed write's token to a newer edit of the same original row. */
export function reconcileCommittedSegmentVersion(live, committed, original, expectedStorageVersion) {
  const expected = Number(expectedStorageVersion || 0);
  const next = Number(committed?.storageVersion);
  if (
    !live ||
    live !== original ||
    live.id !== committed?.id ||
    live.projectId !== committed.projectId ||
    Number(live.storageVersion || 0) !== expected ||
    !Number.isFinite(next) ||
    next <= expected
  )
    return false;
  live.storageVersion = committed.storageVersion;
  return true;
}

/** Keep proposals detached, and reject a save if its source records changed. */
export function guardProjectSegments(session, segments) {
  const originals = new Map(
    segments.map((segment) => [
      segment.id,
      { record: segment, text: JSON.stringify(segment), storageVersion: segment.storageVersion }
    ])
  );
  function matches(segment, original) {
    return Boolean(original) && segment === original.record && JSON.stringify(segment) === original.text;
  }
  return Object.freeze({
    assertCurrent() {
      const current = new Map(session.getSegments().map((segment) => [segment.id, segment]));
      for (const [id, original] of originals) {
        if (!matches(current.get(id), original))
          throw new Error("Segments changed while AI work was running. Retry with the current text.");
      }
    },
    publish(proposals) {
      const current = new Map(session.getSegments().map((segment) => [segment.id, segment]));
      const published = [];
      for (const proposal of proposals) {
        const live = current.get(proposal.id);
        const original = originals.get(proposal.id);
        if (!matches(live, original)) {
          reconcileCommittedSegmentVersion(live, proposal, original?.record, original?.storageVersion);
          continue;
        }
        for (const key of Reflect.ownKeys(live)) Reflect.deleteProperty(live, key);
        Object.defineProperties(live, Object.getOwnPropertyDescriptors(proposal));
        published.push(live);
      }
      return published;
    }
  });
}

/** Late presentation callbacks belong only to the operation's original session. */
export function guardProjectEffects(boundary, getOperation) {
  return Object.fromEntries(
    Object.entries(boundary || {}).map(([key, value]) => [
      key,
      typeof value !== "function"
        ? value
        : (...args) => {
            const operation = getOperation();
            if (operation && !operation.isCurrent()) return undefined;
            return value.apply(boundary, args);
          }
    ])
  );
}
