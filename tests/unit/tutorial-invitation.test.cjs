const assert = require("node:assert/strict");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const loadPolicy = () => import(pathToFileURL(path.join(root, "src/features/workspace/tutorial-invitation-policy.js")));
const loadController = () =>
  import(pathToFileURL(path.join(root, "src/features/workspace/tutorial-invitation-controller.js")));
const formUrl = "https://docs.google.com/forms/d/e/verified_fixture/viewform";

function storage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), data };
}

test("a second main session qualifies, but rerenders, reloads and secondary windows do not add sessions", async () => {
  const { createTutorialInvitationPolicy, TUTORIAL_INVITATION_STORAGE_KEY } = await loadPolicy();
  const persistent = storage();
  const session = storage();
  const first = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: session });
  assert.equal(first.beginSession(), true);
  assert.equal(first.beginSession(), false);
  assert.equal(first.eligible(), false);
  const reload = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: session });
  assert.equal(reload.beginSession(), false);
  assert.equal(reload.eligible(), false);
  const secondary = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: storage() });
  assert.equal(secondary.beginSession({ mainWindow: false }), false);
  assert.equal(secondary.eligible(), false);
  const second = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: storage() });
  assert.equal(second.beginSession(), true);
  assert.equal(second.eligible(), true);
  assert.equal(JSON.parse(persistent.getItem(TUTORIAL_INVITATION_STORAGE_KEY)).sessions, 2);
});

test("snooze lasts 30 days and stopping is observed by other sessions", async () => {
  const { createTutorialInvitationPolicy, TUTORIAL_INVITATION_STORAGE_KEY } = await loadPolicy();
  const persistent = storage();
  persistent.setItem(TUTORIAL_INVITATION_STORAGE_KEY, JSON.stringify({ sessions: 2 }));
  let now = 100000;
  const policy = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: storage(), now: () => now });
  policy.beginSession();
  assert.equal(policy.eligible(), true);
  policy.snooze();
  now += 30 * 86400000 - 1;
  assert.equal(policy.eligible(), false);
  now += 1;
  assert.equal(policy.eligible(), true);
  const other = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: storage(), now: () => now });
  other.beginSession();
  other.stop();
  assert.equal(policy.eligible(), false);
  now += 365 * 86400000;
  assert.equal(other.eligible(), false);
});

test("corrupt, blocked and quota-limited storage fail quietly without repeated invitations", async () => {
  const { createTutorialInvitationPolicy, TUTORIAL_INVITATION_STORAGE_KEY } = await loadPolicy();
  const broken = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("quota");
    }
  };
  const corrupt = storage();
  corrupt.setItem(TUTORIAL_INVITATION_STORAGE_KEY, "{bad json");
  for (const persistent of [broken, corrupt, { getItem: () => '{"sessions":3}', setItem: broken.setItem }]) {
    const policy = createTutorialInvitationPolicy({ storage: persistent, sessionStorage: storage() });
    assert.doesNotThrow(() => policy.beginSession());
    assert.equal(policy.eligible(), false);
    assert.doesNotThrow(() => policy.stop());
    assert.equal(policy.eligible(), false);
  }
  const policy = createTutorialInvitationPolicy({ storage: storage(), sessionStorage: broken });
  assert.doesNotThrow(() => policy.beginSession());
  assert.equal(policy.eligible(), false);
});

function eventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, listener) {
      const values = listeners.get(type) || new Set();
      values.add(listener);
      listeners.set(type, values);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    fire(type, props = {}) {
      for (const listener of listeners.get(type) || [])
        listener({ type, button: 0, defaultPrevented: false, ...props });
    }
  };
}

async function harness({ hash = "", configured = formUrl } = {}) {
  const { installTutorialInvitation } = await loadController();
  const { TUTORIAL_INVITATION_STORAGE_KEY } = await loadPolicy();
  const persistent = storage();
  persistent.setItem(TUTORIAL_INVITATION_STORAGE_KEY, JSON.stringify({ sessions: 1 }));
  const ids = [
    "tutorialInvitation",
    "tutorialFeedbackLink",
    "tutorialInvitationLater",
    "tutorialInvitationClose",
    "tutorialInvitationNever"
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, eventTarget({ hidden: true })]));
  const links = [eventTarget(), eventTarget()];
  elements.tutorialInvitation.querySelectorAll = () => links;
  const state = {
    view: hash === "#resources" ? "resources" : "projects",
    busy: false,
    dialog: false,
    now: 0,
    tick: null
  };
  const document = eventTarget({
    getElementById: (id) => elements[id],
    visibilityState: "visible",
    querySelector: () => (state.dialog ? {} : null)
  });
  elements.newProjectBtn = {
    focus: () => {
      document.activeElement = elements.newProjectBtn;
    }
  };
  elements.tutorialInvitation.contains = (element) =>
    [
      elements.tutorialInvitationLater,
      elements.tutorialInvitationClose,
      elements.tutorialInvitationNever,
      ...links
    ].includes(element);
  const window = eventTarget({
    location: { hash },
    setInterval: (callback) => {
      state.tick = callback;
      return 1;
    },
    clearInterval: () => {
      state.tick = null;
    }
  });
  const controller = installTutorialInvitation({
    document,
    window,
    storage: persistent,
    sessionStorage: storage(),
    getView: () => state.view,
    isBusy: () => state.busy,
    now: () => state.now,
    formUrl: configured
  });
  return { controller, document, window, persistent, elements, links, state };
}

test("banner waits for idle Projects view and stays hidden during work, dialogs and background tabs", async () => {
  const h = await harness();
  const panel = h.elements.tutorialInvitation;
  assert.equal(panel.hidden, true);
  assert.equal(h.elements.tutorialFeedbackLink.hidden, false);
  h.state.now = 3000;
  h.state.tick();
  assert.equal(panel.hidden, false);
  for (const [key, value] of [
    ["view", "editor"],
    ["busy", true],
    ["dialog", true]
  ]) {
    const previous = h.state[key];
    h.state[key] = value;
    h.state.tick();
    assert.equal(panel.hidden, true);
    h.state[key] = previous;
  }
  h.document.visibilityState = "hidden";
  h.state.tick();
  assert.equal(panel.hidden, true);
  h.document.visibilityState = "visible";
  h.state.tick();
  assert.equal(panel.hidden, false);
  h.controller.unmount();
  assert.equal(h.state.tick, null);
});

test("snoozing preserves the menu entry and deliberate form navigation suppresses later prompts", async () => {
  const h = await harness();
  h.state.now = 3000;
  h.state.tick();
  h.elements.tutorialInvitationLater.fire("click");
  assert.equal(h.elements.tutorialInvitation.hidden, true);
  assert.equal(h.elements.tutorialFeedbackLink.hidden, false);
  assert.equal(h.elements.tutorialFeedbackLink.href, formUrl);
  assert.equal(h.elements.tutorialFeedbackLink.target, "_blank");
  assert.equal(h.elements.tutorialFeedbackLink.rel, "noopener noreferrer");
  h.elements.tutorialFeedbackLink.fire("click");
  h.state.now += 31 * 86400000;
  h.state.tick();
  assert.equal(h.elements.tutorialInvitation.hidden, true);
});

test("close snoozes and Don't ask again suppresses the banner", async () => {
  for (const id of ["tutorialInvitationClose", "tutorialInvitationNever"]) {
    const h = await harness();
    h.state.now = 3000;
    h.state.tick();
    h.elements[id].fire("click");
    h.state.tick();
    assert.equal(h.elements.tutorialInvitation.hidden, true);
    h.state.now += 31 * 86400000;
    h.state.tick();
    assert.equal(h.elements.tutorialInvitation.hidden, id === "tutorialInvitationNever");
  }
});

test("secondary resource windows never count or prompt, and an unconfigured form exposes no dead link", async () => {
  const { TUTORIAL_INVITATION_STORAGE_KEY } = await loadPolicy();
  for (const hash of ["#resource/tm/id", "#app-workflow-test"]) {
    const h = await harness({ hash });
    h.state.now = 3000;
    h.state.tick();
    assert.equal(h.elements.tutorialInvitation.hidden, true);
    assert.equal(JSON.parse(h.persistent.getItem(TUTORIAL_INVITATION_STORAGE_KEY)).sessions, 1);
  }
  const missing = await harness({ configured: "" });
  assert.equal(missing.controller, null);
  assert.equal(missing.elements.tutorialFeedbackLink.hidden, true);
  assert.equal(missing.state.tick, null);
});

test("a main window opened on Resources counts once and can invite after returning to Projects", async () => {
  const h = await harness({ hash: "#resources" });
  h.state.now = 3000;
  h.state.tick();
  assert.equal(h.elements.tutorialInvitation.hidden, true);
  h.state.view = "projects";
  h.state.tick();
  assert.equal(h.elements.tutorialInvitation.hidden, false);
});

test("dismissing returns keyboard focus only when it was inside the invitation", async () => {
  for (const id of ["tutorialInvitationLater", "tutorialInvitationClose", "tutorialInvitationNever"]) {
    const h = await harness();
    h.document.activeElement = h.elements[id];
    h.elements[id].fire("click");
    assert.equal(h.document.activeElement, h.elements.newProjectBtn);
    const unrelated = {};
    h.document.activeElement = unrelated;
    h.elements[id].fire("click");
    assert.equal(h.document.activeElement, unrelated);
  }
});

test("desktop link policy permits one canonical responder URL without query, fragment or credential variants", () => {
  const { isTutorialFeedbackUrl, TUTORIAL_FEEDBACK_URL } = require("../../desktop/tutorial-feedback.cjs");
  const desktop = require("../../desktop/main.cjs");
  assert.equal(isTutorialFeedbackUrl(formUrl, formUrl), true);
  for (const value of [
    formUrl + "?entry.123=private",
    formUrl + "?usp=sf_link",
    formUrl + "#section",
    formUrl.replace("verified_fixture", "other_form"),
    formUrl.replace("https:", "http:"),
    formUrl.replace("docs.google.com", "docs.google.com.evil.test"),
    formUrl.replace("docs.google.com", "user@docs.google.com"),
    formUrl.replace("docs.google.com", "docs.google.com:444"),
    formUrl.replace("viewform", "edit"),
    "https://example.com/",
    "javascript:alert(1)"
  ])
    assert.equal(isTutorialFeedbackUrl(value, formUrl), false, value);
  assert.equal(isTutorialFeedbackUrl("https://example.com/", "https://example.com/"), false);
  assert.equal(desktop.isExternalHttpsUrl("https://docs.google.com/forms/d/e/unrelated/viewform"), false);
  assert.equal(desktop.isExternalHttpsUrl(TUTORIAL_FEEDBACK_URL), Boolean(TUTORIAL_FEEDBACK_URL));
});
