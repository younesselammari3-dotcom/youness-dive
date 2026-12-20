// Pictures of Dive's own windows in light and dark, drawn by the app itself.
// Nothing else on the screen is in them.
const fs = require("node:fs");
const path = require("node:path");
const { BrowserWindow, nativeTheme } = require("electron");

module.exports = {
  before: (t) => t.seed(),
  async run(t) {
    const out = path.join(__dirname, "../../build/looks");
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const bar = await t.bar();
    const shoot = async (name, window = bar.window) => {
      await t.wait(450);
      const image = await window.webContents.capturePage();
      fs.writeFileSync(path.join(out, name + ".png"), image.toPNG());
      return !image.isEmpty();
    };
    let count = 0;
    for (const theme of ["dark", "light"]) {
      nativeTheme.themeSource = theme;
      bar.window.showInactive();
      await bar.run('closeSettings();closeSheet();show("idle");0');
      count += await shoot(theme + "-bar");
      for (const page of ["main", "ai", "ask", "access", "more", "about"]) {
        await bar.run(
          `closeSettings();openSettings(${JSON.stringify(page)});0`,
        );
        count += await shoot(theme + "-" + page);
      }
      await bar.run("closeSettings();0");
      // Who would get something, and how a request is going.
      await bar.run(
        'pendingShare = { service: "OpenAI", live: false, yes() {} }; openSettings("share");0',
      );
      count += await shoot(theme + "-share");
      await bar.run(`closeSettings(); newRequest(); unfolded = true;
        sends = "OpenAI"; planned = true; writer = "OpenAI";
        steps = [
          { label: tr("Read “{name}”", { name: "Tides" }), state: "done" },
          { label: tr("Write the text"), state: "doing" },
          { label: tr("Save the file"), state: "todo" },
          { label: tr("Open it in {app}", { app: "TextEdit" }), state: "todo" },
        ]; show("working", "Thinking…");0`);
      count += await shoot(theme + "-steps");
      await bar.run("unfolded = false; refresh();0");
      count += await shoot(theme + "-working");
      await bar.run('newRequest(); show("idle");0');
    }
    for (const theme of ["dark", "light"]) {
      nativeTheme.themeSource = theme;
      for (const step of ["ai", "share"]) {
        await bar.run('sky.invoke("openSetup", "ai");0');
        const setup = await t.until(
          () =>
            BrowserWindow.getAllWindows().find((w) =>
              w.webContents.getURL().endsWith("setup.html"),
            ),
          "setup",
        );
        const run = (code) => setup.webContents.executeJavaScript(code, true);
        await t.until(
          () => run('typeof prefs === "object" && !!prefs').catch(() => false),
          "setup to load",
        );
        await t.wait(700);
        if (step === "share")
          await run(
            'asking = { service: "OpenAI", live: false, choice: {}, from: "key" }; go("share");0',
          );
        await t.wait(900);
        count += await shoot(`${theme}-setup-${step}`, setup);
      }
    }
    t.check("Every page was drawn", count === 24, count + " pictures");
  },
};
