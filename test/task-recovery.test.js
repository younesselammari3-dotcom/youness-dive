// Adapted from NVIDIA Open Computer Agent (NOCA), agent/tests/test_recovery.py,
// test_recovery_cycles.py and the correction cases from test_orchestrator.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: crashes happen around a local Save and are checked with a probe instead of a model.

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  classify,
  ledgerFrom,
  reconcile,
  recover,
  reviewAssessment,
} = require("../app/dive/task/recovery");
const { createStore, planContext, states } = require("../app/dive/task/store");
const { validatePlan } = require("../app/dive/task/plan");

const step = (id, depends_on = [], extra = {}) => ({
  id,
  description: `Perform ${id}`,
  action: "click",
  args: { text: id },
  depends_on,
  effect: "none",
  verify: `${id} is visible`,
  ...extra,
});
const plan = (...steps) => ({
  goal: "Save the report",
  requirements: [{ id: "r1", description: "The report is saved" }],
  steps,
});
const code = (expected) => (error) => error.code === expected;
const statuses = (task) =>
  Object.fromEntries(classify(task).map(({ id, status }) => [id, status]));
const never = () => assert.fail("Nothing needed checking.");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dive-recovery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "tasks");
  const documents = path.join(root, "Documents");
  fs.mkdirSync(documents);
  const open = () => createStore(folder);
  return {
    folder,
    documents,
    open,
    // A crash loses everything in memory. Only the folder is left.
    restart() {
      const store = open();
      const result = recover(store);
      return { store, ...result, task: result.interrupted[0] };
    },
    running(store, ...steps) {
      const { revision } = store.create({ id: "t", request: "Save it" });
      return store.update("t", revision, {
        state: "running",
        plan: plan(...steps),
      });
    },
  };
}

// The same checks the app makes after a Save: the exact path and its content.
const savedFile = (file, content) => async () =>
  !fs.existsSync(file)
    ? { state: "not_done", observation: "There is no file at that path" }
    : fs.readFileSync(file, "utf8") === content
      ? { state: "done", observation: `${file} has the expected text` }
      : { state: "unknown", observation: "The file has other text" };

test("a crash between begin and settle leads to a check, never a replay", async (t) => {
  const { open, restart, running } = setup(t);
  const actions = [];
  let store = open();
  const { revision } = running(store, step("a"), step("b", ["a"]));
  store.begin("t", revision, "a");
  actions.push("a");

  const { store: next, task } = restart();
  assert.equal(task.state, "interrupted");
  assert.deepEqual(statuses(task), { a: "check", b: "todo" });
  for (const call of [
    () => next.begin("t", task.revision, "a"),
    () => next.update("t", task.revision, { state: "running" }),
  ])
    assert.throws(call, /not_running|recovery_required/);

  const probed = [];
  const result = await reconcile(task, async (item) => {
    probed.push(item.id);
    assert.equal(item.verify, "a is visible");
    return { state: "unknown", observation: "The window is gone" };
  });
  assert.deepEqual(probed, ["a"]);
  assert.equal(result.state, "awaiting_input");
  assert.match(result.question, /“Perform a”/);
  const waiting = next.update("t", task.revision, result.patch);
  assert.equal(waiting.state, "awaiting_input");
  assert.equal(waiting.question, result.question);
  assert.deepEqual(statuses(waiting), { a: "check", b: "todo" });
  assert.throws(
    () => next.update("t", waiting.revision, { state: "running" }),
    code("recovery_required"),
  );
  assert.deepEqual(actions, ["a"]);
});

test("a crash right after Save leaves one file and a verified step", async (t) => {
  const { documents, open, restart, running } = setup(t);
  const file = path.join(documents, "Summary.txt");
  let saves = 0;
  const save = () => {
    saves++;
    const name = fs.existsSync(file) ? `Summary ${saves}.txt` : "Summary.txt";
    fs.writeFileSync(path.join(documents, name), "Three bullets");
  };
  const store = open();
  const { revision } = running(
    store,
    step("save", [], { args: { path: file }, effect: "save" }),
    step("reveal", ["save"]),
  );
  store.begin("t", revision, "save");
  save();

  const { store: next, task } = restart();
  const result = await reconcile(task, savedFile(file, "Three bullets"));
  assert.equal(result.state, "running");
  assert.deepEqual(result.findings, [
    {
      id: "save",
      finding: "done",
      observation: `${file} has the expected text`,
      needs_approval: false,
    },
  ]);
  let resumed = next.update("t", task.revision, result.patch);
  assert.deepEqual(states(resumed), { save: "verified", reveal: "pending" });
  assert.throws(
    () => next.begin("t", resumed.revision, "save"),
    code("step_id_already_attempted"),
  );
  resumed = next.begin("t", resumed.revision, "reveal");
  resumed = next.settle("t", resumed.revision, "reveal", {
    outcome: "verified",
    observation: "Finder shows Summary.txt",
  });

  // What the check saw can prove the request, even after the restart.
  const ledger = ledgerFrom(resumed);
  const [observation_id] = ledger.eligibleEvidence().save;
  const review = reviewAssessment(
    resumed,
    {
      conclusion: "Saved",
      requirements: [
        {
          requirement_id: "r1",
          status: "satisfied",
          reason: "The file exists",
          evidence: [{ step_id: "save", observation_id }],
        },
      ],
    },
    ledger,
  );
  assert.equal(review.next, "succeed");
  const done = next.update("t", resumed.revision, review.patch);
  assert.equal(done.state, "succeeded");
  assert.equal(saves, 1);
  assert.deepEqual(fs.readdirSync(documents), ["Summary.txt"]);
  assert.deepEqual(restart().interrupted, []);
});

test("killing the app after the effect never repeats it", async (t) => {
  const { documents, folder, restart } = setup(t);
  const effect = path.join(documents, "effect.txt");
  const script = `
    const fs = require("node:fs");
    const { createStore } = require(process.argv[1]);
    const store = createStore(process.argv[2]);
    const plan = JSON.parse(process.argv[4]);
    store.create({ id: "t", request: "Append once" });
    const { revision } = store.update("t", 0, { state: "running", plan });
    store.begin("t", revision, "a");
    fs.appendFileSync(process.argv[3], "once\\n");
    process.kill(process.pid, "SIGKILL");
    setInterval(() => {}, 1000);
  `;
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      script,
      require.resolve("../app/dive/task/store"),
      folder,
      effect,
      JSON.stringify(plan(step("a"))),
    ],
    { timeout: 10000, encoding: "utf8" },
  );
  assert.equal(fs.readFileSync(effect, "utf8"), "once\n", child.stderr);
  const { store, task } = restart();
  assert.deepEqual(statuses(task), { a: "check" });
  const result = await reconcile(task, savedFile(effect, "once\n"));
  assert.deepEqual(states(store.update("t", task.revision, result.patch)), {
    a: "verified",
  });
  assert.equal(fs.readFileSync(effect, "utf8"), "once\n");
});

test("a step that didn't happen may run again", async (t) => {
  const { documents, open, restart, running } = setup(t);
  const file = path.join(documents, "Summary.txt");
  const store = open();
  const { revision } = running(store, step("save"));
  store.begin("t", revision, "save");

  const { store: next, task } = restart();
  const result = await reconcile(task, savedFile(file, "Text"));
  assert.equal(result.state, "running");
  let resumed = next.update("t", task.revision, result.patch);
  assert.deepEqual(statuses(resumed), { save: "todo" });
  resumed = next.begin("t", resumed.revision, "save");
  assert.equal(resumed.steps[0].attempts, 2);
});

test("a sensitive step needs a new approval after every crash", async (t) => {
  const { open, restart, running } = setup(t);
  let store = open();
  let { revision } = running(store, step("send"));
  store.begin("t", revision, "send", { sensitive: true, approval: "ok-1" });
  const used = ["ok-1"];
  for (const approval of ["ok-2", "ok-3"]) {
    const { store: next, task } = restart();
    const result = await reconcile(task, async (item) => {
      assert.equal(item.sensitive, true);
      return { state: "not_done", observation: "The draft is still open" };
    });
    assert.equal(result.findings[0].needs_approval, true);
    ({ revision } = next.update("t", task.revision, result.patch));
    // Leaving out "sensitive" doesn't get around it either.
    assert.throws(
      () => next.begin("t", revision, "send"),
      code("approval_required"),
    );
    for (const old of used)
      assert.throws(
        () => next.begin("t", revision, "send", { approval: old }),
        code("approval_already_used"),
      );
    next.begin("t", revision, "send", { approval });
    used.push(approval);
  }
});

test("an unclear check counts as unknown", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  const { revision } = running(store, step("a"));
  store.begin("t", revision, "a");
  const { task } = restart();
  for (const probe of [
    async () => {
      throw Error("The app closed");
    },
    async () => undefined,
    async () => ({ state: "done" }),
    async () => ({ state: "done", observation: " " }),
    async () => ({ state: "not_done" }),
    async () => ({ state: "yes", observation: "Probably" }),
    undefined,
  ]) {
    const result = await reconcile(task, probe);
    assert.equal(result.state, "awaiting_input");
    assert.equal(result.findings[0].finding, "unknown");
    assert.equal(result.patch.steps[0].state, "uncertain");
  }
});

test("only what the check saw proves a step that was uncertain", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  let { revision } = running(store, step("a"));
  ({ revision } = store.begin("t", revision, "a"));
  store.settle("t", revision, "a", {
    outcome: "uncertain",
    observation: "The dialog closed",
    evidence: [{ id: "dialog", text: "No dialog" }],
  });
  const { store: next, task } = restart();
  const asked = await reconcile(task, async () => ({}));
  const waiting = next.update("t", task.revision, asked.patch);
  assert.equal(waiting.steps[0].observation, "The dialog closed");
  const { patch } = await reconcile(waiting, async () => ({
    state: "done",
    observation: "The file exists",
  }));
  const resumed = next.update("t", waiting.revision, patch);
  const ledger = ledgerFrom(resumed);
  assert.deepEqual(ledger.eligibleEvidence(), { a: ["a-o1"] });
  assert.equal(ledger.summary()[0].observations[0].text, "The file exists");
});

test("several unknown steps make one question", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  let { revision } = running(store, step("a"), step("b"));
  ({ revision } = store.begin("t", revision, "a"));
  ({ revision } = store.settle("t", revision, "a", { outcome: "uncertain" }));
  ({ revision } = store.update("t", revision, {
    steps: [{ id: "a", reviewed: true }],
  }));
  store.begin("t", revision, "b");
  const { task } = restart();
  // The person already accepted that the first one can't be known.
  assert.deepEqual(statuses(task), { a: "closed", b: "check" });
  task.steps[0].reviewed = false;
  const { question } = await reconcile(task, async () => ({}));
  assert.match(question, /“Perform a”, “Perform b”/);
  assert.equal(question.match(/\?/g).length, 1);
});

test("an answer lets the task continue from a fresh check", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  const { revision } = running(store, step("a"), step("b", ["a"]));
  store.begin("t", revision, "a");
  const { store: next, task } = restart();
  const asked = await reconcile(task, async () => ({}));
  const waiting = next.update("t", task.revision, asked.patch);
  const result = await reconcile(waiting, async () => ({
    state: "done",
    observation: "The folder is in Documents",
  }));
  const resumed = next.update("t", waiting.revision, result.patch);
  assert.equal(resumed.state, "running");
  assert.equal(resumed.question, null);
  assert.equal(resumed.recoveries, 0);
  assert.equal(states(next.begin("t", resumed.revision, "b")).b, "started");
});

test("finished steps survive a crash between steps", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  let { revision } = running(store, step("a"), step("b", ["a"]));
  ({ revision } = store.begin("t", revision, "a"));
  store.settle("t", revision, "a", {
    outcome: "verified",
    observation: "Seen",
  });
  const { store: next, task } = restart();
  assert.deepEqual(statuses(task), { a: "done", b: "todo" });
  const result = await reconcile(task, never);
  assert.equal(result.state, "running");
  const resumed = next.update("t", task.revision, result.patch);
  assert.equal(resumed.recoveries, 1);
});

test("a crash while planning only needs a plan", async (t) => {
  const { open, restart } = setup(t);
  open().create({ id: "t", request: "Save it" });
  const { store, task } = restart();
  const result = await reconcile(task, never);
  assert.equal(result.state, "planning");
  assert.equal(store.update("t", task.revision, result.patch).plan, null);
});

test("a step that can't finish from its saved copy needs a new plan", async (t) => {
  const { open, restart, running } = setup(t);
  const long = { args: { text: "A sentence to type. ".repeat(400) } };
  const store = open();
  let { revision } = running(store, step("a"), step("type", ["a"], long));
  ({ revision } = store.begin("t", revision, "a"));
  store.settle("t", revision, "a", {
    outcome: "verified",
    observation: "Seen",
  });
  const { task } = restart();
  assert.equal((await reconcile(task, never)).state, "planning");

  // The same goes for a step that failed: it isn't simply run again.
  const other = setup(t);
  const second = other.open();
  ({ revision } = other.running(second, step("a")));
  ({ revision } = second.begin("t", revision, "a"));
  second.settle("t", revision, "a", { outcome: "failed" });
  const failed = other.restart().task;
  assert.deepEqual(statuses(failed), { a: "closed" });
  assert.equal((await reconcile(failed, never)).state, "planning");
});

test("an uncertain step that a new plan dropped is still checked", async (t) => {
  const { open, restart, running } = setup(t);
  const store = open();
  let { revision } = running(store, step("a"));
  ({ revision } = store.begin("t", revision, "a"));
  let task = store.settle("t", revision, "a", { outcome: "uncertain" });
  const { plan: next } = validatePlan(plan(step("b")), {
    ...planContext(task),
    limits: { actions: ["click"] },
  });
  task = store.update("t", task.revision, { state: "planning", plan: next });
  assert.throws(
    () => store.update("t", task.revision, { state: "running" }),
    code("recovery_required"),
  );
  const { store: later, task: found } = restart();
  assert.deepEqual(statuses(found), { a: "check", b: "todo" });
  const result = await reconcile(found, async ({ description }) => ({
    state: "not_done",
    observation: `${description} left no trace`,
  }));
  // It isn't in the plan any more, so there is nothing to run again.
  const resumed = later.update("t", found.revision, result.patch);
  assert.deepEqual(states(resumed), { a: "skipped", b: "pending" });
  assert.deepEqual(statuses(resumed), { a: "closed", b: "todo" });
  assert.equal(resumed.state, "running");
});

test("the fourth interruption asks before going on", async (t) => {
  const { open, restart, running } = setup(t);
  running(open(), step("a"));
  for (let count = 1; count <= 3; count++) {
    const { store, task } = restart();
    const result = await reconcile(task, never);
    assert.equal(result.state, "running");
    const next = store.update("t", task.revision, result.patch);
    assert.equal(next.recoveries, count);
  }
  const { store, task } = restart();
  const result = await reconcile(task, never);
  assert.equal(result.state, "awaiting_input");
  const waiting = store.update("t", task.revision, result.patch);
  assert.match(waiting.question, /continue\?$/);
  assert.equal(waiting.recoveries, 3);
  // Once someone is there, the task can go on.
  assert.equal((await reconcile(waiting, never)).state, "running");
});

test("repeating actions while running is limited in the same way", async (t) => {
  const { open, running } = setup(t);
  const store = open();
  let task = running(store, step("a"));
  const findings = [];
  for (let count = 0; count < 4; count++) {
    task = store.begin("t", task.revision, "a");
    task = store.settle("t", task.revision, "a", { outcome: "uncertain" });
    const result = await reconcile(task, async () => ({
      state: "not_done",
      observation: "Nothing changed",
    }));
    findings.push(result.state);
    task = store.update("t", task.revision, result.patch);
  }
  assert.deepEqual(findings, [
    "running",
    "running",
    "running",
    "awaiting_input",
  ]);
});

test("recovery reports damaged files and leaves settled tasks alone", (t) => {
  const { folder, open, restart } = setup(t);
  const store = open();
  for (const [id, state] of [
    ["stopped", "stopped"],
    ["paused", "paused"],
    ["waiting", "awaiting_input"],
    ["pausing", "pausing"],
    ["earlier", "interrupted"],
  ]) {
    store.create({ id, request: "Save it" });
    store.update(id, 0, { state, question: "Which one?" });
  }
  fs.writeFileSync(path.join(folder, "broken.json"), '{"id": "broken", "st');
  const { interrupted, damaged, failed } = restart();
  assert.deepEqual(interrupted.map(({ id }) => id).sort(), [
    "earlier",
    "pausing",
  ]);
  assert.ok(interrupted.every(({ state }) => state === "interrupted"));
  assert.deepEqual(damaged, [{ id: "broken", code: "damaged_task" }]);
  assert.deepEqual(failed, []);
  for (const id of ["stopped", "paused", "waiting"])
    assert.equal(open().read(id).revision, 1);
});

test("recovery goes on when one task can't be saved", (t) => {
  const { folder, open } = setup(t);
  const store = open();
  for (const id of ["a", "b"]) store.create({ id, request: "Save it" });
  const stuck = createStore(folder, {
    fs: {
      ...fs,
      renameSync(from, to) {
        if (to.endsWith("a.json")) throw Error("disk full");
        fs.renameSync(from, to);
      },
    },
  });
  const { interrupted, failed } = recover(stuck);
  assert.deepEqual(
    interrupted.map(({ id }) => id),
    ["b"],
  );
  assert.deepEqual(failed, [{ id: "a", code: "storage_unavailable" }]);
});

test("wrong citations are corrected twice, even across a restart", (t) => {
  const { open, running } = setup(t);
  const store = open();
  let task = running(store, step("a"));
  task = store.begin("t", task.revision, "a");
  task = store.settle("t", task.revision, "a", {
    outcome: "verified",
    observation: "The file exists",
  });
  const claim = (change) => ({
    conclusion: "Done",
    requirements: [
      {
        requirement_id: "r1",
        status: "satisfied",
        reason: "Observed",
        evidence: [{ step_id: "a", observation_id: "invented" }],
        ...change,
      },
    ],
  });
  const review = (assessment) =>
    reviewAssessment(task, assessment, ledgerFrom(task));
  const steps = [];
  for (let count = 0; count < 3; count++) {
    const result = review(claim());
    steps.push(result.next);
    assert.deepEqual(result.feedback, {
      completion_gaps: ["unsupported_evidence"],
      requirement_ids: ["r1"],
      rejected_evidence: [
        { requirement_id: "r1", step_id: "a", observation_id: "invented" },
      ],
      eligible_evidence: { a: ["a-o1"] },
    });
    open().update("t", task.revision, result.patch);
    task = open().read("t");
  }
  assert.deepEqual(steps, ["correct", "correct", "pause"]);
  assert.equal(task.state, "paused");
  assert.equal(task.reason, "assessment_evidence_invalid");
  assert.deepEqual(states(task), { a: "verified" });

  // Unfinished work needs a plan, not better citations.
  task = open().update("t", task.revision, { state: "running" });
  const unmet = review(claim({ status: "unmet", evidence: [] }));
  assert.equal(unmet.next, "replan");
  assert.equal(
    open().update("t", task.revision, unmet.patch).reason,
    "unmet_requirement",
  );
});
