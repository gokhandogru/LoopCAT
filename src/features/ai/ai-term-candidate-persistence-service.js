import { projectOperationCanceled } from "../editor/project-operation.js";
/**
 * Owns AI term-candidate lookup, stable deduplication, record construction,
 * sequential persistence, aggregation, and linked-project dirtiness. Term
 * storage, project records, resource identity, and text normalization remain
 * injected.
 *
 * @param {{
 *   project: { get: () => any },
 *   termbase: { list: (query: object) => Promise<any[]>, save: (term: object, options?: any) => Promise<any> },
 *   normalize: { stableLower: (value: unknown) => string },
 *   workspace: { markProjectsUsingResourceDirty: (type: string, name: string, sourceLang: string, targetLang: string) => void }
 * }} options
 */
export function createAiTermCandidatePersistenceService(options) {
  const project = options?.project;
  const termbase = options?.termbase;
  const normalize = options?.normalize;
  const workspace = options?.workspace;
  if (typeof project?.get !== "function") {
    throw new TypeError("AiTermCandidatePersistenceService requires a project boundary.");
  }
  if (
    typeof termbase?.list !== "function" ||
    typeof termbase?.save !== "function" ||
    typeof normalize?.stableLower !== "function" ||
    typeof workspace?.markProjectsUsingResourceDirty !== "function"
  ) {
    throw new TypeError(
      "AiTermCandidatePersistenceService requires termbase, normalization, and workspace boundaries."
    );
  }

  function termKey(term = {}) {
    return `${normalize.stableLower(term.sourceTerm)}::${normalize.stableLower(term.targetTerm)}`;
  }

  async function saveCandidates(terms = [], termBaseName, options = {}) {
    const origin = options.project || project.get();
    const sourceLang = origin?.sourceLang;
    const targetLang = origin?.targetLang;
    const resourceId = origin?.resourceLinks?.find(
      (link) => link.type === "termbase" && link.name === termBaseName
    )?.resourceId;
    const assertCurrent = () => {
      options.operation?.assertCurrent();
      if (options.signal?.aborted || (!options.operation && project.get()?.id !== origin?.id))
        throw projectOperationCanceled();
    };
    assertCurrent();
    const existingTerms = await termbase.list({
      sourceLang: sourceLang,
      targetLang: targetLang,
      termBaseNames: [termBaseName]
    });
    assertCurrent();
    const existingKeys = new Set(existingTerms.map(termKey));
    const candidates = (terms || []).filter((term) => {
      const key = termKey(term);
      if (existingKeys.has(key)) return false;
      existingKeys.add(key);
      return true;
    });
    const savedTerms = [];
    try {
      for (const term of candidates) {
        assertCurrent();
        const record = {
          sourceTerm: term.sourceTerm,
          targetTerm: term.targetTerm,
          notes: ["AI extracted term candidate. Review before relying on it.", term.note].filter(Boolean).join(" "),
          sourceLang: sourceLang,
          targetLang: targetLang,
          termBaseName,
          ...(resourceId ? { resourceId } : {}),
          isForbidden: false
        };
        const save = (writeOptions) => termbase.save(record, { ...writeOptions, assertCurrent });
        const saved = options.operation ? await options.operation.commit(save) : await save({ signal: options.signal });
        savedTerms.push(saved);
      }
    } finally {
      if (savedTerms.length) {
        workspace.markProjectsUsingResourceDirty("termbase", termBaseName, sourceLang, targetLang);
      }
    }
    return {
      savedTerms,
      duplicateCount: Math.max(0, (terms || []).length - savedTerms.length)
    };
  }

  return Object.freeze({ saveCandidates });
}
