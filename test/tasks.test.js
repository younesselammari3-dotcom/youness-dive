const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { simulate } = require("./helpers/mac");
const { Tasks } = require("../app/dive/tasks");
const { createStore } = require("../app/dive/task/store");
const { createSession } = require("../app/dive/task/session");

const page = {
  title: "Tides",
  url: "https://example.org/tides",
  text: "The moon pulls the sea. There are two tides a day. Storms raise them.",
};
const bullets = (n) =>
  Array.from({ length: n }, (_, i) => `• Fact ${i + 1}`).join("\n");

// A temporary home folder, the real store, controller and session, and an AI
// that writes what it was asked to.
function desktop(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dive-tasks-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const name of ["Documents", "Downloads"])
    fs.mkdirSync(path.join(home, name));
  const mac = simulate(options);
  const asked = [];
  const views = [];
  const env = {
    store: createStore(path.join(home, "tasks")),
    session: createSession(),
    desk: mac.desk,
    look: async () => (asked.push("read"), { ...page, ...options.page }),
    ask: async ({ prompt }) => {
      asked.push(prompt);
      await options.writing?.(mac, prompt);
      const wanted = /exactly (\d+) bullets/.exec(prompt);
      return wanted ? bullets(+wanted[1]) : "The moon makes two tides a day.";
    },
    size: () => 9000,
    folder: (name) => path.join(home, name[0].toUpperCase() + name.slice(1)),
    tell: (view) => views.push(structuredClone(view)),
    version: () => mac.version,
    signal: () => mac.guard.signal,
  };
  const tasks = new Tasks(env);
  const files = (folder = "Documents") =>
    fs.readdirSync(path.join(home, folder)).sort();
  const read = (name, folder = "Documents") =>
    fs.readFileSync(path.join(home, folder, name), "utf8");
  // Typing and speaking both end here, after a Stop of whatever was going on.
  const say = async (text, via = "text") => {
    mac.cancel();
    env.session.add({ role: "user", via, text });
    const found = tasks.match(text);
    assert.ok(found, "recognized: " + text);
    const said = await tasks.run(found);
    if (typeof said === "string")
      env.session.add({ role: "assistant", via: "text", text: said });
    return said;
  };
  return { mac, env, tasks, home, files, read, say, asked, views };
}
const request =
  "Summarize this Safari page in TextEdit and save it in Documents";
const body = (text) => text + "\n\nSource: " + page.url + "\n";

test("a page becomes one saved, opened text with its source", async (t) => {
  const dive = desktop(t);
  const said = await dive.say(request);
  assert.match(said, /^Saved “Tides.txt” in Documents\./);
  assert.deepEqual(dive.files(), ["Tides.txt"]);
  assert.equal(dive.read("Tides.txt"), body("The moon makes two tides a day."));
  assert.deepEqual(dive.mac.log, [
    ["open_file", path.join(dive.home, "Documents/Tides.txt")],
  ]);
  assert.equal(dive.mac.asked.length, 0, "a new file asks nothing");
  const { tasks } = dive.env.store.list();
  assert.equal(tasks[0].state, "succeeded");
  // Neither the page nor the text is in the notes on the disk.
  const saved = fs.readFileSync(
    path.join(dive.home, "tasks", tasks[0].id + ".json"),
    "utf8",
  );
  assert.doesNotMatch(saved, /moon|Storms/);
  assert.deepEqual(
    dive.views.at(-1).steps.map((step) => step.state),
    ["done", "done", "done", "done"],
  );
});

test("a spoken correction while it writes: only the new version is saved", async (t) => {
  let dive;
  let corrected;
  dive = desktop(t, {
    writing: async (mac, prompt) => {
      if (corrected || /bullets/.test(prompt)) return;
      corrected = dive.say("Make it three bullets instead", "voice");
      await null;
    },
  });
  // The first request ends here, the same way as with Stop.
  await assert.rejects(dive.say(request), /Cancelled|aborted/);
  assert.match(await corrected, /^Saved “Tides.txt”/);
  assert.deepEqual(dive.files(), ["Tides.txt"]);
  assert.equal(dive.read("Tides.txt"), body(bullets(3)));
  assert.equal(
    dive.asked.filter((what) => what === "read").length,
    1,
    "the page isn’t read again",
  );
  assert.equal(dive.mac.asked.length, 0);
  const { turns } = dive.env.session.context();
  assert.deepEqual(
    turns.map(({ role, via }) => [role, via]),
    [
      ["user", "text"],
      ["user", "voice"],
      ["assistant", "text"],
    ],
  );
});

test("a correction after it was saved replaces that file, with one question", async (t) => {
  const dive = desktop(t);
  await dive.say(request, "voice");
  await dive.say("Make it three bullets instead");
  assert.deepEqual(dive.files(), ["Tides.txt"]);
  assert.equal(dive.read("Tides.txt"), body(bullets(3)));
  assert.deepEqual(
    dive.mac.asked.map(({ kind }) => kind),
    ["replace"],
  );
  // And once more, which needs its own yes.
  await dive.say("Actually, two bullets instead");
  assert.equal(dive.read("Tides.txt"), body(bullets(2)));
  assert.equal(dive.mac.asked.length, 2);
});

test("saying no to the replacement keeps the first version", async (t) => {
  const dive = desktop(t, { approve: () => false });
  await dive.say(request);
  await assert.rejects(dive.say("Make it three bullets"), /Action cancelled/);
  assert.equal(dive.read("Tides.txt"), body("The moon makes two tides a day."));
  assert.deepEqual(dive.files(), ["Tides.txt"]);
});

test("a name that is taken is a question, and both answers work", async (t) => {
  for (const [answer, expected] of [
    ["Keep both", { "Tides.txt": "theirs", "Tides 2.txt": "new" }],
    ["Replace it", { "Tides.txt": "new" }],
    ["Save it as “Moon”", { "Tides.txt": "theirs", "Moon.txt": "new" }],
  ]) {
    const dive = desktop(t);
    fs.writeFileSync(path.join(dive.home, "Documents/Tides.txt"), "theirs");
    const question = await dive.say(request);
    assert.equal(question.title, "Keep both files?");
    assert.deepEqual(dive.files(), ["Tides.txt"]);
    assert.equal(dive.env.store.list().tasks[0].state, "awaiting_input");
    await dive.say(answer);
    assert.deepEqual(dive.files(), Object.keys(expected).sort());
    for (const [name, what] of Object.entries(expected))
      assert.equal(
        dive.read(name) === "theirs" ? "theirs" : "new",
        what,
        answer + " · " + name,
      );
    assert.equal(
      dive.asked.filter((what) => what !== "read").length,
      1,
      "the text is written once",
    );
    assert.equal(dive.mac.asked.length, answer === "Replace it" ? 1 : 0);
  }
});

test("a window that nobody saw open is said, and the file still counts", async (t) => {
  const dive = desktop(t, {
    openFile: async () => ["uncertain", "TextEdit didn’t come to the front"],
  });
  const said = await dive.say(request);
  assert.match(said, /^Saved “Tides.txt” in Documents\. .*can’t tell whether/);
  assert.deepEqual(
    dive.views.at(-1).steps.map(({ state }) => state),
    ["done", "done", "done", "unsure"],
  );
  // The notes don't claim more than was seen.
  assert.equal(dive.env.store.list().tasks[0].state, "stopped");
  // It isn't opened a second time by itself, and the next change works.
  await dive.say("Make it three bullets");
  assert.equal(dive.read("Tides.txt"), body(bullets(3)));
});

test("moving the result moves the one file", async (t) => {
  const dive = desktop(t);
  await dive.say(request);
  assert.match(
    await dive.say("Put it in my Downloads"),
    /“Tides.txt” is in Downloads now/,
  );
  assert.deepEqual(dive.files(), []);
  assert.deepEqual(dive.files("Downloads"), ["Tides.txt"]);
  assert.equal(dive.mac.asked[0].kind, "move");
});

test("an empty page or an AI that stops leaves no file", async (t) => {
  const empty = desktop(t, { page: { text: "  " } });
  await assert.rejects(empty.say(request), /no text to read/);
  const gone = desktop(t, {
    writing: () => {
      throw Error("The connection was lost.");
    },
  });
  await assert.rejects(gone.say(request), /connection was lost/);
  for (const dive of [empty, gone]) {
    assert.deepEqual(dive.files(), []);
    assert.equal(dive.mac.log.length, 0);
  }
  assert.equal(gone.views.at(-1).steps[1].state, "stopped");
});

// The app dies at one exact moment: the store stops taking notes.
function dieAt(dive, when) {
  const { store } = dive.env;
  const { settle, begin } = store;
  const dead = () => {
    throw Error("dead");
  };
  if (when === "after saving")
    store.settle = (id, rev, step, how) =>
      /^save-/.test(step) ? dead() : settle(id, rev, step, how);
  if (when === "before saving")
    store.begin = (id, rev, step, how) => {
      const task = begin(id, rev, step, how);
      if (/^save-/.test(step)) dead();
      return task;
    };
}
function restart(dive) {
  const store = createStore(path.join(dive.home, "tasks"));
  const tasks = new Tasks({ ...dive.env, store, session: createSession() });
  return { store, tasks };
}

test("a crash right after Save: the file is recognized and never saved twice", async (t) => {
  const dive = desktop(t);
  dieAt(dive, "after saving");
  await assert.rejects(dive.say(request), /dead/);
  assert.deepEqual(dive.files(), ["Tides.txt"]);
  const before = dive.read("Tides.txt");
  const { store, tasks } = restart(dive);
  const notice = await tasks.recover();
  assert.match(notice.text, /“Tides.txt” was saved/);
  const [task] = store.list().tasks;
  const save = store.read(task.id).steps.find(({ id }) => /^save-/.test(id));
  assert.equal(save.state, "verified");
  assert.equal(save.attempts, 1);
  dive.mac.log.length = 0;
  assert.equal(await tasks.resume("show"), null);
  assert.deepEqual(dive.mac.log, [
    ["show_file", path.join(dive.home, "Documents/Tides.txt")],
  ]);
  assert.deepEqual(dive.files(), ["Tides.txt"]);
  assert.equal(dive.read("Tides.txt"), before);
  assert.equal(await tasks.recover(), null, "it’s only said once");
});

test("a crash right before Save: nothing is there, and starting again makes one file", async (t) => {
  const dive = desktop(t);
  dieAt(dive, "before saving");
  // The note is on the disk, and the app is gone before the file is.
  dive.mac.desk.change = async () => assert.fail("not reached");
  await assert.rejects(dive.say(request), /dead/);
  delete dive.mac.desk.change;
  assert.deepEqual(dive.files(), []);
  const { tasks } = restart(dive);
  const notice = await tasks.recover();
  assert.equal(notice.text, "Nothing was saved yet.");
  const again = await tasks.resume("again");
  assert.equal(again, request);
  await tasks.run(tasks.match(again));
  assert.deepEqual(dive.files(), ["Tides.txt"]);
});

test("a file somebody changed after the crash is left alone", async (t) => {
  const dive = desktop(t);
  dieAt(dive, "after saving");
  await assert.rejects(dive.say(request), /dead/);
  fs.writeFileSync(path.join(dive.home, "Documents/Tides.txt"), "edited");
  const { tasks } = restart(dive);
  const notice = await tasks.recover();
  assert.match(notice.text, /can’t tell/);
  assert.equal(dive.read("Tides.txt"), "edited");
});
