import { validateAiOpenAiSuggestionControllerOptions } from "./ai-openai-suggestion-controller-contract.js";
import { runProjectOperation } from "../editor/project-operation.js";

function defaultLoader() {
  return import("./install-ai-openai-suggestion-controller.js");
}

export function createLazyAiOpenAiSuggestionController(options, boundaries = {}) {
  const load = Object.hasOwn(boundaries, "load") ? boundaries.load : defaultLoader;
  if (typeof load !== "function") throw new TypeError("Lazy direct OpenAI suggestion requires a load function.");
  validateAiOpenAiSuggestionControllerOptions(options);
  let controllerPromise = null;
  let controller = null;
  const pendingOperations = new Set();

  function loadController() {
    if (!controllerPromise) {
      controllerPromise = Promise.resolve()
        .then(() => load())
        .then((implementation) => {
          if (typeof implementation?.createAiOpenAiSuggestionController !== "function") {
            throw new TypeError("Lazy direct OpenAI suggestion did not install its implementation factory.");
          }
          return implementation.createAiOpenAiSuggestionController;
        })
        .then((factory) => {
          const implementation = factory(options);
          if (!implementation || typeof implementation.create !== "function") {
            throw new TypeError("Lazy direct OpenAI suggestion implementation is incomplete.");
          }
          controller = implementation;
          return implementation;
        })
        .catch((error) => {
          controllerPromise = null;
          throw new Error("Direct OpenAI suggestion implementation could not be loaded. Try again.", { cause: error });
        });
    }
    return controllerPromise;
  }

  function create(...args) {
    return runProjectOperation(options.editorSessionStore, async (operation) => {
      pendingOperations.add(operation);
      try {
        const implementation = await operation.wait(loadController());
        return await implementation.create(...args);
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

  return Object.freeze({ create, cancel });
}

export function createAiOpenAiSuggestionController(options) {
  return createLazyAiOpenAiSuggestionController(options);
}
