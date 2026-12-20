const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

const loadCommand = (...args) => load(...args).command;
function load(t, Client, driver = {}, cursor) {
  const ipcMain = new EventEmitter();
  const handlers = {};
  ipcMain.handle = (name, handler) => (handlers[name] = handler);
  if (driver.gnome) t.after(() => ipcMain.emit("stop", {}));
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  stub("electron", {
    ipcMain,
    app: {
      commandLine: { appendSwitch() {} },
      relaunch() {},
      exit() {},
      requestSingleInstanceLock: () => false,
      getPath: () => "/own",
      getName: () => "test",
      quit() {},
      on() {},
    },
    globalShortcut: { isRegistered: () => true, unregister() {} },
    screen: { getCursorScreenPoint: cursor },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  });
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", { platformAccess: () => ({ close() {} }) });
  stub("../app/providers", {
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
    slots: {},
  });
  // This person said yes to sharing with ChatGPT.
  stub("../app/dive/sharing", {
    activeProvider: () => "chatgpt",
    isCloud: () => true,
  });
  stub("../app/codex", { Subscription: Client });
  const main = require.resolve("../app/main");
  t.after(() => delete require.cache[main]);
  require("../app/main");
  const [command] = ipcMain.listeners("command");
  const [stop] = ipcMain.listeners("stop");
  return { command, stop, voice: handlers.voice };
}

test("a typed request outlives a microphone that fails", async (t) => {
  const microphone = Promise.withResolvers();
  const answer = Promise.withResolvers();
  let closed = 0;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    voiceReady() {
      return microphone.promise;
    }
    ask() {
      return answer.promise;
    }
    fail() {}
    close() {
      closed++;
    }
  }
  const { command, voice, stop } = load(t, Client);
  const listening = voice({}, false);
  await tick();
  const request = command({}, "Describe this picture");
  await tick();
  // It fails while the main process still starts voice.
  microphone.reject(Error("No microphone"));
  assert.equal(await listening, undefined);
  // Or in the bar, which then says so.
  stop({}, "quiet");
  assert.equal(closed, 0);
  stop({});
  assert.equal(closed, 1);
  answer.resolve();
  await request;
});

test("Stop stops, typed or said, and other words with it don’t", async (t) => {
  const { asksToStop } = require("../app/commands");
  for (const words of [
    "Stop",
    "stop.",
    "Stop, stop!",
    "Dive, stop",
    "Please stop it",
    "Never mind",
    "Cancel that",
    "멈춰",
    "취소해줘",
    "停！",
    "取消。",
  ])
    assert.equal(asksToStop(words), true, words);
  for (const words of [
    "",
    "Stop the music",
    "Cancel my meeting",
    "Don’t stop",
    "Open Stop Motion",
    "Never",
    "停车场在哪",
  ])
    assert.equal(asksToStop(words), false, words);

  const asked = [];
  let closed = 0;
  let heard;
  const answer = Promise.withResolvers();
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
      heard = callbacks.workflow;
    }
    ask(text) {
      asked.push(text);
      return answer.promise;
    }
    fail() {}
    close() {
      closed++;
    }
  }
  const { command } = load(t, Client);
  const request = command({}, "Describe this picture");
  await tick();
  await command({}, "Stop");
  assert.equal(closed, 1);
  // What the recognizer heard goes the same way.
  const second = command({}, "Describe the other picture");
  await tick();
  await heard("Stop, stop.");
  assert.equal(closed, 2);
  assert.deepEqual(asked, [
    "Describe this picture",
    "Describe the other picture",
  ]);
  answer.resolve();
  await Promise.all([request, second]);
});

test("a late typed command failure cannot stop its replacement", async (t) => {
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  const command = loadCommand(t, Client);
  const first = command({}, "Describe this picture");
  await tick();
  const second = command({}, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command({}, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted }) {
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(paused);
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command({}, "Describe the first picture");
  assert.deepEqual(attempts, []);
  // Only Linux shares one pointer with the person, so only there a moving
  // mouse takes over.
  const shared = process.platform === "linux";
  change = () => (x += 80);
  await command({}, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, shared]);
  assert.equal(attempts.length, shared ? 0 : 1);
  attempts.length = 0;

  change = () => (held = false);
  await command({}, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command({}, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, shared, false, false]);
  assert.deepEqual(attempts, [
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("GNOME asks to share for workflow replay only", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  let requests = 0;
  const driver = {
    gnome: true,
    ready: () => true,
    async open() {
      requests++;
      throw Error("Sharing declined");
    },
  };
  const command = loadCommand(t, null, driver);
  const getPath = t.mock.fn(() => directory);
  require("electron").app.getPath = getPath;
  await command({}, 'save workflow demo ["scroll down"]');
  await command({}, "Please list workflows");
  await command({}, "delete workflow");
  assert.equal(requests, 0);
  assert.equal(getPath.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    demo: ["scroll down"],
  });

  await command({}, "Run workflow demo");
  assert.equal(requests, 1);
  assert.equal(getPath.mock.callCount(), 3);

  await command({}, "delete workflow demo");
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
});
