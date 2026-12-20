// Which display changes macOS reports while nobody changes anything.
const { screen } = require("electron");

module.exports = {
  before: (t) => t.seed(),
  async run(t) {
    const seen = [];
    const began = Date.now();
    screen.on("display-metrics-changed", (_, display, metrics) =>
      seen.push({
        at: Date.now() - began,
        metrics,
        scale: display.scaleFactor,
        hz: display.displayFrequency,
        color: display.colorDepth,
        work: display.workArea,
      }),
    );
    const bar = await t.bar();
    bar.window.showInactive();
    await t.wait(9000);
    t.note("Reported in 9 seconds", seen);
  },
};
