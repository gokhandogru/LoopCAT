export const TUTORIAL_INVITATION_STORAGE_KEY = "loopcat.tutorialInvitation.v1";
export const TUTORIAL_INVITATION_SESSION_KEY = "loopcat.tutorialInvitation.session.v1";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

/** Advisory state only: no project identifiers or translated text are stored. */
export function createTutorialInvitationPolicy({ storage, sessionStorage, now = Date.now }) {
  let available = true;
  let sessionStarted = false;
  let memory = { sessions: 0, dismissedUntil: 0, stopped: false };

  function read() {
    try {
      const parsed = JSON.parse(storage.getItem(TUTORIAL_INVITATION_STORAGE_KEY) || "null");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        memory = {
          sessions: Number.isSafeInteger(parsed.sessions) ? Math.max(0, parsed.sessions) : 0,
          dismissedUntil: Number.isFinite(parsed.dismissedUntil) ? Math.max(0, parsed.dismissedUntil) : 0,
          stopped: parsed.stopped === true
        };
      }
    } catch {
      // With unavailable or corrupt storage, do not repeatedly prompt the user.
      available = false;
    }
    return memory;
  }

  function write(next) {
    memory = next;
    try {
      storage.setItem(TUTORIAL_INVITATION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      available = false;
    }
  }

  function beginSession({ mainWindow = true } = {}) {
    if (!mainWindow || sessionStarted) return false;
    sessionStarted = true;
    const current = read();
    try {
      if (sessionStorage.getItem(TUTORIAL_INVITATION_SESSION_KEY)) return false;
      sessionStorage.setItem(TUTORIAL_INVITATION_SESSION_KEY, "1");
    } catch {
      available = false;
      return false;
    }
    if (!available) return false;
    write({ ...current, sessions: Math.min(current.sessions + 1, 1000) });
    return true;
  }

  function eligible() {
    const current = read();
    return available && sessionStarted && current.sessions >= 2 && !current.stopped && current.dismissedUntil <= now();
  }

  function snooze() {
    write({ ...read(), dismissedUntil: now() + SNOOZE_MS });
  }

  function stop() {
    write({ ...read(), stopped: true });
  }

  return Object.freeze({ beginSession, eligible, snooze, stop });
}
