const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate, plainWindow, box } = require("./helpers/mac");

const long = "one two three four five six seven eight nine ten eleven twelve";
const type = { action: "type", text: long };
const into = (mac) => mac.windows[0].draft.body;

test("one batch at a time has the desktop", async () => {
  const mac = simulate();
  await mac.look();
  const first = mac.desk.submit([type]);
  await assert.rejects(
    mac.desk.submit([{ action: "press", text: "a" }]),
    /Another action is pending/,
  );
  await first;
  assert.equal(into(mac), long);
  assert(!mac.desk.busy);
});

test("a batch with one wrong step sends nothing", async () => {
  const mac = simulate();
  await assert.rejects(
    mac.act([
      { action: "type", text: "hello" },
      { action: "click", x: 5000, y: 2 },
    ]),
    /Invalid position/,
  );
  assert.deepEqual(mac.log, []);
});

test("each step says what was seen", async () => {
  const mac = simulate();
  await mac.act([
    { action: "click", x: 200, y: 125 },
    { action: "type", text: "hello" },
  ]);
  assert.deepEqual(
    mac.settled.map(({ action, status }) => [action, status]),
    [
      ["click", "verified"],
      ["type", "verified"],
    ],
  );
  const [click, typed] = mac.settled;
  assert.equal(click.control, "Show fonts");
  assert.equal(click.window, "draft");
  assert.equal(click.app.name, "Mail");
  assert.equal(typed.observation, "The text is in the box");
  // The words themselves aren't kept.
  assert.equal(typed.characters, 5);
  assert.doesNotMatch(JSON.stringify(mac.settled), /hello/);
});

test("input that changes nothing is uncertain and ends the batch", async () => {
  const mac = simulate();
  const result = await mac.act([
    { action: "press", text: "f" },
    { action: "type", text: "hello" },
  ]);
  assert.match(result, /./);
  assert.deepEqual(
    mac.settled.map(({ status }) => status),
    ["uncertain"],
  );
  assert.equal(into(mac), "");
});

// A hand on the mouse sends many small moves. Dive's own aren't counted.
const grab = (mac) => {
  mac.moves += 20;
  mac.pointer = { x: 500, y: 640 };
};
test("moving the mouse on purpose stops what was still to come", async () => {
  const mac = simulate();
  let parts = 0;
  mac.hooks.typed = () => ++parts === 2 && grab(mac);
  await assert.rejects(mac.act(type), /You took control/);
  assert.equal(into(mac).length, 24);
  assert.equal(mac.settled.at(-1).status, "uncertain");
});

test("a hand is noticed before the Mac has counted it", async () => {
  const mac = simulate();
  let parts = 0;
  mac.hooks.typed = () => ++parts === 2 && (mac.pointer = { x: 500, y: 640 });
  await assert.rejects(mac.act(type), /You took control/);
  assert.equal(into(mac).length, 24);
});

test("a hand resting on the trackpad doesn’t stop anything", async () => {
  const mac = simulate();
  mac.hooks.typed = () => {
    mac.moves += 2;
    mac.pointer = { x: mac.pointer.x + 1, y: mac.pointer.y };
  };
  await mac.act(type);
  assert.equal(into(mac), long);
});

test("going to the question and answering it isn’t a takeover", async () => {
  const mac = simulate({
    approve(_, mac) {
      grab(mac);
      return true;
    },
  });
  await mac.act({ action: "press", text: "command+shift+d" });
  assert.equal(mac.outbox.length, 1);
});

test("Stop ends the microphone and the screen and what was being typed", async () => {
  const mac = simulate();
  mac.hooks.typed = () => mac.stop();
  await assert.rejects(mac.act(type), /Cancelled|abort/i);
  assert.equal(into(mac).length, 12);
  assert.deepEqual(mac.streams, { mic: false, screen: false });
  // Whatever a model still says about the old request is refused.
  await assert.rejects(
    mac.desk.submit([{ action: "type", text: "late" }], { version: 0 }),
    /Cancelled/,
  );
  assert.equal(into(mac).length, 12);
});

test("a new instruction while typing replaces the old one", async () => {
  const mac = simulate();
  let next;
  mac.hooks.typed = () => {
    mac.hooks.typed = null;
    mac.cancel();
    next = mac.act({ action: "type", text: "!" });
  };
  await assert.rejects(mac.act(type), /Cancelled|abort/i);
  await next;
  assert.equal(into(mac), long.slice(0, 12) + "!");
});

test("typing stops when another window gets the keys", async () => {
  const mac = simulate();
  mac.hooks.typed = () => mac.focus("notes");
  await assert.rejects(mac.act(type), /target changed/);
  assert.equal(into(mac).length, 12);
  assert.equal(mac.windows[1].state.text, "");
});

const places = (spots) => ({
  windows: () => [
    plainWindow(
      "page",
      { id: "com.apple.Safari", name: "Safari", file: "Safari.app", pid: 9 },
      { frame: box(0, 0, 900, 900), spots },
    ),
  ],
});
test("a place without a name is looked at on this Mac before it asks", async () => {
  for (const [spot, kind] of [
    [{ role: "button", name: "Buy now" }, "pay"],
    [{ role: "words", name: "Delete all" }, "delete"],
    [{ role: "button", name: "Details" }, null],
    [{ role: "text" }, null],
    [{ role: "image" }, "unknown"],
    [null, "unknown"],
  ]) {
    const mac = simulate({
      ...places(spot ? [{ ...spot, ...box(600, 600, 80, 40) }] : []),
      approve: () => false,
    });
    const click = { action: "click", x: 640, y: 620, effect: "none" };
    const error = await mac.act(click).catch((e) => e);
    assert.equal(mac.asked[0]?.kind ?? null, kind, JSON.stringify(spot));
    assert.equal(mac.log.length, kind ? 0 : 1);
    if (kind) assert.match(error.message, /cancelled/);
  }
});

test("Return asks when it sends, and not for a new line or a search", async () => {
  const app = (id) => ({ id, name: id, file: id, pid: 3 });
  for (const [id, role, kind] of [
    ["com.apple.TextEdit", "area", null],
    ["com.apple.Safari", "search", null],
    ["com.apple.Safari", "area", "unknown"],
    ["com.tinyspeck.slackmacgap", "area", "send"],
    ["com.apple.Terminal", "area", "run"],
    ["com.example.form", "button", "unknown"],
  ]) {
    const mac = simulate({
      windows: () => [plainWindow("w", app(id), { role })],
      approve: () => false,
    });
    const enter = { action: "press", text: "enter", effect: "none" };
    await mac.act(enter).catch(() => {});
    assert.equal(mac.asked[0]?.kind ?? null, kind, id + " " + role);
    // The same key in a saved workflow, or at the end of typed words.
    const typed = simulate({
      windows: () => [plainWindow("w", app(id), { role })],
      approve: () => false,
    });
    await typed.act({ action: "type", text: "ok\n" }).catch(() => {});
    assert.equal(typed.asked[0]?.kind ?? null, kind, id + " " + role);
  }
});

test("a permission that goes away stops before any input", async () => {
  const mac = simulate();
  mac.trusted = false;
  await assert.rejects(mac.act(type), /Accessibility/);
  assert.deepEqual(mac.log, []);
  assert.equal(mac.settled.at(-1).status, "blocked");
});
