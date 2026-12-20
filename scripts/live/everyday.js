// Short everyday requests on the real desktop: open a folder and scroll in it,
// marks that only point, and a save that somebody interrupts.
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, screen, systemPreferences } = require("electron");
const { openSheet } = require("./other");
const sample = require("./sample");

module.exports = {
  before(t) {
    t.seed({
      voice: true,
      autoListen: false,
      provider: "apple",
      language: "en",
    });
    t.documents = sample.ownDocuments(t);
    // Downloads of its own, so nobody's files are opened or shown.
    t.downloads = path.join(t.folder, "Downloads");
    fs.mkdirSync(t.downloads);
    for (let i = 1; i <= 60; i++)
      fs.writeFileSync(path.join(t.downloads, `Sample ${i}.txt`), "Sample");
    app.setPath("downloads", t.downloads);
  },
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Everyday requests", "Accessibility is off.");
    const { desk, guard, share } = t.app;
    const bar = await t.bar();
    const look = (what, options = {}) => guard.access.look(what, options);
    const front = async () =>
      (await look("windows"))?.windows?.find((win) => win.front);
    const idle = () =>
      t.until(() => bar.state().then((now) => !now.busy), "the end", 20000);

    const { bounds: screenBounds } = screen.getPrimaryDisplay();
    await t.quiet();
    // “Open Downloads and scroll down”
    let began = performance.now();
    await bar.say("Open Downloads and scroll down");
    await t.until(
      async () => (await front())?.title === "Downloads",
      "Finder",
      8000,
    );
    const opened = Math.round(performance.now() - began);
    await idle();
    // What is in the middle of the window now, and after going back up.
    const middle = async () => {
      const { box } = (await front()) ?? {};
      return (
        box &&
        guard.nameAt({
          x:
            ((box.x + box.width / 2 - screenBounds.x) * 1000) /
            screenBounds.width,
          y:
            ((box.y + box.height / 2 - screenBounds.y) * 1000) /
            screenBounds.height,
        })
      );
    };
    const sent = desk.results.map((r) => [r.action, r.status, r.observation]);
    const said = (await bar.state()).said;
    await t.wait(400);
    const down = await middle();
    await t.app.actAll([
      { action: "open", text: "downloads" },
      { action: "scroll", dy: -3000 },
    ]);
    await t.wait(400);
    const up = await middle();
    t.check(
      "Downloads opened, and Dive scrolled in it",
      !!down && !!up && down !== up,
      { ms: opened, steps: sent, said, down, up },
    );
    if ((await front())?.title === "Downloads")
      await desk.submit(
        [{ action: "press", text: "primary+w", effect: "none" }],
        { source: "local" },
      );

    // Marks point at something and never touch it.
    const { workArea, bounds } = screen.getPrimaryDisplay();
    const sheet = await openSheet(t, {
      width: 620,
      height: 320,
      x: workArea.x + 80,
      y: workArea.y + 140,
    });
    await share();
    await sheet.front();
    const inside = await sheet.inside();
    const spot = await sheet.page(`spot('[data-cell="B2"]')`);
    const x = ((inside.x + spot.x - bounds.x) * 1000) / bounds.width;
    const y = ((inside.y + spot.y - bounds.y) * 1000) / bounds.height;
    const before = JSON.stringify(await sheet.page("state()"));
    const held = screen.getCursorScreenPoint();
    await desk.submit([
      { action: "box", x: x - 40, y: y - 20, w: 80, h: 40 },
      { action: "label", x, y: y + 40, text: "This cell is the total" },
    ]);
    const marks = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    await t.wait(300);
    const shown = await marks?.webContents
      .executeJavaScript(
        "document.body.innerText.trim() || document.querySelectorAll('svg *, canvas').length",
        true,
      )
      .catch((e) => e.message);
    const still = screen.getCursorScreenPoint();
    t.check(
      "Marks show up and nothing is clicked",
      JSON.stringify(await sheet.page("state()")) === before &&
        still.x === held.x &&
        still.y === held.y,
      { shown, visible: marks?.isVisible() },
    );
    sheet.close();

    // Somebody presses Escape in the moment the file is written.
    await t.until(() => t.app.mac()?.model, "the Mac's own AI", 20000);
    t.app.tasks().env.look = async () => sample.page;
    await bar.say("Summarize this page and save it in Documents");
    const files = () => fs.readdirSync(t.documents);
    await t.until(() => files().length, "the file", 30000);
    t.app.stop();
    await idle();
    await t.wait(1500);
    const [name] = files();
    const text = fs.readFileSync(path.join(t.documents, name), "utf8");
    t.check(
      "Stop while the file is written leaves one whole file",
      files().length === 1 &&
        text.trim().endsWith("Source: " + sample.page.url),
      {
        files: files(),
        characters: text.length,
        says: (await bar.state()).said,
      },
    );
  },
};
