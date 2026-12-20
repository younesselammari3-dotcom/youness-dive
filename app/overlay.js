// Corner shapes follow the system, as in Dive's other windows.
if (!/Mac/.test(navigator.platform))
  document.documentElement.classList.add("win");
const place = (el, left, top, width, height) =>
  Object.assign(el.style, {
    left: left + "px",
    top: top + "px",
    width: width + "px",
    height: height + "px",
  });
function add(action) {
  const el = document.createElement("div");
  el.className = "mark " + action;
  document.body.append(el);
  return el;
}
// A box stands a little outside its target, but never off the screen.
function drawBox(el, x, y, w, h) {
  const edge = 4;
  const left = Math.max(edge, x - 10);
  const top = Math.max(edge, y - 10);
  const right = Math.min(innerWidth - edge, x + w + 10);
  const bottom = Math.min(innerHeight - edge, y + h + 10);
  place(el, left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}
function drawLine(el, x, y, w, h) {
  place(el, x, y, w, h);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.innerHTML = '<line x2="100%" y2="100%"/>';
  el.append(svg);
}
// Dive's own pointer. The tip of the arrow is the exact place. It
// glides there from where it last was, and dips as it presses.
let arrow;
function movePointer({ x, y, slow }) {
  const at = `translate(${(x * innerWidth) / 1000}px, ${(y * innerHeight) / 1000}px)`;
  if (!arrow?.isConnected) {
    arrow = document.createElement("div");
    arrow.innerHTML =
      '<svg viewBox="0 0 34 34"><path d="M2 2 30 13.500q-10 3-13.500 16.500z"/></svg>';
    arrow.className = "pointer";
    document.body.append(arrow);
    // The first time, it comes up from a little below.
    arrow.style.transform = at + " translate(40px, 60px)";
    void arrow.offsetWidth;
  }
  arrow.className = slow ? "pointer slow" : "pointer";
  arrow.style.transform = at;
}
function tapPointer() {
  if (!arrow) return;
  arrow.classList.remove("tap");
  void arrow.offsetWidth;
  arrow.classList.add("tap");
}
sky.on("clear", () => document.body.replaceChildren());
sky.on("mark", (s) => {
  if (s.action === "pointer") return movePointer(s);
  if (s.action === "tap") return tapPointer();
  if (s.action === "numbers") {
    document.body.replaceChildren();
    for (const [i, { x, y }] of s.points.entries()) {
      const badge = add("number");
      badge.style.left = x + "px";
      badge.style.top = y + "px";
      badge.textContent = String(i + 1);
    }
    return;
  }
  const el = add(s.action);
  const x = (s.x * innerWidth) / 1000;
  const y = (s.y * innerHeight) / 1000;
  if (s.action === "label") {
    place(el, x, y, 0, 0);
    return placeLabel(el, s);
  }
  const w = ((s.w || 0) * innerWidth) / 1000;
  const h = ((s.h || 0) * innerHeight) / 1000;
  if (s.action === "line") drawLine(el, x, y, w, h);
  else drawBox(el, x, y, w, h);
  if (s.text) placeCaption(el, s.text);
});
