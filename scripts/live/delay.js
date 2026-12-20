// How soon macOS tells that a hand moved: its counter, and the pointer's place.
const koffi = require("koffi");
const { screen, systemPreferences } = require("electron");

module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Delay", "Accessibility is off.");
    const bar = await t.bar();
    bar.window.hide();
    const { driver } = t.app.desk.env;
    const lib = koffi.load(
      "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
    );
    const point = koffi.struct("DelayPoint", { x: "double", y: "double" });
    const make = lib.func("CGEventCreateMouseEvent", "void *", [
      "void *",
      "uint32_t",
      point,
      "uint32_t",
    ]);
    const post = lib.func("void CGEventPost(int, void *)");
    const release = lib.func("void CFRelease(void *)");
    const create = lib.func("void *CGEventCreate(void *)");
    const where = lib.func("CGEventGetLocation", point, ["void *"]);
    const now = () => {
      const e = create(null);
      const p = where(e);
      release(e);
      return p;
    };
    const start = screen.getCursorScreenPoint();
    const lag = { counter: [], electron: [], quartz: [] };
    for (let i = 0; i < 25; i++) {
      await t.wait(120);
      const to = { x: 400 + (i % 5) * 40, y: 400 + i * 5 };
      const before = driver.moves();
      const from = performance.now();
      const e = make(null, 5, to, 0);
      post(0, e);
      release(e);
      const left = new Set(Object.keys(lag));
      while (left.size && performance.now() - from < 600) {
        const p = now(),
          s = screen.getCursorScreenPoint();
        const done = {
          counter: driver.moves() > before,
          electron: s.x === to.x && s.y === to.y,
          quartz: p.x === to.x && p.y === to.y,
        };
        for (const k of [...left])
          if (done[k]) {
            lag[k].push(performance.now() - from);
            left.delete(k);
          }
        await t.wait(1);
      }
      for (const k of left) lag[k].push(Infinity);
    }
    for (const [k, list] of Object.entries(lag)) {
      const s = list.sort((a, b) => a - b);
      t.note(k, {
        median: +s[12].toFixed(1),
        p95: s[23] === Infinity ? "never" : +s[23].toFixed(1),
        never: s.filter((x) => x === Infinity).length,
      });
    }
    driver.move(start);
  },
};
