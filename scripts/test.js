// Runs the unit tests in two independent halves at the same time, and prints
// only what failed plus the totals. `npm test -- name` runs matching files.
const { spawn } = require("node:child_process");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");

const folder = join(__dirname, "../test");
const wanted = process.argv.slice(2);
const files = readdirSync(folder)
  .filter((name) => name.endsWith(".test.js"))
  .filter((name) => !wanted.length || wanted.some((w) => name.includes(w)))
  .map((name) => join(folder, name));
if (!files.length) {
  console.error("No test file matches.");
  process.exit(1);
}
const half = (rest) => files.filter((_, i) => i % 2 === rest);
const run = (list) =>
  new Promise((resolve) => {
    if (!list.length) return resolve({ code: 0, out: "" });
    const child = spawn(
      process.execPath,
      ["--test", "--test-concurrency=4", "--test-reporter=tap", ...list],
      { cwd: join(__dirname, "..") },
    );
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (out += data));
    child.on("close", (code) => resolve({ code, out }));
  });

Promise.all([run(half(0)), run(half(1))]).then((results) => {
  const count = { tests: 0, pass: 0, fail: 0, skipped: 0 };
  for (const { out } of results) {
    for (const name of Object.keys(count))
      count[name] += Number(
        new RegExp(`^# ${name} (\\d+)$`, "m").exec(out)?.[1] || 0,
      );
    const lines = out.split("\n");
    lines.forEach((line, i) => {
      if (!/^\s*not ok /.test(line)) return;
      console.log(line.trim());
      const end = lines.findIndex((l, j) => j > i && /^\s*\.\.\.$/.test(l));
      for (const detail of lines.slice(i + 1, Math.min(end, i + 40)))
        if (/error:|location:|expected:|actual:|^\s+at /.test(detail))
          console.log("   " + detail.trim());
    });
  }
  console.log(
    Object.entries(count)
      .map(([name, value]) => `${name} ${value}`)
      .join(", "),
  );
  process.exitCode = results.some(({ code }) => code) || count.fail ? 1 : 0;
});
