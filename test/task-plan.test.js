// Adapted from NVIDIA Open Computer Agent (NOCA), agent/tests/test_planner.py,
// with the replacement plan cases from test_orchestrator.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: checks the JavaScript port directly, without model calls, and adds Mac action rules.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  corrections,
  maxSteps,
  order,
  ready,
  validatePlan,
} = require("../app/dive/task/plan");

const limits = { actions: ["open", "click", "type", "save"] };

function step(id, depends_on = [], extra = {}) {
  return {
    id,
    description: `Perform and verify ${id}`,
    action: "click",
    args: { text: id },
    depends_on,
    effect: "none",
    verify: `${id} is visible`,
    ...extra,
  };
}
const plan = (steps, extra) => ({
  goal: "Save the report",
  requirements: [{ id: "r1", description: "The report is saved" }],
  steps,
  ...extra,
});
const check = (value, options) => validatePlan(value, { limits, ...options });
const refused = (value, options) => {
  const result = check(value, options);
  assert.equal(result.ok, false, JSON.stringify(value));
  assert.ok(result.message.endsWith(corrections[result.code]));
  return result.code;
};

test("forward references and independent branches are preserved", () => {
  const value = plan([step("verify", ["a", "b"]), step("a"), step("b")]);
  const before = structuredClone(value);
  const result = check(value);
  assert.deepEqual(result, { ok: true, plan: before });
  assert.deepEqual(value, before);
  // The checked plan can't be changed through the model's own object.
  value.steps[1].args.text = "something else";
  assert.equal(result.plan.steps[1].args.text, "a");
});

test("invalid plans are refused without repair", () => {
  const { verify, ...unchecked } = step("a");
  const cases = [
    plan([]),
    plan([step("a"), step("a")]),
    plan([step("a", ["a"])]),
    plan([step("a", ["missing"])]),
    plan([step("a", ["b"]), step("b", ["a"])]),
    plan([step("a", ["c"]), step("b", ["a"]), step("c", ["b"]), step("d")]),
    plan([step("a", ["b", "b"]), step("b")]),
    plan([step("../outside")]),
    plan([step("")]),
    plan([step("a".repeat(129))]),
    plan([step("a", [], { description: "  " })]),
    plan([step("a", [], { args: ["text"] })]),
    plan([step("a", [], { args: { callback: 1n } })]),
    plan([step("a", "b"), step("b")]),
    plan([step("a", [], { status: "verified" })]),
    plan([step("a", [], { sensitive: false })]),
    plan([step("a", [], { reuse: "yes" })]),
    plan([unchecked]),
    plan([step("a")], { approved: true }),
    plan([step("a")], { goal: " " }),
    plan([step("a")], { requirements: ["The report is saved"] }),
    plan([step("a")], {
      requirements: [
        { id: "r1", description: "One" },
        { id: "r1", description: "Two" },
      ],
    }),
    plan("a"),
    null,
    [],
    "plan",
  ];
  for (const value of cases) {
    const result = check(value);
    assert.equal(result.code, "invalid_plan");
    assert.ok(result.message.length > 20);
  }
});

test("a plan has steps or a question, never both", () => {
  const question = { goal: "Save it", clarification: "Which report?" };
  assert.deepEqual(check(question), {
    ok: true,
    plan: { requirements: [], steps: [], ...question },
  });
  assert.equal(
    refused({ goal: "Save it", clarification: " " }),
    "invalid_plan",
  );
  assert.equal(
    refused(plan([step("a")], { clarification: "Which report?" })),
    "invalid_plan",
  );
});

test("a goal without separate requirements must itself be proven", () => {
  const { plan: checked } = check({ goal: "Save it", steps: [step("a")] });
  assert.deepEqual(checked.requirements, [
    { id: "r1", description: "Save it" },
  ]);
});

test("the step limit is enforced", () => {
  const many = (count) =>
    plan(Array.from({ length: count }, (_, index) => step(`s${index}`)));
  assert.equal(maxSteps, 24);
  assert.equal(check(many(24)).ok, true);
  assert.equal(refused(many(25)), "plan_step_limit_exceeded");
  assert.equal(
    refused(many(3), { limits: { ...limits, steps: 2 } }),
    "plan_step_limit_exceeded",
  );
});

test("only offered actions and effects are accepted", () => {
  const drag = plan([step("a", [], { action: "drag" })]);
  assert.equal(refused(drag), "unsupported_action");
  assert.equal(
    refused(plan([step("a", [], { action: "constructor" })])),
    "unsupported_action",
  );
  assert.equal(
    refused(plan([step("a")]), { limits: {} }),
    "unsupported_action",
  );
  assert.equal(validatePlan(plan([step("a")])).code, "unsupported_action");
  const effects = { ...limits, effects: ["none", "send"] };
  assert.equal(check(plan([step("a")]), { limits: effects }).ok, true);
  assert.equal(
    refused(plan([step("a", [], { effect: "harmless" })]), { limits: effects }),
    "invalid_plan",
  );
});

test("shell actions are refused even when the allowlist offers them", () => {
  const names = [
    "shell",
    "exec",
    "run_command",
    "runCommand",
    "RUN-COMMAND",
    "applescript",
    "run_apple_script",
    "osascript",
    "terminal",
    "terminal_use",
    "eval",
    "evaluate",
    "bash",
    "zsh",
    "sh",
    "shell.exec",
    "python3",
    "do_javascript",
  ];
  for (const action of names)
    assert.equal(
      refused(plan([step("a", [], { action })]), {
        limits: { actions: names },
      }),
      "unsafe_action",
      action,
    );
  // Ordinary names that merely look similar still work.
  const usual = ["open", "press", "show_item", "describe_image", "finish"];
  for (const action of usual)
    assert.equal(
      check(plan([step("a", [], { action })]), { limits: { actions: usual } })
        .ok,
      true,
      action,
    );
});

const history = (steps, states, retired) => ({
  attempted: Object.keys(states),
  previous: { plan: plan(steps), states, retired },
});

test("a reused step is a reference to its recorded work", () => {
  const options = {
    ...history([step("a")], { a: "verified" }),
    evidence: { a: ["a-o1"] },
  };
  const next = plan([{ id: "a", reuse: true }, step("b", ["a"])]);
  const { plan: checked } = check(next, options);
  assert.equal(checked.steps[0].description, step("a").description);
  assert.equal(checked.steps[0].reuse, true);
  // New text can't attach an old result to different work.
  const restated = plan([
    step("a", [], { description: "Different work", reuse: true }),
    step("b", ["a"]),
  ]);
  assert.deepEqual(check(restated, options).plan, checked);
  assert.equal(refused(next), "invalid_result_reuse");
  for (const evidence of [undefined, {}, { a: [] }])
    assert.equal(
      refused(next, { ...options, evidence }),
      "invalid_result_reuse",
    );
});

test("a verified step that one plan dropped can be reused later", () => {
  const options = {
    ...history([step("b")], { a: "verified", b: "verified" }, [step("a")]),
    evidence: { a: ["a-o1"], b: ["b-o1"] },
  };
  const next = plan([{ id: "a", reuse: true }, step("c", ["a"])]);
  assert.equal(check(next, options).ok, true);
});

test("new work needs a new id", () => {
  const options = history([step("a"), step("b")], { a: "verified" });
  const same = plan([step("a", [], { args: { text: "other" } })]);
  assert.equal(refused(same, options), "step_id_already_attempted");
  // A step that never started may stay as it is.
  assert.equal(check(plan([step("b")]), options).ok, true);
});

test("a failed step can't be retried under another name", () => {
  const save = { action: "save", args: { path: "/tmp/a.txt", format: "txt" } };
  const options = {
    ...history([step("a"), step("b", ["a"], save)], {
      a: "verified",
      b: "failed",
    }),
    evidence: { a: ["a-o1"] },
  };
  const reworded = {
    action: "save",
    args: { format: "txt", path: "/tmp/a.txt" },
    description: "Try saving once more",
  };
  const reused = { id: "a", reuse: true };
  for (const steps of [
    [reused, step("again", ["a"], reworded)],
    [step("again", [], reworded)],
  ])
    assert.equal(refused(plan(steps), options), "unchanged_failed_plan");
  // Doing something new first, or saving elsewhere, is a different approach.
  for (const steps of [
    [reused, step("fix", ["a"]), step("again", ["fix"], reworded)],
    [step("again", [], { ...save, args: { path: "/tmp/b.txt" } })],
  ])
    assert.equal(check(plan(steps), options).ok, true);
});

test("a step that may have happened can't be planned again", () => {
  const save = { action: "save", args: { path: "/tmp/a.txt" } };
  for (const state of ["started", "uncertain"]) {
    const options = history([step("a", [], save)], { a: state });
    for (const steps of [
      [step("again", [], save)],
      [step("first"), step("again", ["first"], save)],
    ])
      assert.equal(refused(plan(steps), options), "unresolved_step");
    assert.equal(check(plan([step("look")]), options).ok, true);
  }
});

test("a replacement plan has to add work", () => {
  const options = {
    ...history([step("a")], { a: "verified" }),
    evidence: { a: ["a-o1"] },
  };
  const next = plan([{ id: "a", reuse: true }]);
  assert.equal(refused(next, options), "unchanged_plan");
  const question = { goal: "Save it", clarification: "Where?" };
  assert.equal(check(question, options).ok, true);
});

test("steps run in a stable order once their dependencies succeed", () => {
  const value = plan([
    step("verify", ["b", "a"]),
    step("b"),
    step("a"),
    step("constructor", ["verify"]),
  ]);
  assert.deepEqual(order(value), ["b", "a", "verify", "constructor"]);
  assert.deepEqual(ready(value, {}), ["b", "a"]);
  assert.deepEqual(ready(value, { b: "verified" }), ["a"]);
  for (const a of ["started", "uncertain", "failed", "blocked", "skipped"])
    assert.deepEqual(ready(value, { b: "verified", a }), [], a);
  assert.deepEqual(ready(value, { b: "verified", a: "verified" }), ["verify"]);
  assert.throws(
    () => order(plan([step("a", ["b"]), step("b", ["a"])])),
    /loop/,
  );
});
