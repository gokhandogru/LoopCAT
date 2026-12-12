import { resourcePairKey, resourceSourceKey } from "./resource-query-core.js";

import {
  decodeResource,
  retainOriginalBytes,
  MAX_RESOURCE_FILE_BYTES as MAX_FILE_BYTES
} from "./resource-file-codec.js";
import { parseDelimitedTable, readWorkbookRows } from "./resource-original-table.js";
import { exportResourceOriginal, recoveryFile } from "./resource-original-export.js";
const pause = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
const clean = (value) => String(value ?? "").trim();
const normalizedHeader = (value) =>
  clean(value)
    .toLowerCase()
    .replace(/[\s_-]/g, "");
const FIELD_ALIASES = {
  source: ["source", "sourceterm", "src", "term"],
  target: ["target", "targetterm", "translation", "tgt", "preferredterm", "approvedterm"],
  notes: ["note", "notes", "comment", "comments"],
  status: ["status", "termstatus", "forbidden", "isforbidden"],
  definition: ["definition"],
  domain: ["domain"],
  subject: ["subject", "subjectfield"],
  partOfSpeech: ["partofspeech", "pos"],
  usageExample: ["usageexample", "example", "context"],
  caseSensitivity: ["casesensitivity"],
  matchMode: ["matchmode"],
  fuzzyThreshold: ["fuzzythreshold"]
};

export function readDelimitedResourceRows(text, fileName = "") {
  return parseDelimitedTable(text, fileName).rows;
}

function inferredMapping(rows, options) {
  const header = rows[0] || [];
  const result = /** @type {any} */ ({});
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const names = [
      ...aliases,
      ...(field === "source" ? [options.sourceLang] : field === "target" ? [options.targetLang] : [])
    ]
      .filter(Boolean)
      .map(normalizedHeader);
    result[field] = header.findIndex((value) => names.includes(normalizedHeader(value)));
  }
  result.hasHeader = result.source >= 0 && result.target >= 0;
  if (!result.hasHeader)
    Object.assign(result, {
      source: 0,
      target: 1,
      notes: header.length > 2 ? 2 : -1,
      status: header.length > 3 ? 3 : -1
    });
  return { ...result, ...options.mapping };
}

function xmlLanguages(text) {
  const pattern = /<(?:[\w.-]+:)?(?:tuv|langset|langsec)\s[^>]*?(?:xml:lang|\blang)\s*=\s*["']([^"']+)["']/gi;
  const xml = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, "");
  return [
    ...new Set(Array.from(xml.matchAll(pattern), (match) => match[1]).filter((language) => language !== "*all*"))
  ];
}

function duplicateSummary(rows, existing, type, preserveConcepts = false, previous = null) {
  const owners = [],
    unique = [],
    sources = new Map(),
    pairs = new Map();
  const byId = new Map(existing.map((entry) => [entry.id, entry]));
  const pairKey = (row) =>
    JSON.stringify([
      resourcePairKey(row, type),
      preserveConcepts ? row.conceptId || "" : "",
      type === "tm" ? row.source : row.sourceTerm,
      type === "tm" ? row.target : row.targetTerm
    ]);
  function remember(row) {
    const source = resourceSourceKey(row, type);
    if (!sources.has(source)) sources.set(source, new Set());
    sources.get(source).add(type === "tm" ? row.target : row.targetTerm);
    const key = pairKey(row);
    pairs.set(key, pairs.has(key) ? null : row);
  }
  for (const entry of existing) remember(entry);
  let alternatives = 0;
  for (const [index, row] of rows.entries()) {
    const pair = pairKey(row);
    const owner = byId.get(previous?.occurrences?.[index]?.entryId) || pairs.get(pair);
    if (owner) {
      owners.push(owner);
      continue;
    }
    const source = resourceSourceKey(row, type);
    if (sources.has(source) && !sources.get(source).has(type === "tm" ? row.target : row.targetTerm)) alternatives++;
    unique.push(row);
    owners.push(row);
    remember(row);
    // Ambiguous preexisting duplicates never receive a new occurrence link.
    pairs.set(pair, row);
  }
  return { exact: rows.length - unique.length, alternatives, unique, owners };
}

/** @param {{storage:any,tm:any,termbase:any,tmx:any,tbx:any,project:any}} dependencies */
export function createResourceTransferService({ storage, tm, termbase, tmx, tbx, project }) {
  if (!storage?.get || !storage?.getAllByIndex || !project?.createResource)
    throw new TypeError("Resource transfer requires storage and resource creation.");
  const originals = new WeakMap();
  const committed = new WeakSet();
  const readExisting = (type, resourceId) =>
    resourceId
      ? storage.getAllByIndex(type === "tm" ? "tmEntries" : "terms", "resourceId", resourceId)
      : Promise.resolve([]);

  async function prepareImport(file, input = {}) {
    const options = /** @type {any} */ (input);
    if (!file || Number(file.size) > MAX_FILE_BYTES) throw new Error("Choose a resource file smaller than 150 MB.");
    const type = options.type === "tm" ? "tm" : "tb";
    const resource = options.resourceId
      ? storage.readResourceSummaries
        ? (await storage.readResourceSummaries(options.resourceId))[0]
        : await storage.get("resources", options.resourceId)
      : null;
    if (options.resourceId && !resource) throw new Error("The destination resource no longer exists.");
    if (resource && resource.type !== (type === "tm" ? "tm" : "termbase"))
      throw new Error("The destination resource has the wrong type.");
    if (resource?.archived) throw new Error("Restore this resource before importing entries.");
    const fileName = String(file.name || "resource");
    const extension = fileName.split(".").at(-1).toLowerCase();
    const format = extension;
    if (
      (type === "tm" && extension !== "tmx") ||
      (type === "tb" && !["tbx", "xlsx", "csv", "tsv", "txt"].includes(extension))
    )
      throw new Error(
        type === "tm" ? "Choose a TMX translation-memory file." : "Choose a TBX, CSV, TSV or XLSX termbase file."
      );
    const bytes =
      typeof file.arrayBuffer === "function"
        ? new Uint8Array(await file.arrayBuffer())
        : new TextEncoder().encode(await file.text());
    if (bytes.length > MAX_FILE_BYTES) throw new Error("Choose a resource file smaller than 150 MB.");
    const decoded = format === "xlsx" ? null : decodeResource(bytes, fileName, options.encoding);
    const source = decoded?.text || "";
    const projectName = options.projectName || "Resources import";
    const detectedLanguages = ["tmx", "tbx"].includes(format) ? xmlLanguages(source) : [];
    const sourceLang = clean(resource?.sourceLang || options.sourceLang || detectedLanguages[0]);
    const targetLang = clean(
      resource?.targetLang || options.targetLang || detectedLanguages.find((language) => language !== sourceLang)
    );
    const name = clean(resource?.name || options.name || fileName.replace(/\.[^.]+$/, ""));
    const validation = { errors: [], warnings: [], invalidRows: [] };
    if (!sourceLang || !targetLang) validation.errors.push("Choose source and target languages before importing.");
    let invalidCount = 0;
    let rows = [],
      columns = [],
      mapping = null,
      sheetName = "",
      sheetNames = [],
      rawRows = [];
    if (["csv", "tsv", "txt", "xlsx"].includes(format)) {
      if (format === "xlsx") {
        const workbook = await readWorkbookRows(bytes, options.sheetName);
        rawRows = workbook.rows;
        sheetName = workbook.sheetName;
        sheetNames = workbook.sheetNames;
        validation.warnings.push("Only the selected worksheet is imported. Formula cells stay in the original.");
      } else rawRows = readDelimitedResourceRows(source, fileName);
      mapping = inferredMapping(rawRows, { sourceLang, targetLang, mapping: options.mapping });
      const width = rawRows.reduce((max, row) => Math.max(max, row.length), 0);
      columns = Array.from({ length: width }, (_, index) => ({
        index,
        label: mapping.hasHeader ? clean(rawRows[0]?.[index]) || `Column ${index + 1}` : `Column ${index + 1}`
      }));
      if (
        !Number.isInteger(mapping.source) ||
        !Number.isInteger(mapping.target) ||
        mapping.source < 0 ||
        mapping.target < 0 ||
        mapping.source >= width ||
        mapping.target >= width ||
        mapping.source === mapping.target
      )
        validation.errors.push("Choose different source and target columns.");
      if (!validation.errors.length) {
        const data = rawRows.slice(mapping.hasHeader ? 1 : 0);
        const valid = [],
          indices = [];
        for (let index = 0; index < data.length; index += 1) {
          const row = data[index];
          if (!clean(row[mapping.source]) || !clean(row[mapping.target])) {
            validation.invalidRows.push({
              row: index + (mapping.hasHeader ? 2 : 1),
              reason: "Missing source or target term"
            });
            continue;
          }
          valid.push(row);
          indices.push(index + (mapping.hasHeader ? 1 : 0));
        }
        if (valid.length) {
          const quote = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
          const canonical = [
            "source\ttarget\tnotes\tstatus",
            ...valid.map((row) =>
              [row[mapping.source], row[mapping.target], row[mapping.notes] || "", row[mapping.status] || ""]
                .map(quote)
                .join("\t")
            )
          ].join("\n");
          rows = await termbase.parseTermList(canonical, {
            sourceLang,
            targetLang,
            termBaseName: name,
            fileName: "mapped.tsv"
          });
          rows = rows.map((term, index) => {
            const raw = valid[index];
            const metadata = Object.fromEntries(
              Object.keys(FIELD_ALIASES)
                .filter((field) => !["source", "target", "notes", "status"].includes(field) && mapping[field] >= 0)
                .map((field) => [field, clean(raw[mapping[field]])])
            );
            const status = clean(raw[mapping.status]).toLowerCase();
            return {
              ...term,
              ...metadata,
              originalLocation: { row: indices[index] },
              ...(status === "admitted" ? { status, isForbidden: false } : {}),
              matchMode: ["exact", "prefix", "fuzzy"].includes(metadata.matchMode) ? metadata.matchMode : "exact",
              caseSensitivity: ["sensitive", "initial-sensitive", "insensitive"].includes(metadata.caseSensitivity)
                ? metadata.caseSensitivity
                : "insensitive",
              fuzzyThreshold: Math.max(50, Math.min(100, Number(metadata.fuzzyThreshold) || 85))
            };
          });
        }
      }
      invalidCount = validation.invalidRows.length;
    } else if (!validation.errors.length) {
      let total = 0;
      const tracking = {
        includeOriginalLocation: true,
        requireLanguagePair: true,
        onUnitCount: (count) => {
          total = count;
        }
      };
      if (format === "tmx")
        rows = await (tmx.parseTmxAsync || tmx.parseTmx)(
          source,
          { sourceLang, targetLang, tmName: name, projectName, ...tracking },
          { yieldFn: pause }
        );
      else
        rows = await (tbx.parseTbxAsync || tbx.parseTbx)(
          source,
          { sourceLang, targetLang, termBaseName: name, ...tracking },
          { yieldFn: pause }
        );
      invalidCount = Math.max(0, total - new Set(rows.map((row) => row.originalLocation?.unit)).size);
      if (invalidCount)
        validation.invalidRows.push({
          count: invalidCount,
          reason: "Entries without both selected language texts were skipped."
        });
    }
    if (!rows.length && !validation.errors.length)
      validation.errors.push("No valid entries were found for the selected languages and columns.");
    const existing = await readExisting(type, resource?.id);
    const duplicates = duplicateSummary(rows, existing, type, format === "tbx");
    if (detectedLanguages.length > 2)
      validation.warnings.push(
        "Only the selected language pair will be imported; the other languages are kept in your original file."
      );
    const preview = {
      type,
      resourceId: resource?.id || "",
      name,
      sourceLang,
      targetLang,
      detectedLanguages,
      fileName,
      format,
      sheetName,
      sheetNames,
      encoding: decoded?.encoding || "",
      rows,
      sampleRows: rows.slice(0, 10),
      rawSampleRows: rawRows.slice(0, 6),
      columns,
      mapping,
      validation,
      duplicates: { exact: duplicates.exact, alternatives: duplicates.alternatives },
      total: rows.length + invalidCount,
      valid: rows.length,
      invalid: invalidCount
    };
    originals.set(preview, { ...structuredClone(preview), bytes, projectName, encoding: decoded?.encoding || "" });
    return preview;
  }

  async function storeOriginal(resource, file) {
    const live = await storage.get("resources", resource.id);
    if (
      !live ||
      live.archived ||
      live.type !== resource.type ||
      live.sourceLang !== resource.sourceLang ||
      live.targetLang !== resource.targetLang
    )
      throw new Error("The destination was removed or archived. Prepare the import again.");
    const originalFiles = [...(live.originalFiles || [])];
    const index = originalFiles.findIndex((item) => item.id === file.id);
    if (index >= 0) originalFiles[index] = file;
    else originalFiles.push(file);
    const updated = { ...live, originalFiles, updatedAt: new Date().toISOString() };
    if (storage.commitMutation)
      await storage.commitMutation(null, null, {
        changes: [{ store: "resources", value: updated, assertValue: live }]
      });
    else if (storage.put) await storage.put("resources", updated);
    else Object.assign(live, updated);
    return storage.get("resources", resource.id);
  }

  async function commitImport(preview, options = {}) {
    const { signal, onProgress } = /** @type {any} */ (options);
    const original = originals.get(preview);
    if (!original || committed.has(preview)) throw new Error("Prepare a new import preview before importing.");
    if (original.validation.errors.length) throw new Error(original.validation.errors.join(" "));
    signal?.throwIfAborted();
    let resource = original.resourceId ? await storage.get("resources", original.resourceId) : null;
    if (original.resourceId && (!resource || resource.archived))
      throw new Error("The destination was removed or archived. Prepare the import again.");
    if (resource && (resource.sourceLang !== original.sourceLang || resource.targetLang !== original.targetLang))
      throw new Error("The destination languages changed. Prepare the import again.");
    const payload = await retainOriginalBytes(original.bytes);
    const previous = resource?.originalFiles?.find(
      (item) =>
        item.complete === false &&
        item.sha256 === payload.sha256 &&
        item.fileName === original.fileName &&
        item.sourceLang === original.sourceLang &&
        item.targetLang === original.targetLang &&
        item.encoding === original.encoding &&
        item.sheetName === original.sheetName &&
        JSON.stringify(item.mapping) === JSON.stringify(original.mapping) &&
        item.occurrences.length === original.rows.length
    );
    const duplicateCheck = duplicateSummary(
      original.rows,
      await readExisting(original.type, resource?.id),
      original.type,
      original.format === "tbx",
      previous
    );
    signal?.throwIfAborted();
    if (!resource)
      resource = await project.createResource({
        type: original.type === "tm" ? "tm" : "termbase",
        name: original.name,
        sourceLang: original.sourceLang,
        targetLang: original.targetLang,
        languages: [original.sourceLang, original.targetLang]
      });
    committed.add(preview);
    const result = {
      resource,
      imported: 0,
      skipped: duplicateCheck.exact,
      invalid: original.invalid,
      alternatives: duplicateCheck.alternatives,
      cancelled: false,
      errors: []
    };
    const concepts = new Map();
    const makeId = (prefix) => storage.makeId?.(prefix) || `${prefix}-${crypto.randomUUID()}`;
    const identities = new Map(
      duplicateCheck.unique.map((row) => [row, makeId(original.type === "tm" ? "tm" : "term")])
    );
    const retained = {
      id: previous?.id || makeId("resource-file"),
      fileName: original.fileName,
      format: original.format,
      sourceLang: original.sourceLang,
      targetLang: original.targetLang,
      projectName: original.projectName,
      sheetName: original.sheetName,
      mapping: original.mapping,
      encoding: original.encoding,
      ...payload,
      complete: false,
      occurrences: duplicateCheck.owners.map((owner, index) => ({ index, entryId: identities.get(owner) || owner.id }))
    };
    result.resource = await storeOriginal(resource, retained);
    for (let offset = 0; offset < duplicateCheck.unique.length; offset += 100) {
      if (signal?.aborted) {
        result.cancelled = true;
        break;
      }
      const batch = duplicateCheck.unique.slice(offset, offset + 100).map((row) => {
        const entry = {
          ...row,
          id: identities.get(row),
          resourceId: resource.id,
          sourceLang: resource.sourceLang,
          targetLang: resource.targetLang,
          ...(original.type === "tm" ? { tmName: resource.name, isSeeded: true } : { termBaseName: resource.name })
        };
        delete entry.originalLocation;
        delete entry.storageVersion;
        delete entry.storageWriter;
        delete entry.storageGeneration;
        if (original.type === "tb") {
          const concept =
            row.conceptId ||
            (original.format === "tbx" ? (row.originalLocation?.unit ?? entry.id) : row.id || entry.id);
          if (!concepts.has(concept)) concepts.set(concept, makeId("concept"));
          entry.conceptId = concepts.get(concept);
          entry.sourceDesignationId = makeId("term-designation");
          entry.targetDesignationId = makeId("term-designation");
        }
        return entry;
      });
      try {
        if (original.type === "tm") {
          // The legacy TM importer folds text within each call. Separate only
          // collisions so case/spacing variants remain distinct reviewed units.
          const groups = [];
          const keys = [];
          for (const entry of batch) {
            const normalize = tm.normalizeText || ((text) => clean(text).toLowerCase());
            const key = JSON.stringify([normalize(entry.source), normalize(entry.target)]);
            let index = keys.findIndex((seen) => !seen.has(key));
            if (index < 0) {
              index = groups.length;
              groups.push([]);
              keys.push(new Set());
            }
            keys[index].add(key);
            groups[index].push(entry);
          }
          for (const group of groups) {
            const count = await tm.importTmEntries(group, { originalPending: true });
            result.imported += typeof count === "number" ? count : group.length;
          }
        } else {
          const count = await termbase.importTerms(batch, { originalPending: true });
          result.imported += typeof count === "number" ? count : batch.length;
        }
      } catch (error) {
        result.errors.push(error.message || String(error));
        // A legacy importer can commit records before index maintenance fails.
        // Recount persisted identities so the report never labels them unsaved.
        const persisted = await Promise.all(
          batch.map((entry) => storage.get(original.type === "tm" ? "tmEntries" : "terms", entry.id))
        );
        const completedBeforeBatch = offset;
        result.imported = completedBeforeBatch + persisted.filter(Boolean).length;
        break;
      }
      await onProgress?.({ saved: result.imported, total: duplicateCheck.unique.length, skipped: result.skipped });
      await pause();
    }
    if (!result.cancelled && !result.errors.length && result.imported === duplicateCheck.unique.length)
      result.resource = await storeOriginal(resource, { ...retained, complete: true });
    return result;
  }

  async function importFile(file, settings) {
    if (settings.projectResource && !settings.resourceId) {
      const candidates = (await (storage.readResourceSummaries?.() || storage.getAll("resources"))).filter(
        (resource) =>
          resource.type === (settings.type === "tm" ? "tm" : "termbase") &&
          resource.name === settings.name &&
          resource.sourceLang === settings.sourceLang &&
          resource.targetLang === settings.targetLang
      );
      if (candidates.length > 1) throw new Error("An original occurrence is missing or ambiguous.");
      if (candidates.length) settings = { ...settings, resourceId: candidates[0].id };
    }
    const preview = await prepareImport(file, settings);
    if (
      settings.projectResource &&
      (preview.sourceLang !== settings.sourceLang || preview.targetLang !== settings.targetLang)
    )
      throw new Error("The destination languages changed. Prepare the import again.");
    const result = await commitImport(preview, settings);
    if (result.errors.length) throw new Error(result.errors.join(" "));
    return result;
  }

  function exportOriginal(type, resource, entries, fileId, options = {}) {
    return exportResourceOriginal(prepareImport, type, resource, entries, fileId, options);
  }

  async function exportLocatedOriginal(type, resource, entries, file, options = {}) {
    const preview = await prepareImport(file, { type, resourceId: resource.id });
    if (preview.validation.errors.length) throw new Error(preview.validation.errors.join(" "));
    const source = type === "tm" ? "source" : "sourceTerm";
    const target = type === "tm" ? "target" : "targetTerm";
    const bySource = new Map();
    for (const entry of entries) bySource.set(entry[source], bySource.has(entry[source]) ? null : entry);
    const seen = new Map();
    const occurrences = preview.rows.map((row, index) => {
      const owner = bySource.get(row[source]);
      if (!owner || (seen.has(row[source]) && seen.get(row[source]) !== row[target]))
        throw new Error("An original occurrence is missing or ambiguous.");
      seen.set(row[source], row[target]);
      return { index, entryId: owner.id };
    });
    const original = originals.get(preview);
    const located = {
      id: storage.makeId("resource-file"),
      fileName: preview.fileName,
      format: preview.format,
      sheetName: preview.sheetName,
      sourceLang: preview.sourceLang,
      targetLang: preview.targetLang,
      encoding: original.encoding,
      mapping: preview.mapping,
      projectName: type === "tm" ? bySource.get(preview.rows[0][source]).projectName : original.projectName,
      ...(await retainOriginalBytes(original.bytes)),
      complete: true,
      occurrences
    };
    const output = await exportOriginal(type, { ...resource, originalFiles: [located] }, entries, located.id, options);
    if (output) await storeOriginal(resource, located);
    return output;
  }

  function exportEntries(type, resource, entries, format = type === "tm" ? "tmx" : "tbx") {
    if (!Array.isArray(entries)) throw new TypeError("Choose committed entries to export.");
    if (!resource?.sourceLang || !resource?.targetLang) throw new Error("Resource languages are required for export.");
    const name =
      clean(resource.name || "resource")
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .replace(/[. ]+$/, "") || "resource";
    const stem = `${name}_${resource.sourceLang}-${resource.targetLang}`;
    if (type === "tm" && format === "tmx")
      return {
        filename: `${stem}.tmx`,
        content: tmx.buildTmx(entries, { ...resource, tmName: resource.name }),
        mimeType: "application/xml"
      };
    if (type !== "tm" && format === "tbx")
      return {
        filename: `${stem}.tbx`,
        content: tbx.buildTbx(entries, { ...resource, termBaseName: resource.name }),
        mimeType: "application/xml"
      };
    if (format === "csv" || format === "tsv") {
      const fields =
        type === "tm"
          ? ["source", "target", "sourceLang", "targetLang", "projectName", "domain", "createdAt", "updatedAt"]
          : [
              "sourceTerm",
              "targetTerm",
              "sourceLang",
              "targetLang",
              "notes",
              "status",
              "definition",
              "domain",
              "subject",
              "partOfSpeech",
              "usageExample",
              "caseSensitivity",
              "matchMode",
              "fuzzyThreshold"
            ];
      const delimiter = format === "tsv" ? "\t" : ",";
      const cell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
      return {
        filename: `${stem}.${format}`,
        content:
          "\uFEFF" +
          [
            fields,
            ...entries.map((row) =>
              fields.map((field) => (field === "status" && row.isForbidden ? "forbidden" : row[field]))
            )
          ]
            .map((row) => row.map(cell).join(delimiter))
            .join("\r\n"),
        mimeType: format === "tsv" ? "text/tab-separated-values;charset=utf-8" : "text/csv;charset=utf-8"
      };
    }
    throw new Error("Choose a supported export format.");
  }
  return Object.freeze({
    prepareImport,
    commitImport,
    importFile,
    exportEntries,
    exportOriginal,
    exportLocatedOriginal,
    recoveryFile
  });
}
