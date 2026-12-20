// Adapted from NVIDIA Open Computer Agent (NOCA), agent/src/noca_agent/store.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: one small private JSON file per task instead of SQLite, with step states.

const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { BRIEF, EVIDENCE, compact, outcomes, redact } = require("./ledger");
const { identifier } = require("./plan");

const format = 1;
const terminal = new Set(["succeeded", "failed", "stopped"]);
const active = new Set(["planning", "running", "pausing"]);
const transitions = {
  planning: [
    "running",
    "pausing",
    "paused",
    "awaiting_input",
    "failed",
    "stopped",
    "interrupted",
  ],
  running: [
    "planning",
    "pausing",
    "paused",
    "awaiting_input",
    "succeeded",
    "failed",
    "stopped",
    "interrupted",
  ],
  pausing: ["paused", "awaiting_input", "stopped", "interrupted"],
  paused: [
    "planning",
    "running",
    "pausing",
    "awaiting_input",
    "failed",
    "stopped",
    "interrupted",
  ],
  awaiting_input: [
    "planning",
    "running",
    "pausing",
    "paused",
    "failed",
    "stopped",
    "interrupted",
  ],
  interrupted: ["planning", "running", "awaiting_input", "failed", "stopped"],
  succeeded: [],
  failed: [],
  stopped: [],
};

// Only begin() moves a step to "started". Going back to "pending" or "skipped"
// means a check showed that the step never happened.
const stepMoves = {
  pending: ["skipped", "blocked"],
  started: [...outcomes, "pending", "skipped"],
  uncertain: ["verified", "failed", "pending", "skipped"],
  verified: [],
  blocked: [],
  failed: [],
  skipped: [],
};

function storeError(code) {
  return Object.assign(Error(code), {
    name: "StoreError",
    code,
    // Read the task again and retry; nothing was written.
    retryable: code === "stale_revision",
  });
}

const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isText = (value) => typeof value === "string" && value.trim() !== "";
const asText = (value) =>
  typeof value === "string" ? value : (JSON.stringify(redact(value)) ?? "");
const brief = (value, limit = BRIEF) =>
  value == null ? "" : compact(asText(value), limit).trim();

const record = (task, id) => task.steps.find((step) => step.id === id);
const planned = (task, id) => task.plan?.steps.find((step) => step.id === id);
// What a step was meant to do. Steps an earlier plan tried keep their own copy.
const definition = (task, id) => planned(task, id) || record(task, id)?.step;
const states = (task) =>
  Object.fromEntries(task.steps.map(({ id, state }) => [id, state]));
// A step that may have happened and that nobody has looked at yet.
const unresolved = (task) =>
  task.steps.filter(
    ({ state, reviewed }) =>
      state === "started" || (state === "uncertain" && !reviewed),
  );

// The history validatePlan needs to judge a replacement plan.
const planContext = (task) => ({
  attempted: new Set(
    task.steps.filter(({ attempts }) => attempts).map(({ id }) => id),
  ),
  previous: {
    plan: task.plan,
    states: states(task),
    retired: task.steps.filter(({ step }) => step).map(({ step }) => step),
  },
  evidence: Object.fromEntries(
    task.steps
      .filter(({ state }) => state === "verified")
      .map(({ id, observation, evidence }) => [
        id,
        [...(observation ? [observation] : []), ...evidence],
      ]),
  ),
});

// A file that isn't exactly what this store writes can't be trusted to say what
// happened, least of all that a task finished.
function intact(task, id) {
  return (
    isObject(task) &&
    task.format === format &&
    task.id === id &&
    isCount(task.revision) &&
    isCount(task.recoveries) &&
    isCount(task.corrections) &&
    typeof task.request === "string" &&
    typeof task.state === "string" &&
    Object.hasOwn(transitions, task.state) &&
    (task.state !== "succeeded" || Boolean(task.final)) &&
    Array.isArray(task.used_approvals) &&
    Array.isArray(task.steps) &&
    task.steps.every(
      (step) =>
        isObject(step) &&
        identifier.test(step.id) &&
        typeof step.state === "string" &&
        Object.hasOwn(stepMoves, step.state) &&
        isCount(step.attempts) &&
        Array.isArray(step.evidence),
    ) &&
    (task.plan === null ||
      (Array.isArray(task.plan?.steps) &&
        task.plan.steps.every(
          (step) =>
            isObject(step) &&
            Array.isArray(step.depends_on) &&
            record(task, step.id),
        )))
  );
}

// Returns the steps that can run from the text given here. A shortened copy read
// back from the disk and handed in again isn't the whole step.
function savePlan(task, plan, held = new Set()) {
  if (!Array.isArray(plan?.steps)) throw storeError("invalid_patch");
  const steps = plan.steps.map((step) => {
    const args = compact(step.args || {}, EVIDENCE);
    return { ...compact(step, 500), args };
  });
  const kept = new Map(task.steps.map((item) => [item.id, item]));
  const old = new Map(task.steps.map(({ id }) => [id, definition(task, id)]));
  const whole = new Set();
  const next = plan.steps.map((step, index) => {
    const before = kept.get(step.id);
    if (step.reuse ? before?.state !== "verified" : before?.attempts)
      throw storeError(
        step.reuse ? "invalid_result_reuse" : "step_id_already_attempted",
      );
    if (step.reuse) {
      const { step: copy, ...rest } = before;
      return rest;
    }
    // Long or private text isn't stored, so after a restart this step can be
    // checked but not carried out from the saved copy.
    const saved = JSON.stringify(steps[index].args);
    const changed = saved !== JSON.stringify(step.args || {});
    const copied =
      before?.cut && saved === JSON.stringify(old.get(step.id)?.args);
    const cut = changed || copied;
    if (changed || !cut || held.has(step.id)) whole.add(step.id);
    return {
      id: step.id,
      state: "pending",
      attempts: 0,
      observation: "",
      evidence: [],
      ...(cut && { cut }),
    };
  });
  const current = new Set(plan.steps.map(({ id }) => id));
  // Dropping a step from the plan doesn't undo what it did.
  const retired = task.steps
    .filter(({ id, attempts }) => attempts && !current.has(id))
    .map((item) => ({
      ...item,
      state: item.state === "pending" ? "skipped" : item.state,
      step: old.get(item.id),
    }));
  task.plan = { ...compact(plan, 500), steps };
  task.steps = [...retired, ...next];
  task.corrections = 0;
  return whole;
}

function moveStep(task, change, at) {
  const step = isObject(change) && record(task, change.id);
  if (!step) throw storeError("unknown_step");
  const { state = step.state, observation, evidence, reviewed } = change;
  const noted = brief(observation);
  const proof = (evidence || [])
    .map((item, index) => {
      const { id, text, ...rest } = isObject(item) ? item : { text: item };
      return {
        id: brief(id, 160) || `${step.id}-e${index + 1}`,
        text: brief(text ?? (Object.keys(rest).length ? rest : "")),
      };
    })
    .filter(({ text }) => text)
    .slice(-10);
  if (state !== step.state) {
    if (!stepMoves[step.state].includes(state))
      throw storeError("invalid_step_transition");
    // Success needs proof, and so does the claim that it's safe to run again.
    const needsProof =
      state === "verified" || (step.state !== "pending" && state === "pending");
    if (needsProof && !noted && !proof.length)
      throw storeError("missing_evidence");
    step.state = state;
    step.settled = at;
    delete step.reviewed;
    // What was noted while the result was unclear doesn't prove it.
    if (state === "verified") {
      step.observation = "";
      step.evidence = [];
    }
  }
  if (observation !== undefined) step.observation = noted;
  if (evidence !== undefined) step.evidence = proof;
  // The person accepted that this can't be known. It still never runs again.
  if (reviewed && step.state === "uncertain") step.reviewed = true;
}

const patchFields = new Set([
  "state",
  "reason",
  "plan",
  "steps",
  "question",
  "final",
  "recoveries",
  "corrections",
]);

// Task checkpoints that survive a crash. Every call finishes before it returns,
// so a step is on disk as started before its action can begin.
function createStore(
  folder,
  { now = Date.now, fs = require("node:fs"), attempts: maxAttempts = 72 } = {},
) {
  // Steps whose full text this run of the app has seen. See savePlan's cut.
  const whole = new Map();

  const fileOf = (id) => {
    if (typeof id !== "string" || !identifier.test(id))
      throw storeError("invalid_task_id");
    return path.join(folder, id + ".json");
  };

  // Write beside the old file and swap, so a crash leaves one or the other.
  function write(task) {
    const file = fileOf(task.id);
    const text = JSON.stringify(redact(task));
    // Never replace a good file with one that couldn't be read back.
    if (!intact(JSON.parse(text), task.id)) throw storeError("invalid_patch");
    const next = `${file}.${randomUUID()}.tmp`;
    let handle;
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      handle = fs.openSync(next, "wx", 0o600);
      fs.writeFileSync(handle, text);
      fs.fsyncSync(handle);
      fs.closeSync(handle);
      handle = undefined;
      fs.renameSync(next, file);
    } catch {
      try {
        if (handle !== undefined) fs.closeSync(handle);
        fs.rmSync(next, { force: true });
      } catch {}
      throw storeError("storage_unavailable");
    }
    // The swap itself also has to reach the disk. Some systems can't do this.
    try {
      const directory = fs.openSync(folder, "r");
      try {
        fs.fsyncSync(directory);
      } finally {
        fs.closeSync(directory);
      }
    } catch {}
    return JSON.parse(text);
  }

  function read(id) {
    const file = fileOf(id);
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      throw storeError(
        error.code === "ENOENT" ? "task_not_found" : "storage_unavailable",
      );
    }
    let task;
    try {
      task = JSON.parse(text);
    } catch {}
    if (!intact(task, id)) throw storeError("damaged_task");
    return task;
  }

  function change(id, expectedRevision, edit) {
    const task = read(id);
    if (terminal.has(task.state)) throw storeError("terminal_task");
    if (task.revision !== expectedRevision) throw storeError("stale_revision");
    const at = now();
    edit(task, at);
    task.revision++;
    task.updated = at;
    return write(task);
  }

  function create({ id = `task-${randomUUID()}`, request } = {}) {
    const file = fileOf(id);
    if (!isText(request)) throw storeError("missing_request");
    if (fs.existsSync(file)) throw storeError("task_exists");
    const at = now();
    return write({
      format,
      id,
      revision: 0,
      state: "planning",
      reason: "",
      request: brief(request, EVIDENCE),
      plan: null,
      steps: [],
      question: null,
      final: null,
      recoveries: 0,
      corrections: 0,
      used_approvals: [],
      created: at,
      updated: at,
    });
  }

  function update(id, expectedRevision, patch) {
    if (
      !isObject(patch) ||
      Object.keys(patch).some((name) => !patchFields.has(name))
    )
      throw storeError("invalid_patch");
    const { plan, steps = [], question, final } = patch;
    if (patch.state === "succeeded" && !final)
      throw storeError("missing_final_result");
    let held;
    const saved = change(id, expectedRevision, (task, at) => {
      const from = task.state;
      const to = patch.state ?? from;
      if (to !== from && !transitions[from].includes(to))
        throw storeError("invalid_transition");
      for (const item of steps) moveStep(task, item, at);
      if (plan) held = savePlan(task, plan, whole.get(id));
      for (const name of ["recoveries", "corrections"]) {
        if (patch[name] === undefined) continue;
        if (!isCount(patch[name])) throw storeError("invalid_patch");
        task[name] = patch[name];
      }
      // Nothing new runs while an earlier action may or may not have happened.
      if (to === "running" && from !== to && unresolved(task).length)
        throw storeError("recovery_required");
      if (
        to === "succeeded" &&
        (unresolved(task).length ||
          task.plan?.steps.some(
            (step) =>
              !["verified", "skipped"].includes(record(task, step.id).state),
          ))
      )
        throw storeError("unfinished_steps");
      if (to === "awaiting_input") {
        if (isText(question)) task.question = brief(question, 1000);
        else if (from !== to) throw storeError("missing_question");
      } else task.question = null;
      // Nobody will settle this step now, so don't leave it looking busy.
      if (terminal.has(to))
        for (const step of task.steps)
          if (step.state === "started") step.state = "uncertain";
      if (final) task.final = compact(final, 1000);
      if (patch.reason !== undefined) task.reason = brief(patch.reason);
      else if (to !== from) task.reason = "";
      task.state = to;
    });
    if (held) whole.set(id, held);
    return saved;
  }

  // Call this before the action and wait for it to return. After a crash, a
  // started step is one that may have happened.
  function begin(
    id,
    expectedRevision,
    stepId,
    { sensitive = false, approval } = {},
  ) {
    return change(id, expectedRevision, (task, at) => {
      if (task.state !== "running") throw storeError("not_running");
      const step = record(task, stepId);
      const plan = planned(task, stepId);
      if (!step || !plan) throw storeError("unknown_step");
      if (step.state !== "pending")
        throw storeError("step_id_already_attempted");
      if (unresolved(task).length) throw storeError("unresolved_step");
      if (plan.depends_on.some((id) => record(task, id)?.state !== "verified"))
        throw storeError("dependencies_not_met");
      if (step.cut && !whole.get(id)?.has(stepId))
        throw storeError("incomplete_step");
      const tried = task.steps.reduce((sum, item) => sum + item.attempts, 0);
      if (tried >= maxAttempts) throw storeError("step_budget_exhausted");
      if (sensitive || step.sensitive || plan.sensitive) {
        // Each approval covers one attempt. Remembering it on disk keeps a
        // restart from using it twice.
        if (!isText(approval)) throw storeError("approval_required");
        const used = brief(approval, 200);
        if (task.used_approvals.includes(used))
          throw storeError("approval_already_used");
        task.used_approvals.push(used);
        step.sensitive = true;
      }
      step.state = "started";
      step.attempts++;
      step.started = at;
      step.observation = "";
      step.evidence = [];
      delete step.settled;
    });
  }

  function settle(
    id,
    expectedRevision,
    stepId,
    { outcome, observation, evidence } = {},
  ) {
    if (!outcomes.includes(outcome)) throw storeError("invalid_outcome");
    return change(id, expectedRevision, (task, at) => {
      if (record(task, stepId)?.state !== "started")
        throw storeError("step_not_started");
      moveStep(task, { id: stepId, state: outcome, observation, evidence }, at);
    });
  }

  function names() {
    try {
      return fs.readdirSync(folder);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw storeError("storage_unavailable");
    }
  }

  // Newest first. One unreadable file must not hide the others.
  function list() {
    const tasks = [];
    const damaged = [];
    for (const name of names()) {
      const id = name.slice(0, -".json".length);
      if (!name.endsWith(".json") || !identifier.test(id)) continue;
      try {
        const { state, revision, request, created, updated } = read(id);
        tasks.push({ id, state, revision, request, created, updated });
      } catch (error) {
        damaged.push({ id, code: error.code });
      }
    }
    tasks.sort((a, b) => b.updated - a.updated || (a.id < b.id ? -1 : 1));
    return { tasks, damaged };
  }

  function remove(id) {
    const file = fileOf(id);
    const existed = fs.existsSync(file);
    try {
      fs.rmSync(file, { force: true });
    } catch {
      throw storeError("storage_unavailable");
    }
    whole.delete(id);
    return existed;
  }

  // Forget old finished tasks. Unfinished ones stay, however old, because they
  // may be the only record of something that half happened.
  function prune(keep = 20) {
    for (const name of names())
      if (/\.json\.[0-9a-f-]{36}\.tmp$/.test(name))
        try {
          fs.rmSync(path.join(folder, name), { force: true });
        } catch {}
    return list()
      .tasks.slice(keep)
      .filter(({ id, state }) => terminal.has(state) && remove(id))
      .map(({ id }) => id);
  }

  return { begin, create, list, prune, read, remove, settle, update };
}

module.exports = {
  active,
  createStore,
  definition,
  planContext,
  states,
  terminal,
  transitions,
  unresolved,
};
