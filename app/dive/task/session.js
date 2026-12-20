const path = require("node:path");
const { cap, redact } = require("./ledger");

const textLimit = 4000;
const briefLimit = 240;
const recentArtifacts = 5;

// Which field of an artifact each way of naming it refers to.
const names = [
  [/\b(?:file|document|doc|pdf)\b/, "path"],
  [/\b(?:page|site|website|article|link|url|source)\b/, "url"],
  [/\b(?:draft|text|summary|message|note|email)\b/, "text"],
];
const pronoun = /^(?:it|this|that|this one|that one)$/;

const kindOf = ({ path, text }) => (path ? "file" : text ? "draft" : "page");

// A new version of something already noted: the same file, the same page, or a
// draft that has now been saved.
function same(old, item) {
  if (old.path && item.path) return old.path === item.path;
  if (old.text && item.text && old.text === item.text) return true;
  return kindOf(old) === kindOf(item) && old.url && old.url === item.url;
}

// One conversation, shared by voice and typing, and kept in memory only. Each
// instruction gets a new version, and work done for an older one is refused.
function createSession({ now = Date.now, limit = 20 } = {}) {
  let version = 0;
  let turns = [];
  let artifacts = [];

  const current = (value) => value === version;
  const late = (value) => value !== undefined && !current(value);

  // Pass the version a reply was made for, so an overtaken reply isn't kept.
  function add({ role, via, text, version: madeFor }) {
    if (!["user", "assistant"].includes(role)) throw TypeError("Unknown role.");
    if (!["voice", "text"].includes(via)) throw TypeError("Unknown input.");
    if (typeof text !== "string" || !text.trim()) return null;
    if (role === "user") version++;
    else if (late(madeFor)) return null;
    const turn = {
      role,
      via,
      text: cap(redact(text.trim()), textLimit),
      at: now(),
      version,
    };
    turns = [...turns, turn].slice(-limit);
    return turn;
  }

  function cancel() {
    return ++version;
  }

  function note(artifact) {
    if (late(artifact.version)) return null;
    const item = {};
    for (const field of ["path", "title", "url", "text"]) {
      const value = artifact[field];
      if (typeof value === "string" && value.trim())
        item[field] = cap(redact(value), textLimit);
    }
    if (!item.path && !item.url && !item.text) return null;
    if (item.path && !item.title) item.title = path.basename(item.path);
    const old = artifacts.find((other) => same(other, item));
    const merged = { ...old, ...item, at: now(), version };
    merged.kind = kindOf(merged);
    artifacts = [...artifacts.filter((other) => other !== old), merged].slice(
      -limit,
    );
    return merged;
  }

  // "It" is the last thing Dive made, or else the last page it read. When one
  // instruction left several candidates, return null so Dive asks instead.
  function resolve(phrase) {
    const said = String(phrase ?? "")
      .toLowerCase()
      .replace(/[.,!?]+$/, "")
      .trim();
    const field = names.find(([pattern]) => pattern.test(said))?.[1];
    if (!field && !pronoun.test(said)) return null;
    let found = artifacts.filter((item) => !field || item[field]);
    const newest = Math.max(...found.map((item) => item.version));
    found = found.filter((item) => item.version === newest);
    const made = found.filter(({ kind }) => kind !== "page");
    if (!field && made.length) found = made;
    const different = new Set(
      found.map((item) => (field ? item[field] : item)),
    );
    if (different.size !== 1) return null;
    // A summary remembers its source, but "the page" means the page itself.
    const page = field === "url" && found.find(({ kind }) => kind === "page");
    return page || found.at(-1);
  }

  // Enough for a model to follow on. Only the latest draft keeps its full text.
  function context() {
    const draft = artifacts.findLast(({ text }) => text);
    return {
      version,
      turns: turns.map(({ role, via, text }) => ({
        role,
        via,
        text: cap(text, briefLimit * 4),
      })),
      artifacts: artifacts.slice(-recentArtifacts).map((item) => {
        const { at, version: madeFor, ...shown } = item;
        if (shown.text && item !== draft)
          shown.text = cap(shown.text, briefLimit);
        return shown;
      }),
    };
  }

  // Forgetting the conversation also cuts off whatever is still running for it.
  function clear() {
    turns = [];
    artifacts = [];
    version++;
  }

  return {
    add,
    cancel,
    clear,
    context,
    current,
    note,
    resolve,
    get version() {
      return version;
    },
  };
}

module.exports = { createSession };
