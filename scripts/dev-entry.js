// What “Youness Dive Dev.app” runs. Without arguments it is the normal app.
//   --check=name   run scripts/live/name.js against the real app and desktop,
//                  with a throwaway profile
const { app, systemPreferences } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
require("../app/identity").startsAtOnce(systemPreferences);
// Code outside the bundle counts as a development copy.
Object.defineProperty(app, "isPackaged", { get: () => false });
app.setAppPath(root);
app.setVersion(require("../package.json").version);

const value = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const check = value("check");
if (!check) require("../app/main");
else {
  if (!/^[a-z-]+$/.test(check)) throw Error("Unknown check.");
  const folder =
    value("profile") || fs.mkdtempSync(path.join(os.tmpdir(), "dive-live-"));
  app.setPath("userData", folder);
  require("./live/harness").start(check, {
    folder,
    report: value("report"),
    keep: !!value("profile"),
  });
}
