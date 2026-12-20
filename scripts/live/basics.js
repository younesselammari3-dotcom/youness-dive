// Milestone 1: a typed command without any AI, Escape, and settings that
// survive a restart.
const { execFileSync } = require("node:child_process");
const { app, shell, systemPreferences } = require("electron");

const front = () => {
  const asn = execFileSync("/usr/bin/lsappinfo", ["front"], {
    encoding: "utf8",
  }).trim();
  return /"([^"]+)"/.exec(
    execFileSync("/usr/bin/lsappinfo", ["info", "-only", "bundleID", asn], {
      encoding: "utf8",
    }).split("=")[1] || "",
  )?.[1];
};
module.exports = {
  before: (t) => t.seed(),
  async run(t) {
    const bar = await t.bar();
    const opened = [];
    const open = shell.openPath;
    shell.openPath = (file) => {
      opened.push(file);
      return open.call(shell, file);
    };
    const start = performance.now();
    await bar.say("Open Downloads");
    const state = await t.until(async () => {
      const s = await bar.state();
      return (s.mode === "done" || s.sheet) && s;
    }, "the result");
    t.note(
      "Open Downloads took",
      Math.round(performance.now() - start) + " ms",
    );
    t.check("Open Downloads says done", state.mode === "done", state);
    t.check(
      "It opened the Downloads folder",
      opened.length === 1 && opened[0] === app.getPath("downloads"),
      opened.length + " folder opened",
    );
    t.check(
      "Finder came to the front",
      await t
        .until(() => front() === "com.apple.finder", "Finder")
        .catch(() => false),
      front(),
    );
    const prefs = await bar.run('sky.invoke("settings")');
    t.check(
      "A new profile shares with nobody, and no AI was chosen",
      prefs.sharesWith === "" && prefs.chosen === "",
      prefs.provider,
    );
    t.note("Permissions", {
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
      screen: systemPreferences.getMediaAccessStatus("screen"),
      microphone: systemPreferences.getMediaAccessStatus("microphone"),
    });
    t.note("Profile", t.folder.includes("dive-live-") ? "temporary" : "kept");
  },
};
