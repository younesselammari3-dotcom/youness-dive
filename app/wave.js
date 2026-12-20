// The voice shape: waves that rise with the real microphone level.
const hash = (n) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
// Two sines that never line up look like water instead of a machine.
const swell = (x, seed) =>
  0.62 * Math.sin(x * 2.1 + seed * 2.4) + 0.38 * Math.sin(x * 3.7 + seed * 5.1);
function drawWave(canvas, level, time) {
  const ratio = Math.min(2, devicePixelRatio) || 1;
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  const style = getComputedStyle(canvas);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.lineCap = "round";
  context.lineJoin = "round";
  const middle = height / 2;
  for (const [name, alpha, pace, thick] of [
    ["--color-sky", 0.5, 1.7, 1.6],
    ["--color-ice", 0.75, 1.25, 1.8],
    ["--color-text", 0.95, 1, 2],
  ]) {
    context.beginPath();
    for (let x = 2; x <= width - 2; x += 2) {
      const edge = Math.sin((Math.PI * x) / width);
      const reach = (middle - 2) * (0.14 + 0.86 * level) * edge;
      context.lineTo(
        x,
        middle - swell(x / 17 + time / (240 * pace), pace * 3) * reach,
      );
    }
    context.globalAlpha = alpha;
    context.strokeStyle = style.getPropertyValue(name);
    context.lineWidth = thick;
    context.stroke();
  }
  context.globalAlpha = 1;
}
// Draws only while the canvas is on screen. Levels arrive with the audio.
class Wave {
  constructor(canvas) {
    this.canvas = canvas;
    this.level = this.target = 0;
    this.still = matchMedia("(prefers-reduced-motion: reduce)");
  }
  set(level) {
    this.target = Math.max(0, Math.min(1, level));
  }
  start() {
    if (this.frame) return;
    const step = (time) => {
      this.level += (this.target - this.level) * 0.22;
      drawWave(this.canvas, this.level, this.still.matches ? 0 : time);
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = null;
    this.level = this.target = 0;
  }
}
// Speech sits between about -50 and -15 dB. Map that range to the waves.
function loudness(bytes) {
  const samples = new Int16Array(bytes.buffer ?? bytes);
  let power = 0;
  for (const sample of samples) power += sample * sample;
  const db = 10 * Math.log10(power / samples.length / 2 ** 30 + 1e-9);
  return Math.max(0, Math.min(1, (db + 52) / 36));
}
if (typeof module !== "undefined") module.exports = { loudness, swell };
