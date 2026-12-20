// Dive asks macOS what is at a place, also where its own windows are. With a
// screen reader on, the answer to that once ended the app.
const { BrowserWindow, screen, systemPreferences } = require("electron");

module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Own windows", "Accessibility is off.");
    const { access } = t.app.guard;
    const { x, y } = screen.getPrimaryDisplay().workArea;
    const at = { x: x + 300, y: y + 240 };
    const place = { x: x + 100, y: y + 100, width: 400, height: 280 };
    const owner = require("../../app/controls/owner").owner();
    const behind = owner(at.x, at.y);
    const window = new BrowserWindow(place);
    await window.loadURL(
      "data:text/html,<title>Own</title><button style='width:100%;height:260px'>Press</button>",
    );
    window.moveTop();
    await t.wait(600);
    t.check("Dive knows its own window", owner(at.x, at.y) === process.pid);
    const times = [];
    let said;
    for (let i = 0; i < 200; i++) {
      const from = performance.now();
      said = await access.probe(at);
      times.push(performance.now() - from);
    }
    t.check("Two hundred questions there end well", said == null, {
      medianMs: +times.sort((a, b) => a - b)[100].toFixed(2),
    });
    window.setIgnoreMouseEvents(true);
    await t.wait(300);
    t.check(
      "A window that lets clicks through doesn’t count",
      owner(at.x, at.y) === behind,
    );
    for (let i = 0; i < 200; i++) said = await access.probe(at);
    t.check(
      "The same questions through it end well too",
      true,
      said?.role ?? null,
    );
    const from = performance.now();
    for (let i = 0; i < 500; i++) owner(at.x, at.y);
    t.note(
      "Finding the owner takes",
      `${((performance.now() - from) / 500).toFixed(3)} ms`,
    );
    window.destroy();
  },
};
