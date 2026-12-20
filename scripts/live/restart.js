// Milestone 1: settings survive a restart and nothing is shared by itself.
// Run it twice with the same --profile. The first run changes settings, and
// the second one, a new process, looks at them.
const fs = require("node:fs");
const path = require("node:path");

module.exports = {
  needsScreen: false,
  before(t) {
    const file = path.join(t.folder, "preferences.json");
    t.second = fs.existsSync(file);
    if (!t.second) t.seed();
  },
  async run(t) {
    const bar = await t.bar();
    const read = () => bar.run('sky.invoke("settings")');
    if (!t.second) {
      await bar.run('sky.invoke("set", "slow", true)');
      await bar.run('sky.invoke("set", "reviewMode", "all")');
      await bar.run('sky.invoke("set", "language", "fr")');
      t.check("Settings were changed", (await read()).slow === true);
      return;
    }
    const prefs = await read();
    t.check(
      "Settings are still there after a restart",
      prefs.slow && prefs.reviewMode === "all" && prefs.language === "fr",
      { slow: prefs.slow, ask: prefs.reviewMode, language: prefs.language },
    );
    t.check("Nothing is shared with a cloud service", prefs.sharesWith === "");
    t.check("No AI was chosen", prefs.chosen === "");
  },
};
