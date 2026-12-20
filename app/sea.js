// The water behind setup. One number, the depth, decides everything: at 0 it
// is the bright surface, at 1 the calm blue below. The appearance of the
// system picks the light or the dark water, so text keeps its contrast.
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c.map(Math.round)},${a})`;
// Water at the top, middle and floor: first near the surface, then deep down.
const waters = {
  dark: [
    ["#1d7f9f", "#0f4a6b", "#0a2433"],
    ["#0d3c62", "#0a2748", "#061522"],
  ].map((row) => row.map(hex)),
  light: [
    ["#d3f3f8", "#e6f7fa", "#f4fbfd"],
    ["#b5dfee", "#d6edf5", "#eef7fa"],
  ].map((row) => row.map(hex)),
};
class Sea {
  constructor(canvas) {
    this.canvas = canvas;
    this.depth = this.target = 0;
    this.still = matchMedia("(prefers-reduced-motion: reduce)");
    this.light = matchMedia("(prefers-color-scheme: light)");
    this.light.addEventListener("change", () => this.run());
    this.last = 0;
    this.bubbles = Array.from({ length: 34 }, (_, i) => ({
      x: hash(i) * 720,
      y: hash(i + 40) * 640,
      size: 0.8 + hash(i + 80) ** 3 * 4.2,
      pace: 6 + hash(i + 120) * 16,
      sway: hash(i + 160) * 7,
    }));
    document.addEventListener("visibilitychange", () => this.run());
    addEventListener("focus", () => this.run());
  }
  sink(to) {
    this.from = this.depth;
    this.target = to;
    this.began = performance.now();
    this.run();
  }
  run() {
    if (this.frame || document.hidden) return;
    const step = (time) => {
      this.frame = null;
      if (document.hidden) return;
      // 30 frames a second is enough for slow water.
      if (time - this.last > 30) {
        this.last = time;
        const t = this.still.matches
          ? 1
          : Math.min(1, (time - (this.began ?? 0)) / 1400);
        const ease = 1 - (1 - t) ** 3;
        this.depth = (this.from ?? 0) + (this.target - (this.from ?? 0)) * ease;
        this.draw(this.still.matches ? 52000 : time);
        // Behind another window it rests, once it has reached its depth.
        if (this.still.matches || (t === 1 && !document.hasFocus())) return;
      }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  draw(time) {
    const { canvas, depth } = this;
    // Water has no sharp edges, so it doesn't need every pixel.
    const ratio = Math.min(1.25, devicePixelRatio) || 1;
    const width = Math.round(720 * ratio);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(596 * ratio);
    }
    const bright = this.light.matches;
    const [near, far] = bright ? waters.light : waters.dark;
    const [top, middle, floor] = near.map((c, i) => mix(c, far[i], depth));
    const c = canvas.getContext("2d");
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    let g = c.createLinearGradient(0, 0, 0, 596);
    g.addColorStop(0, css(top));
    g.addColorStop(0.5, css(middle));
    g.addColorStop(1, css(floor));
    c.fillStyle = g;
    c.fillRect(0, 0, 720, 596);
    // Sunlight from above. It fades on the way down.
    const sun = (bright ? 0.5 : 0.17) * (1 - depth * 0.7);
    for (let i = 0; i < 5; i++) {
      const x = 90 + i * 150 + Math.sin(time / 5200 + i * 1.7) * 34;
      const spread = 34 + hash(i + 7) * 46;
      g = c.createLinearGradient(0, 0, 0, 470);
      g.addColorStop(0, `rgba(255,255,255,${sun * (0.5 + 0.5 * hash(i))})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(x - spread * 0.35, -10);
      c.lineTo(x + spread * 0.35, -10);
      c.lineTo(x + spread * 1.9 - 120, 480);
      c.lineTo(x - spread * 1.5 - 120, 480);
      c.closePath();
      c.fill();
    }
    // The surface leaves the view as you go down.
    for (const [row, alpha] of [
      [0, 0.5],
      [1, 0.28],
      [2, 0.16],
    ]) {
      const y = 22 + row * 15 - depth * 130;
      if (y < -30) continue;
      c.beginPath();
      for (let x = 0; x <= 720; x += 8)
        c.lineTo(x, y + swell(x / 105 + time / (2400 + row * 900), row) * 7);
      c.strokeStyle = `rgba(255,255,255,${alpha * (bright ? 1 : 0.6)})`;
      c.lineWidth = 1.6;
      c.stroke();
    }
    for (const b of this.bubbles) {
      const y = (((b.y - (time / 1000) * b.pace) % 640) + 640) % 640;
      const x = b.x + Math.sin(time / 1600 + b.y) * b.sway;
      c.beginPath();
      c.arc(x, y, b.size, 0, Math.PI * 2);
      c.fillStyle = bright ? "rgba(255,255,255,.75)" : "rgba(190,236,246,.2)";
      c.fill();
    }
  }
}
