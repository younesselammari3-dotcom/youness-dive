// Asks macOS for what the other checks need. It only opens the system's own
// dialogs, so “Youness Dive Dev” shows up in the two lists. People decide.
const { desktopCapturer, systemPreferences } = require("electron");

module.exports = {
  needsScreen: false,
  before: (t) => t.seed(),
  async run(t) {
    await t.bar();
    const trusted = systemPreferences.isTrustedAccessibilityClient(
      process.argv.includes("--ask"),
    );
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted")
      await desktopCapturer
        .getSources({
          types: ["screen"],
          thumbnailSize: { width: 16, height: 16 },
        })
        .catch(() => {});
    t.note("Accessibility", trusted ? "on" : "off");
    t.note(
      "Screen Recording",
      systemPreferences.getMediaAccessStatus("screen"),
    );
    t.note("Microphone", systemPreferences.getMediaAccessStatus("microphone"));
    await t.wait(1500);
  },
};
