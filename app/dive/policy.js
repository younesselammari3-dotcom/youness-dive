// The one place that decides whether an action needs the person's yes. The
// button, the shortcut, the saved workflow and the model's own idea of an
// action all end here, so the same effect always gets the same question.
//
// Facts from this Mac come first: the control's name, the app in front, the
// key and what has the keyboard. A model can add a question. It can't remove
// one, and neither can a web page.
const { menuPath } = require("../commands");
const {
  cost,
  named,
  needsHand,
  browsers,
  messengers,
  terminals,
  files,
} = require("../controls/cost");

const modes = ["matters", "all"];

// What is at a place that isn't in the list of named controls. `name` is what
// a person reads there and `role` the kind of thing that was hit, both found on
// this Mac.
const passive = new Set([
  "text",
  "area",
  "search",
  "row",
  "cell",
  "scrollbar",
  "slider",
  "column",
  "divider",
]);
function evidence(seen) {
  if (!seen) return { known: false };
  if (seen.name) return { known: true, kind: named(seen.name) };
  if (passive.has(seen.role)) return { known: true, kind: null };
  return { known: false };
}

// Return presses whatever has the keyboard, so that decides what it does.
function returnKey({ app, focus }) {
  if (!app) return "unknown";
  if (terminals.test(app.id)) return "run";
  if (messengers.test(app.id)) return "send";
  if (focus?.role === "button") return named(focus.name) || "unknown";
  if (focus?.role === "search") return null;
  // A line break in a document. A chat on a web page sends instead.
  if (focus?.role === "area") return browsers.test(app.id) ? "unknown" : null;
  if (focus?.role === "text") return browsers.test(app.id) ? "unknown" : null;
  if (["row", "cell", "column"].includes(focus?.role)) return null;
  return "unknown";
}

// Why this step could cost something, or null when it's routine.
function effect(step, { item, app, focus, seen, source, platform } = {}) {
  const kind = cost(step, { item, app, platform });
  if (step.action === "menu")
    return kind && kind !== "unknown"
      ? kind
      : named(menuPath(step.text).at(-1));
  // In Finder a drag moves what is under it. Elsewhere it sizes or selects.
  if (step.action === "drag")
    return kind ?? (!app || files.test(app.id) ? "move" : null);
  const typed = step.action === "type" && /[\r\n]/.test(step.text);
  const enter =
    step.action === "press" && /^(?:enter|space)$/i.test(step.text.trim());
  if (enter || typed) {
    if (kind && kind !== "unknown") return kind;
    // Space types a space unless a control has the keyboard.
    if (/^space$/i.test(step.text?.trim()) && focus && focus.role !== "button")
      return null;
    const result = returnKey({ app, focus });
    // Somebody who says “press Return” knows where they are. Sending, running
    // and buttons with a name that costs something still ask.
    return result === "unknown" && source === "local" ? null : result;
  }
  if (step.action.includes("click") && !item) {
    const found = evidence(seen);
    if (found.kind) return found.kind;
    // Somebody who says “click” points at the place themselves.
    return found.known || source === "local" ? null : "unknown";
  }
  // So does somebody who asks for a key or a recording word for word.
  if (source === "local" && ["unknown", "record"].includes(kind)) return null;
  return kind;
}

// `ask` is whether to stop for a question, `hand` whether a spoken yes is not
// enough for it.
function decide(step, context = {}) {
  const { item, mode = "matters", source = "model" } = context;
  const kind = effect(step, context);
  // A number on the screen stands for a control whose name may be missing.
  // Any setting it doesn't know asks every time.
  const ask = !!kind || mode !== "matters" || source === "number";
  return { ask, kind, hand: ask && needsHand(step, kind, item) };
}
module.exports = { decide, effect, modes };
