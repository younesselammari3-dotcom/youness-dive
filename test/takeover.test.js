const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Takeover } = require("../app/dive/takeover");

// A pointer that tells where it is only some time after it was moved, as macOS
// does now and then.
function mac({ lag = 0 } = {}) {
  let time = 1000;
  let away = false;
  const places = [{ x: 100, y: 100, time: 0 }];
  const driver = {
    move: (p) => void places.push({ ...p, time }),
    drag: (p) => void places.push({ ...p, time }),
  };
  const takeover = new Takeover({
    count: () => null,
    position: () => {
      const { x, y } = places.findLast((p) => p.time <= time - lag);
      return { x, y };
    },
    borrowed: () => away,
    now: () => time,
  });
  takeover.watch(driver);
  return {
    driver,
    takeover,
    wait: (ms) => (time += ms),
    borrow: (now) => (away = now),
    hand: (x, y) => {
      const now = places.at(-1);
      places.push({ x: now.x + x, y: now.y + y, time });
    },
  };
}

test("a drag isn’t a hand, however late the Mac tells the pointer’s place", () => {
  for (const lag of [0, 15, 27, 40]) {
    const { driver, takeover, wait } = mac({ lag });
    takeover.start();
    driver.move({ x: 400, y: 300 });
    wait(45);
    assert.equal(takeover.took(), false, `after the first move, ${lag} ms`);
    for (let i = 1; i <= 30; i++) {
      driver.drag({ x: 400 + i * 20, y: 300 + i * 3 });
      wait(13);
      assert.equal(takeover.took(true), false, `step ${i}, ${lag} ms`);
    }
  }
});

test("a hand that pulls during a drag is noticed within a few steps", () => {
  for (const [x, y] of [
    [0, 9],
    [-9, 0],
    [7, -7],
  ]) {
    const { driver, takeover, wait, hand } = mac({ lag: 4 });
    takeover.start();
    driver.move({ x: 400, y: 300 });
    wait(45);
    let steps = 0;
    while (steps < 30) {
      steps++;
      driver.drag({ x: 400 + steps * 20, y: 300 });
      wait(5);
      hand(x, y);
      wait(8);
      if (takeover.took(true)) break;
    }
    assert(steps <= 6, `${x}, ${y}: ${steps} steps`);
  }
});

test("a request right after another one doesn’t begin with a stale place", () => {
  const { driver, takeover, wait, hand } = mac({ lag: 27 });
  takeover.start();
  driver.move({ x: 900, y: 500 });
  takeover.start();
  wait(70);
  assert.equal(takeover.took(), false);
  hand(30, 0);
  wait(30);
  assert.equal(takeover.took(), true);
});

test("a borrowed pointer comes back without counting as a hand", () => {
  const { driver, takeover, wait, hand, borrow } = mac({ lag: 27 });
  takeover.start();
  wait(100);
  borrow(true);
  driver.move({ x: 700, y: 100 });
  wait(45);
  assert.equal(takeover.took(), false);
  driver.move({ x: 100, y: 100 });
  borrow(false);
  for (let i = 0; i < 10; i++) {
    wait(10);
    assert.equal(takeover.took(), false);
  }
  hand(0, 25);
  wait(30);
  assert.equal(takeover.took(), true);
});
