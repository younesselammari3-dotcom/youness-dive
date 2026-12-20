// Milestone 6 with the real apps: a sample page in Safari becomes a text in
// TextEdit, a spoken change replaces it, and files selected in Finder move and
// are listed in an email draft. The page comes from this Mac, the folders belong
// to this check, and the mail app only opens with --mail.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { shell, systemPreferences } = require("electron");
const { checkShape } = require("../../app/dive/wording");
const sample = require("./sample");

const same = (url, file) =>
  !!url && fs.realpathSync(fileURLToPath(url)) === fs.realpathSync(file);

module.exports = {
  before(t) {
    t.seed({
      voice: true,
      autoListen: false,
      provider: "apple",
      language: "en",
    });
    t.documents = sample.ownDocuments(t);
  },
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Real apps", "Accessibility is off.");
    await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
    const { guard } = t.app;
    const bar = await t.bar();
    const say = await sample.microphone(t, bar);
    const look = (what, options = {}) =>
      guard.access.look(what, options).catch((e) => ({ error: e.message }));
    const front = async () =>
      (await look("windows"))?.windows?.find((win) => win.front);
    const result = (what, ms = 30000) =>
      t
        .until(
          async () => {
            const now = await bar.state();
            return !now.busy && now.sheet.includes(what) && now;
          },
          what,
          ms,
        )
        .catch(async (e) => {
          throw Error(e.message + " " + JSON.stringify(await bar.state()));
        });
    // Closes a window only if it is the one this check opened.
    const close = async (mine) => {
      const win = await front();
      if (mine(win))
        await t.app.desk
          .submit([{ action: "press", text: "primary+w", effect: "none" }], {
            source: "local",
          })
          .catch(() => {});
    };
    bar.window.showInactive();

    const [title, ...rest] = sample.page.text.split("\n");
    const html = `<!doctype html><meta charset="utf-8"><title>${title}</title>
      <nav><a href="#">Home</a> <a href="#">Shop</a></nav><main><h1>${title}</h1>
      ${rest.map((part) => `<p>${part}</p>`).join("")}</main>`;
    const server = http
      .createServer((_, answer) => {
        answer.setHeader("Content-Type", "text/html; charset=utf-8");
        answer.end(html);
      })
      .listen(0, "127.0.0.1");
    await new Promise((done) => server.once("listening", done));
    const url = `http://127.0.0.1:${server.address().port}/tides`;
    try {
      execFileSync("/usr/bin/open", ["-a", "Safari", url]);
      let last;
      await t
        .until(
          async () =>
            (last = await look("page", { most: 400 }))?.title?.includes(title),
          "the page in Safari",
          15000,
        )
        .catch((e) => {
          const { name } = t.app.desk.env.front() ?? {};
          const seen = last?.error ?? "another page";
          throw Error(`${e.message}: ${seen}, ${name} in front`);
        });
      const page = await look("page", { most: 24000 });
      t.check(
        "Safari's page is read, with its address",
        page.text.includes("Bay of Fundy") && page.url === url,
        {
          characters: page.text.length,
          url: page.url,
          menu: page.text.includes("Shop"),
        },
      );

      let began = performance.now();
      await bar.say(
        "Summarize this Safari page in TextEdit and save it in Documents",
      );
      await result("Saved “");
      const name = fs.readdirSync(t.documents)[0];
      const file = path.join(t.documents, name);
      const text = () => fs.readFileSync(file, "utf8");
      const steps = await bar.run('steps.map((s) => s.label + ": " + s.state)');
      t.check(
        "One file was saved, with the page as its source",
        fs.readdirSync(t.documents).length === 1 &&
          text().includes("Source: " + url),
        { name, ms: Math.round(performance.now() - began), steps },
      );
      const shown = await front();
      t.check(
        "TextEdit shows exactly that file",
        steps.every((step) => step.endsWith(": done")) &&
          same(shown?.document, file),
        shown?.title,
      );

      const first = text();
      await bar.run("beginVoice();0");
      await t.until(
        () => bar.run("voice && audioReady"),
        "the microphone",
        15000,
      );
      const spoken = await say("Make it three bullets instead");
      const asked = await sample.answer(t, true);
      began = performance.now();
      await t.until(() => text() !== first, "the new text", 15000);
      await result("Saved “");
      t.check(
        "A spoken change replaces the same file after one question",
        !checkShape(text().split("\n\nSource: ")[0], {
          n: 3,
          unit: "bullets",
        }) &&
          fs.readdirSync(t.documents).length === 1 &&
          text().includes("Source: " + url),
        { asked, toTheQuestion: Math.round(began - spoken - 500) },
      );
      await say("Stop");
      await t.until(
        () => bar.run("!voice && !stream"),
        "the microphone to close",
      );
      await close((win) => same(win?.document, file));
      fs.rmSync(file);

      // Finder: what is selected moves, and an email lists it.
      const folder = path.join(t.folder, "Dive files");
      fs.mkdirSync(folder);
      for (const part of ["apples.txt", "pears.txt"])
        fs.writeFileSync(path.join(folder, part), part);
      await shell.openPath(folder);
      await t.until(
        async () => (await front())?.title === "Dive files",
        "Finder's window",
        10000,
      );
      const real = shell.openExternal;
      const mails = [];
      if (!process.argv.includes("--mail"))
        shell.openExternal = async (link) => void mails.push(link);
      await t.app.desk.submit(
        [{ action: "press", text: "primary+a", effect: "none" }],
        {
          source: "local",
        },
      );
      await bar.say(
        "Move these files to Documents, then draft an email with the list",
      );
      const question = await sample.answer(t, true);
      await t.until(
        () => bar.state().then((now) => !now.busy),
        "the end",
        15000,
      );
      const moved = fs.readdirSync(t.documents).sort();
      t.check(
        "The selected files moved after one question",
        moved.join() === "apples.txt,pears.txt" &&
          !fs.readdirSync(folder).length,
        {
          question,
          moved,
          said: (await bar.state()).sheet || (await bar.state()).said,
        },
      );
      if (mails.length)
        t.check(
          "The email is a draft that lists them, with nobody in it",
          mails.length === 1 &&
            /^mailto:\?/.test(mails[0]) &&
            /apples\.txt[\s\S]*pears\.txt/.test(decodeURIComponent(mails[0])),
          decodeURIComponent(mails[0]).slice(0, 160),
        );
      else
        t.note(
          "The mail app has the draft",
          (await look("survey", { most: 10 }))?.title,
        );
      shell.openExternal = real;
    } finally {
      server.close();
    }
  },
};
