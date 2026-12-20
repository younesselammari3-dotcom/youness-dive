// A window that belongs to another app than Dive. The check tells it what to
// do through messages, and it ends with the check.
const path = require("node:path");
const {
  app,
  BrowserWindow,
  powerSaveBlocker,
  systemPreferences,
} = require("electron");

systemPreferences.registerDefaults({ ApplePersistenceIgnoreState: true });
app.setPath("userData", process.env.DIVE_SHEET_DATA);
process.once("disconnect", () => app.exit());
app.whenReady().then(async () => {
  app.setAccessibilitySupportEnabled(true);
  powerSaveBlocker.start("prevent-app-suspension");
  const window = new BrowserWindow({
    ...JSON.parse(process.env.DIVE_SHEET_PLACE),
    webPreferences: { backgroundThrottling: false },
  });
  await window.loadFile(
    path.join(__dirname, "..", process.env.DIVE_SHEET_FILE),
  );
  const work = {
    page: (code) => window.webContents.executeJavaScript(code, true),
    inside: () => window.getContentBounds(),
    bounds: () => window.getBounds(),
    front() {
      app.focus({ steal: true });
      window.show();
      window.focus();
    },
    focused: () => window.isFocused(),
  };
  process.on("message", async ({ id, what, value }) => {
    try {
      process.send({ id, value: await work[what](value) });
    } catch (e) {
      process.send({ id, error: e.message });
    }
  });
  process.send({ ready: true });
});
