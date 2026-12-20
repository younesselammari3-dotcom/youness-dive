// Makes “Youness Dive Dev.app”, a development copy with its own identity.
//   npm run dev:app          build it once
//   npm run dev              build it if needed and start it
// macOS ties Accessibility and Screen Recording to the app's signature. This
// shell stays the same while the source changes, so a permission that was
// granted once keeps working. It loads the code straight from this folder.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { names, ids } = require("../app/identity");

const root = path.join(__dirname, "..");
const target = path.join(root, "build", names.development + ".app");
const plist = path.join(target, "Contents", "Info.plist");
const run = (file, ...args) =>
  execFileSync(file, args, { stdio: ["ignore", "pipe", "pipe"] });

function build() {
  const source = path.join(root, "node_modules/electron/dist/Electron.app");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  // ditto keeps the links inside the frameworks.
  run("/usr/bin/ditto", source, target);
  const resources = path.join(target, "Contents", "Resources");
  fs.rmSync(path.join(resources, "default_app.asar"), { force: true });
  // The shell's own app only hands over to the source folder.
  const shell = path.join(resources, "app");
  fs.mkdirSync(shell);
  fs.writeFileSync(
    path.join(shell, "package.json"),
    JSON.stringify({
      name: "youness-dive-dev",
      productName: names.development,
      version: require("../package.json").version,
      main: "main.js",
    }),
  );
  fs.writeFileSync(
    path.join(shell, "main.js"),
    `require(${JSON.stringify(path.join(root, "scripts/dev-entry.js"))});
`,
  );
  const set = (key, value) =>
    run("/usr/libexec/PlistBuddy", "-c", `Set :${key} ${value}`, plist);
  set("CFBundleIdentifier", ids.development);
  set("CFBundleName", names.development);
  set("CFBundleDisplayName", names.development);
  const add = (key, value) =>
    run("/usr/bin/plutil", "-replace", key, "-string", value, plist);
  add(
    "NSMicrophoneUsageDescription",
    "Dive listens while voice control is active.",
  );
  add(
    "NSSpeechRecognitionUsageDescription",
    "Dive turns your speech into text on this Mac.",
  );
  const parts = icon(resources);
  // iconutil sometimes refuses pictures that were written a moment ago.
  for (let tries = 1; ; tries++)
    try {
      run("/usr/bin/iconutil", ...parts);
      break;
    } catch (error) {
      if (tries === 5) throw error;
    }
  run(
    "/usr/bin/codesign",
    "--force",
    "--deep",
    "--sign",
    "-",
    "--identifier",
    ids.development,
    target,
  );
  return target;
}
// Finder and System Settings show this icon next to the permission.
function icon(resources) {
  const set = path.join(root, "build", "dev.iconset");
  fs.rmSync(set, { recursive: true, force: true });
  fs.mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2])
      run(
        "/usr/bin/sips",
        "-z",
        String(size * scale),
        String(size * scale),
        path.join(root, "assets/icon.png"),
        "--out",
        path.join(set, `icon_${size}x${size}${scale > 1 ? "@2x" : ""}.png`),
      );
  return ["-c", "icns", set, "-o", path.join(resources, "electron.icns")];
}

module.exports = { build, target };
if (require.main === module) {
  if (process.argv.includes("--start")) {
    if (!fs.existsSync(plist)) build();
    // Opening it like any other app makes Dive itself ask for permissions,
    // and not the terminal it was started from.
    const args = process.argv.slice(process.argv.indexOf("--start") + 1);
    run(
      "/usr/bin/open",
      "-n",
      target,
      ...(args.length ? ["--args"] : []),
      ...args,
    );
  } else console.log("Built " + build());
}
