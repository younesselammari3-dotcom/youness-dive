const { Worker } = require("node:worker_threads");

// Larger questions, each with its own time limit (app/dive/ax.js).
const questions = [
  "menu",
  "windows",
  "arrange",
  "survey",
  "named",
  "selection",
  "columns",
  "page",
  "field",
];
function macAdapter() {
  let worker;
  function close() {
    const old = worker;
    if (!old) return;
    worker = null;
    old.postMessage({ method: "close" });
    const timeout = setTimeout(() => old.terminate(), 500);
    timeout.unref();
    old.once("exit", () => clearTimeout(timeout));
  }
  function invoke(method, { signal, check, ...target }) {
    if (signal.aborted || (!worker && ["matches", "press"].includes(method)))
      return null;
    if (!worker) {
      worker = new Worker(require.resolve("./worker"), {
        env: {},
        stdout: true,
        stderr: true,
      });
      const created = worker;
      const reset = () => {
        if (created === worker) worker = null;
      };
      worker.on("error", reset).once("exit", reset);
    }
    const current = worker;
    const aborted = new Int32Array(new SharedArrayBuffer(4));
    return new Promise((resolve) => {
      const finish = (value) => {
        current.off("message", finish).off("error", abort).off("exit", abort);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const abort = () => {
        Atomics.store(aborted, 0, 1);
        if (current === worker) close();
        finish(null);
      };
      signal.addEventListener("abort", abort, { once: true });
      current.once("message", finish).once("error", abort).once("exit", abort);
      current.postMessage({ method, target, aborted });
    });
  }
  return {
    close,
    snapshot: (options) => invoke("snapshot", options),
    matches: (options) => invoke("matches", options),
    press: (options) => invoke("press", options),
    focus: (options) => invoke("focus", options),
    probe: (options) => invoke("probe", options),
    letter: (options) => invoke("letter", options),
    ...Object.fromEntries(
      ["typed", ...questions].map((name) => [name, (o) => invoke(name, o)]),
    ),
  };
}

// Exactly one operation can access the active snapshot. A timeout invalidates
// subsequent targeting. Never replay input if the outcome is uncertain.
class Access {
  // `keys` is a second line for asking where keys go. Looking at the buttons
  // can take a while, and neither question may cancel the other.
  constructor(adapter, limit, keys, wide) {
    this.adapter = adapter;
    this.limit = limit;
    this.keys = keys;
    this.wide = wide;
  }
  close() {
    this.pending?.abort();
    this.adapter?.close?.();
    this.keys?.close();
    this.wide?.close();
  }
  // The window and the control that would get a key now, and where they are.
  // Null when the system can't say. One question at a time, oldest first.
  focus() {
    if (!this.keys) return null;
    return (this.asked = Promise.resolve(this.asked).then(() =>
      this.keys.run("focus"),
    ));
  }
  // What is drawn at one place, and the message a mail window shows. They
  // wait in the same line, and are null where a system can't tell.
  probe(at) {
    return this.ask("probe", { at });
  }
  letter() {
    return this.ask("letter");
  }
  typed(text) {
    return this.ask("typed", { text });
  }
  // Menus, windows, tables, pages and documents of the app in front. They go
  // through a thread of their own, because a long page can take seconds.
  async look(method, target = {}) {
    if (!this.wide?.adapter[method]) return { error: "system" };
    const asked = (this.looking = Promise.resolve(this.looking).then(() =>
      this.wide.run(method, { behind: this.behind?.(), ...target }, 7000),
    ));
    return (await asked) ?? { error: "late" };
  }
  ask(method, target) {
    if (!this.keys?.adapter[method]) return null;
    return (this.asked = Promise.resolve(this.asked).then(() =>
      this.keys.run(method, target),
    ));
  }
  // Windows needs a few seconds to get ready for that question.
  warm() {
    this.keys?.adapter.warm?.();
  }
  async run(method, target = {}, limit) {
    if (!this.adapter || (this.pending && method !== "snapshot")) return null;
    this.pending?.abort();
    const controller = (this.pending = new AbortController());
    const { signal } = controller;
    const timer = setTimeout(
      () => controller.abort(),
      limit ?? this.limit ?? (method === "snapshot" ? 310 : 520),
    );
    try {
      const result = await this.adapter[method]({ ...target, signal });
      return signal.aborted ? null : result;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (this.pending === controller) this.pending = null;
    }
  }
}

function platformAccess() {
  switch (process.platform) {
    case "darwin":
      return new Access(
        macAdapter(),
        undefined,
        new Access(macAdapter(), 600),
        new Access(macAdapter(), 7000),
      );
    case "win32":
      return new Access(
        require("./windows"),
        2000,
        new Access(require("./windows").createKeys(), 2000),
      );
    case "linux":
      return new Access(
        require("./linux"),
        900,
        new Access(require("./linux"), 900),
      );
    default:
      return new Access(null);
  }
}
module.exports = { Access, platformAccess, questions };
