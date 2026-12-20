// Dive is killed right after a file was saved, before it could note that.
// Run it twice with the same --profile. The second run looks at what is left.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { digestOf } = require("../../app/dive/files");
const sample = require("./sample");

module.exports = {
  needsScreen: false,
  before(t) {
    t.documents = sample.ownDocuments(t);
    t.second = fs.existsSync(path.join(t.folder, "preferences.json"));
    if (!t.second) t.seed({ provider: "apple", language: "en" });
  },
  async run(t) {
    const bar = await t.bar();
    const list = () => fs.readdirSync(t.documents);
    const marker = path.join(t.folder, "digest");
    if (!t.second) {
      await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
      const { env } = t.app.tasks();
      env.look = async () => sample.page;
      const { settle } = env.store;
      env.store.settle = (id, revision, step, how) => {
        if (!/^save-/.test(step)) return settle(id, revision, step, how);
        const [name] = list();
        fs.writeFileSync(
          marker,
          digestOf(fs.readFileSync(path.join(t.documents, name))),
        );
        t.check("Killed after one file was saved", list().length === 1);
        t.die();
      };
      await bar.say("Summarize this page and save it as a file in Documents");
      await t.wait(60000);
      throw Error("It never got that far.");
    }
    const helpers = execFileSync("/bin/ps", ["-axo", "ppid=,comm="], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((line) => /^\s*1\s.*(?:dive-helper|whisper-server)/.test(line));
    t.check("The crash left no helper behind", !helpers.length, helpers.length);
    const said = await t.until(
      () =>
        bar.run('$("sheet").dataset.kind === "notice" && $("sheet").innerText'),
      "what it says about it",
    );
    t.check(
      "It says that the file was saved",
      /was saved/.test(said),
      said.split("\n").filter(Boolean).slice(0, 2).join(" · "),
    );
    await t.wait(1500);
    const [name] = list();
    t.check(
      "There is exactly one file, and it wasn’t touched",
      list().length === 1 &&
        digestOf(fs.readFileSync(path.join(t.documents, name))) ===
          fs.readFileSync(marker, "utf8"),
      list(),
    );
    t.check(
      "No draft is left next to it",
      list().every((file) => !file.startsWith(".")),
    );
  },
};
