const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { workflow } = require("../app/workflows");
const { AppleAI } = require("../app/dive/apple");
const { useMacSpeech } = require("../app/local-services");
const { simulate } = require("./helpers/mac");

// Sending a mail, in every way Dive can. The outbox exists only in this test.
const reply = "Lunch at noon works. See you there.";
const draft = [
  { action: "click", x: 400, y: 500, effect: "none" },
  { action: "type", text: reply, effect: "none" },
];
// Spoken words take the app's own way: a clip, the recognizer, then a spoken
// shortcut or the AI, and the same controller as everything else.
async function speak(mac, words, steps = []) {
  useMacSpeech({
    ready: () => true,
    can: () => true,
    hear: async () => words,
  });
  let failed;
  const ai = new AppleAI(null, {
    preferences: "",
    language: "en",
    provider: "apple",
    helper: { request: async () => ({ json: JSON.stringify(steps.shift()) }) },
    controls: async () => ({
      app: "Mail",
      items: [{ role: "button", name: "Send", x: 140, y: 125 }],
    }),
    frame: async () => "data:image/jpeg;base64,cGljdHVyZQ==",
    arm() {},
    status() {},
    interrupt() {},
    act: (batch, local) =>
      mac.act(batch, local ? { source: "local" } : undefined),
    done: () => (failed ??= null),
    fail: (message) => (failed = Error(message)),
  });
  try {
    await ai.ask(null, "data:audio/wav;base64,AAAA");
  } finally {
    useMacSpeech(null);
  }
  if (failed) throw failed;
}
const ways = {
  spoken: (mac) =>
    speak(mac, "Send the reply", [
      { action: "click", item: 1, text: "" },
      { action: "done", item: 0, text: "Sent" },
    ]),
  "spoken shortcut": (mac) => speak(mac, "Press Command Shift D"),
  // The AI claims it does nothing, which changes nothing.
  button: (mac) => mac.act({ action: "click", x: 140, y: 125, effect: "none" }),
  shortcut: (mac) =>
    mac.act({ action: "press", text: "command+shift+d", effect: "none" }),
  "typed shortcut": (mac) =>
    mac.act({ action: "press", text: "command+shift+d" }, { source: "local" }),
  async workflow(mac) {
    const directory = mkdtempSync(path.join(tmpdir(), "dive-mail-"));
    const options = {
      directory,
      guard: mac.guard,
      run: (steps, resolve) =>
        mac.desk.submit(steps, { source: "workflow", resolve }),
    };
    try {
      await workflow('save workflow reply ["click Send"]', options);
      return await workflow("run workflow reply", options);
    } finally {
      rmSync(directory, { recursive: true });
    }
  },
};
const sends = (name, options, change) => async () => {
  const mac = simulate(options);
  await mac.act(draft);
  assert.equal(mac.asked.length, 0, "drafting asks nothing");
  assert.equal(mac.windows[0].draft.body, reply);
  await change?.(mac);
  const error = await ways[name](mac).then(
    () => null,
    (e) => e,
  );
  return { mac, error };
};

for (const name of Object.keys(ways)) {
  test(
    "a reply is drafted without a question and sent after exactly one · " +
      name,
    async () => {
      const { mac, error } = await sends(name)();
      assert.equal(error, null);
      assert.equal(mac.asked.length, 1);
      const [question] = mac.asked;
      assert.equal(question.kind, "send");
      // The question shows who gets it and the exact words.
      assert.equal(question.letter.to, "sam@example.com");
      assert.equal(question.words, reply);
      assert.deepEqual(
        mac.outbox.map((m) => [m.to, m.body]),
        [["sam@example.com", reply]],
      );
      const last = mac.settled.at(-1);
      assert.equal(last.effect, "send");
      assert(last.asked && last.app.name === "Mail");
    },
  );
  for (const [why, approve] of [
    ["refused", () => false],
    ["not answered in time", async () => false],
    [
      "for another recipient",
      (_, mac) => {
        mac.windows[0].draft.to = "everyone@example.com";
        return true;
      },
    ],
    [
      "answered after Stop",
      (_, mac) => {
        mac.stop();
        return true;
      },
    ],
    [
      "answered after another window came to the front",
      (_, mac) => {
        mac.focus("notes");
        return true;
      },
    ],
    [
      "answered after the text changed",
      (_, mac) => {
        mac.windows[0].draft.body += " Also, I quit.";
        return true;
      },
    ],
  ])
    test(
      "nothing is sent when the question was " + why + " · " + name,
      async () => {
        const { mac, error } = await sends(name, { approve })();
        assert(error, "it stops");
        assert.equal(mac.asked.length, 1);
        assert.deepEqual(mac.outbox, []);
        const last = mac.settled.at(-1);
        assert.equal(last.status, "blocked");
        assert.equal(last.sent, false);
      },
    );
}

test("a yes is used up by one send", async () => {
  const mac = simulate();
  await ways.button(mac);
  await ways.shortcut(mac);
  assert.equal(mac.asked.length, 2);
  assert.equal(mac.outbox.length, 2);
  const refused = simulate({ approve: () => mac.asked.length < 0 });
  await assert.rejects(ways.button(refused), /cancelled/);
  await assert.rejects(ways.shortcut(refused), /cancelled/);
  assert.deepEqual(refused.outbox, []);
});

test("a proposal from before a correction never runs", async () => {
  const mac = simulate();
  await mac.look();
  const pending = mac.desk.submit([
    { action: "wait" },
    { action: "press", text: "command+shift+d" },
  ]);
  mac.cancel();
  await assert.rejects(pending, /Cancelled|abort/i);
  assert.equal(mac.asked.length, 0);
  assert.deepEqual(mac.outbox, []);
});

test("if Mail doesn’t confirm the press, it’s uncertain and never repeated", async () => {
  const mac = simulate();
  mac.silent = true;
  await assert.rejects(ways.button(mac), /Couldn’t confirm/);
  assert.equal(mac.outbox.length, 1);
  assert.equal(mac.settled.at(-1).status, "uncertain");
  assert.equal(mac.log.filter(([kind]) => kind === "click").length, 0);
});
