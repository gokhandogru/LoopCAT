import tutorialFeedback from "../../../desktop/tutorial-feedback.cjs";
import { createTutorialInvitationPolicy } from "./tutorial-invitation-policy.js";

/** Nonmodal, local invitation; form navigation is always a deliberate user action. */
export function installTutorialInvitation({
  document,
  window,
  storage,
  sessionStorage,
  getView,
  isBusy,
  formUrl = tutorialFeedback.TUTORIAL_FEEDBACK_URL,
  now = Date.now
}) {
  const panel = document.getElementById("tutorialInvitation");
  const menuLink = document.getElementById("tutorialFeedbackLink");
  if (!panel || !menuLink || !tutorialFeedback.isTutorialFeedbackUrl(formUrl, formUrl)) return null;

  const policy = createTutorialInvitationPolicy({ storage, sessionStorage, now });
  const mainWindow = !/^#(?:resource\/|app-workflow-test$)/.test(window.location.hash);
  const links = [menuLink, ...panel.querySelectorAll("a[data-tutorial-form]")];
  let lastInteraction = now();
  let mounted = false;
  let timer;
  const hide = () => {
    const restoreFocus = panel.contains?.(document.activeElement);
    panel.hidden = true;
    if (restoreFocus) document.getElementById("newProjectBtn")?.focus();
  };
  const opened = (event) => {
    if (event.defaultPrevented || (event.type === "auxclick" && event.button !== 1)) return;
    policy.stop();
    hide();
  };
  const snooze = () => {
    policy.snooze();
    hide();
  };
  const stop = () => {
    policy.stop();
    hide();
  };
  const interacted = () => {
    lastInteraction = now();
  };

  function render() {
    const safeContext =
      mainWindow &&
      getView() === "projects" &&
      document.visibilityState === "visible" &&
      !isBusy() &&
      !document.querySelector('dialog[open], [aria-busy="true"]');
    const idle = now() - lastInteraction >= 2500;
    panel.hidden = !(safeContext && policy.eligible() && (idle || !panel.hidden));
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    policy.beginSession({ mainWindow });
    for (const link of links) {
      link.href = formUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.addEventListener("click", opened);
      link.addEventListener("auxclick", opened);
    }
    menuLink.hidden = false;
    document.getElementById("tutorialInvitationLater").addEventListener("click", snooze);
    document.getElementById("tutorialInvitationClose").addEventListener("click", snooze);
    document.getElementById("tutorialInvitationNever").addEventListener("click", stop);
    document.addEventListener("pointerdown", interacted, { passive: true });
    document.addEventListener("keydown", interacted);
    window.addEventListener("storage", render);
    document.addEventListener("visibilitychange", render);
    timer = window.setInterval(render, 1000);
    render();
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    window.clearInterval(timer);
    links.forEach((link) => {
      link.removeEventListener("click", opened);
      link.removeEventListener("auxclick", opened);
    });
    document.getElementById("tutorialInvitationLater").removeEventListener("click", snooze);
    document.getElementById("tutorialInvitationClose").removeEventListener("click", snooze);
    document.getElementById("tutorialInvitationNever").removeEventListener("click", stop);
    document.removeEventListener("pointerdown", interacted);
    document.removeEventListener("keydown", interacted);
    window.removeEventListener("storage", render);
    document.removeEventListener("visibilitychange", render);
    hide();
  }

  mount();
  return Object.freeze({ render, unmount });
}
