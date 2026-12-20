// What has to work without a microphone, without the AI's process and without
// the internet, using this Mac's own AI. It needs no picture of the screen, so
// it also runs on a locked Mac, where no window can come to the front.
const fs = require("node:fs");
const path = require("node:path");
const { checkShape } = require("../../app/dive/wording");
const sample = require("./sample");

module.exports = {
  needsScreen: false,
  before(t) {
    t.seed({
      voice: true,
      autoListen: false,
      provider: "apple",
      language: "en",
    });
    t.connections = sample.connections();
    t.documents = sample.ownDocuments(t);
  },
  async run(t) {
    const { helper } = t.app;
    await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
    if (!t.app.mac().model.available)
      return t.skip("Local work", "Apple Intelligence is off");
    t.app.tasks().env.look = async () => sample.page;
    const bar = await t.bar();
    const files = () => fs.readdirSync(t.documents);
    const file = path.join(t.documents, sample.page.title + ".txt");
    const text = () => fs.readFileSync(file, "utf8").split("\n\nSource: ")[0];
    const result = () =>
      t.until(
        async () => {
          const now = await bar.state();
          return !now.busy && /Saved “/.test(now.sheet) && now;
        },
        "the saved file",
        40000,
      );
    bar.window.showInactive();

    // macOS refuses the microphone. The reason is said and typing goes on.
    await bar.run(`(() => {
      window.realMicrophone = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Permission denied", "NotAllowedError");
      };
      beginVoice();
    })()`);
    const refused = await t
      .until(
        () =>
          bar.run(
            '$("sheet").dataset.kind === "notice" && $("sheet").innerText',
          ),
        "the reason",
      )
      .catch(() => "");
    t.check(
      "A refused microphone says why",
      /can’t hear you/.test(refused),
      refused.split("\n").slice(0, 2).join(" · "),
    );
    t.check(
      "It isn’t listening then",
      await bar.run("!voice && !stream && !busy"),
    );

    const began = performance.now();
    await bar.say("Summarize this page and save it as a file in Documents");
    const saved = await result();
    const states = await bar.run("steps.map((step) => step.state)");
    t.check(
      "Typing still works, and one file was saved",
      files().length === 1,
      {
        ms: Math.round(performance.now() - began),
        states,
      },
    );
    t.check(
      "It only says it opened a window when one was seen",
      states.at(-1) === "done" || /can’t tell whether/.test(saved.sheet),
      saved.sheet.split("\n").slice(0, 2).join(" · "),
    );

    // The AI's process goes away after the file was saved.
    const first = text();
    helper.close();
    t.check("The file survives the AI’s process", text() === first);
    await bar.say("Make it three bullets instead");
    const asked = await sample.answer(t, true);
    t.check(
      "It asks before it replaces the file",
      /Replace/.test(asked),
      asked,
    );
    await t.until(() => text() !== first, "the new text", 30000);
    await result();
    t.check(
      "The same file has three bullets, and there is one file",
      !checkShape(text(), { n: 3, unit: "bullets" }) && files().length === 1,
      files(),
    );
    await bar.run("navigator.mediaDevices.getUserMedia = realMicrophone;0");

    t.check("Nothing is marked as shared", (await bar.run("sends")) === "");
    const processes = t.connections.look();
    t.check(
      "Nothing left this Mac",
      t.connections.list().length === 0,
      t.connections.list().join(", ") ||
        processes + " processes, no connections",
    );
  },
};
