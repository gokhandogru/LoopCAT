import { diffMatchSource } from "./match-source-diff.js";
import { forbiddenTargetFilter, plainSuggestion, reusableTarget, suggestionContext } from "./translation-safety.js";

/**
 * Owns active-segment TM-match lookup, stale-result suppression, localized safe
 * presentation, and target-insertion intent. Session records, TM selection and
 * lookup, localization, target commands, and browser DOM primitives are injected.
 *
 * @param {{
 *   root: any,
 *   session: { getProject: () => any, getActiveSegment: () => any },
 *   tm: { getNames: () => string[], getLinks?: () => any[], context?: (segment: any) => object, findMatches: (options: object) => Promise<any[]>, findFragments?: (options: object) => Promise<any[]>, getTerms?: () => any[] },
 *   onError?: (error: Error) => void,
 *   localization: {
 *     source: (text: string) => string,
 *     label: (key: string) => string,
 *     labelHtml: (key: string, values?: object) => string
 *   },
 *   text: { escapeHtml: (value: unknown) => string },
 *   safeHtml: { replace: (element: any, html: string) => unknown },
 *   target: { insert: (value: string, provenance: object) => unknown },
 *   dom: { createElement: (tagName: string) => any, createFragment: () => any }
 * }} options
 */
export function createTmMatchesController(options) {
  const root = options?.root;
  const session = options?.session;
  const tm = options?.tm;
  const localization = options?.localization;
  const text = options?.text;
  const safeHtml = options?.safeHtml;
  const target = options?.target;
  const dom = options?.dom;
  if (
    !root?.classList ||
    typeof root.replaceChildren !== "function" ||
    typeof session?.getProject !== "function" ||
    typeof session?.getActiveSegment !== "function"
  ) {
    throw new TypeError("TmMatchesController requires a results root and session boundaries.");
  }
  if (typeof tm?.getNames !== "function" || typeof tm?.findMatches !== "function") {
    throw new TypeError("TmMatchesController requires TM selection and lookup boundaries.");
  }
  if (
    typeof localization?.source !== "function" ||
    typeof localization?.label !== "function" ||
    typeof localization?.labelHtml !== "function" ||
    typeof text?.escapeHtml !== "function" ||
    typeof safeHtml?.replace !== "function" ||
    typeof target?.insert !== "function"
  ) {
    throw new TypeError("TmMatchesController requires presentation and target-insertion boundaries.");
  }
  if (typeof dom?.createElement !== "function" || typeof dom?.createFragment !== "function") {
    throw new TypeError("TmMatchesController requires browser DOM boundaries.");
  }

  let currentResults = [];
  let fragments = [];
  let activeRequest;
  /** @type {Readonly<{projectId:string, segmentId:string, signature:string}>} */
  let resultContext = Object.freeze({ projectId: "", segmentId: "", signature: "" });
  const signature = () => suggestionContext(session.getProject(), session.getActiveSegment());

  async function refresh() {
    activeRequest?.abort();
    const request = (activeRequest = new AbortController());
    fragments = [];
    currentResults = [];
    const segment = session.getActiveSegment();
    if (!segment || !session.getProject()) {
      currentResults = [];
      resultContext = Object.freeze({ projectId: "", segmentId: "", signature: "" });
      root.textContent = localization.source("No active segment.");
      root.classList.add("muted");
      return;
    }
    const segmentId = segment.id;
    const project = session.getProject();
    const projectId = project.id;
    const context = suggestionContext(project, segment);
    const hasResourceLinks = typeof tm.getLinks === "function";
    const hasContext = typeof tm.context === "function";
    const lookup = {
      source: segment.source,
      sourceLang: session.getProject().sourceLang,
      targetLang: session.getProject().targetLang,
      tmNames: tm.getNames(),
      ...(hasResourceLinks ? { resourceLinks: tm.getLinks() || [] } : {}),
      ...(hasContext ? { context: tm.context(segment) || {} } : {})
    };
    const matches = (await tm.findMatches(lookup)).slice();
    let phrases = [];
    if (tm.findFragments) {
      if (request.signal.aborted || signature() !== context) return;
      try {
        phrases = await tm.findFragments({ ...lookup, signal: request.signal });
      } catch (error) {
        if (!request.signal.aborted) options.onError?.(error);
      }
    }
    if (request.signal.aborted || signature() !== context) return;
    if (segment.previousTranslation?.target)
      matches.push({
        id: "previous-source-version",
        source: segment.previousTranslation.source,
        target: segment.previousTranslation.target,
        score: 0,
        effectiveScore: 0,
        rawScore: 0,
        tmName: localization.source("Previous source version — review before use"),
        matchKind: "historical suggestion",
        safeToApply: plainSuggestion(segment.previousTranslation.target) && plainSuggestion(segment.source)
      });
    const blocked = forbiddenTargetFilter(tm.getTerms?.() || [], project.targetLang);
    fragments = phrases.filter(
      (match) => reusableTarget(match) && plainSuggestion(match.target) && !blocked(match.target)
    );
    currentResults = matches.filter(
      (match) => match.matchKind !== "subsegment" || !fragments.some((item) => item.id === match.id)
    );
    resultContext = Object.freeze({ projectId, segmentId, signature: context });
    root.classList.toggle("muted", !currentResults.length && !fragments.length);
    if (!currentResults.length && !fragments.length) {
      root.textContent = localization.source("No TM matches.");
      return;
    }
    const fragment = dom.createFragment();
    currentResults.forEach((match) => {
      const card = dom.createElement("article");
      card.className = "match-card compact-match-row";
      card.tabIndex = 0;
      card.setAttribute("data-match-id", String(match.id || ""));
      card.setAttribute(
        "data-exact-match",
        String(Number(match.effectiveScore ?? match.score) >= 100 && match.searchComplete !== false)
      );
      card.setAttribute("role", "button");
      card.setAttribute("aria-disabled", String(!reusableTarget(match)));
      card.setAttribute("aria-haspopup", "menu");
      card.title = localization.source(
        match.safeToApply === false ? "Protected codes require manual review." : "Double-click or press Enter to insert"
      );
      const translatedTarget = match.adaptedTarget || match.target;
      const sourceDiff = diffMatchSource(match.source, segment.source, session.getProject()?.sourceLang);
      const diffHtml = sourceDiff
        .map((part) => {
          const escaped = text.escapeHtml(part.text);
          if (part.kind === "equal") return escaped;
          const label = localization.source(part.kind === "removed" ? "Only in TM source" : "Only in current source");
          const tag = part.kind === "removed" ? "del" : "ins";
          return `<${tag} class="match-diff-${part.kind}" title="${text.escapeHtml(label)}" aria-label="${text.escapeHtml(label + ": " + part.text)}">${escaped}</${tag}>`;
        })
        .join("");
      safeHtml.replace(
        card,
        `<header class="match-meta"><strong class="match-score">${match.id === "previous-source-version" ? text.escapeHtml(localization.source("Previous translation")) : `${Number(match.effectiveScore ?? match.score)}%`}</strong><span class="match-resource">${text.escapeHtml(match.tmName || match.resourceName || "")}</span></header>
      <p class="match-source" dir="auto">${diffHtml}</p>
      <p class="match-target" dir="auto"><strong>${text.escapeHtml(translatedTarget)}</strong></p>${match.safeToApply === false ? `<span class="match-warning">${text.escapeHtml(localization.source("Protected codes require manual review."))}</span>` : ""}${match.searchComplete === false ? `<span class="match-warning">${text.escapeHtml(localization.source("TM search is incomplete. Review suggestions before applying them."))}</span>` : ""}${match.adaptedTarget ? `<span class="match-warning">${text.escapeHtml(localization.source("Adapted preview"))}</span>` : ""}`
      );
      for (const selector of [".match-source", ".match-target"]) {
        const element = card.querySelector?.(selector);
        if (element) element.dir = "auto";
      }
      function insert() {
        return insertMatch(match);
      }
      card.addEventListener("dblclick", insert);
      card.addEventListener("click", (event) => {
        if (event.detail === 0 && !event.pointerType) insert();
      });
      card.addEventListener("keydown", (event) => {
        if ((event.key === "Enter" || event.key === " ") && !event.repeat) {
          event.preventDefault();
          insert();
        }
      });
      fragment.append(card);
      if (match.numericMismatch) {
        const proposal = match.substitution;
        const warning = dom.createElement("p");
        warning.className = "match-warning";
        warning.textContent = localization.source("Numbers differ. Review before inserting.");
        fragment.append(warning);
        if (proposal?.safe && proposal.requiresReview && !blocked(proposal.target)) {
          const repair = dom.createElement("button");
          repair.type = "button";
          repair.className = "match-card";
          repair.dir = "auto";
          repair.textContent =
            localization.source("Insert reviewed repair") +
            " · " +
            proposal.changes.map((item) => item.from + " → " + item.to).join(", ") +
            " · " +
            proposal.target;
          repair.addEventListener("click", () => {
            if (!getResults().includes(match) || match.substitution !== proposal) return;
            return target.insert(proposal.target, { channel: "match", resourceId: match.id, repaired: true });
          });
          fragment.append(repair);
        }
      }
    });
    if (fragments.length) {
      const title = dom.createElement("strong");
      title.textContent = localization.source("TM phrases · Insert at caret");
      fragment.append(title);
      for (const phrase of fragments) {
        const button = dom.createElement("button");
        button.type = "button";
        button.className = "match-card compact-match-row";
        button.dir = "auto";
        button.textContent = [phrase.source + " → " + phrase.target, phrase.tmName].filter(Boolean).join(" · ");
        button.addEventListener("click", () => {
          if (!getFragments().includes(phrase)) return;
          return target.insert(phrase.target, { channel: "match", resourceId: phrase.id, atCaret: true });
        });
        fragment.append(button);
      }
    }
    root.replaceChildren(fragment);
  }

  function getResults() {
    const project = session.getProject();
    const segment = session.getActiveSegment();
    if (
      project?.id !== resultContext.projectId ||
      segment?.id !== resultContext.segmentId ||
      signature() !== resultContext.signature
    )
      return [];
    return currentResults.slice();
  }

  function getFragments() {
    if (signature() !== resultContext.signature) return [];
    const blocked = forbiddenTargetFilter(tm.getTerms?.() || [], session.getProject()?.targetLang);
    return fragments.filter((phrase) => !blocked(phrase.target));
  }

  function insertMatch(match) {
    if (!reusableTarget(match) || !getResults().includes(match)) return;
    return target.insert(reusableTarget(match), {
      channel: "match",
      resourceId: match.id || "",
      ...(match.matchKind === "subsegment" ? { atCaret: true } : {}),
      ...(match.adaptedTarget ? { adapted: true } : {})
    });
  }

  return Object.freeze({ getResults, getFragments, refresh, insertMatch });
}
