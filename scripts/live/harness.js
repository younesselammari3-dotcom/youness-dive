// Runs one check inside the real app: real windows, real input, a throwaway
// profile. Results go to a JSON file, because the app has no terminal.
const { app, BrowserWindow, ipcMain, powerSaveBlocker } = require("electron");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

// No check may hear the room. Only a check's own voice (sample.microphone) gets
// through, and a page can't ask before this runs: Dive opens its bar later.
const deaf = `navigator.mediaDevices.getUserMedia = async () => {
  throw new DOMException("Live checks never open the microphone", "NotFoundError");
}; 0`;
app.on("web-contents-created", (_, contents) =>
  contents.on("dom-ready", () =>
    contents.executeJavaScript(deaf).catch(() => {}),
  ),
);

function start(name, { folder, report, keep }) {
  const results = [];
  const told = [];
  const began = Date.now();
  let finished = false;
  const finish = (error) => {
    if (finished) return;
    finished = true;
    if (error && error !== "die")
      results.push({
        name: "run",
        ok: false,
        note: String(error.stack || error),
        // What Dive told its bar until then. These checks use sample data only.
        told: told.slice(-40),
      });
    const out = {
      check: name,
      ok: results.every((r) => r.ok),
      ms: Date.now() - began,
      results,
    };
    if (report) fs.writeFileSync(report, JSON.stringify(out, null, 2) + "\n");
    // Like a power cut: nothing gets to tidy up.
    if (error === "die") process.kill(process.pid, "SIGKILL");
    console.log(JSON.stringify(out, null, 2));
    if (!keep)
      app.once("will-quit", () =>
        fs.rmSync(folder, { recursive: true, force: true }),
      );
    app.quit();
    setTimeout(() => app.exit(out.ok ? 0 : 1), 3000);
  };
  setTimeout(() => finish(Error("The check took too long.")), 110000).unref();
  process.on("uncaughtException", finish);
  process.on("unhandledRejection", finish);

  const until = async (test, what, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await test();
      if (value) return value;
      if (Date.now() > end) throw Error("Timed out waiting for " + what);
      await wait(25);
    }
  };
  const t = {
    folder,
    wait,
    until,
    results,
    die: () => finish("die"),
    // Record one thing that was looked at, with what was seen.
    check(title, ok, note) {
      results.push({
        name: title,
        ok: !!ok,
        ...(note !== undefined && { note }),
      });
      return !!ok;
    },
    skip(title, note) {
      results.push({ name: title, ok: true, skipped: true, note });
    },
    note(title, note) {
      results.push({ name: title, ok: true, note });
    },
    // Somebody may still have a hand on the mouse. Dive would rightly give way.
    async quiet(ms = 1200) {
      const { moves } = t.app.desk.env.driver;
      const end = Date.now() + 20000;
      for (let from = moves(), since = Date.now(); Date.now() - since < ms;) {
        if (Date.now() > end) throw Error("Somebody is using the mouse.");
        await wait(50);
        const now = moves();
        if (now !== from) [from, since] = [now, Date.now()];
      }
    },
    async bar() {
      const window = await until(
        () =>
          BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().endsWith("bar.html"),
          ),
        "the bar",
      );
      const first = !told.length;
      if (first) {
        const { send } = window.webContents;
        window.webContents.send = (channel, name, data) => {
          if (channel === "ui" && !["prefs", "media"].includes(name))
            told.push(
              [Date.now() - began, name, JSON.stringify(data)?.slice(0, 160)]
                .filter((part) => part !== undefined)
                .concat(
                  name === "reset"
                    ? Error()
                        .stack.split("\n")
                        .slice(2, 7)
                        .map((line) => line.trim().replace(/\(.*\//, "("))
                    : [],
                )
                .join(" "),
            );
          return send.call(window.webContents, channel, name, data);
        };
        told.push("start");
        ipcMain.prependListener("stop", (_, why) =>
          told.push(`${Date.now() - began} the page asked to stop: ${why}`),
        );
        window.webContents.on("console-message", ({ message }) =>
          told.push(`${Date.now() - began} console: ${message}`),
        );
      }
      const run = (code) => window.webContents.executeJavaScript(code, true);
      await until(
        () => run("typeof prefs === 'object' && !!prefs").catch(() => false),
        "the bar's settings",
      );
      // It opens by itself at the start and takes the keyboard. Nobody types
      // into it before, and a request from then would end with “You took over”.
      if (first) {
        await until(
          () =>
            told.some((line) => / opened$/.test(line)) || window.isFocused(),
          "the open bar",
          2000,
        ).catch(() => {});
        await wait(200);
      }
      return {
        window,
        run,
        say: (text) =>
          run(
            `closeSettings();closeSheet();show("idle");input.value=${JSON.stringify(text)};$("command").requestSubmit()`,
          ),
        state: () =>
          run(
            `({ mode, said, hint, busy, voice, sheet: $("sheet").hidden ? "" : $("sheet").innerText })`,
          ),
      };
    },
    // A profile that has finished setup, so the bar can be used at once.
    seed(settings = {}) {
      fs.writeFileSync(
        path.join(folder, "preferences.json"),
        JSON.stringify({
          onboarded: true,
          voice: false,
          autoListen: false,
          ...settings,
        }),
      );
    },
  };
  const check = require("./" + name);
  // macOS gives no pictures of a locked screen, and no window comes to the
  // front there. A check that needs either would blame Dive for it.
  const locked = () =>
    process.platform === "darwin" &&
    /"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(
      execFileSync("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-w0"], {
        encoding: "utf8",
      }),
    );
  if (check.needsScreen !== false && locked()) {
    results.push({
      name: "The screen is locked",
      ok: false,
      skipped: true,
      note: "Nothing was checked. Unlock the Mac and run it again.",
    });
    app.whenReady().then(() => finish());
    return;
  }
  Promise.resolve(check.before?.(t))
    .then(() => {
      t.app = require("../../app/main");
      return app.whenReady();
    })
    .then(() => {
      // Dive's input doesn't keep the display on, and a dark one locks the Mac.
      if (check.needsScreen !== false)
        powerSaveBlocker.start("prevent-display-sleep");
      // Pages of this check are read like any other app's.
      app.setAccessibilitySupportEnabled(true);
      return check.run(t);
    })
    .then(() => finish(), finish);
}
module.exports = { start };
