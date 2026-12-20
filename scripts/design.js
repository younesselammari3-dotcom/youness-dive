// Builds app/tokens.css from design/tokens.json. Run `npm run design` after
// changing a color, size or duration.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const file = (...parts) => path.join(root, "design", ...parts);
const read = (...parts) => fs.readFileSync(file(...parts), "utf8");
const groups = ["color", "size", "space", "radius", "motion", "ease"];

function css(tokens) {
  const base = [];
  const light = [];
  const windows = [];
  for (const group of groups) {
    for (const [name, token] of Object.entries(tokens[group])) {
      if (name.startsWith("$")) continue;
      const value = Array.isArray(token.$value)
        ? `cubic-bezier(${token.$value.join(", ")})`
        : token.$value;
      base.push(`  --${group}-${name}: ${value};`);
      if (token.light && token.light !== token.$value)
        light.push(`    --${group}-${name}: ${token.light};`);
      if (token.windows)
        windows.push(`  --${group}-${name}: ${token.windows};`);
    }
  }
  return `/* Generated from design/tokens.json by \`npm run design\`. Do not edit. */
:root {
  color-scheme: light dark;
${base.join("\n")}
}
@media (prefers-color-scheme: light) {
  :root {
${light.join("\n")}
  }
}
.win {
${windows.join("\n")}
}
`;
}

// These files use the names in tokens.css only, never raw values.
const styled = [
  "app/label.css",
  "app/controls/review.css",
  "app/bar.html",
  "app/overlay.html",
  "app/controls/review.html",
];
const raw = (text) =>
  (
    text.match(
      /#[\da-f]{3,8}\b(?=[^{}]*[;}])|\b(?:rgba?|hsla?|oklch)\(|(?:font-size|border-radius|border(?:-\w+){2}-radius):[^;]*\d(?:px|rem|em)/gi,
    ) || []
  ).length;
const countRaw = () =>
  Object.fromEntries(
    styled.map((name) => [
      name,
      raw(fs.readFileSync(path.join(root, name), "utf8")),
    ]),
  );

module.exports = { countRaw, css, file, raw, read, root };

if (require.main === module) {
  fs.writeFileSync(
    path.join(root, "app", "tokens.css"),
    css(JSON.parse(read("tokens.json"))),
  );
  console.log("Updated app/tokens.css");
}
