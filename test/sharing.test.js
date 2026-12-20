const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const {
  activeProvider,
  allowed,
  isCloud,
  permit,
} = require("../app/dive/sharing");

test("only services outside this computer count as sharing", () => {
  for (const id of ["apple", "here", "ollama", "studio", "minicpm"])
    assert.equal(isCloud(id), false, id);
  for (const id of ["openai", "chatgpt", "gemini", "openrouter", "unheard-of"])
    assert.equal(isCloud(id), true, id);
  const server = (customBaseUrl) => isCloud("custom", { customBaseUrl });
  assert.equal(server("http://localhost:1234/v1"), false);
  assert.equal(server("http://127.0.0.1:1234"), false);
  // Another computer at home is another computer.
  assert.equal(server("http://192.168.1.4:1234"), true);
  assert.equal(server("http://localhost.example.com"), true);
  assert.equal(server(""), true);
});

test("a yes belongs to one service, and to one address", () => {
  const config = { provider: "openai", cloud: "openai" };
  assert.equal(allowed("openai", config), true);
  assert.equal(allowed("google", config), false);
  // The live connection of the same company also gets the voice.
  assert.equal(allowed("api", config), false);
  const own = { customBaseUrl: "https://a.example/v1" };
  own.cloud = permit("custom", own);
  assert.equal(allowed("custom", own), true);
  assert.equal(
    allowed("custom", { ...own, customBaseUrl: "https://b.example/v1" }),
    false,
  );
});

test("without a yes the Mac answers itself, or nobody does", () => {
  const apple = { apple: true };
  assert.equal(activeProvider({}, apple), "apple");
  assert.equal(activeProvider({}), null);
  assert.equal(activeProvider({ provider: "openai" }, apple), "apple");
  assert.equal(activeProvider({ provider: "openai" }), null);
  assert.equal(activeProvider({ provider: "ollama" }, apple), "ollama");
  assert.equal(
    activeProvider({ provider: "openai", cloud: "openai" }, apple),
    "openai",
  );
});

// The real main process, with keys in its environment and no network.
function main(initial = {}) {
  const handlers = {};
  const writes = [];
  const sent = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const mocks = {
    electron: {
      app: {
        requestSingleInstanceLock: () => false,
        getPath: () => "/own",
        getName: () => "test",
        quit() {},
        on() {},
      },
      ipcMain,
      globalShortcut: { unregister() {}, isRegistered: () => false },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text),
        decryptString: (data) => data.toString(),
      },
    },
    "./native": {},
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    "./connections": { checkKey: async (...args) => sent.push(args) },
    "node:fs": { writeFileSync: (_, data) => writes.push(JSON.parse(data)) },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const api = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = initial;
      setup = { owns: () => true, send() {}, ended() {}, stopTrial() {} };
      settings = () => ({ provider: provider(), sharesWith: sharesWith() });
      return { configured, provider, sharesWith, connect };`,
    ["require", "process", "initial"],
    { filename },
  )(
    (name) => mocks[name] ?? load(name),
    {
      platform: "win32",
      env: { OPENAI_API_KEY: "environment", GEMINI_API_KEY: "environment" },
      argv: [],
    },
    initial,
  );
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  return { ...api, invoke, writes, sent };
}

test("a key in the environment never turns sharing on", () => {
  const app = main();
  assert.equal(app.configured(), false);
  assert.equal(app.sharesWith(), "");
  assert.throws(() => app.connect(), /Choose a connection/);
});

test("choosing a cloud service says what is shared, and sends nothing before the yes", async () => {
  const app = main();
  const choice = {
    connection: "openai",
    model: "gpt-6.1-terra",
    // The one from the environment.
    key: "",
  };
  assert.deepEqual(await app.invoke("connect", choice), {
    consent: { service: "OpenAI", live: false },
  });
  assert.deepEqual(app.sent, [], "the key wasn’t tried either");
  assert.deepEqual(app.writes, []);
  assert.equal(app.configured(), false);
  const saved = await app.invoke("connect", { ...choice, share: true });
  assert.equal(saved.sharesWith, "OpenAI");
  assert.equal(app.writes.at(-1).cloud, "openai");
  // Another service, also of the same company, is another question.
  const live = await app.invoke("connect", {
    connection: "api",
    model: "gpt-realtime-2.1",
    key: "",
  });
  assert.deepEqual(live, { consent: { service: "OpenAI", live: true } });
  assert.equal(app.writes.at(-1).provider, "openai");
});

test("sharing can be turned off and on again without choosing anew", async () => {
  const app = main({ provider: "openai", cloud: "openai", secret: "c3lu" });
  assert.equal(app.sharesWith(), "OpenAI");
  const off = await app.invoke("set", "cloud", false);
  assert.equal(off.sharesWith, "");
  assert.equal(app.configured(), false);
  assert.throws(() => app.connect(), /Choose a connection/);
  assert.equal("cloud" in app.writes.at(-1), false);
  const on = await app.invoke("set", "cloud", true);
  assert.equal(on.sharesWith, "OpenAI");
  await assert.rejects(async () => main().invoke("set", "cloud", true));
});

test("a local AI ends sharing with the one before", async () => {
  const app = main({ provider: "openai", cloud: "openai" });
  const saved = await app.invoke("connect", {
    connection: "ollama",
    model: "qwen3-vl:2b-instruct",
  });
  assert.deepEqual(saved, { provider: "ollama", sharesWith: "" });
  assert.equal("cloud" in app.writes.at(-1), false);
});
