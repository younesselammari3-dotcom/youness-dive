// Dive has its own pointer, so a hand resting on the trackpad is fine. Moving
// the mouse on purpose while Dive is at work means “let me”.
//
// Dive knows where it put the real pointer. Anywhere else means a hand, and the
// Mac says so within a few milliseconds. The Mac also counts what its hardware
// sends, but tells that up to 0.4 seconds later (scripts/live/delay.js), so the
// count only adds to it.
const events = 8;
const distance = 24;
// The Mac can still tell a place where the pointer was this many milliseconds
// ago. The oldest one in 420 looks was 27 (scripts/live/trail.js).
const late = 60;
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

class Takeover {
  constructor({
    count,
    position,
    enabled = () => true,
    borrowed = () => false,
    now = () => performance.now(),
  }) {
    Object.assign(this, { count, position, enabled, borrowed, now });
    this.trail = [];
  }
  // After a question the hand may be anywhere, also within that moment.
  start({ asked = false } = {}) {
    const time = this.now();
    const last = this.trail.at(-1);
    // Dive has just moved it. The Mac may still tell the place before.
    if (!asked && last && time - last.time < late)
      this.own = { x: last.x, y: last.y };
    else {
      this.own = this.position();
      this.trail = [{ ...this.own, time }];
    }
    this.from = this.count();
    this.started = true;
    this.pulled = 0;
  }
  // Everything that moves the real pointer for Dive says so here first.
  watch(driver) {
    for (const name of ["move", "drag"]) {
      const act = driver[name];
      driver[name] = (place, ...rest) => {
        this.moved(place);
        return act(place, ...rest);
      };
    }
  }
  // Dive puts the real pointer there. A click borrows it and brings it back to
  // the hand, so that changes nothing about where the hand is.
  moved(place) {
    this.trail.push({ ...place, time: this.now() });
    if (this.trail.length > 40) this.trail.shift();
    if (!this.borrowed()) this.own = place;
  }
  // How far the pointer is from where Dive has it. A late answer names one of
  // Dive's last places exactly. A hand that pulls back along the same way is
  // only near one.
  strayed() {
    const { trail } = this;
    const since = this.now() - late;
    const at = this.position();
    // Each place counts until the next one, and a moment longer. Dive rounds
    // to whole points.
    const stale = trail.some(
      (p, i) => (trail[i + 1] ?? p).time > since && apart(at, p) < 1.5,
    );
    return stale ? 0 : apart(at, this.own);
  }
  // `dragging` is Dive's own drag. The hand moves the same pointer then and
  // pulls the thing along, and Dive keeps putting it back. So its way adds up.
  took(dragging = false) {
    if (!this.started || !this.enabled()) return false;
    const now = this.count();
    const counted =
      now != null && this.from != null && now - this.from >= events;
    if (dragging) {
      this.pulled += this.strayed();
      return counted || this.pulled >= distance;
    }
    this.pulled = 0;
    // While Dive has the real pointer, its place says nothing about the hand.
    return !this.borrowed() && this.strayed() >= distance;
  }
}
module.exports = { Takeover };
