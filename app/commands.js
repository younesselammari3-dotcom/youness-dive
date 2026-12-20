const { quickCommand } = require("./languages");
const { shortcut } = require("./shortcuts");
const { windowsApps } = require("./windows-apps");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const appNames = [...Object.keys(programs), ...folders];
if (process.platform === "win32") appNames.push(...windowsApps);
// Names models often use for the same programs.
const aliases = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  "microsoft edge": "edge",
  "microsoft word": "word",
  "microsoft excel": "excel",
  "microsoft teams": "teams",
  "visual studio code": "vscode",
  "vs code": "vscode",
  finder: "files",
  "file explorer": "files",
  "system settings": "settings",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
};
// On a Mac every installed app can be opened. The app sets this at startup.
let installed = null;
const useInstalled = (find) => (installed = find);
const arrangements = [
  "left",
  "right",
  "top",
  "bottom",
  "fill",
  "center",
  "minimize",
  "close",
];
const holdable = ["primary", "shift", "alt", "ctrl"];
// “File > Export as PDF…”, however the steps are separated.
const menuPath = (text) =>
  text
    .split(/\s*(?:>|›|→|▸)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
// "Chrome", "Google Chrome.app" and "Safari" mean listed programs.
function appName(text) {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.app$/, "");
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}
// Every desktop driver accepts these chords.
const chordPattern =
  "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown)";
const chordOnly = new RegExp("^" + chordPattern + "$", "i");
// Models and people spell the same keys many ways. Map every alias onto a
// canonical chord the drivers and chordPattern already accept.
const aliasKeys = {
  control: "ctrl",
  ctl: "ctrl",
  cmd: "primary",
  command: "primary",
  win: "meta",
  windows: "meta",
  super: "meta",
  os: "meta",
  gui: "meta",
  option: "alt",
  opt: "alt",
  return: "enter",
  cr: "enter",
  esc: "escape",
  del: "delete",
  bs: "backspace",
  spacebar: "space",
  "space bar": "space",
  arrowup: "up",
  arrow_up: "up",
  "arrow up": "up",
  arrowdown: "down",
  arrow_down: "down",
  "arrow down": "down",
  arrowleft: "left",
  arrow_left: "left",
  "arrow left": "left",
  arrowright: "right",
  arrow_right: "right",
  "arrow right": "right",
  pgup: "pageup",
  page_up: "pageup",
  "page up": "pageup",
  prior: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  "page down": "pagedown",
  next: "pagedown",
  equal: "=",
  equals: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  forwardslash: "/",
  bracketleft: "[",
  leftbracket: "[",
  bracketright: "]",
  rightbracket: "]",
};
// Empty components stay in the result so chordOnly and the drivers reject
// "+delete", "ctrl++a" and "ctrl+enter+" instead of dropping them. A literal
// plus stays unsupported: unshifted "=" types "=" on a US layout.
function normalizeShortcut(value) {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\+\s*/g, "+")
    .split("+")
    .map((part) => (Object.hasOwn(aliasKeys, part) ? aliasKeys[part] : part))
    .join("+");
}

// Workflows also accept these prefixes but their values are case-sensitive.
function withoutCommandPrefix(input) {
  return input
    .replace(/^(?:hey,?\s+)?(?:youness\s+)?dive,?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+/i, "")
    .replace(/^please,?\s+/i, "");
}
function spoken(input) {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ");
  return withoutCommandPrefix(text).replace(/,? please$/, "");
}
// Nothing but a wish to stop, in the languages Dive speaks and a few more.
// “Stop the music” is a request like any other.
const stopWords =
  /^(?:(?:stop|cancel|never ?mind|halt|stopp|arrête|para|ferma|pare)(?: (?:it|that|this|now|dive))?|그만(?:해|해줘)?|멈춰(?:줘)?|중지(?:해|해줘)?|취소(?:해|해줘)?|스톱|停(?:下|止|下来|下來)?|取消|别动|別動)$/;
const asksToStop = (input) => {
  const said = spoken(input.replace(/[。！]+$/, ""));
  // People repeat it when it matters: “Stop, stop!”
  const words = said.split(/[\s,.!，。！、]+/).filter(Boolean);
  return (
    stopWords.test(said) ||
    (words.length > 0 && words.every((word) => stopWords.test(word)))
  );
};
const chineseCommands = (language = "auto") =>
  ["auto", "zh", "zh-Hans", "zh-Hant"].includes(language);
const arrows = { 左: "left", 右: "right", 上: "up", 下: "down" };

function local(input, language, platform = process.platform) {
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  if (chineseCommands(language)) {
    if (
      /^(?:打开|打開|开启|開啟) *(?:Google +)?Chrome[。！.!]?$/i.test(
        input.trim(),
      )
    )
      return { action: "open", text: "chrome" };
    const arrow = /^按下?向([左右上下])[键鍵][。！.!]?$/.exec(input.trim());
    if (arrow) return { action: "press", text: arrows[arrow[1]] };
  }
  const text = spoken(input);
  // "Open up Safari", "open the calculator app" and "open my pictures folder".
  const open =
    /^open (?:up )?(?:(?:my|the) )?([a-z ]+?)(?: (app|folder))?$/.exec(text);
  if (open) {
    const name = appName(open[1]);
    const kind = open[2];
    if (
      (kind !== "app" && folders.includes(name)) ||
      (kind !== "folder" &&
        (Object.hasOwn(programs, name) ||
          (platform === "win32" && windowsApps.includes(name))))
    )
      return { action: "open", text: name };
  }
  if (platform === "darwin") {
    const other =
      /^(?:open|launch|start) (?:up )?(?:(?:my|the) )?(.{2,60}?)(?: app)?$/.exec(
        text,
      );
    // Only a name that fits. “Open the second link” is for the AI.
    const app = other && installed?.(other[1]);
    if (app) return { action: "open", text: other[1] };
    const menu =
      /^(?:choose|select|click|use|menu)(?: menu)? (.+(?:>|›|→).+)$/i.exec(
        withoutCommandPrefix(input.trim()),
      );
    if (menu) return { action: "menu", text: menu[1].trim() };
    const window =
      /^(?:(?:put|move|snap) (?:the |this )?window (?:to the |on the |in the )?(left|right|top|bottom|center|middle)(?: half| side)?|(maximi[sz]e|fill the screen with|minimi[sz]e|center) (?:the |this )?window)$/.exec(
        text,
      );
    if (window) {
      const how = window[1] ?? window[2];
      return {
        action: "window",
        text: /^max|^fill/.test(how)
          ? "fill"
          : /^min/.test(how)
            ? "minimize"
            : how === "middle"
              ? "center"
              : how,
      };
    }
  }
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact and accept key aliases.
  // Normalize and validate each candidate in order: the raw text, then
  // prefixes stripped with the literal period kept, then the spoken form.
  // An invalid candidate falls through, so negations and added actions that
  // merely contain "press ..." stay rejected.
  const key = /^press ([\s\S]+)$/i;
  const spaced = input.trim().replace(/\s+/g, " ");
  for (const candidate of [input.trim(), withoutCommandPrefix(spaced), text]) {
    const chord = key.exec(candidate);
    if (!chord) continue;
    // Speech often omits the plus signs. Only split leading modifiers,
    // leaving names like "page down" and the model's grammar intact.
    let press = normalizeShortcut(chord[1]);
    if (!press.includes("+") && press.includes(" ")) {
      const words = press.split(" ");
      const modifiers = [];
      while (modifiers.length < 4 && words.length > 1) {
        const key = normalizeShortcut(words[0]);
        if (!/^(primary|ctrl|alt|shift|meta)$/.test(key)) break;
        modifiers.push(key);
        words.shift();
      }
      press = [...modifiers, normalizeShortcut(words.join(" "))].join("+");
    }
    if (chordOnly.test(press)) return { action: "press", text: press };
  }
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Only exact, single navigation commands can bypass a ChatGPT turn.
function navigation(step) {
  return (
    step?.action === "scroll" ||
    step?.action === "open" ||
    (step?.action === "press" &&
      /^(?:primary\+[0-9tfl=-]|ctrl\+(?:shift\+)?tab|pageup|pagedown|left|right|up|down)$/.test(
        step.text,
      ))
  );
}

// “Open Downloads and scroll down” is several commands in one sentence. Every
// part has to be a routine one by itself, or the whole sentence is for the AI.
function sequence(input, language) {
  if (/^\s*(?:type|label)\b/i.test(input)) return;
  const parts = spoken(input)
    .split(/\s*[,;]\s*(?:and\s+)?(?:then\s+)?|\s+(?:and\s+then|and|then)\s+/)
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return;
  const steps = parts.map((part) => local(part, language));
  if (steps.every((s) => navigation(s) || s?.action === "window"))
    return { action: "sequence", steps };
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language) {
    const step = this.peek(input, language);
    this.reset();
    return step;
  }
  // The same answer, without using up the follow-up.
  peek(input, language = "auto") {
    const { previous } = this;
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more)$/.test(
        spoken(input),
      ) ||
        (chineseCommands(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
// A name that several apps answer to is for the person to settle.
function openTarget(s) {
  const name = appName(s.text);
  if (appNames.includes(name)) {
    s.text = name;
    return;
  }
  const app = installed?.(s.text);
  if (!app) throw Error("Unsupported app");
  if (app.options)
    throw Error("Which app do you mean? " + app.options.join(" · "));
  s.text = app.name;
  s.path = app.file;
}
const actions = [
  "open",
  "move",
  "click",
  "double_click",
  "right_click",
  "drag",
  "menu",
  "window",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
];
const { effects } = require("./controls/cost");
const number = { type: "number", minimum: 0, maximum: 1000 };
const maxSteps = 8;
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits. All positions and dimensions use 0 to 1000 on each axis. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action", "effect"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "Literal typing, label, shortcut, the path in the menu bar for menu, such as File > Save As…, one of " +
                arrangements.join("/") +
                " for window, or an app name: " +
                appNames.join(", "),
            },
            tx: { ...number, description: "drag only: where it ends" },
            ty: { ...number, description: "drag only: where it ends" },
            hold: {
              type: "array",
              items: { type: "string", enum: holdable },
              description: "Keys to hold down during a click or drag",
            },
            dy: {
              type: "integer",
              description: "Scroll amount. Positive down.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
            effect: {
              type: "string",
              enum: effects,
              description:
                "What this step itself causes. pay: buys, books or orders. delete: removes anything. send: sends, posts, publishes or shares. move: moves or renames files. run: runs a command. agree: accepts terms, installs or grants access. Otherwise none. Dive asks the person first.",
            },
          },
        },
      },
    },
  },
};
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    const { action: a, x, y, w, h } = s;
    if (
      ["open", "type", "press", "label"].includes(a) &&
      (typeof s.text !== "string" || !s.text || s.text.length > 5000)
    )
      throw Error("Invalid text");
    if (a === "open") {
      openTarget(s);
    }
    if (a === "menu" && !menuPath(String(s.text ?? "")).length)
      throw Error("Invalid menu");
    if (a === "menu" && s.text.length > 300) throw Error("Invalid menu");
    if (a === "window" && !arrangements.includes(s.text))
      throw Error("Invalid window arrangement");
    if (
      s.hold != null &&
      (!Array.isArray(s.hold) ||
        new Set(s.hold).size !== s.hold.length ||
        !s.hold.every((key) => holdable.includes(key)) ||
        (s.hold.length && !/click|drag/.test(a)))
    )
      throw Error("Invalid held keys");
    if (
      a === "drag" &&
      ![s.tx, s.ty].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)
    )
      throw Error("Invalid position");
    if (a === "press") {
      s.text = normalizeShortcut(s.text);
      if (!chordOnly.test(s.text)) throw Error("Unsupported shortcut");
    }
    if (a === "scroll" && (!Number.isInteger(s.dy) || Math.abs(s.dy) > 3000))
      throw Error("Invalid scroll amount");
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (
      ["move", "drag", "label", "line", "box", "copy_region"].includes(a) ||
      x != null ||
      y != null
    ) {
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000))
        throw Error("Invalid position");
    }
    if (
      ["box", "line", "copy_region"].includes(a) &&
      (![w, h].every((n) => Number.isFinite(n) && n > 0) ||
        x + w > 1000 ||
        y + h > 1000)
    )
      throw Error("Invalid region");
  }
  return steps;
}
module.exports = {
  asksToStop,
  chineseCommands,
  spoken,
  withoutCommandPrefix,
  local,
  navigation,
  normalizeShortcut,
  LocalCommands,
  sequence,
  programs,
  folders,
  validate,
  useInstalled,
  menuPath,
  tool,
  maxSteps,
};
