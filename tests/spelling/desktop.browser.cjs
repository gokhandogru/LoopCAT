// Run against the development renderer, or pass a staged executable path.
const { _electron } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { testDesktop } = require("./integrated.browser.cjs");
const root = path.resolve(__dirname, "../..");

async function main() {
  const profile = fs.mkdtempSync(path.join(root, ".cache", "spelling-electron-"));
  const app = await _electron.launch({
    ...(process.argv[2]
      ? { executablePath: path.resolve(process.argv[2]), args: [] }
      : { args: [process.env.LOOPCAT_SPELLING_DESKTOP_APP || root] }),
    cwd: root,
    env: {
      ...process.env,
      LOOPCAT_DESKTOP_SMOKE: "1",
      LOOPCAT_DESKTOP_SMOKE_EXTERNAL: "1",
      LOOPCAT_DESKTOP_SMOKE_USER_DATA_DIR: profile,
      LANG: "en_US.UTF-8"
    }
  });
  try {
    await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1512, 960));
    await testDesktop(app, process.argv[3]);
  } finally {
    await app.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
