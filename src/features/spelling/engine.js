import initialize from "hunspell-wasm/wasm/hunspell.js";
import { Hunspell } from "hunspell-wasm";

// The caller supplies verified data. The worker embeds the pinned executable
// separately, so a language pack can never select an engine or execute code.
export async function createEngine(aff, dic, wasmBinary = undefined) {
  const options = wasmBinary ? { wasmBinary, locateFile: () => "hunspell.wasm" } : {};
  const module = await /** @type {any} */ (initialize)(options);
  const bytes = (value) => (value instanceof Uint8Array ? value : new Uint8Array(value));
  // Emscripten FS accepts typed arrays. Avoid copying large dictionaries to JS strings.
  const instance = new Hunspell(module, /** @type {any} */ (bytes(aff)), /** @type {any} */ (bytes(dic)));
  if (!/^utf-?8$/i.test(instance.getDictionaryEncoding())) {
    instance.dispose();
    throw Error("The dictionary needs UTF-8 conversion before publication.");
  }
  return {
    check: (word) => instance.testSpelling(word.normalize("NFC")),
    suggest: (word) => instance.getSpellingSuggestions(word.normalize("NFC")).slice(0, 8),
    dispose: () => instance.dispose()
  };
}
