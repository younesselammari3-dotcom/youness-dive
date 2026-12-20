// The apps on this Mac, by their own names. Two that answer to the same name
// are a question for the person, never a guess.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const places = [
  "/Applications",
  "/System/Applications",
  "/System/Library/CoreServices/Applications",
  path.join(os.homedir(), "Applications"),
];
const plain = (name) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\.app$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// `describe` gives the bundle ID and the name Finder shows.
function scan(describe = () => null, folders = places, read = fs.readdirSync) {
  const found = [];
  const look = (folder, depth) => {
    let entries;
    try {
      entries = read(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.name.endsWith(".app")) {
        const about = describe(file) ?? {};
        const name = entry.name.slice(0, -4);
        found.push({
          file,
          name: about.name?.replace(/\.app$/, "") || name,
          id: about.id || file,
          names: [...new Set([plain(name), plain(about.name || name)])],
        });
      } else if (depth && entry.isDirectory() && !entry.name.startsWith("."))
        look(file, depth - 1);
    }
  };
  for (const folder of folders) look(folder, 1);
  return found;
}

class Apps {
  constructor(options = {}) {
    this.options = options;
    this.at = -Infinity;
  }
  // Apps come and go, so look again when the last list is a minute old.
  list() {
    const now = performance.now();
    if (now - this.at > 60000) {
      this.apps = (this.options.scan ?? scan)(this.options.describe);
      this.at = now;
    }
    return this.apps;
  }
  // {name, file, id}, {options: [...]} when several fit, or null.
  find(text) {
    const wanted = plain(text).replace(/^(?:the|my) | app$/g, "");
    if (!wanted) return null;
    const apps = this.list();
    const pick = (matches) => {
      const ids = new Map();
      for (const app of matches) if (!ids.has(app.id)) ids.set(app.id, app);
      const list = [...ids.values()];
      if (list.length === 1) return list[0];
      if (!list.length) return null;
      const names = list.map((app) => app.name);
      // Two with one name differ only in where they are.
      const same = new Set(names).size < names.length;
      return {
        options: list
          .slice(0, 6)
          .map((app) =>
            same ? `${app.name} (${path.dirname(app.file)})` : app.name,
          ),
      };
    };
    const words = (name) => " " + name + " ";
    return (
      pick(apps.filter((app) => app.names.includes(wanted))) ??
      pick(
        apps.filter((app) =>
          app.names.some((name) => words(name).includes(words(wanted))),
        ),
      )
    );
  }
}

// Asks macOS itself, in this process.
function describer() {
  const ffi = require("koffi");
  ffi.load("/System/Library/Frameworks/Foundation.framework/Foundation");
  const lib = ffi.load("/usr/lib/libobjc.A.dylib");
  const find = lib.func("void *objc_getClass(const char *)");
  const name = lib.func("void *sel_registerName(const char *)");
  const send = lib.func("objc_msgSend", "void *", ["void *", "void *"]);
  const with1 = lib.func("objc_msgSend", "void *", [
    "void *",
    "void *",
    "void *",
  ]);
  const make = lib.func("objc_msgSend", "void *", [
    "void *",
    "void *",
    "const char *",
  ]);
  const text = lib.func("objc_msgSend", "const char *", ["void *", "void *"]);
  const push = lib.func("void *objc_autoreleasePoolPush(void)");
  const pop = lib.func("void objc_autoreleasePoolPop(void *)");
  const string = (value) => (value && text(value, name("UTF8String"))) || "";
  const files = send(find("NSFileManager"), name("defaultManager"));
  return (file) => {
    const pool = push();
    try {
      const at = make(find("NSString"), name("stringWithUTF8String:"), file);
      const bundle = with1(find("NSBundle"), name("bundleWithPath:"), at);
      return {
        id: bundle && string(send(bundle, name("bundleIdentifier"))),
        name: string(with1(files, name("displayNameAtPath:"), at)),
      };
    } finally {
      pop(pool);
    }
  };
}
module.exports = { Apps, scan, plain, describer };
