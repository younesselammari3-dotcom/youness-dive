// Adapted from NVIDIA Open Computer Agent (NOCA), agent/src/noca_agent/ledger.py,
// with the evidence checks from orchestrator.py and redact from audit.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: rewritten in JavaScript around four step outcomes, with stricter redaction.

const BRIEF = 240; // Characters kept from an ordinary observation.
const EVIDENCE = 2000; // Characters kept from evidence of a dependency.
const TAIL = 3; // Latest observations shown for unfinished steps.
const PAGE = 6000; // Characters returned by one details() call.

const outcomes = ["verified", "blocked", "uncertain", "failed"];

// The result always fits the limit, so shortening twice changes nothing. The
// store and the plan checks both rely on that to compare saved steps.
function cap(text, limit) {
  if (text.length <= limit) return text;
  const note = `... [${text.length} characters in all]`;
  return text.slice(0, Math.max(0, limit - note.length)) + note;
}

const secretWords = new Set(
  "key token password passwd passcode passphrase secret authorization auth credential cookie".split(
    " ",
  ),
);
const mediaWords = new Set("audio image screenshot frame".split(" "));
const joined =
  /(?:api|access|auth|client|private|refresh|secret|session)(?:key|token|secret|cookie)s?$/;

// Compare whole words: "api_key" and "apiKey" are private, "keyboard" is not.
function words(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((word) => word.replace(/s$/, ""));
}
const isSecret = (name) =>
  joined.test(String(name).toLowerCase()) ||
  words(name).some((word) => secretWords.has(word));
const isPrivate = (name) =>
  isSecret(name) || words(name).some((word) => mediaWords.has(word));

const dataUrl =
  /\bdata:(?:[\w.+-]+\/[\w.+-]+)?(?:;[\w.+-]+(?:=[^\s;,"'<>]*)?)*,[^\s"'<>]*/gi;
const privateKey =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const blob =
  /(?:[A-Za-z0-9+/]{60,}\r?\n){3,}[A-Za-z0-9+/]*={0,2}|[A-Za-z0-9+/_-]{200,}={0,2}/g;
const credential =
  /\b(?:Bearer\s+[\w.~+/-]{8,}=*|(?:sk|pk|rk)[-_][\w-]{16,}|AIza[\w-]{30,}|gh[a-z]_\w{20,}|xox[a-z]-[\w-]{10,}|AKIA[A-Z0-9]{16}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/gi;
const labelled =
  /\b(password|passwd|passcode|api[ _-]?key|secret|token)(\s*[:=]\s*)[^\s"'<>,;&]+/gi;

function redactText(text) {
  // Tool results often arrive as JSON inside a string. Check the fields there
  // too, but keep the original spelling when nothing had to go.
  if (/^\s*[{[]/.test(text)) {
    try {
      const value = JSON.parse(text);
      const clean = JSON.stringify(redact(value));
      if (clean !== JSON.stringify(value)) return clean;
    } catch {}
  }
  return text
    .replace(dataUrl, "[data removed]")
    .replace(privateKey, "[redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, (url) =>
      url
        .replace(/^(https?:\/\/)[^/?#@]*@/i, "$1")
        .replace(/([?&#])([^=&#]+)=[^&#]*/g, (all, lead, name) =>
          isSecret(name) ? `${lead}${name}=[redacted]` : all,
        ),
    )
    .replace(credential, "[redacted]")
    .replace(labelled, "$1$2[redacted]")
    .replace(blob, "[data removed]");
}

// Remove what must never be stored or shown again: keys, pictures, sound and
// other binary data. It can't recognize every secret inside ordinary prose.
function redact(value, depth = 0) {
  if (typeof value === "string") return redactText(value);
  if (value == null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return String(value);
  if (typeof value !== "object") return undefined;
  if (depth > 100) return "[nested data removed]";
  if (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    value instanceof SharedArrayBuffer ||
    (value.type === "Buffer" && Array.isArray(value.data)) ||
    // Sound samples and pixels sometimes lose their typed array on the way.
    (Array.isArray(value) &&
      value.length > 200 &&
      value.every((item) => typeof item === "number"))
  )
    return "[data removed]";
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const kind = Object.prototype.toString.call(value).slice(8, -1);
  if (kind !== "Object") return `[${kind} removed]`;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      item != null && isPrivate(name) ? "[redacted]" : redact(item, depth + 1),
    ]),
  );
}

// Redact first. A key cut in half would no longer look like a key.
function compact(value, limit) {
  const shorten = (item) => {
    if (typeof item === "string") return cap(item, limit);
    if (Array.isArray(item)) return item.map(shorten);
    if (!item || typeof item !== "object") return item;
    return Object.fromEntries(
      Object.entries(item).map(([name, inner]) => [name, shorten(inner)]),
    );
  };
  return shorten(redact(value));
}

function plainText(value) {
  const clean = redact(value);
  if (clean == null) return "";
  return typeof clean === "string" ? clean.trim() : JSON.stringify(clean);
}

const listed = (value) => (Array.isArray(value) ? value : []);

// Every id the named step relies on, directly or through other steps.
function upstream(stepId, steps) {
  const found = new Set();
  const pending = [...(steps.get(stepId)?.depends_on || [])];
  while (pending.length) {
    const id = pending.pop();
    if (found.has(id)) continue;
    found.add(id);
    pending.push(...(steps.get(id)?.depends_on || []));
  }
  return found;
}

// What each step was seen to do. Models get short views; details() has the rest.
function createLedger({ now = Date.now } = {}) {
  const entries = new Map();

  function record({ step, outcome, observation, evidence = [] }) {
    const definition = typeof step === "string" ? { id: step } : step;
    const id = definition?.id;
    if (typeof id !== "string" || !id) throw TypeError("Expected a step id.");
    if (!outcomes.includes(outcome)) throw TypeError("Unknown step outcome.");
    const previous = entries.get(id);
    let count = previous?.count || 0;
    const added = [];
    const taken = (name) => added.some((item) => item.id === name);
    const keep = (value, given) => {
      const text = plainText(value);
      if (!text) return;
      let name = given;
      while (!name || taken(name)) name = `${id}-o${++count}`;
      added.push({ id: name, text });
    };
    keep(observation);
    for (const item of evidence) {
      if (!item || typeof item !== "object") keep(item);
      else {
        const { id: given, ...rest } = item;
        keep("text" in item ? item.text : rest, given && String(given));
      }
    }
    if (outcome === "verified" && !added.length)
      throw TypeError("A verified step needs something that was observed.");
    const entry = {
      step: { ...previous?.step, ...definition },
      outcome,
      at: now(),
      count,
      // A new outcome replaces the old one, so earlier proof stops counting.
      observations: [
        ...(previous?.observations || [])
          .filter((old) => !added.some((item) => item.id === old.id))
          .map((old) => ({ ...old, latest: false })),
        ...added.map((item) => ({ ...item, latest: true })),
      ],
    };
    entries.set(id, entry);
    return {
      step: id,
      outcome,
      observation: plainText(observation),
      evidence: added.slice(plainText(observation) ? 1 : 0),
    };
  }

  function view(entry, dependency) {
    const { step, outcome, observations } = entry;
    const shown = [];
    observations.forEach((item, index) => {
      const proof = item.latest && outcome === "verified";
      const tail =
        index >= observations.length - TAIL &&
        (dependency || outcome !== "verified");
      if (!proof && !tail) return;
      const limit = proof && dependency ? EVIDENCE : BRIEF;
      shown.push({ id: item.id, text: cap(item.text, limit) });
    });
    const omitted = observations.length - shown.length;
    return {
      step_id: step.id,
      ...(step.description && { description: cap(step.description, BRIEF) }),
      outcome,
      observations: shown,
      ...(omitted && { omitted_observations: omitted }),
    };
  }

  // Pass the plan for a step that hasn't run yet; the ledger only knows the
  // dependencies of steps it has already recorded.
  function dependencies(stepId, plan) {
    const steps = new Map([...entries].map(([id, { step }]) => [id, step]));
    for (const step of plan?.steps || []) steps.set(step.id, step);
    const wanted = upstream(stepId, steps);
    return [...entries.values()]
      .filter(({ step }) => wanted.has(step.id))
      .map((entry) => view(entry, true));
  }

  function details(stepId, { observation, offset = 0 } = {}) {
    const entry = entries.get(stepId);
    if (!entry)
      throw RangeError(
        "Unknown step. Earlier steps: " + [...entries.keys()].join(", "),
      );
    const items = entry.observations.filter(
      ({ id }) => observation === undefined || id === observation,
    );
    if (observation !== undefined && !items.length)
      throw RangeError("That step has no such observation.");
    const content = JSON.stringify(items.map(({ id, text }) => ({ id, text })));
    if (!Number.isInteger(offset) || offset < 0 || offset > content.length)
      throw RangeError("The offset is past the end.");
    const end = Math.min(offset + PAGE, content.length);
    return {
      step_id: stepId,
      outcome: entry.outcome,
      content: content.slice(offset, end),
      next_offset: end < content.length ? end : null,
    };
  }

  // Only what a verified step observed can support a claim of completion.
  // With a plan, steps it dropped no longer vouch for anything.
  function eligibleEvidence(plan) {
    const current = plan && new Set(listed(plan.steps).map(({ id }) => id));
    return Object.fromEntries(
      [...entries.values()]
        .filter(
          ({ step, outcome }) =>
            outcome === "verified" && (!current || current.has(step.id)),
        )
        .map(({ step, observations }) => [
          step.id,
          observations.filter(({ latest }) => latest).map(({ id }) => id),
        ]),
    );
  }

  return {
    record,
    dependencies,
    details,
    summary: () => [...entries.values()].map((entry) => view(entry, false)),
    eligibleEvidence,
    rejectedEvidence: (assessment, plan) =>
      rejected(assessment, eligibleEvidence(plan)),
  };
}

function rejected(assessment, eligible) {
  return listed(assessment?.requirements).flatMap((outcome) =>
    listed(outcome?.evidence)
      .filter(
        (cited) =>
          !Object.hasOwn(eligible, String(cited?.step_id)) ||
          !eligible[cited.step_id].includes(cited.observation_id),
      )
      .map((cited) => ({
        requirement_id: outcome.requirement_id,
        step_id: cited?.step_id,
        observation_id: cited?.observation_id,
      })),
  );
}

// Why a claim that the request is finished can't be accepted. Empty means it can.
function completionErrors(plan, assessment, ledger) {
  const errors = new Set();
  const wanted = listed(plan?.requirements).map(({ id }) => id);
  const claims = listed(assessment?.requirements);
  const covered = new Set(claims.map((claim) => claim?.requirement_id));
  if (
    !wanted.length ||
    claims.length !== wanted.length ||
    !wanted.every((id) => covered.has(id))
  )
    errors.add("requirement_coverage");
  for (const claim of claims) {
    if (claim?.status !== "satisfied") errors.add("unmet_requirement");
    else if (!listed(claim.evidence).length) errors.add("missing_evidence");
  }
  if (ledger.rejectedEvidence(assessment, plan).length)
    errors.add("unsupported_evidence");
  return [...errors].sort();
}

module.exports = {
  BRIEF,
  EVIDENCE,
  TAIL,
  cap,
  compact,
  completionErrors,
  createLedger,
  outcomes,
  redact,
  upstream,
};
