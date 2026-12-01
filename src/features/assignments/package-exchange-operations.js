import * as engine from "../../vendor/package-exchange.mjs";
import { validateExchangeBackup } from "./package-exchange-recovery.js";

const engines = new Map([
  [engine.proEngine.id, engine.proEngine],
  [engine.loopcatEngine.id, engine.loopcatEngine]
]);
const capabilities = new Set([engine.CONTRACT_CAPABILITY]);
async function validateReturnDocuments(wire, returned) {
  engine.validateReturn(wire, returned);
  const byId = new Map(wire.files.map((file) => [file.id, file]));
  for (const file of returned.files) {
    const original = byId.get(file.fileId);
    await engines
      .get(original.engine.id)
      .export(original, new Map(file.segments.map((s) => [s.id, s.state])), wire.project);
  }
}
/** Static operations only: package content can select a known engine, never executable code. */
export async function executePackageJob(operation, input) {
  if (operation === "validate-backup") return validateExchangeBackup(input);
  if (operation === "prepare") {
    const wire = await engine.fromLoopcatV1(input);
    await engine.validateActivation(wire, capabilities, engines);
    return wire;
  }
  if (operation === "open") {
    const wire = engine.parseAssignment(input);
    await engine.validateActivation(wire, capabilities, engines);
    return { wire, legacy: await engine.toLoopcatV1(wire) };
  }
  if (operation === "return") {
    const returned = await engine.returnFromLoopcatV1(input.legacyReturn, input.wire, input.legacy);
    await validateReturnDocuments(input.wire, returned);
    return returned;
  }
  if (operation === "stage") {
    const returned = engine.parseReturn(input.returned),
      wire = input.wire || (await engine.fromLoopcatV1(input.legacy));
    await validateReturnDocuments(wire, returned);
    return engine.returnToLoopcatV1(returned, wire, input.legacy);
  }
  if (operation === "export") {
    const file = input.file,
      rows = new Map(input.segments.map((s) => [s.originId, s]));
    if (rows.size !== file.segments.length) throw new Error("The assigned segment set changed.");
    const states = new Map(
      file.segments.map((s) => {
        const row = rows.get(s.id);
        if (!row || row.source !== s.source) throw new Error("The assigned source changed.");
        return [s.id, engine.stateFromLoopcatView(row, s.baseline)];
      })
    );
    const adapter = engines.get(file.engine.id);
    if (!adapter) throw new Error("Update the app to open this reconstruction engine.");
    let result = await adapter.export(file, states, input.project);
    // The pinned LoopCAT package adapter emits native XLIFF strings through
    // TextEncoder, even when its retained XML declares UTF-16 or a code page.
    // Normalize that known UTF-8 boundary without changing the vendor bundle or
    // the Pro adapter, whose exporter already preserves its source encoding.
    if (adapter === engine.loopcatEngine && /^(?:xlf|xliff|sdlxliff)$/.test(file.format)) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
      const normalized = text.replace(
        /^(<\?xml[^?]*\bencoding\s*=\s*)(["'])([^"']*)\2/i,
        (_match, prefix, quote) => `${prefix}${quote}UTF-8${quote}`
      );
      if (normalized !== text) {
        result = {
          ...result,
          bytes: new TextEncoder().encode(normalized),
          warnings: [...result.warnings, "Native XLIFF export uses UTF-8; its XML declaration was updated to match."]
        };
      }
    }
    return { ...result, digest: engine.digestBytes(result.bytes) };
  }
  if (operation === "encode") {
    const bytes = engine.encodeTranslationArchive(input);
    return { bytes, digest: engine.digestBytes(bytes) };
  }
  if (operation === "decode") return engine.decodeTranslationArchive(input);
  throw new Error("Unknown package operation.");
}
