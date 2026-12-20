// Builds native/helper.swift with the Swift compiler in Apple's command line
// tools. Other systems have nothing to build.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { join } = require("node:path");
const { folder, digest, platform } = require("./native-build");

function build() {
  if (platform !== "darwin") return null;
  const source = join(__dirname, "../native/helper.swift");
  const output = folder("helper");
  const file = join(output, "dive-helper");
  const stamp = join(output, ".build");
  const id = digest(fs.readFileSync(source));
  if (
    fs.existsSync(file) &&
    fs.existsSync(stamp) &&
    fs.readFileSync(stamp, "utf8") === id
  )
    return file;
  const arch = process.arch === "x64" ? "x86_64" : "arm64";
  execFileSync(
    "xcrun",
    [
      "swiftc",
      "-O",
      "-parse-as-library",
      "-swift-version",
      "5",
      "-target",
      arch + "-apple-macosx14.0",
      "-o",
      file,
      source,
    ],
    { stdio: "inherit" },
  );
  fs.writeFileSync(stamp, id);
  return file;
}
module.exports = { build };
if (require.main === module) {
  try {
    const file = build();
    console.log(file ? "The Mac helper is in " + file : "Nothing to build.");
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
