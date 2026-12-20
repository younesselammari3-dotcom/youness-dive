// Talks to the Mac helper (native/helper.swift). It starts when something first
// needs it, answers one request per id, and ends with the app, because it reads
// from a pipe that closes when Dive quits.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

class Helper {
  constructor({ file, start = spawn, idle = 10 * 60000 }) {
    Object.assign(this, { file, start, idle });
    this.next = 0;
    this.waiting = new Map();
  }
  get running() {
    return !!this.child;
  }
  open() {
    if (this.child) return this.child;
    const child = (this.child = this.start(this.file(), [], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR },
    }));
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      this.waiting.get(message.id)?.(message);
    });
    child.stdin.on("error", () => {});
    const over = () => {
      if (this.child === child) this.child = null;
      for (const [id, tell] of [...this.waiting])
        if (tell.child === child)
          tell({ id, error: "gone", text: "The Mac helper stopped." });
    };
    child.once("error", over).once("exit", over);
    return child;
  }
  post(message) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.waiting.size) this.close();
    }, this.idle);
    this.timer.unref?.();
    this.open().stdin.write(JSON.stringify(message) + "\n");
  }
  // `on` hears everything in between, such as the words written so far.
  request(kind, options = {}, { signal, on, timeout = 60000 } = {}) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const end = (settle, value) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        signal?.removeEventListener("abort", abort);
        settle(value);
      };
      const abort = () => {
        this.child && this.post({ id: ++this.next, do: "cancel", target: id });
        end(reject, signal.reason ?? Error("Cancelled"));
      };
      const timer = setTimeout(() => {
        this.child && this.post({ id: ++this.next, do: "cancel", target: id });
        end(reject, Error("The Mac helper took too long."));
      }, timeout);
      const tell = (message) => {
        if (message.error)
          return end(
            reject,
            Object.assign(Error(message.text), { code: message.error }),
          );
        if (message.done) return end(resolve, message);
        on?.(message);
      };
      this.waiting.set(id, tell);
      signal?.addEventListener("abort", abort, { once: true });
      // Tied to this process first, so its end is noticed at any moment.
      tell.child = this.open();
      this.post({ ...options, id, do: kind });
    });
  }
  // Something that goes on until `stop`, such as listening. Resolves once it
  // has started.
  stream(kind, options = {}, on, { timeout = 8000 } = {}) {
    const id = ++this.next;
    let over = false;
    const stop = () => {
      if (over) return;
      over = true;
      this.waiting.delete(id);
      this.child && this.post({ id: ++this.next, do: "cancel", target: id });
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        stop();
        reject(Error("The Mac helper took too long."));
      }, timeout);
      const tell = (message) => {
        if (message.error) {
          clearTimeout(timer);
          over = true;
          this.waiting.delete(id);
          reject(Object.assign(Error(message.text), { code: message.error }));
          on(message);
        } else if (message.ready) {
          clearTimeout(timer);
          resolve({
            id,
            stop,
            send: (kind, more) => !over && this.post({ ...more, id, do: kind }),
            ask: (kind) => this.request(kind, { target: id }),
          });
        } else on(message);
      };
      this.waiting.set(id, tell);
      // Tied to this process first, so its end is noticed at any moment.
      tell.child = this.open();
      this.post({ ...options, id, do: kind });
    });
  }
  close() {
    clearTimeout(this.timer);
    const { child } = this;
    this.child = null;
    child?.stdin.end();
  }
}
module.exports = { Helper };
