// The AI that is part of this Mac writes real files from a sample page, through
// the app's own tasks and controller. The folder is a temporary one, and no
// window of another app is opened.
const fs = require("node:fs");
const path = require("node:path");
const { Tasks } = require("../../app/dive/tasks");
const { AppleAI } = require("../../app/dive/apple");
const { createSession } = require("../../app/dive/task/session");
const { createStore } = require("../../app/dive/task/store");
const { checkShape } = require("../../app/dive/wording");
const { create, digestOf } = require("../../app/dive/files");
const { page } = require("./sample");

module.exports = {
  needsScreen: false,
  before: (t) => t.seed(),
  async run(t) {
    await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
    const { model } = t.app.mac();
    if (!model.available)
      return t.skip("Writing on this Mac", "Not available: " + model.reason);
    const home = path.join(t.folder, "home");
    fs.mkdirSync(path.join(home, "documents"), { recursive: true });
    const ai = new AppleAI(null, { helper: t.app.helper, language: "en" });
    const took = [];
    const desk = {
      async change({ action, file, text, expected }) {
        if (action === "save_file") create(file, text);
        // A yes stands in for the question here. The unit tests ask it.
        if (action === "replace_file") {
          t.check(
            "The replaced file is the one Dive wrote",
            digestOf(fs.readFileSync(file)) === expected,
          );
          fs.writeFileSync(file, text);
        }
        return {
          status: "verified",
          observation: "done",
          file,
          digest: digestOf(text ?? ""),
        };
      },
    };
    let version = 1;
    const tasks = new Tasks({
      store: createStore(path.join(home, "notes")),
      session: createSession(),
      desk,
      look: async () => page,
      ask: async (options) => {
        const started = performance.now();
        let first;
        const text = await ai.compose({
          ...options,
          on: () => (first ??= performance.now() - started),
        });
        took.push({
          first: Math.round(first ?? 0),
          all: Math.round(performance.now() - started),
        });
        return text;
      },
      size: () => 8000,
      folder: (name) => path.join(home, name),
      tell() {},
      version: () => version,
      signal: () => new AbortController().signal,
    });
    const file = path.join(
      home,
      "documents",
      "Why the sea rises and falls.txt",
    );
    for (const [said, shape] of [
      ["Summarize this Safari page in TextEdit and save it in Documents", null],
      ["Make it three bullets instead", { n: 3, unit: "bullets" }],
      ["Actually, two sentences", { n: 2, unit: "sentences" }],
      ["Make it five bullets", { n: 5, unit: "bullets" }],
    ]) {
      version++;
      took.length = 0;
      const found = tasks.match(said);
      if (!t.check(`“${said}” is understood`, found)) continue;
      const answer = await tasks.run(found);
      const saved = fs.readFileSync(file, "utf8");
      const [text, source] = saved.split("\n\nSource: ");
      t.check(
        "One file, with its source",
        fs.readdirSync(path.join(home, "documents")).length === 1 &&
          source?.trim() === page.url,
      );
      const wrong = checkShape(text, shape);
      t.check(
        "It has the form that was asked for",
        !wrong || /isn’t exactly/.test(answer),
        { wrong: wrong || "no", took: [...took], text },
      );
    }
  },
};
