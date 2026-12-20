// Uses the packaged app the way somebody does who just downloaded it: from a
// folder of its own, with an empty profile, and looks at its windows through
// Chromium's debugging port.   node scripts/check-package.js dist/….zip
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const WebSocket = require("ws");

const archive = path.resolve(process.argv[2] ?? "");
const project = path.join(__dirname, "../..");
const results = [];
const check = (name, ok, note) => {
  results.push(!!ok);
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${note === undefined ? "" : ": " + note}`,
  );
};
const note = (name, text) => console.log(`     ${name}: ${text}`);
const run = (file, ...args) => {
  try {
    return execFileSync(file, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1 << 26,
    });
  } catch (error) {
    return error.stdout || "";
  }
};
async function until(test, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw Error("Timed out waiting for " + what);
    await wait(50);
  }
}
// Every process that was started from this copy of the app.
const processes = (app) =>
  run("/bin/ps", "-axo", "pid=,comm=")
    .split("\n")
    .filter((line) => line.includes(app + "/"))
    .map((line) => Number(line.trim().split(/\s+/)[0]));

// Memory that Activity Monitor would show, and processor seconds so far.
function usage(app) {
  const own = new Set(processes(app));
  const rows = run("/bin/ps", "-axo", "pid=,time=")
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid]) => own.has(Number(pid)));
  const seconds = (time) =>
    time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  const footprint = run(
    "/usr/bin/footprint",
    ...[...own].flatMap((pid) => ["-p", String(pid)]),
  );
  const size = { KB: 1 / 1024, MB: 1, GB: 1024 };
  let memory = 0;
  for (const [, amount, unit] of footprint.matchAll(
    /phys_footprint: ([\d.]+) (KB|MB|GB)/g,
  ))
    memory += amount * size[unit];
  return {
    processes: own.size,
    cpu: rows.reduce((sum, [, time]) => sum + seconds(time), 0),
    memory: Math.round(memory),
  };
}

async function page(port, name) {
  const target = await until(async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json`)
      .then((answer) => answer.json())
      .catch(() => []);
    return list.find(({ url }) => url.endsWith("/" + name));
  }, name);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) =>
    socket.once("open", resolve).once("error", reject),
  );
  let id = 0;
  const waiting = new Map();
  socket.on("message", (data) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  return {
    close: () => socket.close(),
    async run(expression) {
      const mine = ++id;
      const { result } = await new Promise((resolve) => {
        waiting.set(mine, resolve);
        socket.send(
          JSON.stringify({
            id: mine,
            method: "Runtime.evaluate",
            params: {
              expression,
              awaitPromise: true,
              returnByValue: true,
              userGesture: true,
            },
          }),
        );
      });
      if (result.exceptionDetails)
        throw Error(
          result.exceptionDetails.exception?.description ?? "Page error",
        );
      return result.result.value;
    },
  };
}

async function main() {
  const work = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "dive-package-")),
  );
  const profile = path.join(work, "profile");
  const usual = path.join(
    os.homedir(),
    "Library/Application Support/Youness Dive",
  );
  const had = fs.existsSync(usual);
  run("/usr/bin/ditto", "-x", "-k", archive, work);
  const app = path.join(work, "Youness Dive.app");
  const port = 9300 + (process.pid % 500);
  const start = async () => {
    const began = performance.now();
    run(
      "/usr/bin/open",
      "-n",
      "-g",
      app,
      "--args",
      "--user-data-dir=" + profile,
      "--remote-debugging-port=" + port,
    );
    const bar = await page(port, "bar.html");
    await until(
      () => bar.run('typeof prefs === "object" && !!prefs').catch(() => false),
      "the bar",
    );
    return { bar, took: Math.round(performance.now() - began) };
  };
  const quit = async (bar) => {
    bar.close();
    // The same request macOS makes when somebody logs out.
    const [main] = processes(app);
    process.kill(main, "SIGTERM");
    await until(() => !processes(app).length, "every process to end", 10000);
  };
  try {
    let { bar, took } = await start();
    check(
      "It starts with an empty profile",
      fs.existsSync(profile),
      took + " ms",
    );
    check("The usual settings folder isn’t used", fs.existsSync(usual) === had);
    const setup = await page(port, "setup.html");
    check(
      "Setup opens by itself",
      await until(
        () => setup.run('typeof step === "string" && step').catch(() => ""),
        "setup",
      ),
    );
    const prefs = await bar.run('sky.invoke("settings")');
    check("Nothing is shared", prefs.sharesWith === "", prefs.provider);
    check(
      "Its version is right",
      prefs.version === require("../package.json").version,
      prefs.version,
    );
    const apple = await until(async () => {
      const now = await bar.run('sky.invoke("settings")');
      return now.apple ? "ready" : now.appleReason;
    }, "the Mac’s own AI").catch(() => "no answer");
    check("The Mac helper answers", apple !== "no answer", apple);

    await bar.run(
      'input.value = "label Hello"; $("command").requestSubmit();0',
    );
    await until(() => bar.run('said === "Done"'), "a typed command");
    check("A typed command works", true);
    const times = await bar.run(`(async () => {
      const times = [];
      for (let i = 0; i < 20; i++) {
        show("idle");
        input.value = "label Round " + i;
        const began = performance.now();
        $("command").requestSubmit();
        while (said !== "Done") await new Promise((r) => setTimeout(r, 0));
        times.push(performance.now() - began);
        await new Promise((r) => setTimeout(r, 60));
      }
      return times.sort((a, b) => a - b);
    })()`);
    note(
      "Typed to done, 20 times",
      `median ${times[9].toFixed(1)} ms, p95 ${times[18].toFixed(1)} ms`,
    );
    await setup.run('sky.send("close");0').catch(() => {});
    setup.close();
    await wait(3000);
    const before = usage(app);
    await wait(5000);
    const after = usage(app);
    note(
      "At rest",
      `${after.memory} MB in ${after.processes} processes, ${(((after.cpu - before.cpu) / 5) * 100).toFixed(1)}% of one core`,
    );

    const pages = await bar.run(`(async () => {
      openSettings("licenses");
      for (let i = 0; i < 80 && $("settings").querySelectorAll("button.ln").length < 5; i++)
        await new Promise((r) => setTimeout(r, 50));
      const names = [...$("settings").querySelectorAll("button.ln")].map((b) => b.innerText.split("\\n")[0]);
      const texts = {};
      for (const name of names) {
        openSettings("licenses");
        for (let i = 0; i < 80 && $("settings").querySelectorAll("button.ln").length < names.length; i++)
          await new Promise((r) => setTimeout(r, 50));
        [...$("settings").querySelectorAll("button.ln")].find((b) => b.innerText.startsWith(name)).click();
        for (let i = 0; i < 80 && !$("settings").querySelector(".license")?.textContent; i++)
          await new Promise((r) => setTimeout(r, 50));
        texts[name] = $("settings").querySelector(".license")?.textContent.length ?? 0;
      }
      closeSettings();
      return texts;
    })()`);
    const missing = Object.entries(pages).filter(([, size]) => size < 400);
    check(
      "Every license can be read in the app",
      Object.keys(pages).length >= 12 && !missing.length,
      missing.length
        ? missing.map(([name]) => name).join(", ")
        : Object.keys(pages).length + " texts",
    );

    const all = processes(app).join();
    const open = run("/usr/sbin/lsof", "-nP", "-p", all)
      .split("\n")
      .filter((line) => line.includes(project + "/"));
    check(
      "It uses nothing from the project folders",
      !open.length,
      open[0] ?? "",
    );
    const network = run("/usr/sbin/lsof", "-nP", "-i", "-a", "-p", all)
      .split("\n")
      .filter(
        (line) => /->/.test(line) && !/->(?:127\.0\.0\.1|\[::1\])/.test(line),
      );
    check("It talks to nobody", !network.length, network[0] ?? "");

    await bar.run('sky.invoke("set", "slow", true).then(() => 0)');
    await quit(bar);
    check("Quit leaves no process behind", true);
    ({ bar, took } = await start());
    const again = await bar.run('sky.invoke("settings")');
    check(
      "The next start keeps the settings",
      again.slow === true,
      took + " ms",
    );
    await quit(bar);
  } finally {
    for (const pid of processes(app)) process.kill(pid);
    await wait(500);
    fs.rmSync(work, { recursive: true, force: true });
  }
  if (results.includes(false)) process.exitCode = 1;
}
main().catch((error) => {
  console.error("FAIL " + error.message);
  process.exitCode = 1;
});
