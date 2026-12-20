// Milestone 4: real input through Dive's controller. A small spreadsheet that
// belongs to this check, and a Finder window on a folder of its own.
const fs = require("node:fs");
const path = require("node:path");
const {
  app,
  BrowserWindow,
  screen,
  shell,
  systemPreferences,
} = require("electron");
const { openSheet } = require("./other");
const sample = require("./sample");

module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip(
        "Controls",
        "Accessibility is off, so Dive can’t click yet.",
      );
    const { desk, guard, media, share, stop } = t.app;
    const bar = await t.bar();
    bar.window.hide();
    const { bounds, workArea } = screen.getPrimaryDisplay();
    const part = ({ x, y }) => ({
      x: ((x - bounds.x) * 1000) / bounds.width,
      y: ((y - bounds.y) * 1000) / bounds.height,
    });
    await share();
    // What the AI does before every answer: look, then say what to do.
    let question = "";
    setInterval(async () => {
      question = (await sample.asking().catch(() => "")) || question;
    }, 200).unref();
    const act = async (steps) => {
      await t.quiet();
      question = "";
      const frame = await media("frame");
      guard.saw(frame, guard.hands());
      await guard.observe(frame);
      const from = desk.results.length;
      // Only a real mouse is counted here, never what Dive sends.
      const hand = desk.env.driver.moves();
      const error = await desk
        .submit([steps].flat().map((s) => ({ effect: "none", ...s })))
        .then(
          () => "",
          (e) => e.message + (e.by ? ` (${e.by})` : ""),
        );
      guard.reset();
      return {
        error,
        status: desk.results.slice(from).map((r) => r.status),
        saw: desk.results.at(-1)?.observation,
        ...(question && { question }),
        held: desk.holds.size,
        hand: desk.env.driver.moves() - hand,
      };
    };
    const clean = (title, done, right) =>
      t.check(title, right && done.held === 0, done);

    // The spreadsheet.
    const sheet = await openSheet(t, {
      width: 620,
      height: 320,
      x: workArea.x + 80,
      y: workArea.y + 140,
    });
    const { page } = sheet;
    await sheet.front();
    const state = () => page("state()");
    const on = async (what, dx = 0) => {
      const inside = await sheet.inside();
      const spot = await page(`spot(${JSON.stringify(what)})`);
      return part({ x: inside.x + spot.x + dx, y: inside.y + spot.y });
    };
    const pull = async (by) => {
      const from = await on('[data-column="A"]');
      const to = await on('[data-column="A"]', by);
      return { action: "drag", ...from, tx: to.x, ty: to.y };
    };
    await t.wait(300);

    let done = await act(await pull(90));
    let now = await state();
    clean(
      "Dragging an edge makes the column wider",
      { ...done, widths: now.widths, got: now.log },
      Math.abs(now.widths.A - 210) <= 2 && now.widths.B === 120,
    );
    t.check(
      "The formula is still there",
      now.cells.C1 === "=A1+B1" && now.sum === "5",
      now.cells.C1,
    );

    done = await act([
      { action: "click", ...(await on('[data-cell="B1"]')) },
      { action: "type", text: "7" },
      { action: "press", text: "right" },
    ]);
    now = await state();
    clean(
      "A cell is clicked, typed in and left by key",
      { ...done, at: now.at, B1: now.cells.B1, C1: now.cells.C1, sum: now.sum },
      now.cells.B1 === "7" && now.at === "C1" && now.sum === "9",
    );

    // Stopped in the middle, the button is let go where the drag began.
    const width = now.widths.A;
    const running = act(await pull(150));
    await t.until(async () => (await state()).pull, "the drag", 4000);
    await t.wait(60);
    stop();
    done = await running;
    await t.wait(150);
    now = await state();
    clean(
      "Stop during a drag lets go and leaves the column as it was",
      { ...done, before: width, after: now.widths.A, pulling: !!now.pull },
      done.error !== "" && !now.pull && Math.abs(now.widths.A - width) <= 2,
    );

    // Another window comes to the front in the middle of a drag.
    await share();
    await sheet.front();
    const other = new BrowserWindow({
      width: 260,
      height: 160,
      x: workArea.x + 800,
      y: workArea.y + 140,
      show: false,
    });
    await other.loadURL("data:text/html,<title>Other window</title>");
    const switching = act(await pull(150));
    await t.until(async () => (await state()).pull, "the drag", 4000);
    app.focus({ steal: true });
    other.show();
    other.focus();
    done = await switching;
    await t.wait(150);
    now = await state();
    clean(
      "Another window in front ends the drag with nothing held",
      { ...done, before: width, after: now.widths.A, pulling: !!now.pull },
      done.error !== "" && !now.pull && Math.abs(now.widths.A - width) <= 2,
    );
    other.destroy();
    await sheet.front();

    done = await act({ action: "window", text: "right" });
    const placed = await sheet.bounds();
    clean(
      "The window goes to the right half",
      { ...done, x: placed.x, width: placed.width },
      placed.x >= workArea.x + workArea.width / 2 - 2,
    );
    sheet.close();

    // Finder, with files that belong to this check.
    const folder = path.join(t.folder, "Dive check");
    fs.mkdirSync(path.join(folder, "Archive"), { recursive: true });
    for (const name of ["apples.txt", "pears.txt"])
      fs.writeFileSync(path.join(folder, name), name);
    await shell.openPath(folder);
    await t.until(
      async () =>
        (await guard.access.look("survey", {}))?.title === "Dive check",
      "Finder's window",
      10000,
    );
    const selected = () =>
      guard.access
        .look("selection", {})
        .then((found) =>
          (found.files ?? []).map((url) =>
            decodeURIComponent(url).split("/").filter(Boolean).at(-1),
          ),
        );
    done = await act({ action: "menu", text: "View > as List" });
    clean("Finder shows a list, chosen in its menu", done, !done.error);
    const find = async (name) => {
      const found = await guard.access.look("survey", { most: 200 });
      const item = found.items.find((i) => i.name === name);
      return (
        item &&
        part({
          x: item.x + Math.min(40, item.width / 2),
          y: item.y + item.height / 2,
        })
      );
    };
    const apples = await t.until(() => find("apples.txt"), "apples.txt");
    done = await act({ action: "click", ...apples });
    const first = await selected();
    done = {
      ...done,
      selected: first,
      next: await act({ action: "press", text: "down" }),
      then: await selected(),
    };
    clean(
      "A row is selected by pointer, and the next one by key",
      done,
      first.join() === "apples.txt" &&
        // Folders can come first in somebody's Finder.
        ["Archive", "pears.txt"].includes(done.then.join()),
    );
    const archive = await find("Archive");
    const drop = { action: "drag", ...apples, tx: archive.x, ty: archive.y };
    const refused = act(drop);
    const asked = await sample.answer(t, false).catch((e) => e.message);
    done = await refused;
    clean(
      "Moving a file asks first, and No leaves it there",
      { ...done, asked },
      fs.existsSync(path.join(folder, "apples.txt")),
    );
    const moving = act(drop);
    await sample.answer(t, true).catch((e) => e.message);
    done = await moving;
    await t
      .until(
        () => fs.existsSync(path.join(folder, "Archive/apples.txt")),
        "",
        3000,
      )
      .catch(() => {});
    clean(
      "Yes moves exactly that file, once",
      { ...done, archive: fs.readdirSync(path.join(folder, "Archive")) },
      fs.readdirSync(path.join(folder, "Archive")).join() === "apples.txt" &&
        fs.existsSync(path.join(folder, "pears.txt")),
    );
    await act({ action: "press", text: "primary+w" });
  },
};
