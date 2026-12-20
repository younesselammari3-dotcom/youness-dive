// One piece of work, typed and spoken, with the AI of this Mac and everything
// else real: the bar, speech recognition, the controller, its questions and the
// files. Only the page is a sample, and the folder belongs to this check.
const fs = require("node:fs");
const path = require("node:path");
const { checkShape } = require("../../app/dive/wording");
const sample = require("./sample");

module.exports = {
  before(t) {
    t.seed({ voice: true, provider: "apple", language: "en" });
    t.connections = sample.connections();
    t.documents = sample.ownDocuments(t);
  },
  async run(t) {
    await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
    if (!t.app.mac().model.available)
      return t.skip("The session", "Apple Intelligence is off");
    t.app.tasks().env.look = async () => sample.page;
    const bar = await t.bar();
    t.check(
      "The real microphone is out of reach",
      !(await bar.run(
        "Function.prototype.toString.call(navigator.mediaDevices.getUserMedia).includes('native code')",
      )) && !(await bar.run("voice")),
    );
    const say = await sample.microphone(t, bar);
    const file = path.join(t.documents, sample.page.title + ".txt");
    const text = () => fs.readFileSync(file, "utf8").split("\n\nSource: ")[0];
    const settled = (what) =>
      t
        .until(
          async () => {
            const now = await bar.state();
            return !now.busy && now.sheet.includes(what) && now;
          },
          what,
          15000,
        )
        .catch(async (error) => {
          throw Error(error.message + " " + JSON.stringify(await bar.state()));
        });
    bar.window.showInactive();

    let began = performance.now();
    await bar.say("Summarize this page and save it as a file in Documents");
    await t.until(() => bar.run('mode === "working"'), "the first sign");
    const sign = Math.round(performance.now() - began);
    await settled("Saved “");
    t.check(
      "Typed: one file was saved",
      fs.readdirSync(t.documents).length === 1,
      {
        firstSign: sign,
        finished: Math.round(performance.now() - began),
      },
    );
    t.check(
      "Every step was seen to work",
      await bar.run(
        'steps.length > 2 && steps.every((s) => s.state === "done")',
      ),
      await bar.run('steps.map((s) => s.label + ": " + s.state)'),
    );
    t.check("Nothing is marked as shared", (await bar.run("sends")) === "");
    const first = text();

    await bar.run("beginVoice();0");
    await t.until(
      () => bar.run("voice && audioReady"),
      "the microphone",
      15000,
    );
    const spoken = await say("Make it three bullets instead");
    const asked = await sample.answer(t, true);
    t.check(
      "Spoken: it asks before it replaces the file",
      /Replace/.test(asked),
      {
        asked,
        afterTheLastWord: Math.round(performance.now() - spoken - 500),
      },
    );
    await t
      .until(() => text() !== first, "the new text", 10000)
      .catch(async (error) => {
        throw Error(error.message + " " + JSON.stringify(await bar.state()));
      });
    t.check(
      "The same file has three bullets now",
      !checkShape(text(), { n: 3, unit: "bullets" }) &&
        fs.readdirSync(t.documents).length === 1,
    );
    await settled("Saved “");
    const three = text();
    const last = await say("Stop");
    await t.until(
      () => bar.run("!voice && !stream"),
      "the microphone to close",
    );
    t.check("Saying “Stop” closes the microphone", true, {
      afterTheWord: Math.round(performance.now() - last),
    });

    await bar.say("Actually, two sentences");
    await sample.answer(t, false);
    await t.until(() => bar.state().then((now) => !now.busy), "the end");
    await t.wait(300);
    t.check("No keeps the file as it was", text() === three);

    // The name is taken by a file that isn't this session's any more.
    fs.writeFileSync(file, "theirs");
    await bar.say("Summarize this page and save it as a file in Documents");
    await settled("Keep both files?");
    t.check(
      "A name that is taken is a question",
      fs.readFileSync(file, "utf8") === "theirs",
    );
    await bar.run(
      '[...$("sheet").querySelectorAll("button")].at(-1).click();0',
    );
    await settled("Saved “");
    t.check(
      "Both files are there",
      fs.readdirSync(t.documents).length === 2 &&
        fs.readFileSync(file, "utf8") === "theirs",
      fs.readdirSync(t.documents),
    );

    // A microphone that macOS refuses. Typing goes on.
    await bar.run(
      `navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError") }; beginVoice();0`,
    );
    const refused = await t
      .until(
        () =>
          bar.run(
            '$("sheet").dataset.kind === "notice" && $("sheet").innerText',
          ),
        "the reason",
        8000,
      )
      .catch(async (error) => {
        throw Error(error.message + " " + JSON.stringify(await bar.state()));
      });
    await bar.say("label Still here");
    await t.until(() => bar.run('mode === "done"'), "typing to work");
    t.check(
      "Without a microphone, typing still works",
      true,
      refused.split("\n")[0],
    );

    const processes = t.connections.look();
    t.check(
      "Nothing left this Mac",
      t.connections.list().length === 0,
      t.connections.list().join(", ") ||
        processes + " processes, no connections",
    );
  },
};
