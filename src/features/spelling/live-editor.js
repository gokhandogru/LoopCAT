import { createSpellingMenu } from "./live-menu.js";

const target = ".target-editor, .target-cell textarea";
const highlightName = "loopcat-spelling";

function isRange(text, { start, end, word }) {
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= text.length &&
    text.slice(start, end) === word
  );
}

function atOffset(issues, offset) {
  return issues.find((item) => item.start <= offset && item.end > offset) || issues.find((item) => item.end === offset);
}

function atPointer(issues, x, y) {
  return issues.find((item) =>
    Array.from(item.range?.getClientRects() || []).some(
      (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    )
  );
}

// Use the very same beforeinput/input path as typing, including protected
// selection checks, command capture, draft updates and debounced persistence.
function replace({ editor, start, end }, replacement, inputType, valid) {
  const win = editor.ownerDocument.defaultView;
  const previous = [editor.selectionStart, editor.selectionEnd];
  editor.setSelectionRange(start, end);
  const init = { bubbles: true, inputType, data: replacement };
  if (
    editor.selectionStart !== start ||
    editor.selectionEnd !== end ||
    !editor.dispatchEvent(new win.InputEvent("beforeinput", { ...init, cancelable: true })) ||
    !valid() ||
    editor.selectionStart !== start ||
    editor.selectionEnd !== end
  ) {
    if (valid()) editor.setSelectionRange(...previous);
    return;
  }
  editor.setRangeText(replacement, start, end, "end");
  editor.dispatchEvent(new win.InputEvent("input", init));
}

/**
 * Observe the mounted segment rows only. A record is invalidated on every
 * edit, including edits that happen to leave the same string (undo/redo).
 * Dictionary and project changes also invalidate records via refresh().
 */
export function installLiveSpelling(options) {
  const {
    document,
    check,
    suggest,
    ignoreOnce,
    addWord,
    clipboardAction,
    translate = (text) => text,
    getContext = () => null,
    canEdit = () => true,
    protectedRanges = () => [],
    onError = () => {},
    debounceMs = 220
  } = options;
  const win = document.defaultView;
  const root = document.getElementById("segmentBody") || document.body;
  const controller = new win.AbortController();
  const menu = createSpellingMenu(document, translate);
  const records = new Map();
  const composing = new WeakSet();
  const markings = win.Highlight && win.CSS?.highlights ? new win.Highlight() : null;
  if (markings) win.CSS.highlights.set(highlightName, markings);
  let request = 0;
  let notice = null;
  let noticeTimer;

  function valid(record) {
    const { editor, text, context, index, language } = record;
    return (
      records.get(editor) === record &&
      editor.isConnected &&
      root.contains(editor) &&
      !editor.readOnly &&
      !editor.disabled &&
      !composing.has(editor) &&
      editor.lang === language &&
      editor.closest("tr[data-index]")?.dataset.index === String(index) &&
      context === getContext() &&
      text === editor.value &&
      canEdit(record)
    );
  }

  function clear(editor) {
    const record = records.get(editor);
    if (!record) return;
    records.delete(editor);
    if (menu.owns(editor)) menu.close();
    win.clearTimeout(record.timer);
    for (const { range } of record.issues) if (range) markings?.delete(range);
    record.badge?.remove();
    if (record.description) {
      if (record.originalDescription == null) editor.removeAttribute("aria-description");
      else editor.setAttribute("aria-description", record.originalDescription);
      if (record.originalShortcuts == null) editor.removeAttribute("aria-keyshortcuts");
      else editor.setAttribute("aria-keyshortcuts", record.originalShortcuts);
    }
  }

  function paint(record, results) {
    if (!valid(record)) return;
    const { editor, text } = record;
    const protectedText = protectedRanges(record);
    for (const issue of results) {
      if (!issue || !isRange(text, issue)) continue;
      const { start, end, word } = issue;
      if (protectedText.some((token) => start < token.end && end > token.start)) continue;
      const range = editor.getPlainTextRange?.(start, end);
      if (editor.tagName !== "TEXTAREA" && (!range || range.toString() !== word)) continue;
      record.issues.push({ start, end, word, range });
      if (range) markings?.add(range);
    }
    if (!record.issues.length) return;
    const description = translate("Possible spelling errors") + " (" + record.issues.length + ")";
    record.description = description;
    record.originalDescription = editor.getAttribute("aria-description");
    record.originalShortcuts = editor.getAttribute("aria-keyshortcuts");
    editor.setAttribute(
      "aria-description",
      [record.originalDescription, description, translate("Press Shift+F10 on a word for suggestions.")]
        .filter(Boolean)
        .join(" ")
    );
    editor.setAttribute("aria-keyshortcuts", [record.originalShortcuts, "Shift+F10"].filter(Boolean).join(" "));
    // Textareas and older webviews cannot expose native DOM ranges.
    if (!markings || editor.tagName === "TEXTAREA") {
      const badge = document.createElement("button");
      badge.type = "button";
      badge.className = "spelling-live-count";
      badge.textContent = description;
      badge.addEventListener("click", (event) => {
        event.stopPropagation();
        const next = record.issues.find((item) => item.end >= editor.selectionStart) || record.issues[0];
        void menuFor(editor, next.start);
      });
      record.badge = badge;
      editor.after(badge);
    }
  }

  function run(record) {
    win.clearTimeout(record.timer);
    if (!record.task)
      record.task = Promise.resolve()
        .then(() => {
          const { editor, index, text, context } = record;
          return valid(record) ? check({ editor, index, text, context }) : [];
        })
        .then((result) => paint(record, result || []))
        .catch((error) => {
          if (valid(record) && error?.name !== "AbortError") onError(error);
        });
    return record.task;
  }

  function schedule(editor, delay = 0) {
    clear(editor);
    if (controller.signal.aborted || !editor.isConnected || composing.has(editor) || !editor.value) return null;
    const index = Number(editor.closest("tr[data-index]")?.dataset.index);
    if (!Number.isInteger(index)) return null;
    const record = {
      editor,
      index,
      text: editor.value,
      context: getContext(),
      language: editor.lang,
      issues: [],
      timer: null
    };
    records.set(editor, record);
    if (!valid(record)) {
      records.delete(editor);
      return null;
    }
    record.timer = win.setTimeout(() => run(record), delay);
    return record;
  }

  function clipboardNotice(action) {
    win.clearTimeout(noticeTimer);
    notice?.remove();
    notice = document.createElement("div");
    notice.className = "spelling-live-notice";
    notice.setAttribute("role", "status");
    notice.textContent = translate(
      action === "paste" ? "Use the keyboard shortcut to paste." : "Use the keyboard shortcut to copy."
    );
    document.body.append(notice);
    noticeTimer = win.setTimeout(() => notice.remove(), 4000);
  }

  async function choose(record, payload, action, replacement, selection) {
    const { editor } = record;
    const current = () => valid(record) && document.activeElement === editor;
    if (!current() || selection.start !== editor.selectionStart || selection.end !== editor.selectionEnd) return;
    if (action === "replace") {
      replace(payload, replacement, "insertReplacementText", current);
    } else if (action === "copy" || action === "paste") {
      if (action === "copy" && selection.start === selection.end) editor.setSelectionRange(payload.start, payload.end);
      try {
        if (clipboardAction) await clipboardAction(action);
        else if (action === "copy") {
          await win.navigator.clipboard.writeText(record.text.slice(editor.selectionStart, editor.selectionEnd));
        } else {
          const pasted = await win.navigator.clipboard.readText();
          if (current() && selection.start === editor.selectionStart && selection.end === editor.selectionEnd && pasted)
            replace({ editor, ...selection }, pasted, "insertFromPaste", current);
        }
      } catch {
        clipboardNotice(action);
      }
    } else {
      if (action === "ignore") await ignoreOnce(payload);
      else await addWord({ ...payload, scope: action });
      if (valid(record)) refresh();
    }
  }

  async function menuFor(editor, offset, anchor) {
    const token = ++request;
    menu.close();
    try {
      if (!editor?.matches(target) || !root.contains(editor) || composing.has(editor)) return false;
      editor.focus({ preventScroll: true });
      const selection = { start: editor.selectionStart, end: editor.selectionEnd };
      // A QA jump can mount a new row and request its menu in the same
      // task. Let the row observer register the new editor first.
      const targetText = editor.value;
      const targetContext = getContext();
      await Promise.resolve();
      if (token !== request || targetText !== editor.value || targetContext !== getContext()) return false;
      let record = records.get(editor);
      if (!record || !valid(record)) record = schedule(editor);
      if (!record) return false;
      const current = () =>
        token === request &&
        valid(record) &&
        document.activeElement === editor &&
        selection.start === editor.selectionStart &&
        selection.end === editor.selectionEnd;
      await run(record);
      if (!current()) return false;
      const issue = atOffset(record.issues, offset ?? selection.start);
      if (!issue) return false;
      const { index, text, context } = record;
      const { start, end, word, range } = issue;
      const payload = { editor, index, text, context, word, start, end };
      const results = await suggest(payload);
      if (!current()) return false;
      const suggestions = [...new Set(results || [])]
        .filter((value) => {
          if (typeof value !== "string" || !value.trim() || value === word || /[\r\n\u0000]/.test(value)) return false;
          const next = text.slice(0, start) + value + text.slice(end);
          return !protectedRanges({ editor, index, text: next, context }).some(
            (token) => start < token.end && start + value.length > token.start
          );
        })
        .slice(0, 6);
      menu.open({
        editor,
        word,
        suggestions,
        anchor: anchor || range?.getBoundingClientRect() || editor.getBoundingClientRect(),
        choose: (action, replacement) => {
          if (token === request) void choose(record, payload, action, replacement, selection).catch(onError);
        }
      });
      return true;
    } catch (error) {
      if (token === request && error?.name !== "AbortError") onError(error);
      return false;
    }
  }

  function onEvent(event) {
    const editor = event.target.closest?.(target);
    if (!editor || !root.contains(editor)) return;
    const record = records.get(editor);
    if (event.type === "compositionstart") {
      composing.add(editor);
      clear(editor);
    } else if (event.type === "compositionend" || event.type === "input") {
      if (event.type === "compositionend") composing.delete(editor);
      if (!event.isComposing) schedule(editor, debounceMs);
    } else if (event.type === "focusin") {
      if (!record || !valid(record)) schedule(editor);
    } else if (!event.defaultPrevented && !event.isComposing && record) {
      const key = event.type === "keydown";
      if (key && event.key === "Escape") request++;
      if (
        key &&
        (event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)))
      )
        return;
      if (!valid(record)) return;
      const pointer = !key && (event.clientX || event.clientY);
      const hit =
        pointer && editor.tagName !== "TEXTAREA"
          ? atPointer(record.issues, event.clientX, event.clientY)
          : atOffset(record.issues, editor.selectionStart);
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      const anchor = pointer
        ? { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY }
        : null;
      void menuFor(editor, hit.start, anchor);
    }
  }

  function refresh() {
    request++;
    menu.close();
    for (const editor of records.keys()) clear(editor);
    for (const editor of root.querySelectorAll(target)) schedule(editor);
  }

  const observer = new win.MutationObserver((changes) => {
    const changed = new Set();
    for (const change of changes) {
      const host = change.target.nodeType === 3 ? change.target.parentElement : change.target;
      const editor = host?.closest(target);
      if (editor) changed.add(editor);
      if (change.attributeName === "data-index") host.querySelectorAll(target).forEach((item) => changed.add(item));
      for (const node of change.addedNodes) {
        if (node.matches?.(target)) changed.add(node);
        else node.querySelectorAll?.(target).forEach((item) => changed.add(item));
      }
    }
    for (const editor of records.keys()) if (!root.contains(editor)) clear(editor);
    for (const editor of changed) {
      if (root.contains(editor)) schedule(editor, editor === document.activeElement ? debounceMs : 0);
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ["data-index", "readonly", "disabled", "aria-readonly", "lang"]
  });
  for (const type of ["focusin", "input", "compositionstart", "compositionend", "keydown", "contextmenu"])
    document.addEventListener(type, onEvent, { signal: controller.signal, capture: true });
  refresh();

  function destroy() {
    request++;
    controller.abort();
    observer.disconnect();
    menu.close();
    for (const editor of records.keys()) clear(editor);
    win.clearTimeout(noticeTimer);
    notice?.remove();
    if (markings && win.CSS.highlights.get(highlightName) === markings) win.CSS.highlights.delete(highlightName);
  }
  return Object.freeze({ refresh, destroy, menuFor });
}
