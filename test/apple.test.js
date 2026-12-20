const test = require("node:test");
const assert = require("node:assert/strict");
const { AppleAI, shortlist, toSteps } = require("../app/dive/apple");

const picture = "data:image/jpeg;base64,cGljdHVyZQ==";
// The client with a Mac whose model answers from a list.
function client(answers, more = {}) {
  const log = { prompts: [], acted: [], done: [], status: [], told: 0 };
  const ai = new AppleAI(null, {
    preferences: "",
    language: "en",
    provider: "apple",
    helper: {
      request: async (kind, options, { on } = {}) => {
        assert.equal(kind, "ask");
        log.prompts.push(options);
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        if (typeof answer === "string") {
          on?.({ partial: answer.slice(0, 3) });
          return { text: answer };
        }
        return { json: JSON.stringify(answer) };
      },
    },
    controls: async () => ({
      app: "Notes",
      title: "Ideas",
      items: [
        { role: "button", name: "New Note", x: 100, y: 50 },
        { role: "field", name: "Search", x: 900, y: 50 },
      ],
    }),
    text: async () => ({
      app: "Notes",
      title: "Ideas",
      text: "Buy milk. ".repeat(40),
    }),
    frame: async () => picture,
    arm() {},
    status: (text) => log.status.push(text),
    act: async (steps) => (log.acted.push(steps), ""),
    done: (text) => log.done.push(text),
    ...more,
  });
  return { ai, log, signal: new AbortController().signal };
}

test("it picks a control by number, and Dive knows where that is", async () => {
  const { ai, log, signal } = client([
    { action: "click", item: 1, text: "" },
    { action: "type", item: 2, text: "milk" },
    { action: "done", item: 0, text: "Made a note" },
  ]);
  await ai.work("Make a new note and search for milk", signal);
  assert.deepEqual(log.acted, [
    [{ action: "click", x: 100, y: 50 }],
    [
      { action: "click", x: 900, y: 50 },
      { action: "type", text: "milk" },
    ],
  ]);
  assert.deepEqual(log.done, ["Made a note"]);
  assert.match(log.prompts[0].prompt, /1 button “New Note”/);
  assert.match(log.prompts[1].prompt, /1\. click “New Note”: done/);
  assert(
    log.prompts.every(({ image }) => !image),
    "no picture is needed",
  );
});

test("a number that isn’t there does nothing, and a repeat ends honestly", async () => {
  const { ai, log, signal } = client([
    { action: "click", item: 9, text: "" },
    { action: "click", item: 1, text: "" },
    { action: "click", item: 1, text: "" },
  ]);
  await ai.work("Click the new note button twice", signal);
  assert.equal(log.acted.length, 1);
  assert.match(log.prompts[1].prompt, /not possible/);
  assert.match(log.done[0], /can’t tell if it’s finished/);
});

test("questions are answered from the text, or the picture when there is none", async () => {
  const read = client(["Milk."]);
  await read.ai.work("What should I buy?", read.signal);
  assert.deepEqual(read.log.done, ["Milk."]);
  assert.deepEqual(read.log.acted, []);
  assert.match(read.log.prompts[0].prompt, /Buy milk/);
  assert.equal(read.log.prompts[0].image, undefined);
  const drawn = client(["A chart."], { text: async () => ({ text: "" }) });
  await drawn.ai.work("What is this?", drawn.signal);
  assert.equal(drawn.log.prompts[0].image, "cGljdHVyZQ==");
});

test("Stop ends it between two steps, and a missing model is said plainly", async () => {
  const stop = new AbortController();
  const { ai, log } = client([{ action: "click", item: 1, text: "" }], {
    controls: async () => (stop.abort(), { items: [] }),
  });
  await ai.work("Click New Note", stop.signal);
  assert.deepEqual([log.acted, log.done, log.prompts], [[], [], []]);
  const off = client([Object.assign(Error("no"), { code: "model" })]);
  await assert.rejects(
    off.ai.work("Click New Note", off.signal),
    /Apple Intelligence isn’t ready/,
  );
});

test("a long window keeps what fits the request", () => {
  const items = Array.from({ length: 90 }, (_, i) => ({
    role: "button",
    name: i === 80 ? "Export as PDF" : "Item " + i,
    x: 10,
    y: i * 10,
  }));
  const list = shortlist(items, "export this as pdf");
  assert.equal(list.length, 45);
  assert(list.some(({ name }) => name === "Export as PDF"));
  assert.deepEqual(toSteps({ action: "scroll", text: "up" }), [
    { action: "scroll", dy: -600 },
  ]);
});
