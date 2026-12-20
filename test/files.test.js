const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const files = require("../app/dive/files");
const { simulate } = require("./helpers/mac");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dive-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("names are safe and readable, and the next free one is found", (t) => {
  const dir = folder(t);
  assert.equal(files.fileName("Tides: a/b guide"), "Tides- a-b guide.txt");
  assert.equal(files.fileName("../../etc/passwd"), "-..-etc-passwd.txt");
  assert.equal(files.fileName(" ...  "), "Untitled.txt");
  assert.equal(files.fileName("Notes.TXT"), "Notes.TXT");
  assert.equal(files.freeName(dir, "Tides.txt"), "Tides.txt");
  fs.writeFileSync(path.join(dir, "Tides.txt"), "mine");
  fs.writeFileSync(path.join(dir, "Tides 2.txt"), "mine");
  assert.equal(files.freeName(dir, "Tides.txt"), "Tides 3.txt");
});

test("a new file is whole, read back, and never replaces another", async (t) => {
  const dir = folder(t);
  const file = path.join(dir, "Tides.txt");
  const mac = simulate();
  const done = await mac.change({ action: "save_file", file, text: "Twice." });
  assert.equal(done.status, "verified");
  assert.equal(done.digest, files.digestOf("Twice."));
  assert.equal(mac.asked.length, 0);
  await assert.rejects(
    mac.change({ action: "save_file", file, text: "Other" }),
    /already a file called “Tides.txt”/,
  );
  assert.equal(mac.settled.at(-1).status, "blocked");
  assert.equal(fs.readFileSync(file, "utf8"), "Twice.");
  assert.deepEqual(fs.readdirSync(dir), ["Tides.txt"], "nothing is left over");
  // What it says about a file holds neither its words nor its name.
  assert.doesNotMatch(JSON.stringify(mac.settled), /Twice\./);
});

test("replacing a file asks once, for the version that is there", async (t) => {
  const dir = folder(t);
  const file = path.join(dir, "Tides.txt");
  fs.writeFileSync(file, "old");
  const step = {
    action: "replace_file",
    file,
    name: "Tides.txt",
    place: "Documents",
    text: "new",
    expected: files.digest(file),
  };
  const no = simulate({ approve: () => false });
  await assert.rejects(no.change(step), /Action cancelled/);
  assert.equal(no.asked.length, 1);
  assert.equal(fs.readFileSync(file, "utf8"), "old");
  // Somebody saves it while the question is open.
  const late = simulate({
    approve: () => {
      fs.writeFileSync(file, "theirs");
      return true;
    },
  });
  await assert.rejects(late.change(step), /changed in the meantime/);
  assert.equal(fs.readFileSync(file, "utf8"), "theirs");
  const yes = simulate();
  await yes.change({ ...step, expected: files.digest(file) });
  assert.equal(yes.asked.length, 1);
  assert.equal(yes.asked[0].kind, "replace");
  assert.equal(yes.asked[0].hand, true, "a spoken yes isn’t enough");
  assert.equal(fs.readFileSync(file, "utf8"), "new");
});

test("moving files asks with their names, and a conflict moves none", async (t) => {
  const dir = folder(t);
  const to = path.join(dir, "Archive");
  fs.mkdirSync(to);
  const list = ["a.txt", "b.txt"].map((name) => path.join(dir, name));
  for (const file of list) fs.writeFileSync(file, path.basename(file));
  const step = {
    action: "move_files",
    files: list,
    folder: to,
    name: "Archive",
  };
  fs.writeFileSync(path.join(to, "b.txt"), "theirs");
  const mac = simulate();
  await assert.rejects(mac.change(step), /“b.txt” is already/);
  assert.deepEqual(fs.readdirSync(to), ["b.txt"]);
  assert.ok(list.every((file) => fs.existsSync(file)));
  fs.rmSync(path.join(to, "b.txt"));
  const done = await mac.change(step);
  assert.equal(done.status, "verified");
  assert.deepEqual(fs.readdirSync(to).sort(), ["a.txt", "b.txt"]);
  assert.equal(mac.asked.at(-1).kind, "move");
});

test("Stop before a file change leaves the disk alone", async (t) => {
  const dir = folder(t);
  const file = path.join(dir, "Tides.txt");
  fs.writeFileSync(file, "old");
  let mac;
  mac = simulate({
    approve: () => {
      mac.stop();
      return true;
    },
  });
  await assert.rejects(
    mac.change({
      action: "replace_file",
      file,
      name: "Tides.txt",
      place: "",
      text: "new",
      expected: files.digest(file),
    }),
    /Cancelled/,
  );
  assert.equal(fs.readFileSync(file, "utf8"), "old");
  const before = mac.version;
  mac.stop();
  await assert.rejects(
    mac.change({ action: "save_file", file: file + "2", text: "x" }, before),
    /Cancelled/,
  );
  assert.equal(fs.existsSync(file + "2"), false);
});
