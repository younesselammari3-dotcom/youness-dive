// Adapted from NVIDIA Open Computer Agent (NOCA), agent/src/noca_agent/planner.py,
// with the replacement plan checks from orchestrator.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: plain JavaScript checks, Mac actions instead of profiles, and no shell actions.

const { EVIDENCE, compact, upstream } = require("./ledger");

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const maxSteps = 24;

// Sent back to the model with a refused plan, so say what to do next.
const corrections = {
  invalid_plan:
    "Return a goal, requirements and steps that match the plan format, with unique ids and dependencies that don't form a loop.",
  plan_step_limit_exceeded:
    "The plan has too many steps; group related work or cover less at once.",
  unsupported_action: "Use only the actions offered for this task.",
  unsafe_action:
    "Dive never runs shell commands or scripts; use the app's own controls or ask the person.",
  invalid_result_reuse:
    "reuse=true is only for steps that were verified with evidence; give any other work a new id.",
  step_id_already_attempted:
    "That id already ran; give new work a new id, or set reuse=true for a verified step.",
  unchanged_failed_plan:
    "It repeats a failed step unchanged; change the approach using the failure, or ask a question.",
  unchanged_plan:
    "Every step is reused, so it adds no work; add steps for the unmet requirements, or ask a question.",
  unresolved_step:
    "An earlier attempt at this may already have happened; check its effect first, or ask a question.",
};

function refuse(code, detail) {
  throw Object.assign(Error(detail), { refusal: code });
}

const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";

function fields(value, allowed, where) {
  if (!isObject(value)) refuse("invalid_plan", `${where} must be an object.`);
  const extra = Object.keys(value).find((name) => !allowed.includes(name));
  if (extra !== undefined)
    refuse(
      "invalid_plan",
      `${where} has an unknown field, ${extra.slice(0, 40)}.`,
    );
}

function list(value, where) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) refuse("invalid_plan", `${where} must be a list.`);
  return value;
}

function text(value, where) {
  if (!isText(value)) refuse("invalid_plan", `${where} must not be blank.`);
  return value;
}

function uniqueIds(items, where) {
  const ids = items.map((item) => item?.id);
  if (ids.some((id) => typeof id !== "string" || !identifier.test(id)))
    refuse(
      "invalid_plan",
      `${where} need an id of letters, numbers, dots, dashes or underscores.`,
    );
  if (new Set(ids).size !== ids.length)
    refuse("invalid_plan", `${where} must have different ids.`);
}

// An allowlist mistake must not turn the planner into a command line, so this
// is checked on its own. Split names such as runCommand and run-command alike.
const shellNames =
  /shell|bash|terminal|osascript|applescript|javascript|subprocess|commandline|(?:run|exec|execute|do)(?:command|script|code)/;
const shellWords = new Set(
  "sh zsh cmd eval evaluate exec execute spawn sudo script jxa python perl ruby".split(
    " ",
  ),
);
function isShell(action) {
  const parts = action
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/);
  return (
    shellNames.test(parts.join("")) ||
    parts.some((part) => shellWords.has(part))
  );
}

// The first listed step that is ready always goes next, so the same plan gives
// the same order. A loop leaves its steps out of the result.
function sort(steps) {
  const placed = new Set();
  let left = steps;
  while (left.length) {
    const next = left.find((step) =>
      step.depends_on.every((id) => placed.has(id)),
    );
    if (!next) break;
    placed.add(next.id);
    left = left.filter((step) => step !== next);
  }
  return [...placed];
}

function order(plan) {
  const ids = sort(plan.steps);
  if (ids.length !== plan.steps.length)
    throw Error("Plan dependencies must not form a loop.");
  return ids;
}

const stateOf = (states, id) =>
  states && Object.hasOwn(states, id) ? states[id] : "pending";

// Steps that may start now. Skipped or uncertain work never unlocks a step.
function ready(plan, states) {
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  return order(plan).filter(
    (id) =>
      stateOf(states, id) === "pending" &&
      steps
        .get(id)
        .depends_on.every((needed) => stateOf(states, needed) === "verified"),
  );
}

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((name) => [name, sorted(value[name])]),
  );
}

// Saved steps hold shortened text, so shorten new ones the same way to compare.
const sameWork = ({ action, args }) =>
  JSON.stringify([action, sorted(compact(args || {}, EVIDENCE))]);

// Each step's own work and the work it builds on.
function approaches(steps) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const work = new Map(steps.map((step) => [step.id, sameWork(step)]));
  return new Map(
    steps.map(({ id }) => [
      id,
      {
        work: work.get(id),
        before: new Set(
          [...upstream(id, byId)].map((other) => work.get(other)),
        ),
      },
    ]),
  );
}

// Renaming a failed step, rewording it or dropping what came before it is still
// the same attempt. Doing something new first is a different approach.
const repeats = (next, old) =>
  next.work === old.work &&
  [...next.before].every((item) => old.before.has(item));

// Work on a copy, so nothing the caller does later can change a checked plan.
function copyArgs(args, id) {
  try {
    return JSON.parse(JSON.stringify(args));
  } catch {
    refuse("invalid_plan", `The args of ${id} must be plain JSON.`);
  }
}

function newStep(step, limits) {
  const where = `Step ${step.id}`;
  if (typeof step.action !== "string" || !identifier.test(step.action))
    refuse("unsupported_action", `${where} needs one of the offered actions.`);
  if (isShell(step.action))
    refuse("unsafe_action", `${where} asks to run commands or scripts.`);
  if (![...(limits?.actions || [])].includes(step.action))
    refuse("unsupported_action", `${where} uses an action that isn't offered.`);
  if (step.args !== undefined && !isObject(step.args))
    refuse("invalid_plan", `The args of ${step.id} must be an object.`);
  const effect = text(step.effect, `The effect of ${step.id}`);
  if (limits?.effects && ![...limits.effects].includes(effect))
    refuse("invalid_plan", `${where} has an unknown effect.`);
  return {
    id: step.id,
    description: text(step.description, `The description of ${step.id}`),
    action: step.action,
    args: copyArgs(step.args || {}, step.id),
    depends_on: [...list(step.depends_on, `The dependencies of ${step.id}`)],
    effect,
    verify: text(step.verify, `The check for ${step.id}`),
  };
}

function graph(steps) {
  const ids = new Set(steps.map(({ id }) => id));
  for (const { id, depends_on: needed } of steps) {
    if (new Set(needed).size !== needed.length)
      refuse("invalid_plan", `Step ${id} lists a dependency twice.`);
    if (needed.includes(id))
      refuse("invalid_plan", `Step ${id} depends on itself.`);
    if (!needed.every((other) => ids.has(other)))
      refuse(
        "invalid_plan",
        `Step ${id} depends on a step that isn't in the plan.`,
      );
  }
  if (sort(steps).length !== steps.length)
    refuse("invalid_plan", "The dependencies form a loop.");
}

// Compare a plan with what was already tried.
function replacement(steps, { attempted, previous }) {
  const recorded = [
    ...(previous?.plan?.steps || []),
    ...(previous?.retired || []),
  ];
  const inState = (...wanted) =>
    recorded.filter(({ id }) => wanted.includes(stateOf(previous?.states, id)));
  const unresolved = new Set(inState("started", "uncertain").map(sameWork));
  const before = approaches(recorded);
  const failed = inState("failed").map(({ id }) => before.get(id));
  const proposed = approaches(steps);
  for (const step of steps) {
    if (step.reuse) continue;
    if (attempted.has(step.id))
      refuse("step_id_already_attempted", `Step ${step.id} already ran.`);
    if (unresolved.has(sameWork(step)))
      refuse("unresolved_step", `Step ${step.id} may already have happened.`);
    if (failed.some((old) => repeats(proposed.get(step.id), old)))
      refuse("unchanged_failed_plan", `Step ${step.id} already failed.`);
  }
  if (previous?.plan && steps.length && steps.every(({ reuse }) => reuse))
    refuse("unchanged_plan", "The plan adds no new step.");
}

function readPlan(value, { attempted, previous, evidence, limits }) {
  fields(value, ["goal", "requirements", "steps", "clarification"], "The plan");
  const goal = text(value.goal, "The goal");
  const requirements = list(value.requirements, "The requirements");
  const proposals = list(value.steps, "The steps");
  for (const item of requirements)
    fields(item, ["id", "description"], "A requirement");
  for (const step of proposals)
    fields(
      step,
      [
        "id",
        "description",
        "action",
        "args",
        "depends_on",
        "effect",
        "verify",
        "reuse",
      ],
      "A step",
    );
  uniqueIds(requirements, "Requirements");
  uniqueIds(proposals, "Steps");
  for (const item of requirements)
    text(item.description, `Requirement ${item.id}`);
  if (value.clarification !== undefined) {
    text(value.clarification, "The question");
    // A question means the request isn't clear yet, so nothing should run.
    if (proposals.length)
      refuse("invalid_plan", "Ask the question or give steps, not both.");
  } else if (!proposals.length)
    refuse("invalid_plan", "The plan needs a step or a question.");
  if (proposals.length > (limits?.steps ?? maxSteps))
    refuse("plan_step_limit_exceeded", "The plan has too many steps.");

  const recorded = new Map(
    [...(previous?.retired || []), ...(previous?.plan?.steps || [])].map(
      (step) => [step.id, step],
    ),
  );
  const steps = proposals.map((step) => {
    if (step.reuse !== undefined && typeof step.reuse !== "boolean")
      refuse("invalid_plan", `reuse must be true or false in ${step.id}.`);
    if (!step.reuse) return newStep(step, limits);
    // A reused step is only a reference. Its recorded work is what counts, so
    // rewording it can't attach an old result to different work.
    const old = recorded.get(step.id);
    const proof =
      evidence && Object.hasOwn(evidence, step.id) && evidence[step.id];
    if (!old || !proof?.length)
      refuse("invalid_result_reuse", `Step ${step.id} has no verified result.`);
    return {
      ...structuredClone(old),
      depends_on: [...list(step.depends_on, `The dependencies of ${step.id}`)],
      reuse: true,
    };
  });
  graph(steps);
  replacement(steps, { attempted, previous });
  return {
    goal,
    // Without separate requirements, the goal itself has to be proven.
    requirements:
      requirements.length || !steps.length
        ? requirements.map(({ id, description }) => ({ id, description }))
        : [{ id: "r1", description: goal }],
    steps,
    ...(value.clarification && { clarification: value.clarification }),
  };
}

function validatePlan(
  value,
  { attempted = new Set(), previous, evidence, limits } = {},
) {
  try {
    const options = { previous, evidence, limits };
    options.attempted = new Set(attempted);
    return { ok: true, plan: readPlan(value, options) };
  } catch (error) {
    if (!error.refusal) throw error;
    return {
      ok: false,
      code: error.refusal,
      message: `${error.message} ${corrections[error.refusal]}`,
    };
  }
}

module.exports = {
  corrections,
  identifier,
  maxSteps,
  order,
  ready,
  validatePlan,
};
