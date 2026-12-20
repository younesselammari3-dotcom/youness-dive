// A test window in an app of its own, so Dive meets it like any other.
const { spawn } = require("node:child_process");
const path = require("node:path");

async function openSheet(t, place, file = "sheet.html") {
  // The development app would start Dive again, whatever it is given.
  const child = spawn(
    require("../../node_modules/electron"),
    [path.join(__dirname, "other-app")],
    {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: {
        ...process.env,
        DIVE_SHEET_DATA: path.join(t.folder, "sheet"),
        DIVE_SHEET_PLACE: JSON.stringify(place),
        DIVE_SHEET_FILE: file,
      },
    },
  );
  const waiting = new Map();
  let ready = false,
    next = 0;
  child.once("exit", (code) => {
    for (const { reject } of waiting.values())
      reject(Error("The test spreadsheet ended: " + code));
    waiting.clear();
  });
  child.on("message", (m) => {
    if (m.ready) return (ready = true);
    const { resolve, reject } = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? reject(Error(m.error)) : resolve(m.value);
  });
  process.once("exit", () => child.kill());
  const ask = (what) => (value) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      waiting.set(id, { resolve, reject });
      child.send({ id, what, value });
    });
  await t.until(() => ready, "the test spreadsheet", 15000);
  const sheet = {
    page: ask("page"),
    inside: ask("inside"),
    bounds: ask("bounds"),
    async front() {
      await ask("front")();
      await t.until(ask("focused"), "the test spreadsheet in front", 4000);
      await t.wait(200);
    },
    close: () => child.kill(),
  };
  return sheet;
}

module.exports = { openSheet };
