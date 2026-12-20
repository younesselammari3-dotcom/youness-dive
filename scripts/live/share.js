// How long macOS takes to share the screen with Dive's own bar, several times
// in a row. The picture is dropped at once.
const { desktopCapturer } = require("electron");

module.exports = {
  before: (t) => t.seed(),
  async run(t) {
    const bar = await t.bar();
    bar.window.showInactive();
    const find = [];
    for (let i = 0; i < 4; i++) {
      const began = performance.now();
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      find.push([Math.round(performance.now() - began), sources.length]);
    }
    t.note("Finding the screens (ms, screens)", find);
    const open = [];
    for (let i = 0; i < 6; i++) {
      open.push(
        await bar.run(`(async () => {
          const began = performance.now();
          try { await capture(); } catch (error) {
            return [Math.round(performance.now() - began), error.message, String(error.cause)];
          }
          const took = Math.round(performance.now() - began);
          releaseDisplay();
          return [took, "ok"];
        })()`),
      );
      await t.wait(i % 2 ? 1500 : 100);
    }
    t.check(
      "The screen can be shared every time",
      open.every(([, result]) => result === "ok"),
      open,
    );
  },
};
