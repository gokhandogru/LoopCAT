import { validateAiProjectBriefControllerOptions } from "./ai-project-brief-controller-contract.js";
import { runProjectOperation } from "../editor/project-operation.js";

function defaultLoader() {
  return import("./install-ai-project-brief-controller.js");
}

export function createLazyAiProjectBriefController(options, boundaries = {}) {
  const load = Object.hasOwn(boundaries, "load") ? boundaries.load : defaultLoader;
  if (typeof load !== "function") throw new TypeError("Lazy AI project brief requires a load function.");
  validateAiProjectBriefControllerOptions(options);
  let controllerPromise = null;
  let controller = null;
  const pendingOperations = new Set();

  function loadController() {
    if (!controllerPromise) {
      controllerPromise = Promise.resolve()
        .then(() => load())
        .then((implementation) => {
          if (typeof implementation?.createAiProjectBriefController !== "function") {
            throw new TypeError("Lazy AI project brief did not install its implementation factory.");
          }
          return implementation.createAiProjectBriefController;
        })
        .then((factory) => {
          const implementation = factory(options);
          if (!implementation || typeof implementation.generate !== "function") {
            throw new TypeError("Lazy AI project brief implementation is incomplete.");
          }
          controller = implementation;
          return implementation;
        })
        .catch((error) => {
          controllerPromise = null;
          throw new Error("AI project brief implementation could not be loaded. Try again.", { cause: error });
        });
    }
    return controllerPromise;
  }

  function generate(...args) {
    return runProjectOperation(options.editorSessionStore, async (operation) => {
      pendingOperations.add(operation);
      try {
        const implementation = await operation.wait(loadController());
        return await implementation.generate(...args);
      } finally {
        pendingOperations.delete(operation);
      }
    });
  }

  function cancel() {
    let canceled = false;
    for (const operation of pendingOperations) {
      if (operation.isCurrent()) {
        operation.cancel();
        canceled = true;
      }
    }
    return Boolean(controller?.cancel?.()) || canceled;
  }

  return Object.freeze({ generate, cancel });
}

export function createAiProjectBriefController(options) {
  return createLazyAiProjectBriefController(options);
}
