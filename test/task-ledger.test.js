// Adapted from NVIDIA Open Computer Agent (NOCA), agent/tests/test_ledger.py,
// with the completion cases from test_orchestrator.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: tests the four step outcomes and the stricter redaction.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  BRIEF,
  EVIDENCE,
  cap,
  compact,
  completionErrors,
  createLedger,
  redact,
} = require("../app/dive/task/ledger");

// Ordinary prose. A single long run of letters would count as binary data.
const prose = (label, size = 5000) => label + " seen".repeat(size / 5);
const step = (id, depends_on = []) => ({
  id,
  description: `Perform ${id}`,
  depends_on,
});

function tried(ledger, id, count, outcome) {
  for (let index = 1; index <= count; index++)
    ledger.record({
      step: step(id),
      outcome: "uncertain",
      observation: prose(`${id}${index}`),
    });
  if (outcome)
    ledger.record({
      step: step(id),
      outcome,
      observation: prose(`${id} settled`),
      evidence: [{ id: `${id}-file`, text: prose(`${id} file`) }],
    });
}

test("views shorten observations and keep evidence", () => {
  const ledger = createLedger();
  tried(ledger, "a", 4, "verified");
  const plan = { steps: [step("a"), step("b", ["a"])] };
  const [dependency] = ledger.dependencies("b", plan);
  const [summary] = ledger.summary();
  // A dependency keeps its evidence in detail and its last state briefly.
  assert.deepEqual(
    dependency.observations.map(({ id }) => id),
    ["a-o4", "a-o5", "a-file"],
  );
  assert.equal(dependency.omitted_observations, 3);
  assert.equal(dependency.observations[0].text.length, BRIEF);
  assert.equal(dependency.observations[2].text.length, EVIDENCE);
  // A summary keeps only the proof and says how much it left out.
  assert.deepEqual(
    summary.observations.map(({ id }) => id),
    ["a-o5", "a-file"],
  );
  assert.ok(summary.observations.every(({ text }) => text.length === BRIEF));
  assert.equal(summary.omitted_observations, 4);
  assert.equal(summary.description, "Perform a");
});

test("an unfinished step shows its latest observations", () => {
  const ledger = createLedger();
  tried(ledger, "f", 6);
  assert.deepEqual(
    ledger.summary()[0].observations.map(({ id }) => id),
    ["f-o4", "f-o5", "f-o6"],
  );
});

test("dependencies are transitive", () => {
  const ledger = createLedger();
  for (const item of [step("a"), step("b", ["a"]), step("c", ["b"]), step("d")])
    ledger.record({ step: item, outcome: "verified", observation: "Seen" });
  const ids = (id) => ledger.dependencies(id).map(({ step_id }) => step_id);
  assert.deepEqual(ids("c"), ["a", "b"]);
  assert.deepEqual(ids("d"), []);
  assert.deepEqual(ids("missing"), []);
});

test("details page through everything that was seen", () => {
  const ledger = createLedger();
  tried(ledger, "a", 2, "verified");
  const read = (options) => {
    let content = "";
    let pages = 0;
    for (let offset = 0; offset !== null; pages++) {
      const page = ledger.details("a", { ...options, offset });
      content += page.content;
      offset = page.next_offset;
    }
    return { pages, items: JSON.parse(content) };
  };
  const all = read();
  assert.ok(all.pages > 2);
  assert.equal(all.items[1].text, prose("a2"));
  assert.deepEqual(read({ observation: "a-file" }).items, [
    { id: "a-file", text: prose("a file") },
  ]);
  assert.throws(() => ledger.details("b"), /Earlier steps: a/);
  assert.throws(() => ledger.details("a", { observation: "x" }), RangeError);
  assert.throws(() => ledger.details("a", { offset: 1e9 }), RangeError);
});

test("only verified steps count as evidence", () => {
  const ledger = createLedger({ now: () => 5 });
  for (const outcome of ["blocked", "uncertain", "failed", "verified"])
    ledger.record({
      step: outcome,
      outcome,
      observation: "The file exists",
      evidence: [{ id: "file", path: "/tmp/a.txt", size: 4 }, "It opens"],
    });
  assert.deepEqual(ledger.eligibleEvidence(), {
    verified: ["verified-o1", "file", "verified-o2"],
  });
  // A later outcome replaces what an earlier one proved.
  ledger.record({ step: "verified", outcome: "uncertain" });
  assert.deepEqual(ledger.eligibleEvidence(), {});
  const again = ledger.record({
    step: "verified",
    outcome: "verified",
    observation: "Checked again",
  });
  assert.deepEqual(again, {
    step: "verified",
    outcome: "verified",
    observation: "Checked again",
    evidence: [],
  });
  assert.deepEqual(ledger.eligibleEvidence(), { verified: ["verified-o3"] });
  assert.throws(
    () => ledger.record({ step: "x", outcome: "verified", observation: " " }),
    /needs something/,
  );
  assert.throws(() => ledger.record({ step: "x", outcome: "done" }), TypeError);
  assert.throws(() => ledger.record({ outcome: "failed" }), TypeError);
});

test("completion needs coverage and real cited observations", () => {
  const ledger = createLedger();
  ledger.record({
    step: step("a"),
    outcome: "verified",
    observation: "Report.txt is in Downloads",
  });
  ledger.record({ step: "b", outcome: "uncertain", observation: "Closed" });
  const plan = {
    requirements: [{ id: "r1", description: "Save it" }],
    steps: [step("a"), step("b")],
  };
  const claim = (change = {}) => ({
    conclusion: "Done",
    requirements: [
      {
        requirement_id: "r1",
        status: "satisfied",
        reason: "Observed",
        evidence: [{ step_id: "a", observation_id: "a-o1" }],
        ...change,
      },
    ],
  });
  const errors = (assessment, current = plan) =>
    completionErrors(current, assessment, ledger);
  assert.deepEqual(errors(claim()), []);
  for (const [change, expected] of [
    [{ status: "unknown" }, ["unmet_requirement"]],
    [{ requirement_id: "r99" }, ["requirement_coverage"]],
    [{ evidence: [] }, ["missing_evidence"]],
    [{ evidence: undefined }, ["missing_evidence"]],
    ...["invented", undefined].map((observation_id) => [
      { evidence: [{ step_id: "a", observation_id }] },
      ["unsupported_evidence"],
    ]),
    [
      { evidence: [{ step_id: "b", observation_id: "b-o1" }] },
      ["unsupported_evidence"],
    ],
    [
      { evidence: [{ step_id: "constructor", observation_id: "name" }] },
      ["unsupported_evidence"],
    ],
  ])
    assert.deepEqual(errors(claim(change)), expected);
  const twice = claim();
  twice.requirements.push(twice.requirements[0]);
  assert.deepEqual(errors(twice), ["requirement_coverage"]);
  for (const nothing of [null, {}, { requirements: [] }])
    assert.deepEqual(errors(nothing), ["requirement_coverage"]);
  // Nothing to prove isn't the same as proven.
  assert.deepEqual(
    errors({ requirements: [] }, { requirements: [], steps: [] }),
    ["requirement_coverage"],
  );
  // A step the current plan dropped can't prove anything.
  const dropped = { ...plan, steps: [step("b")] };
  assert.deepEqual(errors(claim(), dropped), ["unsupported_evidence"]);
  assert.deepEqual(ledger.rejectedEvidence(claim()), []);
  assert.deepEqual(ledger.rejectedEvidence(claim(), dropped), [
    { requirement_id: "r1", step_id: "a", observation_id: "a-o1" },
  ]);
});

test("private fields and binary data are removed", () => {
  const clean = redact({
    apiKey: "abc",
    api_key: "abc",
    key: "abc",
    Authorization: "Basic abc",
    "set-cookie": "abc",
    accesstoken: "abc",
    nested: [{ userPassword: "abc", clientSecret: { a: "abc" } }],
    audio: [1, 2],
    image: "abc",
    lastScreenshot: "abc",
    frames: ["abc"],
    bytes: Buffer.from("abc"),
    samples: new Float32Array(4),
    raw: new ArrayBuffer(4),
    saved: JSON.parse(JSON.stringify(Buffer.from("abc"))),
    pixels: Array(300).fill(0),
    map: new Map([["a", "abc"]]),
    keyboard: "French",
    path: "/Users/me/Report.txt",
    count: 3,
    done: true,
    nothing: null,
  });
  assert.equal(JSON.stringify(clean).includes("abc"), false);
  assert.equal(clean.apiKey, "[redacted]");
  assert.equal(clean.pixels, "[data removed]");
  const { keyboard, path, count, done, nothing } = clean;
  assert.deepEqual(
    { keyboard, path, count, done, nothing },
    {
      keyboard: "French",
      path: "/Users/me/Report.txt",
      count: 3,
      done: true,
      nothing: null,
    },
  );
  const loop = {};
  loop.loop = loop;
  assert.doesNotThrow(() => JSON.stringify(redact(loop)));
});

test("private data inside text is removed and the rest is kept", () => {
  const base64 = Buffer.alloc(400, "picture").toString("base64");
  const wrapped = base64.match(/.{1,76}/g).join("\n");
  const key = "sk-" + "a1B2".repeat(8);
  for (const secret of [
    `data:image/png;base64,${base64.slice(0, 40)}`,
    "data:text/html,%3Cb%3Eprivate%3C/b%3E",
    base64,
    wrapped,
    key,
    "Bearer abcdefghijklmnop",
    "password: hunter2hunter2",
    "-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----",
  ]) {
    const clean = redact(`Before ${secret} after`);
    assert.match(clean, /^Before .*(?:redacted|removed)\].* after$/s, secret);
    assert.equal(clean.includes(secret.slice(-12)), false, secret);
  }
  assert.equal(
    redact("https://me:pw@example.com/a?id=4&access_token=abc#top"),
    "https://example.com/a?id=4&access_token=[redacted]#top",
  );
  assert.equal(
    redact(`{"result": {"token": "abc", "size": 2}}`),
    `{"result":{"token":"[redacted]","size":2}}`,
  );
  for (const usual of [
    "Press the Return key, then read the data: 5 rows.",
    "https://example.com/story?id=4&page=2#part",
    "[1, 2] stays as typed",
    "[1, 2]",
    "/Users/me/Documents/Trip Receipts/March.pdf",
  ])
    assert.equal(redact(usual), usual);
});

test("shortened text fits its limit and stays the same when repeated", () => {
  const once = cap(prose("a"), 100);
  assert.equal(once.length, 100);
  assert.match(once, /\[5001 characters in all\]$/);
  assert.equal(cap(once, 100), once);
  assert.deepEqual(compact({ a: [prose("a")], token: "abc" }, 100), {
    a: [once],
    token: "[redacted]",
  });
});
