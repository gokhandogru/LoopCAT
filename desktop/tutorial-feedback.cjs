// Verified public Google Forms responder URL. Keep this canonical and query-free.
// The renderer bundles this value; the desktop wrapper reads the same source.
const TUTORIAL_FEEDBACK_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSfdrzVqOUFTXDS1vZRFSF-5BLTFVc-FNCv7U9LTTqxHR-afOA/viewform";

function isTutorialFeedbackUrl(value, configuredUrl = TUTORIAL_FEEDBACK_URL) {
  if (!configuredUrl || typeof value !== "string" || value !== configuredUrl) return false;
  try {
    const parsed = new URL(configuredUrl);
    return (
      parsed.origin === "https://docs.google.com" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      !parsed.search &&
      !parsed.hash &&
      /^\/forms\/d\/(?:e\/)?[A-Za-z0-9_-]+\/viewform$/.test(parsed.pathname) &&
      parsed.href === configuredUrl
    );
  } catch {
    return false;
  }
}

module.exports = { TUTORIAL_FEEDBACK_URL, isTutorialFeedbackUrl };
