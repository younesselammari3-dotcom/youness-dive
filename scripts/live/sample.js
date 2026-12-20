// What several live checks share: a sample page, a folder of their own, words
// spoken by the Mac's own voice, and a list of every connection Dive opens.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { app, BrowserWindow, session } = require("electron");

const page = {
  title: "Why the sea rises and falls",
  url: "https://example.org/tides",
  text: `Why the sea rises and falls
Most coasts see two high tides and two low tides each day. The moon's gravity pulls on the ocean and raises a bulge of water on the side that faces it. A second bulge forms on the far side, because the Earth itself is pulled a little more strongly than the water there.
As the Earth turns, each coast passes through both bulges. The moon also moves along its path, so high tide comes about 50 minutes later every day.
The sun matters too. When the sun, the moon and the Earth line up, at new moon and full moon, their pulls add up and cause spring tides, with the greatest difference between high and low water. At the half moons the pulls work against each other, and the neap tides are weak.
The shape of the coast decides how much of this anybody notices. In the Bay of Fundy in Canada the water can rise by 16 metres. In the Mediterranean it hardly moves at all.
Harbours publish tide tables because ships, fishers and people on the beach depend on them. Power stations in France and South Korea use the moving water to make electricity.`,
};

// “Documents” is a folder of this check, never the person's own.
function ownDocuments(t) {
  const documents = path.join(t.folder, "Documents");
  fs.mkdirSync(documents, { recursive: true });
  app.setPath("documents", documents);
  return documents;
}

// Replaces the microphone in the bar's page. Nobody is recorded.
async function microphone(t, bar) {
  await bar.run(`(() => {
    const source = new AudioContext();
    const speaker = source.createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia = async () => speaker.stream.clone();
    window.sample = async (data) => {
      await source.resume();
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const clip = source.createBufferSource();
      clip.buffer = await source.decodeAudioData(bytes.buffer);
      clip.connect(speaker);
      const ended = new Promise((resolve) => (clip.onended = resolve));
      clip.start();
      return ended.then(() => clip.buffer.duration);
    };
  })()`);
  return async (text) => {
    const file = path.join(t.folder, "words.wav");
    execFileSync("/usr/bin/say", [
      ...["-v", "Samantha", "-o", file, "--data-format=LEI16@16000"],
      text,
    ]);
    const data = fs.readFileSync(file).toString("base64");
    await bar.run(`sample(${JSON.stringify(data)})`);
    return performance.now();
  };
}

// Every address this process, its pages and its helpers talk to.
function connections() {
  const seen = new Set();
  const own = /^(?:localhost|127\.0\.0\.1|::1|\[::1\])$/;
  const add = (host, from) =>
    host && !own.test(host) && seen.add(from + " " + host);
  const { connect } = net.Socket.prototype;
  net.Socket.prototype.connect = function (...args) {
    const [options] = Array.isArray(args[0]) ? args[0] : args;
    if (typeof options === "object" && !options.path)
      add(options.host ?? "localhost", "main");
    return connect.apply(this, args);
  };
  app.whenReady().then(() =>
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const { protocol, hostname } = new URL(details.url);
      if (/^(?:https?|wss?):$/.test(protocol)) add(hostname, "page");
      callback({});
    }),
  );
  return {
    // What macOS itself sees for this app and everything it started.
    look() {
      const tree = [process.pid];
      const all = execFileSync("/bin/ps", ["-axo", "pid=,ppid="], {
        encoding: "utf8",
      })
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/\s+/).map(Number));
      for (const id of tree)
        tree.push(...all.filter(([, up]) => up === id).map(([pid]) => pid));
      let out = "";
      try {
        out = execFileSync(
          "/usr/sbin/lsof",
          ["-nP", "-i", "-a", "-p", tree.join()],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        );
      } catch (error) {
        // It ends with 1 when there is nothing to list.
        out = error.stdout || "";
      }
      for (const [, host] of out.matchAll(/->(\[[^\]]+\]|[^:\s]+):\d+/g))
        add(host, "system");
      return tree.length;
    },
    list: () => [...seen],
  };
}
const pages = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name),
  );
// What Dive asks right now, or nothing.
async function asking() {
  const question = pages("review.html");
  if (!question?.isVisible()) return "";
  return question.webContents.executeJavaScript(
    "document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200)",
  );
}
// Answers Dive's question window the way a click does.
async function answer(t, yes) {
  const question = await t.until(
    () => pages("review.html")?.isVisible() && pages("review.html"),
    "a question",
    30000,
  );
  const run = (code) => question.webContents.executeJavaScript(code, true);
  const title = await run('document.querySelector("#title").textContent');
  await t.wait(500);
  // The question ignores clicks made by a script, so press the button itself.
  const at = await run(`(() => {
    const box = document.querySelector("${yes ? "#allow" : "#cancel"}").getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  })()`);
  for (const type of ["mouseDown", "mouseUp"])
    question.webContents.sendInputEvent({
      type,
      ...at,
      button: "left",
      clickCount: 1,
    });
  return title;
}
module.exports = {
  answer,
  asking,
  connections,
  microphone,
  ownDocuments,
  page,
};
