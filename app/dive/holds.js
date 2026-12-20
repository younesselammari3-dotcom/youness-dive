// The order of letting go, and that a failed release stays held, follow the rules
// in controllers/computer_controller/docs/input-controller.md of NVIDIA Open
// Computer Agent (NOCA), revision
// c0b61d3ed4c209803c2dbb524343b788b86af27a (Apache-2.0). The code is new.
//
// The keys and the mouse button Dive is holding down right now. Whatever ends a
// step, only these are let go. A key the person holds is theirs.
class Holds {
  constructor(driver) {
    this.driver = driver;
    this.held = [];
  }
  get size() {
    return this.held.length;
  }
  // Keep these keys down while `act` runs. It gets the flags that a click
  // needs, so an app sees the same as from a real keyboard.
  async with(names = [], act) {
    if (!names?.length) return act(0);
    if (!this.driver.hold)
      throw Error("Holding a key isn’t supported here yet.");
    const mine = [];
    let flags = 0;
    try {
      for (const name of names) {
        const key = this.driver.hold(name, flags);
        flags = key.flags;
        const entry = { undo: () => key.release() };
        mine.unshift(entry);
        this.held.unshift(entry);
      }
      return await act(flags);
    } finally {
      this.release(mine);
    }
  }
  down(place, flags = 0) {
    const { driver } = this;
    const button = {
      // Only `up` says where to drop. Anything else that ends a drag goes back
      // to where it started, so nothing lands in a new place.
      to: null,
      undo() {
        if (!this.to) driver.drag(place, flags);
        driver.up(this.to ?? place, flags);
      },
    };
    driver.down(place, flags);
    this.button = button;
    this.held.unshift(button);
  }
  drag(place, flags = 0) {
    if (this.button) this.driver.drag(place, flags);
  }
  up(place) {
    if (!this.button) return;
    this.button.to = place;
    this.release([this.button]);
  }
  // Last held, first let go. One that fails doesn't keep the others down.
  release(some = this.held) {
    let failed;
    for (const entry of [...some]) {
      if (!this.held.includes(entry)) continue;
      try {
        entry.undo();
      } catch (error) {
        // Still down, as far as anybody knows. The next release tries again.
        failed ??= error;
        continue;
      }
      this.held = this.held.filter((other) => other !== entry);
      if (entry === this.button) this.button = null;
    }
    if (failed) throw failed;
  }
}
module.exports = { Holds };
