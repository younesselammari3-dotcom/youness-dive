// What macOS says about Accessibility, and whether it really works: asks for the
// name of the app in front, which only a trusted app gets.
const koffi = require("koffi");
const { systemPreferences } = require("electron");

module.exports = {
  needsScreen: false,
  before: (t) => t.seed(),
  async run(t) {
    await t.bar();
    const ax = koffi.load(
      "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
    );
    const trusted = ax.func("bool AXIsProcessTrusted()");
    t.note(
      "Electron says",
      systemPreferences.isTrustedAccessibilityClient(false),
    );
    t.note("macOS says", trusted());
    const survey = await t.app.guard.access
      .look("survey", { most: 5 })
      .catch((error) => ({ error: error.message }));
    t.note(
      "Reading a window",
      survey?.error ?? { items: survey?.items?.length },
    );
    t.note("Runs from", process.execPath.split("/").slice(-4).join("/"));
  },
};
