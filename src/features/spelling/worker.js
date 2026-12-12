import wasmBinary from "hunspell-wasm/wasm/hunspell.wasm";
import { createEngine } from "./engine.js";

let engine;
const vocabulary = new Map();
function check(word) {
  if (!vocabulary.has(word)) {
    if (vocabulary.size >= 30000) vocabulary.clear();
    vocabulary.set(word, engine.check(word));
  }
  return vocabulary.get(word);
}
globalThis.onmessage = async ({ data: { id, action, payload } }) => {
  try {
    let result;
    if (action === "load") {
      engine?.dispose();
      vocabulary.clear();
      engine = await createEngine(payload.aff, payload.dic, wasmBinary);
      result = true;
    } else if (action === "check") result = payload.map(check);
    else if (action === "suggest") result = engine.suggest(payload);
    else throw Error("Unknown spelling request.");
    globalThis.postMessage({ id, result });
  } catch (error) {
    globalThis.postMessage({ id, error: String(error.message || error) });
  }
};
