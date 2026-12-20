const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { Helper } = require("../app/dive/helper");
const { heardAs, macSpeech, samples } = require("../app/dive/speech");

// A helper process whose answers the test writes.
function helper(t, answer, options = {}) {
  const children = [];
  const start = (file, args, { env }) => {
    const child = new EventEmitter();
    Object.assign(child, {
      file,
      env,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      got: [],
    });
    const say = (message) => child.stdout.write(JSON.stringify(message) + "\n");
    child.stdin.on("data", (data) => {
      for (const line of data.toString().split("\n").filter(Boolean)) {
        const message = JSON.parse(line);
        child.got.push(message);
        answer(message, say, child);
      }
    });
    child.stdin.on("finish", () => child.emit("exit", 0));
    children.push(child);
    return child;
  };
  const made = new Helper({ file: () => "/helper", start, ...options });
  t.after(() => made.close());
  return { helper: made, children };
}

test("requests share one process, and each gets its own answer", async (t) => {
  process.env.SYNTHETIC_API_KEY = "secret";
  t.after(() => delete process.env.SYNTHETIC_API_KEY);
  const held = [];
  const { helper: mac, children } = helper(t, ({ id, do: kind }, say) => {
    say({ id, partial: kind });
    held.push(() => say({ id, done: true, text: kind }));
    if (held.length === 2) held.reverse().forEach((send) => send());
  });
  const heard = [];
  const answers = await Promise.all([
    mac.request("first", {}, { on: ({ partial }) => heard.push(partial) }),
    mac.request("second"),
  ]);
  assert.deepEqual(
    answers.map(({ text }) => text),
    ["first", "second"],
  );
  assert.deepEqual(heard, ["first"]);
  assert.equal(children.length, 1);
  assert.deepEqual(Object.keys(children[0].env).sort(), ["HOME", "TMPDIR"]);
});

test("Stop, a late answer and a helper that dies all end a request", async (t) => {
  const sent = [];
  const { helper: mac, children } = helper(t, (message, say, child) => {
    sent.push(message.do);
    if (message.do === "die") child.emit("exit", 1);
  });
  const stop = new AbortController();
  const request = mac.request("slow", {}, { signal: stop.signal });
  stop.abort(Error("Cancelled"));
  await assert.rejects(request, /Cancelled/);
  await new Promise(setImmediate);
  // It is told, so the model doesn't go on working for nobody.
  assert.deepEqual(sent, ["slow", "cancel"]);
  await assert.rejects(
    mac.request("slow", {}, { timeout: 10 }),
    /took too long/,
  );
  await assert.rejects(mac.request("die"), { code: "gone" });
  assert.equal(mac.running, false);
  // The next request starts a new one.
  const again = mac.request("slow", {}, { timeout: 10 });
  assert.equal(children.length, 2);
  await assert.rejects(again);
  await assert.rejects(
    mac.request("late", {}, { signal: AbortSignal.abort(Error("Cancelled")) }),
    /Cancelled/,
  );
});

function clip(seconds, rate = 16000) {
  const data = Buffer.alloc(seconds * rate * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt32LE(rate, 24);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return (
    "data:audio/wav;base64," + Buffer.concat([head, data]).toString("base64")
  );
}

test("a spoken request becomes words on this Mac", async (t) => {
  const got = [];
  const { helper: mac } = helper(t, (message, say) => {
    const { id, do: kind, target } = message;
    got.push(kind);
    if (kind === "listen") {
      assert.equal(message.locale, "ko");
      say({ id, ready: true });
    }
    if (kind === "finish") {
      say({ id: target, heard: "Save it in text,", final: true });
      say({ id: target, heard: "unfinished", final: false });
      say({ id: target, heard: "edit.", final: true });
      say({ id: target, done: true });
      say({ id, done: true });
    }
  });
  const hear = macSpeech(mac);
  const signal = new AbortController().signal;
  assert.equal(await hear(clip(2.5), signal, "ko"), "Save it in TextEdit");
  assert.deepEqual(got.slice(0, 5), [
    "listen",
    "hear",
    "hear",
    "hear",
    "finish",
  ]);
  await assert.rejects(
    hear(clip(1), AbortSignal.abort(Error("Cancelled")), "ko"),
  );
  assert.equal(samples(clip(1, 24000)).rate, 24000);
  assert.throws(() => samples("data:audio/wav;base64,AAAA"));
});

test("names and shortcuts are written the way Dive knows them", () => {
  for (const [heard, written] of [
    ["Press Command, Shift, N.", "Press Command Shift N"],
    ["Open Text Edit.", "Open TextEdit"],
    ["First, scroll down.", "First, scroll down"],
    ["Press Tab, and then type Hello", "Press Tab, and then type Hello"],
    ["  Stop!  ", "Stop"],
  ])
    assert.equal(heardAs(heard), written);
});
