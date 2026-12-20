// Scrolling has to reach the window that Dive means, also when the pointer
// was somewhere else a moment ago.
const fs = require("node:fs");
const path = require("node:path");
const { screen, shell } = require("electron");
module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    const { guard, desk } = t.app;
    const { driver } = desk.env;
    const bar = await t.bar();
    bar.window.hide();
    const folder = path.join(t.folder, "Dive wheel");
    fs.mkdirSync(folder);
    for (let i = 1; i <= 60; i++)
      fs.writeFileSync(path.join(folder, `Sample ${i}.txt`), "x");
    await shell.openPath(folder);
    await t.wait(1200);
    const { bounds } = screen.getPrimaryDisplay();
    const win = (await guard.access.look("windows")).windows.find(
      (w) => w.front,
    );
    if (win?.title !== "Dive wheel")
      return t.check("The folder is in front", false, win?.title);
    const at = {
      x: win.box.x + win.box.width / 2,
      y: win.box.y + win.box.height / 2,
    };
    const name = async () => (await guard.access.look("named", at))?.name;
    const step = {
      action: "scroll",
      x: ((at.x - bounds.x) * 1000) / bounds.width,
      y: ((at.y - bounds.y) * 1000) / bounds.height,
    };
    const home = screen.getCursorScreenPoint();
    const away = {
      x: bounds.x + bounds.width - 8,
      y: bounds.y + bounds.height - 120,
    };
    const seen = [];
    for (let i = 0; i < 12; i++) {
      driver.move(away);
      await t.wait(250);
      await desk.submit([{ ...step, dy: i % 2 ? -600 : 600 }], {
        source: "local",
      });
      await t.wait(200);
      seen.push(await name());
    }
    driver.move(home);
    t.check(
      "Each scroll moves the list",
      seen.every((n, i) => n === seen[i % 2]) && seen[0] !== seen[1],
      { seen, box: win.box, away },
    );
  },
};
