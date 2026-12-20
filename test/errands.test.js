const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Errands } = require("../app/dive/errands");
const { filesRequest, folderIn } = require("../app/dive/wording");
const { simulate } = require("./helpers/mac");

test("what counts as moving the selected files", () => {
  const downloads = { known: "downloads" };
  for (const [text, expected] of [
    ["Move these files to Downloads", { folder: downloads, mail: false }],
    [
      "Move these files to my Downloads folder, then draft an email with the list.",
      { folder: downloads, mail: true },
    ],
    [
      "Move these files, then draft an email with the list",
      { folder: null, mail: true },
    ],
    [
      "Put the selected files in a new folder called Trip 2026",
      { folder: { name: "Trip 2026", make: true }, mail: false },
    ],
    [
      "move this file into the Invoices folder",
      { folder: { name: "Invoices" }, mail: false },
    ],
  ])
    assert.deepEqual(filesRequest(text), expected, text);
  for (const text of [
    "Move the window left",
    "Move this",
    "Move the mouse to the corner",
    "Move these files to Downloads and then delete the old ones",
    "Delete these files",
    "Draft an email",
  ])
    assert.equal(filesRequest(text), null, text);
  assert.deepEqual(folderIn("the desktop"), { known: "desktop" });
});

function finder(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dive-errands-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const name of ["Documents", "Downloads", "Desktop", "Desktop/Work"])
    fs.mkdirSync(path.join(home, name));
  const files = ["one.txt", "two.txt"].map((name) =>
    path.join(home, "Desktop/Work", name),
  );
  for (const file of files) fs.writeFileSync(file, path.basename(file));
  const mac = simulate(options);
  const views = [];
  const env = {
    desk: mac.desk,
    selected: async () => ({
      files: (options.selected ?? files).map(
        (file) => pathToFileURL(file).href,
      ),
    }),
    folder: (name) => path.join(home, name[0].toUpperCase() + name.slice(1)),
    tell: (view) => views.push(structuredClone(view.steps)),
    version: () => mac.version,
  };
  const errands = new Errands(env);
  const say = async (text) => {
    mac.cancel();
    const found = errands.match(text);
    assert.ok(found, "recognized: " + text);
    return errands.run(found);
  };
  const list = (name) => fs.readdirSync(path.join(home, name)).sort();
  return { home, mac, errands, say, list, views, env };
}

test("it moves the files after one question and leaves a draft", async (t) => {
  const desk = finder(t);
  const said = await desk.say(
    "Move these files to Downloads, then draft an email with the list",
  );
  assert.deepEqual(desk.list("Downloads"), ["one.txt", "two.txt"]);
  assert.deepEqual(desk.list("Desktop/Work"), []);
  assert.deepEqual(
    desk.mac.asked.map(({ kind }) => kind),
    ["move"],
  );
  assert.match(said, /Nothing was sent/);
  assert.deepEqual(desk.mac.log, [["draft_mail", undefined]]);
  assert.deepEqual(desk.mac.outbox ?? [], []);
  assert.deepEqual(
    desk.views.at(-1).map(({ state }) => state),
    ["done", "done"],
  );
});

test("without a folder it asks for one, and an answer carries on", async (t) => {
  const desk = finder(t);
  const question = await desk.say(
    "Move these files, then draft an email with the list",
  );
  assert.match(question, /Where should these 2 go/);
  assert.equal(desk.mac.asked.length, 0);
  assert.equal(desk.errands.match("What’s on my screen?"), null);
  assert.match(await desk.say("to my Downloads"), /^Moved to Downloads\./);
  assert.deepEqual(desk.list("Downloads"), ["one.txt", "two.txt"]);
  assert.equal(desk.errands.match("to my Downloads"), null, "only once");
});

test("a no, a taken name or nothing selected moves nothing", async (t) => {
  const no = finder(t, { approve: () => false });
  await assert.rejects(no.say("Move these files to Downloads"), /cancelled/);
  const taken = finder(t);
  fs.writeFileSync(path.join(taken.home, "Downloads/two.txt"), "theirs");
  await assert.rejects(
    taken.say("Move these files to Downloads, then draft an email"),
    /already in that folder/,
  );
  assert.equal(
    fs.readFileSync(path.join(taken.home, "Downloads/two.txt"), "utf8"),
    "theirs",
  );
  for (const desk of [no, taken]) {
    assert.deepEqual(desk.list("Desktop/Work"), ["one.txt", "two.txt"]);
    assert.deepEqual(desk.mac.log, [], "no draft either");
  }
  const none = finder(t, { selected: [] });
  await assert.rejects(
    none.say("Move these files to Downloads"),
    /Select the files in Finder first/,
  );
});

test("a named folder has to be clear", async (t) => {
  const desk = finder(t);
  await assert.rejects(
    desk.say("Move these files to the Trips folder"),
    /no folder with this name/,
  );
  await desk.say("Move these files to a new folder called Trips");
  assert.deepEqual(desk.list("Desktop/Work"), ["Trips"]);
  assert.deepEqual(desk.list("Desktop/Work/Trips"), ["one.txt", "two.txt"]);
  const two = finder(t);
  for (const at of ["Documents/Trips", "Downloads/Trips"])
    fs.mkdirSync(path.join(two.home, at));
  await assert.rejects(
    two.say("Move these files to the Trips folder"),
    /several folders/,
  );
  await assert.rejects(
    two.say("Move these files to a new folder called .hidden"),
    /can’t use this name/,
  );
});
