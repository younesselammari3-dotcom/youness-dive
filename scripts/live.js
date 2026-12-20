// Runs live checks in “Youness Dive Dev.app”, one after the other because they
// share the desktop.   node scripts/live.js basics controls
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { build, target } = require("./dev-app");

const names = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const extra = process.argv.slice(2).filter((arg) => arg.startsWith("--"));
if (!fs.existsSync(target)) build();
let failed = false;
for (const name of names) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dive-report-"));
  const report = path.join(folder, "report.json");
  // `open -W` starts it like a person would, so macOS sees Dive's own
  // identity and not the terminal's.
  spawnSync(
    "/usr/bin/open",
    [
      "-n",
      "-W",
      target,
      "--args",
      `--check=${name}`,
      `--report=${report}`,
      ...extra,
    ],
    { timeout: 125000 },
  );
  let out = {
    ok: false,
    results: [{ name: "start", ok: false, note: "No report was written." }],
  };
  if (fs.existsSync(report)) out = JSON.parse(fs.readFileSync(report, "utf8"));
  fs.rmSync(folder, { recursive: true, force: true });
  const skipped = !out.ok && out.results.every((r) => r.ok || r.skipped);
  failed ||= !out.ok;
  console.log(
    `${out.ok ? "ok" : skipped ? "NOT RUN" : "FAILED"}  ${name} (${out.ms} ms)`,
  );
  for (const r of out.results)
    console.log(
      `   ${r.skipped ? "skip" : r.ok ? "ok  " : "FAIL"} ${r.name}` +
        (r.note !== undefined
          ? ": " +
            (typeof r.note === "string" ? r.note : JSON.stringify(r.note))
          : "") +
        (r.told ? "\n      " + r.told.join("\n      ") : ""),
    );
}
process.exitCode = failed ? 1 : 0;
