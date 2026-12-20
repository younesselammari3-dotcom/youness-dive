// Adapted from NVIDIA Open Computer Agent (NOCA), agent/src/noca_agent/orchestrator.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: checks each uncertain Mac action with a local probe before asking the person.

const { completionErrors, createLedger, outcomes } = require("./ledger");
const { active, definition } = require("./store");

// Interruptions a task may get past on its own before it asks for help.
const maxRecoveries = 3;
// Chances to fix the evidence cited for a finished task.
const maxCorrections = 2;
// Gaps in the citations rather than in the work.
const correctable = new Set([
  "requirement_coverage",
  "missing_evidence",
  "unsupported_evidence",
]);

// Run once on launch, before anything else uses the store. No task can still be
// running then, whatever its file says.
function recover(store) {
  const { tasks, damaged } = store.list();
  const interrupted = [];
  const failed = [];
  for (const { id, state, revision } of tasks) {
    if (state !== "interrupted" && !active.has(state)) continue;
    try {
      interrupted.push(
        state === "interrupted"
          ? store.read(id)
          : store.update(id, revision, {
              state: "interrupted",
              reason: "Dive closed before this task finished.",
            }),
      );
    } catch (error) {
      failed.push({ id, code: error.code });
    }
  }
  return { interrupted, damaged, failed };
}

const status = {
  verified: "done",
  started: "check",
  uncertain: "check",
  pending: "todo",
};

// done: verified. check: it may have happened, so look and never just repeat it.
// todo: not started. closed: settled some other way and never run again.
function classify(task) {
  return task.steps.map((step) => {
    const plan = definition(task, step.id);
    return {
      ...plan,
      id: step.id,
      state: step.state,
      status: step.reviewed ? "closed" : status[step.state] || "closed",
      sensitive: Boolean(step.sensitive || plan?.sensitive),
      cut: Boolean(step.cut),
      observation: step.observation,
    };
  });
}

// Anything short of a clear answer with something seen counts as unknown.
async function look(step, probe) {
  let found;
  try {
    found = await probe(step);
  } catch {}
  const observation =
    typeof found?.observation === "string" ? found.observation.trim() : "";
  const clear = ["done", "not_done"].includes(found?.state) && observation;
  return { finding: clear ? found.state : "unknown", observation };
}

function ask(steps) {
  const names = steps.map(
    ({ id, description }) => `“${(description || id).replace(/[.\s]+$/, "")}”`,
  );
  return steps.length === 1
    ? `Dive was interrupted and can’t tell whether this step finished: ${names[0]}. Did it?`
    : `Dive was interrupted and can’t tell which of these steps finished: ${names.join(", ")}. Which ones did?`;
}

// Look at every step that may have happened. This only reads; the caller saves
// the returned patch with store.update(task.id, task.revision, patch).
async function reconcile(task, probe) {
  const steps = classify(task);
  const current = new Set(task.plan?.steps.map(({ id }) => id));
  const findings = [];
  const changes = [];
  for (const step of steps.filter(({ status }) => status === "check")) {
    const { finding, observation } = await look(step, probe);
    // A dropped step that never happened has nothing left to run.
    const again = current.has(step.id) ? "pending" : "skipped";
    const state = { done: "verified", not_done: again }[finding] || "uncertain";
    findings.push({
      id: step.id,
      finding,
      observation,
      // begin() enforces this: the approval used before the crash is spent.
      needs_approval: state === "pending" && step.sensitive,
    });
    // An empty answer shouldn't erase what was noted before.
    changes.push({ id: step.id, state, ...(observation && { observation }) });
  }

  const unknown = steps.filter(({ id }) =>
    findings.some((item) => item.id === id && item.finding === "unknown"),
  );
  // Count what Dive gets past without help: every restart, and every action it
  // repeats while running. After a pause or a question, someone is there.
  const alone =
    task.state === "interrupted" ||
    (task.state === "running" &&
      findings.some(({ finding }) => finding === "not_done"));
  const settled = new Map(changes.map(({ id, state }) => [id, state]));
  const left = steps.filter(({ id }) => current.has(id));
  const needsPlan =
    !left.length ||
    left.some(
      ({ id, status, cut }) =>
        status === "closed" ||
        (cut && (settled.get(id) === "pending" || status === "todo")),
    );
  let state = needsPlan ? "planning" : "running";
  let question = null;
  if (unknown.length) question = ask(unknown);
  else if (alone && task.recoveries >= maxRecoveries)
    question = "This task keeps getting interrupted. Should Dive continue?";
  if (question) state = "awaiting_input";
  return {
    state,
    question,
    findings,
    patch: {
      state,
      steps: changes,
      ...(question && { question }),
      ...(alone && !question && { recoveries: task.recoveries + 1 }),
    },
  };
}

// Rebuild the evidence of an earlier run, from the short notes that were saved.
function ledgerFrom(task, options) {
  const ledger = createLedger(options);
  for (const { id, state, observation, evidence } of task.steps)
    if (outcomes.includes(state))
      ledger.record({
        step: { ...definition(task, id), id },
        outcome: state,
        observation,
        evidence,
      });
  return ledger;
}

// Decide what follows a claim that the task is finished. Wrong citations can be
// corrected twice without redoing any work. Unmet requirements need a new plan.
function reviewAssessment(task, assessment, ledger) {
  const errors = completionErrors(task.plan, assessment, ledger);
  if (!errors.length)
    return {
      next: "succeed",
      errors,
      patch: { state: "succeeded", final: assessment },
    };
  if (!errors.every((code) => correctable.has(code)))
    return {
      next: "replan",
      errors,
      patch: { state: "planning", reason: errors.join(", ") },
    };
  const feedback = {
    completion_gaps: errors,
    requirement_ids: (task.plan?.requirements || []).map(({ id }) => id),
    rejected_evidence: ledger.rejectedEvidence(assessment, task.plan),
    eligible_evidence: ledger.eligibleEvidence(task.plan),
  };
  return task.corrections < maxCorrections
    ? {
        next: "correct",
        errors,
        feedback,
        patch: { corrections: task.corrections + 1 },
      }
    : {
        next: "pause",
        errors,
        feedback,
        patch: { state: "paused", reason: "assessment_evidence_invalid" },
      };
}

module.exports = {
  classify,
  ledgerFrom,
  maxCorrections,
  maxRecoveries,
  reconcile,
  recover,
  reviewAssessment,
};
