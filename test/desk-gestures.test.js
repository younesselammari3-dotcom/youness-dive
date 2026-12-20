const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate, plainWindow, mailWindow, box } = require("./helpers/mac");
const { Holds } = require("../app/dive/holds");

// A spreadsheet whose column edges can be dragged. C1 adds A1 and B1.
function sheet(mac) {
  const numbers = {
    id: "com.apple.Numbers",
    name: "Numbers",
    file: "Numbers.app",
    pid: 11,
  };
  const state = {
    widths: { A: 100, B: 100, C: 100 },
    cells: { A1: 2, B1: 3, C1: "=A1+B1" },
  };
  const edges = () => {
    let x = 100;
    return Object.entries(state.widths).map(([name, width]) => [
      name,
      (x += width),
    ]);
  };
  return plainWindow("sheet", numbers, {
    role: "cell",
    frame: box(50, 50, 800, 700),
    sheet: state,
    look: () => JSON.stringify(state),
    menus: {
      "Table > Add Column After": { press: () => (state.widths.D = 100) },
      "Edit > Delete Column": { press: () => delete state.widths.C },
      "View > Show Ruler": {
        checked: false,
        press() {
          this.checked = !this.checked;
        },
      },
      "Edit > Redo": { enabled: false },
    },
    // Only the edge itself changes a width.
    drop(from, to) {
      const edge = edges().find(([, x]) => Math.abs(x - from.x) <= 3);
      if (edge && from.y < 90) state.widths[edge[0]] += to.x - from.x;
      else state.moved = [from.x, to.x];
    },
  });
}
const withSheet = (options) =>
  simulate({ windows: (mac) => [sheet(mac), mailWindow(mac)], ...options });
const widen = { action: "drag", x: 300, y: 70, tx: 380, ty: 70 };
const formula = "=A1+B1";

test("dragging a column edge changes that column and keeps the formulas", async () => {
  const mac = withSheet();
  const { sheet } = mac.windows[0];
  await mac.act(widen);
  assert.deepEqual(sheet.widths, { A: 100, B: 180, C: 100 });
  assert.equal(sheet.cells.C1, formula);
  assert.equal(mac.asked.length, 0);
  assert.equal(mac.button, null);
  assert.equal(mac.settled.at(-1).status, "verified");
  // The pointer goes back to where the person left it.
  assert.deepEqual(mac.pointer, { x: 900, y: 900 });
});

const during = (n, then) => (mac) => {
  let moves = 0;
  mac.hooks.dragged = () => ++moves === n && then(mac);
};
for (const [why, then, message] of [
  ["another window comes to the front", (mac) => mac.focus("draft"), /changed/],
  [
    "the display changes",
    (mac) => (mac.display = { x: 0, y: 0, width: 800, height: 600 }),
    /changed/,
  ],
  ["Stop is pressed", (mac) => mac.stop(), /Cancelled|abort/i],
  [
    "the pointer is pulled away before the Mac counts it",
    (mac) => (mac.pointer = { x: mac.pointer.x + 10, y: mac.pointer.y + 28 }),
    /You took control/,
  ],
  [
    "the person takes the mouse",
    (mac) => {
      mac.moves += 40;
    },
    /You took control/,
  ],
])
  test("a drag lets go and stops when " + why, async () => {
    const mac = withSheet();
    const { sheet } = mac.windows[0];
    during(5, then)(mac);
    await assert.rejects(
      mac.act([widen, { action: "type", text: "=0", effect: "none" }]),
      message,
    );
    assert.equal(mac.button, null, "no button is held");
    assert.deepEqual(mac.held, []);
    assert.equal(sheet.widths.A + sheet.widths.C, 200);
    assert.equal(sheet.cells.C1, formula);
    assert.equal(mac.log.filter(([kind]) => kind === "type").length, 0);
    const last = mac.settled.at(-1);
    assert.equal(last.action, "drag");
    assert.equal(last.status, "uncertain");
  });

test("a hand that only trembles doesn’t stop a drag", async () => {
  const mac = withSheet();
  mac.hooks.dragged = () => (mac.pointer = { ...mac.pointer, y: 71 });
  await mac.act(widen);
  assert.equal(mac.windows[0].sheet.widths.B, 180);
});

test("a drag asked for word for word needs no picture first", async () => {
  const mac = withSheet();
  await mac.act(widen, { source: "local" });
  assert.equal(mac.windows[0].sheet.widths.B, 180);
});

test("a drag stops when an app nobody asked for comes to the front", async () => {
  const mac = withSheet();
  mac.desk.env.ownerAt = () => 11;
  mac.desk.env.front = () => ({ pid: mac.button?.at.x > 320 ? 99 : 11 });
  await assert.rejects(mac.act(widen), /changed/);
  assert.equal(mac.button, null);
  assert.equal(mac.windows[0].sheet.widths.B, 100);
});

test("the same drag isn’t repeated when nothing moved", async () => {
  const mac = withSheet();
  const nothing = { ...widen, x: 500, y: 600, tx: 500, ty: 600 };
  mac.windows[0].drop = () => {};
  await mac.act(nothing);
  assert.equal(mac.settled.at(-1).status, "uncertain");
  await assert.rejects(mac.act(nothing), /no visible effect/);
});

test("keys are held only for the click and then let go", async () => {
  const mac = withSheet();
  let seen;
  mac.hooks.clicked = () => (seen = [...mac.held]);
  mac.windows[0].click = (_, { flags }) => (mac.windows[0].sheet.flags = flags);
  mac.windows[0].spots = [{ role: "cell", ...box(90, 90, 600, 300) }];
  await mac.act({
    action: "click",
    x: 200,
    y: 200,
    hold: ["shift", "primary"],
  });
  assert.deepEqual(seen, ["shift", "primary"]);
  assert.deepEqual(mac.held, []);
  assert.equal(mac.windows[0].sheet.flags, (1 << 17) | (1 << 20));
});

test("moving a file in Finder asks first, and refusing leaves it there", async () => {
  const finder = {
    id: "com.apple.finder",
    name: "Finder",
    file: "Finder.app",
    pid: 4,
  };
  for (const yes of [true, false]) {
    const state = { in: "Desktop" };
    const mac = simulate({
      approve: () => yes,
      windows: () => [
        plainWindow("files", finder, {
          frame: box(50, 50, 800, 800),
          look: () => JSON.stringify(state),
          drop: () => (state.in = "Archive"),
        }),
      ],
    });
    const result = mac.act({ ...widen, y: 300, ty: 500 });
    if (yes) await result;
    else await assert.rejects(result, /cancelled/);
    assert.equal(mac.asked.length, 1);
    assert.equal(mac.asked[0].kind, "move");
    assert.equal(state.in, yes ? "Archive" : "Desktop");
  }
});

test("the question names the file and its new place, and a yes is only for those", async () => {
  const finder = { id: "com.apple.finder", name: "Finder", pid: 4 };
  for (const changes of [false, true]) {
    const state = { in: "Desktop" };
    let onto = "Archive";
    const mac = simulate({
      approve() {
        if (changes) onto = "Trash";
        return true;
      },
      windows: () => [
        plainWindow("files", finder, {
          frame: box(50, 50, 800, 800),
          look: () => JSON.stringify(state),
          drop: () => (state.in = onto),
        }),
      ],
    });
    mac.nameAt = ({ x }) => (x === widen.x ? "apples.txt" : onto);
    const result = mac.act(widen);
    if (changes) await assert.rejects(result, /changed/);
    else await result;
    assert.deepEqual(mac.asked[0].ends, {
      what: "apples.txt",
      onto: "Archive",
    });
    assert.equal(state.in, changes ? "Desktop" : "Archive");
  }
});

test("menus are chosen by name, and only a costly one asks", async () => {
  const mac = withSheet({ approve: () => false });
  const { sheet } = mac.windows[0];
  await mac.act({ action: "menu", text: "Table > Add Column After" });
  assert.equal(sheet.widths.D, 100);
  assert.equal(mac.asked.length, 0);
  await assert.rejects(
    mac.act({ action: "menu", text: "Edit > Delete Column" }),
    /cancelled/,
  );
  assert.equal(mac.asked[0].kind, "delete");
  assert.equal(sheet.widths.C, 100);
  // A typed command gets the same question.
  await assert.rejects(
    mac.act(
      { action: "menu", text: "Edit > Delete Column" },
      { source: "local" },
    ),
    /cancelled/,
  );
  assert.equal(mac.asked.length, 2);
  await assert.rejects(
    mac.act({ action: "menu", text: "Edit > Redo" }),
    /can’t be used/,
  );
  await assert.rejects(
    mac.act({ action: "menu", text: "Edit > Explode" }),
    /no “Explode”/,
  );
});

test("a check mark tells that a menu item worked when the picture can’t", async () => {
  const mac = withSheet();
  await mac.act({ action: "menu", text: "View > Show Ruler" });
  const last = mac.settled.at(-1);
  assert.deepEqual(
    [last.status, last.observation],
    ["verified", "It’s checked now"],
  );
});

test("a window is arranged and its place is read back", async () => {
  const mac = withSheet();
  await mac.act({ action: "window", text: "left" });
  assert.equal(mac.settled.at(-1).status, "verified");
  await mac.act({ action: "window", text: "right" });
  assert.equal(mac.settled.at(-1).status, "uncertain");
});

test("pointing something out changes nothing", async () => {
  const mac = withSheet();
  await mac.act([
    { action: "label", text: "Here", x: 300, y: 70 },
    { action: "box", x: 100, y: 100, w: 50, h: 50 },
  ]);
  assert.deepEqual(
    mac.log.map(([kind]) => kind),
    ["mark", "mark"],
  );
  assert.equal(mac.asked.length, 0);
});

test("a key that couldn’t be let go is tried again and the others aren’t lost", () => {
  const let_go = [];
  let stuck = true;
  const driver = {
    hold: (name) => ({
      flags: 1,
      release() {
        if (name === "shift" && stuck) throw Error("busy");
        let_go.push(name);
      },
    }),
    down() {},
    drag() {},
    up: () => let_go.push("button"),
  };
  const holds = new Holds(driver);
  const pending = holds.with(["shift", "alt"], async () => {
    holds.down({ x: 1, y: 1 });
    await new Promise(() => {});
  });
  pending.catch(() => {});
  assert.throws(() => holds.release(), /busy/);
  assert.deepEqual(let_go, ["button", "alt"]);
  assert.equal(holds.size, 1);
  stuck = false;
  holds.release();
  assert.deepEqual(let_go, ["button", "alt", "shift"]);
  assert.equal(holds.size, 0);
});
