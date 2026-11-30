const assert = require("node:assert/strict");
const test = require("node:test");

function fakeDocument() {
  const find = (element, predicate) => {
    if (predicate(element)) return element;
    for (const child of element.children) {
      const result = find(child, predicate);
      if (result) return result;
    }
    return null;
  };
  const document = {
    documentElement: { lang: "en-US" },
    createElement(tag) {
      let ownText = "";
      const listeners = new Map();
      const element = {
        tag,
        children: [],
        dataset: {},
        attributes: new Map(),
        value: "",
        append(...children) {
          for (const child of children) {
            child.parentElement = element;
            element.children.push(child);
          }
        },
        replaceChildren(...children) {
          element.children = [];
          ownText = "";
          element.append(...children);
        },
        setAttribute(name, value) {
          element.attributes.set(name, value);
        },
        removeAttribute(name) {
          element.attributes.delete(name);
        },
        addEventListener(type, listener) {
          listeners.set(type, [...(listeners.get(type) || []), listener]);
        },
        dispatch(type) {
          for (const listener of listeners.get(type) || []) listener({ target: element, preventDefault() {} });
        },
        contains(target) {
          return Boolean(find(element, (candidate) => candidate === target));
        },
        querySelector(selector) {
          if (selector.startsWith("#")) return find(element, (candidate) => candidate.id === selector.slice(1));
          return find(element, (candidate) => candidate.tag === selector);
        },
        focus() {
          document.activeElement = element;
        },
        close() {
          element.open = false;
          element.dispatch("close");
        },
        get textContent() {
          return ownText + element.children.map((child) => child.textContent).join("");
        },
        set textContent(value) {
          ownText = String(value);
          element.children = [];
        }
      };
      return element;
    },
    querySelector(selector) {
      return selector.startsWith("#") ? find(document.body, (element) => element.id === selector.slice(1)) : null;
    }
  };
  document.body = document.createElement("body");
  document.activeElement = document.body;
  return { document, find };
}

async function setup({ warning, repairResult = null, recipient = true } = {}) {
  const { createAssignmentController } = await import("../../src/features/assignments/assignment-controller.js");
  const { document, find } = fakeDocument();
  const project = {
    id: "translator-project",
    name: "Saved assignment",
    sourceLang: "en",
    targetLang: "tr",
    documents: [{ id: "local-doc", name: "File.txt" }],
    resourceLinks: []
  };
  const segment = {
    id: "local-segment",
    documentId: "local-doc",
    source: "Hello",
    target: "Merhaba",
    status: "confirmed"
  };
  const record = {
    kind: "recipient",
    assignment: { assignee: "Translator" },
    proposals: [],
    submissions: {},
    files: [{ dispatchId: "dispatch", documentId: "owner-doc", segments: [{ id: "owner-segment" }] }],
    originMap: { documents: { "owner-doc": "local-doc" }, segments: { "owner-segment": "local-segment" } }
  };
  const calls = { repair: 0, imported: 0, opened: [] };
  let result = repairResult;
  const controller = createAssignmentController({
    document,
    translate: (text) => text,
    session: { getProject: () => project, getSegments: () => [segment] },
    needsTranslation: (row) => Boolean(row.source?.trim()),
    flush: () => Promise.resolve(),
    showDialog(dialog) {
      dialog.open = true;
      dialog.querySelector("h2").focus();
    },
    openProject(id) {
      calls.opened.push(id);
      return Promise.resolve();
    },
    service: {
      list: () => Promise.resolve(recipient ? [record] : []),
      openTranslation() {
        calls.imported++;
        return Promise.resolve({ project, reused: true, warning });
      },
      repairIndexes() {
        calls.repair++;
        return Promise.resolve(result);
      }
    }
  });
  return {
    controller,
    document,
    project,
    segment,
    calls,
    setRepairResult(value) {
      result = value;
    },
    get: (id) => document.querySelector("#" + id),
    status: () => find(document.body, (element) => element.className === "assignment-status")
  };
}
const settle = () => new Promise(setImmediate);

test("a reopened translator assignment exposes explicit repair without rebuilding on open or duplicate import", async () => {
  const context = await setup();
  await context.controller.open();
  assert.equal(context.calls.repair, 0);
  assert.equal(context.get("assignmentMaintenance").querySelector("summary").textContent, "Maintenance");
  assert.equal(context.get("assignmentRepairIndexesBtn").textContent, "Repair resource indexes");
  const result = await context.controller.importData({ type: "translation-package" });
  assert.equal(result.reused, true);
  assert.equal(context.calls.repair, 0);
  assert.equal(context.calls.imported, 1);
  context.get("assignmentMaintenance").open = true;
  context.get("assignmentRepairIndexesBtn").dispatch("click");
  await settle();
  assert.equal(context.calls.repair, 1);
  assert.equal(context.status().textContent, "Resource indexes are ready.");
  assert.equal(context.segment.target, "Merhaba");
  assert.equal(context.project.id, "translator-project");
});

test("an index warning preserves its detail and opens actionable maintenance; retry can clear it", async () => {
  const warning = "Work was saved. Resource indexes need repair: IndexedDB unavailable";
  const context = await setup({ warning, repairResult: warning });
  await context.controller.importData({ type: "translation-package" });
  assert.equal(context.calls.repair, 0);
  assert.equal(context.get("assignmentMaintenance").open, true);
  assert.equal(context.status().textContent, warning + "\nOpen Maintenance and choose Repair resource indexes.");
  context.get("assignmentRepairIndexesBtn").dispatch("click");
  await settle();
  assert.equal(context.calls.repair, 1);
  assert.match(context.status().textContent, /IndexedDB unavailable/);
  context.setRepairResult(null);
  context.get("assignmentRepairIndexesBtn").dispatch("click");
  await settle();
  assert.equal(context.calls.repair, 2);
  assert.equal(context.status().textContent, "Resource indexes are ready.");
  assert.equal(context.status().attributes.get("role"), "status");
});

test("normal owner projects retain the same maintenance repair action", async () => {
  const context = await setup({ recipient: false });
  await context.controller.open();
  context.get("assignmentRepairIndexesBtn").dispatch("click");
  await settle();
  assert.equal(context.calls.repair, 1);
  assert.equal(context.status().textContent, "Resource indexes are ready.");
});
