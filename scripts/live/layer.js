// Diagnosis: which way of making the layer disappear blocks Dive?
const { BrowserWindow } = require("electron");
module.exports = {
  before: (t) => t.seed({ provider: "apple", language: "en" }),
  async run(t) {
    const bar = await t.bar();
    await t.wait(1200);
    await bar.say("label Hello");
    await t.wait(500);
    const layer = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    const time = (act) => {
      const from = performance.now();
      act();
      return Math.round((performance.now() - from) * 10) / 10;
    };
    const ways = {
      hide: [() => layer.hide(), () => layer.showInactive()],
      opacity: [() => layer.setOpacity(0), () => layer.setOpacity(1)],
      "opacity, later hide": [
        () => layer.setOpacity(0),
        () => (layer.setOpacity(1), layer.showInactive()),
        () => layer.hide(),
      ],
    };
    for (const [name, [away, back, later]] of Object.entries(ways)) {
      const took = { away: [], back: [], later: [] };
      for (let i = 0; i < 14; i++) {
        took.back.push(time(back));
        await t.wait(90);
        took.away.push(time(away));
        await t.wait(60);
        if (later) {
          await t.wait(200);
          took.later.push(time(later));
        }
      }
      t.note(name, took);
    }
  },
};
