// Milestone 3: how fast Dive clicks something new on the screen.
//
// A window shows a target at a random place. Dive has to find it in pictures of
// the screen, check it and click it. The clock runs from the first painted
// frame with the target to the click arriving in that window.
//
//   --mode=seeing    only finds it, sends no input
//   --mode=component finds it by its color and clicks through the controller
//   --mode=model     Apple's on-device model finds it in a screenshot
//   --seconds=60 --pointer=fast|animated
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { screen, systemPreferences } = require("electron");
const { openSheet } = require("./other");

const value = (name, other) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? other;
const summary = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const at = (q) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
  const round = (n) => Math.round(n * 10) / 10;
  return {
    n: s.length,
    mean: round(s.reduce((a, b) => a + b) / s.length),
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(s.at(-1)),
  };
};

module.exports = {
  before(t) {
    t.seed({
      slow: value("pointer", "fast") === "animated" ? undefined : false,
    });
  },
  async run(t) {
    const mode = value("mode", "seeing");
    const seconds = +value("seconds", 20);
    const animated = value("pointer", "fast") === "animated";
    const { desk, guard, helper, media, share } = t.app;
    const bar = await t.bar();
    const display = screen.getPrimaryDisplay();
    // In an app of its own, like everything else that Dive clicks.
    const target = await openSheet(
      t,
      {
        width: 760,
        height: 520,
        x: display.workArea.x + 60,
        y: display.workArea.y + 160,
        // Fixed and without buttons, so nobody resizes it or opens its window
        // menu over a target by accident.
        frame: false,
        resizable: false,
        movable: false,
      },
      "target.html",
    );
    await target.front();
    bar.window.hide();
    const { page } = target;
    const inside = await target.inside();
    const rect = [inside.x, inside.y, inside.width, inside.height];
    const began = Date.now();
    t.note("Setup", {
      mac: execFileSync(
        "/usr/sbin/sysctl",
        ["-n", "machdep.cpu.brand_string"],
        {
          encoding: "utf8",
        },
      ).trim(),
      memory: Math.round(os.totalmem() / 2 ** 30) + " GB",
      display: `${display.bounds.width}x${display.bounds.height} @${display.scaleFactor}x ${display.displayFrequency} Hz`,
      power: execFileSync("/usr/bin/pmset", ["-g", "batt"], {
        encoding: "utf8",
      }).match(/'(.+)'/)?.[1],
      mode,
      pointer: animated ? "animated" : "fast",
      seconds,
    });

    if (mode === "seeing") {
      const seen = [];
      const watch = await helper.stream(
        "watch",
        { display: display.id, rect, color: [255, 47, 208] },
        (m) =>
          m.found &&
          seen.push({ ...m, told: performance.timeOrigin + performance.now() }),
      );
      const cold = Date.now() - began;
      const rows = [];
      let missed;
      const end = Date.now() + seconds * 1000;
      while (Date.now() < end) {
        seen.length = 0;
        const shown = await page("next()");
        const hit = await t
          .until(() => seen.at(-1), "the target", 1500)
          .catch(() => null);
        const at = await page("last");
        rows.push({ shown, hit, at });
        // Was the target really in view? One picture says whether it was covered.
        if (!hit && !missed) {
          const { image } = await helper.request("shot", {
            display: display.id,
            rect,
            scale: 1,
          });
          missed = path.join(__dirname, "../../build/missed.png");
          fs.writeFileSync(
            missed,
            Buffer.from(image.split(",").pop(), "base64"),
          );
        }
        await page('button.style.visibility = "hidden"');
        await t.wait(120 + Math.random() * 200);
      }
      watch.stop();
      const ok = rows.filter((r) => r.hit);
      t.check("It saw the targets", ok.length > rows.length * 0.98, {
        shown: rows.length,
        missed: rows.length - ok.length,
        places: rows.filter((r) => !r.hit).map((r) => r.at),
      });
      t.note("Start of the picture stream", cold + " ms");
      t.note(
        "Painted to picture received",
        summary(ok.map((r) => r.hit.arrived - r.shown)),
      );
      t.note(
        "Finding it in the picture",
        summary(ok.map((r) => r.hit.found - r.hit.arrived)),
      );
      t.note(
        "Painted to known in Dive",
        summary(ok.map((r) => r.hit.told - r.shown)),
      );
      return;
    }

    // Apple's on-device model looks at a picture of the window, with no hint.
    const point = async () => {
      const shot = await helper.request("shot", {
        display: display.id,
        rect,
        scale: 0.5,
      });
      const looked = performance.now();
      const reply = await helper.request("ask", {
        instructions:
          "You look at a picture of a window and say where things are. Positions go from 0 to 1000, from the left and from the top.",
        prompt:
          "Where is the center of the pink circle? If there is none, use -1.",
        image: shot.image,
        schema: {
          type: "object",
          order: ["x", "y"],
          properties: { x: { type: "integer" }, y: { type: "integer" } },
        },
      });
      const { x, y } = JSON.parse(reply.json);
      return x < 0 || y < 0 || x > 1000 || y > 1000
        ? { looked }
        : {
            looked,
            x: rect[0] + (x * rect[2]) / 1000,
            y: rect[1] + (y * rect[3]) / 1000,
          };
    };
    if (mode === "pointing") {
      const rows = [];
      const errors = {};
      const end = Date.now() + seconds * 1000;
      while (Date.now() < end) {
        await page("next()");
        const at = await page("last");
        const start = performance.now();
        try {
          const said = await point();
          rows.push({
            picture: said.looked - start,
            model: performance.now() - said.looked,
            off: said.x
              ? Math.hypot(said.x - rect[0] - at.x, said.y - rect[1] - at.y)
              : null,
          });
        } catch (e) {
          errors[e.message] = (errors[e.message] || 0) + 1;
        }
      }
      const placed = rows.filter((r) => r.off != null);
      t.check("The model answered", rows.length > 0, {
        answers: rows.length,
        onTarget: placed.filter((r) => r.off <= 28).length,
        noPlace: rows.length - placed.length,
        errors,
      });
      t.note(
        "Distance from the center, points",
        summary(placed.map((r) => r.off)),
      );
      t.note(
        "First answer",
        rows[0] && Math.round(rows[0].picture + rows[0].model) + " ms",
      );
      const warm = rows.slice(1);
      t.note("Taking the picture", summary(warm.map((r) => r.picture)));
      t.note("The model", summary(warm.map((r) => r.model)));
      return;
    }

    if (!systemPreferences.isTrustedAccessibilityClient(false))
      return t.skip("Clicks", "Accessibility is off, so Dive can’t click yet.");
    await share?.();
    desk.env.showPointer = animated
      ? desk.env.showPointer
      : (s) => void desk.env.showPointer.fast?.(s);
    const stages = [];
    const pages = { x: display.bounds.width, y: display.bounds.height };
    const toStep = (x, y) => ({
      action: "click",
      x: ((x - display.bounds.x) * 1000) / pages.x,
      y: ((y - display.bounds.y) * 1000) / pages.y,
      effect: "none",
    });
    let latest = null,
      wake = () => {};
    const watch =
      mode === "component"
        ? await helper.stream(
            "watch",
            { display: display.id, rect, color: [255, 47, 208] },
            (m) => {
              if (m.found) {
                latest = m;
                wake();
              }
            },
          )
        : null;
    const cold = Date.now() - began;
    await page("next()");
    const errors = {};
    let input = null;
    const { driver } = desk.env;
    const { click } = driver;
    driver.click = (...args) => {
      input = clock();
      return click(...args);
    };
    const sees = ({ x, y }) => `(async () => {
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const g = c.getContext("2d", { willReadFrequently: true });
      for (let i = 0; i < 30; i++) {
        g.drawImage(video, ${(x - display.bounds.x) / pages.x} * video.videoWidth,
          ${(y - display.bounds.y) / pages.y} * video.videoHeight, 1, 1, 0, 0, 1, 1);
        const [r, v, b] = g.getImageData(0, 0, 1, 1).data;
        if (r > 190 && v < 120 && b > 150) return i;
        await new Promise((next) => (video.requestVideoFrameCallback(next), setTimeout(next, 50)));
      }
    })()`;
    const end = Date.now() + seconds * 1000;
    const clock = () => performance.timeOrigin + performance.now();
    let done = 0;
    while (Date.now() < end) {
      let place;
      const asked = clock();
      if (mode === "component") {
        if (!latest)
          await Promise.race([new Promise((r) => (wake = r)), t.wait(800)]);
        if (!latest) continue;
        place = latest;
        latest = null;
      } else {
        const reply = await point().catch((e) => ({ error: e.message }));
        if (reply.error) {
          errors[reply.error] = (errors[reply.error] || 0) + 1;
          continue;
        }
        if (!reply.x) continue;
        place = reply;
      }
      const decided = clock();
      let looked;
      input = null;
      try {
        // A shared screen comes as 24 pictures a second. Dive acts on the first
        // one that has the target, as an AI would.
        if (mode === "component") await bar.run(sees(place));
        const frame = await media("frame");
        looked = clock();
        guard.saw(frame, guard.hands());
        await guard.observe(frame);
        await desk.submit([toStep(place.x, place.y)]);
        done++;
      } catch (error) {
        errors[error.message] = (errors[error.message] || 0) + 1;
        guard.reset();
        // It's still there, and looking again takes time that counts.
        if (mode === "component") latest ??= place;
      }
      stages.push({ asked, decided, looked, input, finished: clock() });
    }
    watch?.stop();
    const clicks = await page("take()");
    const right = clicks.filter((c) => c.right);
    const times = right.map((c) => c.at - c.shown);
    t.check("It clicked the target", right.length > 0, {
      right: right.length,
      missed: clicks.length - right.length,
      perMinute: Math.round((right.length * 60) / seconds),
      errors,
      batches: done,
    });
    t.note("Cold start", cold + " ms");
    t.note("Target painted to click received", summary(times));
    // Some buttons are pressed through Accessibility, so the window's own clock
    // says when the input arrived.
    for (const s of stages) {
      const c = clicks.find((c) => c.at > s.asked && c.at <= s.finished);
      Object.assign(s, { arrived: c?.at, shown: c?.shown });
    }
    const part = (a, b) =>
      summary(stages.filter((s) => s[a] && s[b]).map((s) => s[b] - s[a]));
    t.note(
      mode === "component"
        ? "Painted to found, or done with the click before"
        : "The model's picture and answer",
      part(mode === "component" ? "shown" : "asked", "decided"),
    );
    t.note("Getting a picture with it", part("decided", "looked"));
    t.note("Checks and pointer before input", part("looked", "arrived"));
    t.note("Looking at the result", part("arrived", "finished"));
  },
};
