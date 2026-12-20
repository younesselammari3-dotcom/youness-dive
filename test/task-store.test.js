// Adapted from NVIDIA Open Computer Agent (NOCA), agent/tests/test_store.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: tests task files instead of SQLite, and the order of writes around each step.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createStore,
  planContext,
  states,
  unresolved,
} = require("../app/dive/task/store");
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
const code = (expected) => (error) =>
  error.name === "StoreError" && error.code === expected;

function setup(t, options) {
  const folder = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "dive-tasks-")),
    "tasks",
  );
  t.after(() =>
    fs.rmSync(path.dirname(folder), { recursive: true, force: true }),
  );
  let time = 0;
  const open = (more) =>
    createStore(folder, { now: () => ++time, ...options, ...more });
  const store = open();
  return {
    folder,
    open,
    store,
    file: (id) => path.join(folder, id + ".json"),
    running(id, ...steps) {
      const { revision } = store.create({ id, request: "Save the report" });
      return store.update(id, revision, {
        state: "running",
        plan: plan(...steps),
      });
    },
  };
}

// These tests don't simulate a power cut, so skip the slow flush to the disk.
const quick = { fs: { ...fs, fsyncSync() {} } };

test("a task is one private file that a new store can read", (t) => {
  const { folder, open, store, file } = setup(t);
  const task = store.create({ id: "t", request: "Save the report" });
  assert.equal(task.state, "planning");
  assert.equal(task.revision, 0);
  assert.deepEqual([task.created, task.updated], [1, 1]);
  const next = store.update("t", 0, {
    state: "running",
    plan: plan(step("a")),
  });
  assert.equal(next.revision, 1);
  assert.equal(next.created, 1);
  assert.ok(next.updated > 1);
  assert.deepEqual(states(next), { a: "pending" });
  assert.deepEqual(fs.readdirSync(folder), ["t.json"]);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file("t")).mode & 0o777, 0o600);
  assert.deepEqual(open().read("t"), next);
  assert.match(store.create({ request: "Another" }).id, /^task-[0-9a-f-]{36}$/);
});

test("task ids can't leave the folder", (t) => {
  const { store } = setup(t);
  for (const id of ["../t", "a/b", "", ".hidden", "a".repeat(129), 4])
    for (const call of [
      () => store.create({ id, request: "Save" }),
      () => store.read(id),
      () => store.remove(id),
    ])
      assert.throws(call, code("invalid_task_id"));
  assert.throws(() => store.read("t"), code("task_not_found"));
  assert.throws(() => store.create({ id: "t" }), code("missing_request"));
  store.create({ id: "t", request: "Save" });
  assert.throws(
    () => store.create({ id: "t", request: "Save" }),
    code("task_exists"),
  );
});

test("every pair of states follows the transition contract", (t) => {
  const { store, file } = setup(t, quick);
  // An independent table: finished tasks never change, success only follows
  // running, and a pausing task can't jump back into work.
  const allowed = {
    planning:
      "planning running pausing paused awaiting_input failed stopped interrupted",
    running:
      "running planning pausing paused awaiting_input succeeded failed stopped interrupted",
    pausing: "pausing paused awaiting_input stopped interrupted",
    paused:
      "paused planning running pausing awaiting_input failed stopped interrupted",
    awaiting_input:
      "awaiting_input planning running pausing paused failed stopped interrupted",
    interrupted: "interrupted planning running awaiting_input failed stopped",
    succeeded: "",
    failed: "",
    stopped: "",
  };
  store.create({ id: "t", request: "Save" });
  const original = store.read("t");
  for (const from of Object.keys(allowed))
    for (const to of Object.keys(allowed)) {
      const before = { ...original, state: from, final: { conclusion: "x" } };
      fs.writeFileSync(file("t"), JSON.stringify(before));
      const patch = { state: to, question: "Which one?", final: { done: 1 } };
      const change = () => store.update("t", 0, patch);
      if (allowed[from].split(" ").includes(to)) {
        assert.equal(change().state, to);
        assert.equal(store.read("t").revision, 1);
      } else {
        assert.throws(
          change,
          code(allowed[from] ? "invalid_transition" : "terminal_task"),
          `${from} to ${to}`,
        );
        assert.deepEqual(store.read("t"), before);
      }
    }
  fs.writeFileSync(file("t"), JSON.stringify(original));
  assert.throws(
    () => store.update("t", 0, { state: "done" }),
    code("invalid_transition"),
  );
  assert.throws(
    () => store.update("t", 0, { state: "constructor" }),
    code("invalid_transition"),
  );
});

test("a stale revision changes nothing", (t) => {
  const { store, running } = setup(t, quick);
  const { revision } = running("t", step("a"));
  const before = store.begin("t", revision, "a");
  for (const call of [
    () => store.update("t", revision, { state: "paused" }),
    () => store.begin("t", revision, "a"),
    () => store.settle("t", revision, "a", { outcome: "failed" }),
    () => store.update("t", undefined, { state: "paused" }),
  ])
    assert.throws(
      call,
      (error) => code("stale_revision")(error) && error.retryable,
    );
  assert.deepEqual(store.read("t"), before);
});

test("success needs a result and finished steps", (t) => {
  const { store, running } = setup(t, quick);
  let { revision } = running("t", step("a"), step("b"));
  const succeed = (final) =>
    store.update("t", revision, { state: "succeeded", final });
  const final = { conclusion: "Saved to Downloads" };
  assert.throws(() => succeed(), code("missing_final_result"));
  assert.throws(() => succeed(final), code("unfinished_steps"));
  ({ revision } = store.begin("t", revision, "a"));
  assert.throws(() => succeed(final), code("unfinished_steps"));
  ({ revision } = store.settle("t", revision, "a", {
    outcome: "verified",
    observation: "Seen",
  }));
  assert.throws(() => succeed(final), code("unfinished_steps"));
  ({ revision } = store.update("t", revision, {
    steps: [{ id: "b", state: "skipped" }],
  }));
  const done = succeed(final);
  assert.deepEqual(done.final, final);
  // A late result can't reopen it.
  assert.throws(
    () => store.settle("t", done.revision, "a", { outcome: "failed" }),
    code("terminal_task"),
  );
});

test("waiting for the person always has a question", (t) => {
  const { store, running } = setup(t, quick);
  const { revision } = running("t", step("a"));
  const wait = (question) =>
    store.update("t", revision, { state: "awaiting_input", question });
  assert.throws(() => wait(), code("missing_question"));
  assert.throws(() => wait(" "), code("missing_question"));
  const waiting = wait("Which report?");
  assert.equal(waiting.question, "Which report?");
  const next = store.update("t", waiting.revision, { state: "running" });
  assert.equal(next.question, null);
  assert.throws(
    () => store.update("t", next.revision, { status: "running" }),
    code("invalid_patch"),
  );
});

test("a step is on disk as started before its action can begin", (t) => {
  const { open, running } = setup(t);
  const { revision } = running("t", step("a"), step("b", ["a"]));
  const store = open();
  assert.throws(
    () => store.begin("t", revision, "b"),
    code("dependencies_not_met"),
  );
  assert.throws(() => store.begin("t", revision, "c"), code("unknown_step"));
  const started = store.begin("t", revision, "a");
  assert.equal(states(open().read("t")).a, "started");
  assert.throws(
    () => store.begin("t", started.revision, "a"),
    code("step_id_already_attempted"),
  );
  for (const [result, expected] of [
    [{ outcome: "done" }, "invalid_outcome"],
    [{ outcome: "verified" }, "missing_evidence"],
    [
      { outcome: "verified", observation: " ", evidence: [] },
      "missing_evidence",
    ],
    [{ outcome: "verified", evidence: [{}, " "] }, "missing_evidence"],
  ])
    assert.throws(
      () => store.settle("t", started.revision, "a", result),
      code(expected),
    );
  const settled = store.settle("t", started.revision, "a", {
    outcome: "verified",
    observation: "The folder is open",
    evidence: [{ id: "a-o2", text: "Downloads" }, { path: "/tmp/a" }, "Seen"],
  });
  const { observation, evidence, attempts } = settled.steps[0];
  assert.equal(observation, "The folder is open");
  assert.equal(attempts, 1);
  assert.deepEqual(evidence, [
    { id: "a-o2", text: "Downloads" },
    { id: "a-e2", text: '{"path":"/tmp/a"}' },
    { id: "a-e3", text: "Seen" },
  ]);
  assert.throws(
    () => store.settle("t", settled.revision, "a", { outcome: "failed" }),
    code("step_not_started"),
  );
  assert.equal(states(store.begin("t", settled.revision, "b")).b, "started");
});

test("nothing new runs while an earlier action is unresolved", (t) => {
  const { store, running } = setup(t, quick);
  let { revision } = running("t", step("a"), step("b"));
  ({ revision } = store.begin("t", revision, "a"));
  assert.throws(() => store.begin("t", revision, "b"), code("unresolved_step"));
  const task = store.settle("t", revision, "a", { outcome: "uncertain" });
  ({ revision } = task);
  assert.deepEqual(
    unresolved(task).map(({ id }) => id),
    ["a"],
  );
  assert.throws(() => store.begin("t", revision, "b"), code("unresolved_step"));
  ({ revision } = store.update("t", revision, { state: "paused" }));
  assert.throws(
    () => store.update("t", revision, { state: "running" }),
    code("recovery_required"),
  );
  // Saying it's safe to run again takes a check, not just a new state.
  const again = { id: "a", state: "pending" };
  assert.throws(
    () => store.update("t", revision, { steps: [again] }),
    code("missing_evidence"),
  );
  assert.throws(
    () =>
      store.update("t", revision, { steps: [{ id: "a", state: "started" }] }),
    code("invalid_step_transition"),
  );
  ({ revision } = store.update("t", revision, {
    state: "running",
    steps: [{ ...again, observation: "There is no file" }],
  }));
  assert.equal(store.begin("t", revision, "a").steps[0].attempts, 2);
});

test("a person can move on from a step that can't be checked", (t) => {
  const { store, running } = setup(t, quick);
  let { revision } = running("t", step("a"), step("b"));
  ({ revision } = store.begin("t", revision, "a"));
  ({ revision } = store.settle("t", revision, "a", { outcome: "uncertain" }));
  ({ revision } = store.update("t", revision, {
    steps: [{ id: "a", reviewed: true }],
  }));
  assert.throws(
    () => store.begin("t", revision, "a"),
    code("step_id_already_attempted"),
  );
  assert.equal(states(store.begin("t", revision, "b")).b, "started");
});

test("begin only works for a running task", (t) => {
  const { store, running } = setup(t, quick);
  const { revision } = running("t", step("a"));
  const paused = store.update("t", revision, { state: "paused" });
  assert.throws(
    () => store.begin("t", paused.revision, "a"),
    code("not_running"),
  );
  const stopped = store.update("t", paused.revision, { state: "stopped" });
  assert.throws(
    () => store.begin("t", stopped.revision, "a"),
    code("terminal_task"),
  );
});

test("stopping during a step records that its result is unknown", (t) => {
  const { store, running } = setup(t, quick);
  let { revision } = running("t", step("a"));
  ({ revision } = store.begin("t", revision, "a"));
  const stopped = store.update("t", revision, { state: "stopped" });
  assert.deepEqual(states(stopped), { a: "uncertain" });
});

test("each approval covers one attempt at one sensitive step", (t) => {
  const { open, running } = setup(t, quick);
  let { revision } = running("t", step("a"), step("b"));
  const store = open();
  const begin = (id, options) => store.begin("t", revision, id, options);
  assert.throws(
    () => begin("a", { sensitive: true }),
    code("approval_required"),
  );
  ({ revision } = begin("a", { sensitive: true, approval: "ok-1" }));
  ({ revision } = store.settle("t", revision, "a", {
    outcome: "verified",
    observation: "Sent",
  }));
  assert.throws(
    () => begin("b", { sensitive: true, approval: "ok-1" }),
    code("approval_already_used"),
  );
  begin("b", { sensitive: true, approval: "ok-2" });
});

test("the number of attempts is limited across plans", (t) => {
  const { store } = setup(t, { ...quick, attempts: 2 });
  let { revision } = store.create({ id: "t", request: "Save" });
  for (const id of ["a", "b", "c"]) {
    ({ revision } = store.update("t", revision, {
      state: "running",
      plan: plan(step(id)),
    }));
    if (id === "c") break;
    ({ revision } = store.begin("t", revision, id));
    ({ revision } = store.settle("t", revision, id, { outcome: "failed" }));
  }
  assert.throws(
    () => store.begin("t", revision, "c"),
    code("step_budget_exhausted"),
  );
});

test("a new plan keeps what earlier steps did", (t) => {
  const { store, running } = setup(t, quick);
  let { revision } = running(
    "t",
    step("a"),
    step("b", ["a"]),
    step("c", ["b"]),
  );
  ({ revision } = store.begin("t", revision, "a"));
  ({ revision } = store.settle("t", revision, "a", {
    outcome: "verified",
    observation: "Open",
  }));
  ({ revision } = store.begin("t", revision, "b"));
  let task = store.settle("t", revision, "b", {
    outcome: "failed",
    observation: "The button is missing",
  });
  const propose = (...steps) =>
    validatePlan(plan(...steps), {
      ...planContext(task),
      limits: { actions: ["click"] },
    });
  const reused = { id: "a", reuse: true };
  assert.equal(
    propose(reused, step("again", ["a"], { args: { text: "b" } })).code,
    "unchanged_failed_plan",
  );
  assert.equal(
    propose(step("b", [], { args: { text: "x" } })).code,
    "step_id_already_attempted",
  );
  const next = propose(reused, step("menu", ["a"]));
  assert.equal(next.ok, true, next.message);
  task = store.update("t", task.revision, { plan: next.plan });
  assert.deepEqual(states(task), {
    a: "verified",
    b: "failed",
    menu: "pending",
  });
  const failed = task.steps.find(({ id }) => id === "b");
  assert.equal(failed.step.description, "Perform b");
  assert.equal(failed.observation, "The button is missing");
  // The validator normally refuses these first. The store doesn't rely on it.
  for (const [steps, expected] of [
    [[step("b")], "step_id_already_attempted"],
    [[{ ...step("b"), reuse: true }], "invalid_result_reuse"],
  ])
    assert.throws(
      () => store.update("t", task.revision, { plan: plan(...steps) }),
      code(expected),
    );
  // A step two plans back can still be reused, and still can't be repeated.
  task = store.update("t", task.revision, { plan: plan(step("other")) });
  assert.equal(propose(reused, step("last", ["a"])).ok, true);
  assert.equal(
    propose(step("again", [], { args: { text: "b" } })).code,
    "unchanged_failed_plan",
  );
});

test("keys, pictures, sound and long text never reach the disk", (t) => {
  const { open, store, file } = setup(t, quick);
  const picture = Buffer.alloc(600, "picture").toString("base64");
  const apiKey = "sk-" + "a1B2".repeat(8);
  const document = "A sentence from the report. ".repeat(400);
  let { revision } = store.create({
    id: "t",
    request: `Use ${apiKey} on data:image/png;base64,${picture}. ${document}`,
  });
  const args = {
    text: document,
    apiKey,
    screenshot: picture,
    audio: Buffer.from("sound"),
    path: "/tmp/Report.txt",
  };
  ({ revision } = store.update("t", revision, {
    state: "running",
    plan: plan(step("a", [], { args }), step("b")),
  }));
  ({ revision } = store.begin("t", revision, "a"));
  const task = store.settle("t", revision, "a", {
    outcome: "uncertain",
    observation: { seen: document, frame: picture },
    evidence: [{ id: "x", text: picture }, document],
  });
  const text = fs.readFileSync(file("t"), "utf8");
  assert.ok(text.length < 9000, String(text.length));
  for (const secret of [apiKey, picture.slice(0, 60), document.slice(0, 2100)])
    assert.equal(text.includes(secret), false);
  assert.equal(task.plan.steps[0].args.path, "/tmp/Report.txt");
  assert.ok(task.steps[0].observation.length <= 240);
  assert.equal(task.steps[0].cut, true);
  assert.equal(task.steps[1].cut, undefined);
  assert.deepEqual(open().read("t"), task);
});

test("a shortened step can't run from its saved copy", (t) => {
  const { open, running } = setup(t, quick);
  const long = { args: { text: "A sentence to type. ".repeat(400) } };
  const { revision } = running("t", step("a", [], long), step("b"));
  const restarted = open();
  const task = restarted.read("t");
  const begin = (store, at, id) => states(store.begin("t", at, id))[id];
  assert.throws(() => begin(restarted, revision, "a"), code("incomplete_step"));
  // Handing the saved copy back as a plan doesn't make it whole again.
  const copied = restarted.update("t", revision, { plan: task.plan });
  assert.throws(
    () => begin(restarted, copied.revision, "a"),
    code("incomplete_step"),
  );
  const whole = restarted.update("t", copied.revision, {
    plan: plan(step("a", [], long)),
  });
  assert.equal(begin(restarted, whole.revision, "a"), "started");
});

test("a failed write keeps the last good checkpoint", (t) => {
  const { folder, open, running } = setup(t);
  const before = running("t", step("a"));
  for (const method of [
    "openSync",
    "writeFileSync",
    "fsyncSync",
    "renameSync",
  ]) {
    const broken = { ...fs, [method]: () => assert.fail("disk full") };
    assert.throws(
      () => open({ fs: broken }).begin("t", before.revision, "a"),
      code("storage_unavailable"),
      method,
    );
    assert.deepEqual(open().read("t"), before);
    assert.deepEqual(fs.readdirSync(folder), ["t.json"]);
  }
  open().begin("t", before.revision, "a");
});

test("damaged files are reported and skipped", (t) => {
  const { folder, store, file, running } = setup(t, quick);
  const good = running("good", step("a"));
  const text = fs.readFileSync(file("good"), "utf8");
  const change = (patch) => JSON.stringify({ ...JSON.parse(text), ...patch });
  const contents = {
    half: text.slice(0, text.length / 2),
    empty: "",
    nothing: "null",
    list: "[]",
    other: text, // The id inside doesn't match the file name.
    unproven: change({ id: "unproven", state: "succeeded" }),
    unknown: change({ id: "unknown", state: "finished" }),
    newer: change({ id: "newer", format: 2 }),
    stepless: change({ id: "stepless", steps: [] }),
    strange: change({ id: "strange", steps: [{ id: "a", state: "ok" }] }),
  };
  for (const [id, content] of Object.entries(contents))
    fs.writeFileSync(file(id), content);
  fs.mkdirSync(file("folder"));
  // A crash in the middle of a write leaves one of these beside the good file.
  const leftover = `good.json.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(path.join(folder, leftover), text.slice(0, 40));
  const { tasks, damaged } = store.list();
  assert.deepEqual(
    tasks.map(({ id, state, revision }) => ({ id, state, revision })),
    [{ id: "good", state: "running", revision: good.revision }],
  );
  assert.deepEqual(
    damaged.map(({ id }) => id).sort(),
    [...Object.keys(contents), "folder"].sort(),
  );
  for (const id of Object.keys(contents)) {
    assert.throws(() => store.read(id), code("damaged_task"), id);
    assert.throws(
      () => store.update(id, 1, { state: "paused" }),
      code("damaged_task"),
    );
    assert.equal(fs.readFileSync(file(id), "utf8"), contents[id]);
  }
  store.prune();
  assert.equal(fs.existsSync(path.join(folder, leftover)), false);
  assert.equal(store.remove("half"), true);
  assert.equal(store.remove("half"), false);
});

test("a missing folder is an empty list", (t) => {
  const { folder, store } = setup(t);
  assert.deepEqual(store.list(), { tasks: [], damaged: [] });
  assert.deepEqual(store.prune(), []);
  assert.equal(fs.existsSync(folder), false);
});

test("pruning forgets old finished tasks only", (t) => {
  const { store } = setup(t, quick);
  for (let index = 0; index < 25; index++) {
    const id = `t${index}`;
    store.create({ id, request: "Save" });
    // The two oldest never finished.
    if (index > 1) store.update(id, 0, { state: "stopped" });
  }
  assert.deepEqual(store.prune(), ["t4", "t3", "t2"]);
  assert.equal(store.list().tasks.length, 22);
  assert.deepEqual(store.prune(), []);
  store.prune(0);
  assert.deepEqual(
    store.list().tasks.map(({ id }) => id),
    ["t1", "t0"],
  );
});
