// How macOS counts the input that Dive sends. Takeover depends on it.
const koffi = require("koffi");
const { globalShortcut, screen, systemPreferences } = require("electron");

module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Counting", "Accessibility is off.");
    const bar = await t.bar();
    bar.window.hide();
    const { driver } = t.app.desk.env;
    const counter = koffi
      .load(
        "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
      )
      .func("uint32_t CGEventSourceCounterForEventType(int, uint32_t)");
    const types = {
      moved: 5,
      left: 6,
      right: 7,
      other: 27,
      down: 1,
      up: 2,
      key: 10,
    };
    const read = () =>
      Object.fromEntries(
        Object.entries(types).map(([name, type]) => [name, counter(1, type)]),
      );
    const at = screen.getCursorScreenPoint();
    const measure = async (name, n, act) => {
      await t.quiet(600);
      const [before, hand] = [read(), driver.moves()];
      for (let i = 0; i < n; i++) {
        act(i);
        await t.wait(12);
      }
      await t.wait(150);
      const after = read();
      t.note(name, {
        sent: n,
        counted: Object.fromEntries(
          Object.keys(types)
            .map((key) => [key, after[key] - before[key]])
            .filter(([, value]) => value),
        ),
        takenForAHand: driver.moves() - hand,
      });
    };
    const lib = koffi.load(
      "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
    );
    const point = koffi.struct("CountPoint", { x: "double", y: "double" });
    const make = lib.func("CGEventCreateMouseEvent", "void *", [
      "void *",
      "uint32_t",
      point,
      "uint32_t",
    ]);
    const post = lib.func("void CGEventPost(int, void *)");
    const release = lib.func("void CFRelease(void *)");
    const field = lib.func(
      "void CGEventSetIntegerValueField(void *, int, int64_t)",
    );
    // By default macOS holds back the hand while a program drags.
    const createSource = lib.func("void *CGEventSourceCreate(int)");
    const permit = lib.func(
      "void CGEventSourceSetLocalEventsFilterDuringSuppressionState(void *, uint32_t, uint32_t)",
    );
    const polite = createSource(0);
    for (const state of [0, 1]) permit(polite, 7, state);
    const send = (tap, type, p, source = null) => {
      const event = make(source, type, p, 0);
      if (type !== 5) field(event, 1, 1);
      post(tap, event);
      release(event);
    };
    // Over an empty part of this check's own window, so nothing is dragged.
    const { BrowserWindow } = require("electron");
    const window = new BrowserWindow({
      width: 500,
      height: 300,
      x: 200,
      y: 200,
    });
    await window.loadURL(
      "data:text/html,<body style='user-select:none'><script>seen=[];for(const t of ['pointermove','pointerdown','pointerup'])addEventListener(t,e=>seen.push(t+e.buttons))</script>",
    );
    window.focus();
    await t.wait(400);
    const inside = (i) => ({ x: 300 + i * 4, y: 350 + i });
    const page = (code) => window.webContents.executeJavaScript(code, true);
    const arrived = async (name) => {
      const seen = await page(
        "seen.splice(0).reduce((sum, k) => ((sum[k] = (sum[k] || 0) + 1), sum), {})",
      );
      t.note("   arrived, " + name, {
        seen,
        cursor: screen.getCursorScreenPoint(),
      });
    };
    // A hand (0) that moves while Dive (1) holds the button.
    for (const [name, source] of [
      ["as usual", null],
      ["hand allowed", polite],
    ]) {
      send(1, 5, inside(0), source);
      await t.wait(60);
      send(1, 1, inside(0), source);
      await measure("A hand during Dive’s drag, " + name, 15, (i) => {
        send(0, 5, inside(i));
        send(1, 6, inside(i), source);
      });
      send(1, 2, inside(14), source);
      await arrived("both");
    }
    const keyboard = lib.func(
      "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
    );
    const held = lib.func("bool CGEventSourceButtonState(int, uint32_t)");
    const idle = lib.func(
      "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
    );
    await page(
      'addEventListener("keydown", (e) => seen.push("key " + e.key)); 0',
    );
    let fired = 0;
    globalShortcut.register("F18", () => fired++);
    for (const tap of [0, 1]) {
      const label = tap ? "late" : "early";
      send(tap, 5, inside(0));
      await measure("Moving " + label, 20, (i) => send(tap, 5, inside(i)));
      let pressed;
      await measure("Clicking " + label, 5, () => {
        send(tap, 1, inside(5));
        pressed = held(1, 0);
        send(tap, 2, inside(5));
      });
      t.note("   looks like a held button", pressed);
      await arrived("moving and clicking");
      for (const [name, code] of [
        ["a letter", 7],
        ["a global shortcut", 79],
      ])
        await measure(`Keys ${label}, ${name}`, 5, () => {
          for (const down of [true, false]) {
            const event = keyboard(null, code, down);
            post(tap, event);
            release(event);
          }
        });
      t.note("   shortcut fired, seconds since a key", [fired, idle(1, 10)]);
      fired = 0;
      await arrived("keys");
    }
    globalShortcut.unregister("F18");
    window.destroy();
    send(1, 5, at);
  },
};
