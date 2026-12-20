// Diagnosis: how far behind Dive's own drag does macOS report the pointer?
const { Worker } = require("node:worker_threads");
const { screen } = require("electron");
const { openSheet } = require("./other");
module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    const { desk, share } = t.app;
    const bar = await t.bar();
    await t.wait(900);
    bar.window.hide();
    await share();
    const { workArea, bounds } = screen.getPrimaryDisplay();
    const sheet = await openSheet(t, {
      width: 620,
      height: 320,
      x: workArea.x + 80,
      y: workArea.y + 140,
    });
    await sheet.front();
    const { takeover, driver } = desk.env;
    const trail = [];
    const { drag, move } = driver;
    driver.move = (p, ...rest) => (
      trail.push({ ...p, t: performance.now(), move: true }),
      move(p, ...rest)
    );
    driver.drag = (p, ...rest) => (
      trail.push({ ...p, t: performance.now() }),
      drag(p, ...rest)
    );
    const { took } = takeover;
    let log = [];
    takeover.took = function (dragging) {
      if (dragging && trail.length) {
        const at = this.position();
        const now = performance.now();
        // The newest place of the trail that fits what macOS says.
        let back = 0;
        while (
          back < trail.length &&
          Math.hypot(
            at.x - trail.at(-1 - back).x,
            at.y - trail.at(-1 - back).y,
          ) > 2
        )
          back++;
        log.push({
          back,
          age:
            back < trail.length && back
              ? Math.round(now - trail.at(-back).t)
              : 0,
          since: Math.round(now - trail.at(-1).t),
          lost: back === trail.length,
          ...(back > 1 && {
            at,
            near: trail
              .slice(-5)
              .map((p) =>
                [
                  p.move ? "move" : "drag",
                  p.x,
                  p.y,
                  Math.round(now - p.t),
                ].join(" "),
              ),
          }),
        });
      }
      const result = took.call(this, dragging);
      if (dragging && result) log.push({ took: true, pulled: this.pulled });
      return result;
    };
    const inside = await sheet.inside();
    const part = (p) => [
      ((p.x - bounds.x) * 1000) / bounds.width,
      ((p.y - bounds.y) * 1000) / bounds.height,
    ];
    for (const busy of [0, 8]) {
      const workers = Array.from(
        { length: busy },
        () => new Worker("for(;;);", { eval: true }),
      );
      await t.wait(300);
      log = [];
      const errors = {};
      const hand = driver.moves();
      for (let i = 0; i < 24; i++) {
        trail.splice(0, trail.length - 40);
        const spot = await sheet.page(`spot('[data-column="A"]')`);
        const from = { x: inside.x + spot.x, y: inside.y + spot.y };
        const [x, y] = part(from);
        const [tx, ty] = part({
          x: from.x + (spot.x > 160 ? -120 : 150),
          y: from.y,
        });
        const error = await desk
          .submit([{ action: "drag", x, y, tx, ty, effect: "none" }], {
            source: "local",
          })
          .then(
            () => "fine",
            (e) => e.message,
          );
        errors[error] = (errors[error] ?? 0) + 1;
        if (error !== "fine") await t.wait(300);
      }
      workers.forEach((w) => w.terminate());
      const backs = {};
      for (const l of log)
        if (!l.took)
          backs[l.lost ? "lost" : l.back] =
            (backs[l.lost ? "lost" : l.back] ?? 0) + 1;
      t.note("busy " + busy, {
        errors,
        hand: driver.moves() - hand,
        looks: log.length,
        backs,
        oldest: Math.max(...log.map((l) => l.age ?? 0)),
        took: log.filter((l) => l.took).length,
        strange: log.filter((l) => l.near || l.lost).slice(0, 6),
      });
    }
    sheet.close();
  },
};
