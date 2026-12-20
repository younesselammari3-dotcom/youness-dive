// Who has the Mac: Escape, and a hand on the mouse, while Dive types or drags.
// The “hand” is input that this check sends around Dive, so Dive sees it the
// way it sees a person. The clock runs from that input to Dive's last one.
const koffi = require("koffi");
const { screen, systemPreferences } = require("electron");
const { openSheet } = require("./other");

function hand() {
  const lib = koffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = koffi.struct("HandPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "uint32_t",
    point,
    "uint32_t",
  ]);
  const key = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const emit = (event) => {
    post(0, event);
    release(event);
  };
  return {
    move: (p) => emit(mouse(null, 5, p, 0)),
    press(code) {
      for (const down of [true, false]) emit(key(null, code, down));
    },
  };
}

module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Interrupting", "Accessibility is off.");
    const { desk, guard, media, share, watchEscape } = t.app;
    const bar = await t.bar();
    bar.window.hide();
    const person = hand();
    const { bounds, workArea } = screen.getPrimaryDisplay();
    const sheet = await openSheet(t, {
      width: 620,
      height: 320,
      x: workArea.x + 80,
      y: workArea.y + 140,
    });
    const { page } = sheet;
    await page(`
      window.inputs = [];
      for (const type of ["keydown", "pointerdown", "pointermove", "pointerup"])
        addEventListener(type, (e) => inputs.push([type, performance.timeOrigin + e.timeStamp, e.key]), true);
      0`);
    const clock = () => performance.timeOrigin + performance.now();
    const spots = async (by) => {
      const inside = await sheet.inside();
      const spot = await page(`spot('[data-column="A"]')`);
      const part = (dx) => ({
        x: ((inside.x + spot.x + dx - bounds.x) * 1000) / bounds.width,
        y: ((inside.y + spot.y - bounds.y) * 1000) / bounds.height,
      });
      const to = part(by);
      return { ...part(0), tx: to.x, ty: to.y };
    };
    const work = {
      // Long enough that nothing finishes by itself.
      typing: async () => ({ action: "type", text: "abcdefghij ".repeat(180) }),
      dragging: async () => ({ action: "drag", ...(await spots(900)) }),
    };
    const ways = {
      Escape: async () => person.press(53),
      async "A hand on the mouse"() {
        const at = screen.getCursorScreenPoint();
        for (let i = 1; i <= 14; i++) {
          person.move({ x: at.x + i * 6, y: at.y + i * 3 });
          await t.wait(8);
        }
      },
    };
    for (const [doing, step] of Object.entries(work).filter(([name]) =>
      process.argv.includes("--only=drag") ? name === "dragging" : true,
    ))
      for (const [way, interrupt] of Object.entries(ways)) {
        const times = [];
        let held = 0,
          kept = 0,
          error;
        for (let i = 0; i < 5; i++) {
          await share();
          await sheet.front();
          await page(
            "typing = null; widths.A = 120; inputs.length = 0; draw(); grid.focus()",
          );
          await t.wait(250);
          await t.quiet(400);
          // As in a request: Dive looks, and Escape is its key meanwhile.
          const frame = await media("frame");
          guard.saw(frame, guard.hands());
          await guard.observe(frame);
          watchEscape();
          const running = desk
            .submit([{ effect: "none", ...(await step()) }], {
              source: "local",
            })
            .then(
              () => "",
              (e) => ((t.where = e.stack), e.message),
            );
          const started = doing === "typing" ? "keydown" : "pointerdown";
          await t
            .until(
              () => page(`inputs.some(([type]) => type === "${started}")`),
              doing,
              5000,
            )
            .catch(async (e) => {
              await running;
              throw Error(e.message + ": " + t.where);
            });
          await t.wait(60);
          const from = clock();
          const before = desk.env.driver.moves();
          await interrupt();
          t.counted = [
            desk.env.driver.moves() - before,
            desk.env.takeover.from,
            screen.getCursorScreenPoint(),
            Math.round(clock() - from),
          ];
          error = await running;
          await t.wait(250);
          // The hand's own moves and the key itself aren't Dive's input.
          const last = await page(
            `inputs.filter(([type, , key]) => ${
              doing === "typing"
                ? 'type === "keydown" && key !== "Escape"'
                : 'type === "pointerup"'
            }).at(-1)?.[1]`,
          );
          times.push(Math.max(0, Math.round(last - from)));
          held += desk.holds.size;
          const now = await page("state()");
          kept +=
            doing === "typing" ||
            (!now.pull && Math.abs(now.widths.A - 120) <= 2);
        }
        t.check(
          `${way} while ${doing}`,
          error !== "" && held === 0 && kept === 5 && Math.max(...times) < 500,
          {
            lastInputAfter: times,
            counted: t.counted,
            error,
            held,
            unchanged: kept,
          },
        );
      }
    sheet.close();
  },
};
