const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const design = require("../scripts/design");

const tokens = JSON.parse(design.read("tokens.json"));
const app = (...parts) =>
  fs.readFileSync(path.join(design.root, ...parts), "utf8");

test("the generated styles match the design tokens", () => {
  assert.equal(
    app("app", "tokens.css"),
    design.css(tokens),
    "Run `npm run design`.",
  );
});

for (const appearance of ["dark", "light"])
  test("text can be read in the " + appearance + " appearance", () => {
    const parse = (name) => {
      const token = tokens.color[name];
      const hex = (
        (appearance === "light" && token.light) ||
        token.$value
      ).slice(1);
      const [r, g, b, a = 255] = hex.match(/../g).map((n) => parseInt(n, 16));
      return { rgb: [r, g, b], alpha: a / 255 };
    };
    const light = ([r, g, b]) =>
      [r, g, b]
        .map((n) => n / 255)
        .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
        .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
    const over = ({ rgb, alpha }, below) =>
      rgb.map((n, i) => n * alpha + below[i] * (1 - alpha));
    for (const [text, background, least] of tokens.contrast.pairs) {
      // Surfaces are nearly solid. Whichever window is behind them, text must pass.
      for (const behind of [
        [255, 255, 255],
        [0, 0, 0],
      ]) {
        const back = over(parse(background), behind);
        const [low, high] = [light(over(parse(text), back)), light(back)].sort(
          (a, b) => a - b,
        );
        const ratio = (high + 0.05) / (low + 0.05);
        assert.ok(
          ratio >= least,
          `${text} on ${background} is ${ratio.toFixed(2)}:1. It needs ${least}:1.`,
        );
      }
    }
    for (const [name, { $value }] of Object.entries(tokens.size))
      if (!name.startsWith("$") && name !== "system")
        assert.ok(parseFloat($value) >= 13, `${name} is smaller than 13px.`);
  });

test("app styles gain no raw colors, text sizes or corners", () => {
  assert.equal(design.raw("a { color: #fff; border-radius: 4px }"), 2);
  assert.equal(design.raw("a { color: var(--color-text) }"), 0);
  for (const [name, count] of Object.entries(design.countRaw()))
    assert.equal(count, 0, `${name} must use the names in app/tokens.css.`);
  const styles = fs
    .readdirSync(path.join(design.root, "app"), { recursive: true })
    .filter((name) => /\.(css|html)$/.test(name))
    .map((name) => `app/${name.replaceAll("\\", "/")}`)
    .filter((name) => name !== "app/tokens.css");
  for (const name of styles)
    assert.equal(
      design.raw(app(name)),
      0,
      `${name} must use the names in app/tokens.css.`,
    );
});
