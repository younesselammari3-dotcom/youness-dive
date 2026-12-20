const test = require("node:test");
const assert = require("node:assert/strict");
const { createSession } = require("../app/dive/task/session");

const user = (text, via = "text") => ({ role: "user", via, text });

test("voice and typing share one conversation", () => {
  let time = 0;
  const session = createSession({ now: () => ++time });
  session.add(user("Summarize this page", "voice"));
  session.add({ role: "assistant", via: "voice", text: "Here it is." });
  const turn = session.add(user(" Make it three bullets instead "));
  assert.deepEqual(turn, {
    role: "user",
    via: "text",
    text: "Make it three bullets instead",
    at: 3,
    version: 2,
  });
  assert.deepEqual(session.context(), {
    version: 2,
    turns: [
      { role: "user", via: "voice", text: "Summarize this page" },
      { role: "assistant", via: "voice", text: "Here it is." },
      { role: "user", via: "text", text: "Make it three bullets instead" },
    ],
    artifacts: [],
  });
});

test("results for an older instruction are refused", () => {
  const session = createSession();
  session.add(user("Summarize this page"));
  const version = session.version;
  assert.equal(session.current(version), true);
  session.add(user("No, the other page", "voice"));
  assert.equal(session.current(version), false);
  const reply = { role: "assistant", via: "text", text: "Done", version };
  assert.equal(session.add(reply), null);
  assert.equal(session.note({ text: "Old summary", version }), null);
  assert.equal(session.resolve("it"), null);
  assert.equal(session.context().turns.length, 2);

  const latest = session.version;
  assert.notEqual(session.add({ ...reply, version: latest }), null);
  assert.equal(session.cancel(), latest + 1);
  assert.equal(session.current(latest), false);
  assert.equal(session.add({ ...reply, version: latest }), null);
  assert.equal(session.current(undefined), false);
});

test("only a real instruction replaces the current work", () => {
  const session = createSession();
  const { version } = session.add(user("Open Notes"));
  assert.equal(session.add(user("  ")), null);
  session.add({ role: "assistant", via: "text", text: "Opening Notes" });
  session.note({ path: "/tmp/a.txt" });
  assert.equal(session.version, version);
  assert.throws(
    () => session.add({ ...user("Hi"), role: "system" }),
    TypeError,
  );
  assert.throws(() => session.add(user("Hi", "screen")), TypeError);
});

test("it means the latest thing Dive made", () => {
  const session = createSession();
  const url = "https://example.com/story";
  session.add(user("Summarize this page", "voice"));
  session.note({ title: "Story", url });
  session.note({ text: "A long summary", url });
  assert.equal(session.resolve("it").text, "A long summary");
  assert.equal(session.resolve("That.").text, "A long summary");
  assert.equal(session.resolve("the page").title, "Story");
  assert.equal(session.resolve("the summary").url, url);
  assert.equal(session.resolve("the file"), null);

  session.add(user("Make it three bullets and save it"));
  session.note({ text: "- One\n- Two\n- Three", url });
  // Saving the draft makes it a file. It doesn't add a second candidate.
  session.note({ path: "/tmp/Summary.txt", text: "- One\n- Two\n- Three" });
  const file = session.resolve("the file");
  assert.equal(file.title, "Summary.txt");
  assert.equal(file.url, url);
  assert.equal(session.resolve("it"), file);
  assert.deepEqual(
    session.context().artifacts.map(({ kind }) => kind),
    ["page", "file"],
  );

  session.add(user("Open another page"));
  session.note({ title: "Other", url: "https://example.com/other" });
  assert.equal(session.resolve("it").title, "Other");
  assert.equal(session.resolve("the file"), file);
});

test("an unclear reference isn't guessed", () => {
  const session = createSession();
  for (const nothing of ["it", "the file", "", undefined, "the second one"])
    assert.equal(session.resolve(nothing), null);
  session.add(user("Export both reports"));
  session.note({ path: "/tmp/March.pdf" });
  session.note({ path: "/tmp/April.pdf" });
  assert.equal(session.resolve("it"), null);
  assert.equal(session.resolve("the file"), null);
  assert.equal(session.resolve("the second one"), null);
  // Touching one of them again makes it the clear choice.
  session.add(user("Open March"));
  session.note({ path: "/tmp/March.pdf" });
  assert.equal(session.resolve("the file").path, "/tmp/March.pdf");
});

test("old turns, long text and private data are dropped", () => {
  const session = createSession({ limit: 3 });
  const draft = "A sentence from the report. ".repeat(400);
  for (let index = 0; index < 5; index++) {
    session.add(user(`Instruction ${index}`));
    session.note({ path: `/tmp/${index}.txt`, text: index + draft });
  }
  const { version, turns, artifacts } = session.context();
  assert.equal(version, 5);
  assert.deepEqual(
    turns.map(({ text }) => text),
    ["Instruction 2", "Instruction 3", "Instruction 4"],
  );
  assert.deepEqual(
    artifacts.map(({ text }) => text.length),
    [240, 240, 4000],
  );
  session.add(user("Use password: hunter2hunter2"));
  const item = session.note({ text: "Short", image: "abc", frame: "abc" });
  assert.equal("image" in item || "frame" in item, false);
  assert.equal(session.note({ title: "Nothing else" }), null);
  assert.equal(JSON.stringify(session.context()).includes("hunter2"), false);
});

test("clearing forgets everything and cuts off running work", () => {
  const session = createSession();
  session.add(user("Summarize this page"));
  session.note({ text: "Summary" });
  const { version } = session;
  session.clear();
  assert.equal(session.current(version), false);
  assert.equal(session.resolve("it"), null);
  assert.deepEqual(session.context(), {
    version: version + 1,
    turns: [],
    artifacts: [],
  });
});
