const test = require("node:test");
const assert = require("node:assert/strict");
const { Apps } = require("../app/dive/apps");
const { local, useInstalled, validate } = require("../app/commands");

const app = (name, id, file = "/Applications/" + name + ".app") => ({
  name,
  id,
  file,
  names: [name.toLowerCase()],
});
const apps = new Apps({
  scan: () => [
    app("Calculator", "com.apple.calculator"),
    app("Microsoft Word", "com.microsoft.Word"),
    app("QuickTime Player", "com.apple.QuickTimePlayerX"),
    app("IINA Player", "com.colliderli.iina"),
    app("Notes", "com.apple.Notes"),
    app("Notes", "com.example.notes", "/Users/me/Applications/Notes.app"),
    app("Sketch", "com.sketch", "/Applications/Sketch.app"),
    app("Sketch", "com.sketch", "/Users/me/Applications/Sketch.app"),
  ],
});

test("installed apps are found by the names people use", () => {
  assert.equal(apps.find("the Calculator app").id, "com.apple.calculator");
  assert.equal(apps.find("word").name, "Microsoft Word");
  // Two copies of one app are one app.
  assert.equal(apps.find("sketch").id, "com.sketch");
  assert.equal(apps.find("second link"), null);
  assert.equal(apps.find(""), null);
});

test("names that several apps share are a question", () => {
  assert.deepEqual(apps.find("player").options, [
    "QuickTime Player",
    "IINA Player",
  ]);
  const { options } = apps.find("notes");
  assert.equal(options.length, 2);
  assert.match(options[1], /Users\/me\/Applications/);
});

test("“open” takes any installed app on a Mac and never guesses", (t) => {
  useInstalled((name) => apps.find(name));
  t.after(() => useInstalled(null));
  assert.deepEqual(local("Open Microsoft Word", "en", "darwin"), {
    action: "open",
    text: "microsoft word",
  });
  assert.equal(local("open the second link", "en", "darwin"), undefined);
  const [step] = validate([{ action: "open", text: "word" }]);
  assert.equal(step.path, "/Applications/Microsoft Word.app");
  assert.throws(
    () => validate([{ action: "open", text: "player" }]),
    /Which app do you mean\? QuickTime Player · IINA Player/,
  );
  assert.throws(
    () => validate([{ action: "open", text: "/bin/sh" }]),
    /Unsupported app/,
  );
});

test("menus and windows can be asked for word for word", () => {
  const on = (text) => local(text, "en", "darwin");
  assert.deepEqual(on("Choose File > Export as PDF…"), {
    action: "menu",
    text: "File > Export as PDF…",
  });
  assert.deepEqual(on("move the window left"), {
    action: "window",
    text: "left",
  });
  assert.deepEqual(on("maximize this window"), {
    action: "window",
    text: "fill",
  });
  assert.deepEqual(on("put the window in the middle"), {
    action: "window",
    text: "center",
  });
  assert.throws(
    () => validate([{ action: "window", text: "upside down" }]),
    /arrangement/,
  );
  assert.throws(
    () => validate([{ action: "drag", x: 1, y: 1 }]),
    /Invalid position/,
  );
  assert.throws(
    () => validate([{ action: "click", x: 1, y: 1, hold: ["shift", "shift"] }]),
    /held keys/,
  );
});
