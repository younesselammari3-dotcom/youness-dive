// Draws assets/icon.png and assets/tray.png from assets/icon.svg.
//   node scripts/icons.js
const fs = require("node:fs");
const path = require("node:path");
const { Resvg } = require("@resvg/resvg-js");

const assets = path.join(__dirname, "../assets");
const art = fs.readFileSync(path.join(assets, "icon.svg"), "utf8");
const inner = art.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, "");
const strokes = /<path d="([^"]+)"/.exec(inner)[1];
const save = (name, svg, size) =>
  fs.writeFileSync(
    path.join(assets, name),
    new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng(),
  );

// macOS expects the tile to fill 824 of 1024 points, with room around it.
save(
  "icon.png",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(25.75)">${inner}</g></svg>`,
  1024,
);
// The menu bar takes one color and tints it for light and dark.
save(
  "tray.png",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="3.500 5.500 25 23"><path d="${strokes}" stroke="#000" fill="none" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  36,
);
console.log("Updated assets/icon.png and assets/tray.png");
