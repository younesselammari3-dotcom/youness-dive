// A Mac made of plain objects. It has windows, a keyboard focus, a pointer and
// an outbox that only exists here. The real Controller, Guard and policy run
// on it, so a test says what the app would do without touching a desktop.
const { Guard } = require("../../app/controls/guard");
const { Controller } = require("../../app/dive/controller");
const { Takeover } = require("../../app/dive/takeover");
const { Pointer } = require("../../app/pointer");

const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
const inside = (p, b) =>
  p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
const box = (x, y, width, height) => ({ x, y, width, height });

function mailWindow(mac, id = "draft") {
  const draft = { to: "sam@example.com", subject: "Lunch", body: "" };
  const send = () => mac.outbox.push({ ...draft });
  return {
    id,
    app: { id: "com.apple.mail", name: "Mail", file: "Mail.app", pid: 7 },
    frame: box(100, 100, 600, 600),
    draft,
    // What a person sees in it. Any difference is a different picture.
    look: () => JSON.stringify(draft),
    controls: [
      {
        id: id + "-send",
        role: "button",
        name: "Send",
        ...box(120, 110, 40, 30),
        press: send,
      },
      {
        id: id + "-font",
        role: "button",
        name: "Show fonts",
        ...box(180, 110, 40, 30),
        press: () => (draft.fonts = !draft.fonts),
      },
    ],
    fields: [
      {
        id: id + "-body",
        role: "area",
        ...box(120, 300, 560, 380),
        type: (text) => (draft.body += text),
        value: () => draft.body,
      },
    ],
    keys: { "primary+shift+d": send },
  };
}
function plainWindow(id, app, { role = "area", frame, ...rest } = {}) {
  const state = { text: "" };
  return {
    id,
    app,
    state,
    frame: frame ?? box(720, 100, 260, 600),
    look: () => JSON.stringify(state),
    controls: [],
    fields: [
      {
        id: id + "-field",
        role,
        ...box((frame?.x ?? 720) + 10, (frame?.y ?? 100) + 60, 200, 100),
        type: (text) => (state.text += text),
        value: () => state.text,
      },
    ],
    keys: {},
    ...rest,
  };
}

function simulate({ approve = () => true, windows, openFile } = {}) {
  const mac = {
    version: 0,
    outbox: [],
    asked: [],
    windows: [],
    front: null,
    field: null,
    pointer: { x: 900, y: 900 },
    button: null,
    held: [],
    moves: 0,
    log: [],
    settled: [],
    streams: { mic: true, screen: true },
    hooks: {},
  };
  mac.windows = windows
    ? windows(mac)
    : [
        mailWindow(mac),
        plainWindow("notes", {
          id: "com.apple.TextEdit",
          name: "TextEdit",
          file: "TextEdit.app",
          pid: 8,
        }),
      ];
  mac.focus = (id, field) => {
    mac.front = mac.windows.find((w) => w.id === id);
    mac.field = field ?? mac.front.fields[0] ?? null;
  };
  mac.focus(mac.windows[0].id);
  const at = (p) =>
    [mac.front, ...mac.windows].find((w) => w && inside(p, w.frame));
  const strokes = { clicks: 0, keys: 0 };
  // Everything that reaches an app, in order.
  const input = (...entry) => mac.log.push(entry);
  const driver = {
    typing: () => !!mac.typing,
    pressing: () => false,
    clicks: () => strokes.clicks,
    strokes: () => strokes.keys,
    moves: () => mac.moves,
    move: (p) => (mac.pointer = { ...p }),
    click(p, button, count, flags = 0) {
      strokes.clicks += count;
      input("click", p.x, p.y, button, count, flags);
      const window = at(p);
      if (!window) return;
      mac.front = window;
      const control = window.controls.find((c) => inside(p, c));
      const field = window.fields.find((f) => inside(p, f));
      if (field) mac.field = field;
      control?.press?.({ flags, count });
      window.click?.(p, { flags, count, button });
      mac.hooks.clicked?.(p);
    },
    scroll: (dy) => input("scroll", dy),
    press(text) {
      strokes.keys++;
      input("press", text);
      mac.front.keys[text]?.();
      if (!mac.front.keys[text]) mac.front.key?.(text);
    },
    type(events) {
      const text = [events].flat().join("");
      input("type", text);
      mac.field?.type?.(text);
      mac.hooks.typed?.(text);
    },
    down(p, flags) {
      mac.button = { from: p, at: p, flags };
      input("down", p.x, p.y);
      mac.windows.find((w) => inside(p, w.frame))?.grab?.(p);
    },
    drag(p) {
      mac.button.at = p;
      mac.pointer = { ...p };
      mac.hooks.dragged?.(p);
    },
    up(p) {
      input("up", p.x, p.y);
      const { from } = mac.button;
      mac.button = null;
      at(from)?.drop?.(from, p);
    },
    hold(name, flags) {
      mac.held.push(name);
      const bit = { primary: 1 << 20, shift: 1 << 17, alt: 1 << 19 }[name];
      return {
        flags: flags | bit,
        release: () => mac.held.splice(mac.held.indexOf(name), 1),
      };
    },
  };
  const picture = () =>
    mac.windows
      .map((w) => w.id + (w === mac.front ? "*" : "") + w.look())
      .join("|");
  const focus = async () => {
    await mac.hooks.focus?.();
    if (!mac.front) return null;
    const { id, role, name, x, y, width, height } = mac.field ?? {};
    return {
      window: mac.front.id,
      frame: mac.front.frame,
      field: id && { id, role, name, x, y, width, height },
    };
  };
  const access = {
    close() {},
    focus,
    async run(method, target = {}) {
      const { front } = mac;
      if (method === "snapshot")
        return {
          window: front.id,
          controls: front.controls.map(
            ({ id, role, name, x, y, width, height }) => ({
              id,
              role,
              name,
              x,
              y,
              width,
              height,
            }),
          ),
        };
      const live =
        target.window === front.id &&
        front.controls.find(
          (c) =>
            c.id === target.control.id &&
            ["name", "x", "y"].every((k) => c[k] === target.control[k]),
        );
      if (!live) return false;
      if (method === "matches") return true;
      input("ax", live.name);
      live.press({ flags: 0, count: 1 });
      return mac.silent ? null : true;
    },
    probe: async (p) => {
      const window = at(p);
      const field = window?.fields.find((f) => inside(p, f));
      const spot = window?.spots?.find((s) => inside(p, s));
      return (
        (spot && { role: spot.role, name: spot.name }) ||
        (field && { role: field.role }) ||
        null
      );
    },
    // Menus and windows of the app in front.
    async look(method, { path, owner, press, how, area }) {
      const { front } = mac;
      if (owner && owner !== front.app.pid) return { error: "front" };
      if (method === "arrange") {
        input("window", how);
        if (how === "left") front.frame = { ...area, width: area.width / 2 };
        return { done: how === "left", id: front.id, box: front.frame };
      }
      if (method !== "menu") return { error: "unknown" };
      const item = front.menus?.[path.join(" > ")];
      if (!item) return { error: "missing", options: [] };
      const found = {
        owner: front.app.pid,
        name: path.at(-1),
        path,
        enabled: item.enabled !== false,
        checked: !!item.checked,
      };
      if (!press) return found;
      input("menu", path.join(" > "));
      item.press?.();
      return { ...found, pressed: item.answer ?? "done" };
    },
    letter: async () => {
      const draft = mac.front.draft;
      return (
        draft && {
          to: draft.to,
          subject: draft.subject,
          attachments: draft.attachments?.length ?? 0,
        }
      );
    },
    typed: async (text) => mac.field?.value?.().endsWith(text) ?? null,
  };
  // Time passes only in steps, so a test never waits.
  const delay = async () => {
    await null;
    await mac.hooks.tick?.();
  };
  const guard = new Guard({
    access,
    bounds: () => bounds,
    read: async () => picture(),
    patchMatches: (a, b) => a === b,
    approve: async (proposal) => {
      mac.asked.push(proposal);
      const answer = await approve(proposal, mac);
      return answer === true ? "click" : answer;
    },
    showLabel() {},
    delay,
    reviewMode: () => mac.mode ?? "matters",
    front: () => mac.front?.app ?? null,
    see: (step) => access.probe({ x: step.x, y: step.y }),
    nameAt: async (at) => mac.nameAt?.(at),
  });
  const pointer = new Pointer({ driver, cursor: () => mac.pointer, delay });
  const takeover = new Takeover({
    count: () => mac.moves,
    position: () => mac.pointer,
    borrowed: () => pointer.away,
  });
  takeover.watch(driver);
  const desk = new Controller({
    driver,
    guard,
    platform: "darwin",
    mac: true,
    ownPointer: true,
    pointer,
    delay,
    takeover,
    version: () => mac.version,
    config: () => ({}),
    reviewing: () => false,
    talking: () => false,
    multiple: () => false,
    cursor: () => mac.pointer,
    position: () => mac.pointer,
    tookMouse: () => false,
    barFocused: () => false,
    bounds: () => ({ ...(mac.display ?? bounds) }),
    toScreen: (p) => p,
    front: () => mac.front?.app ?? null,
    frontNow: () => null,
    inFront: async () => null,
    keyboardTarget: async () => mac.front?.id,
    trusted: () => mac.trusted !== false,
    workArea: () => ({ x: 0, y: 25, width: 1000, height: 975 }),
    status() {},
    showPointer: async () => {},
    tap() {},
    mark: (s) => mac.log.push(["mark", s.action]),
    park: () => false,
    alreadyThere: () => false,
    open: async (name) => {
      input("open", name);
      mac.focus(name);
      return ["verified", name + " is in front"];
    },
    openFile: async (step) => {
      const { action, file, app } = step;
      mac.log.push([action, file]);
      if (openFile) return openFile(step);
      return ["verified", (app ?? "Finder") + " is in front"];
    },
    pressing: (text, token, press) => press(),
    typing: async (text, { checkKeys, sending }) => {
      for (const part of text.match(/[\s\S]{1,12}/g)) {
        await checkKeys();
        sending();
        driver.type(part);
        await delay();
      }
    },
    take: async () => "",
    settled: (result) => mac.settled.push(result),
  });
  // Stop, Escape, a correction and a takeover all end up here.
  mac.cancel = () => {
    guard.reset();
    desk.cancel();
    mac.version++;
  };
  mac.stop = () => {
    mac.cancel();
    mac.streams = { mic: false, screen: false };
  };
  // What an AI does first: it gets a picture.
  mac.look = async () => {
    const frame = picture();
    guard.saw(frame, guard.hands());
    await guard.observe(frame);
  };
  mac.act = async (steps, options) => {
    if (options?.source !== "local") await mac.look();
    return desk.submit(structuredClone([steps].flat()), options);
  };
  mac.change = (step, version) => desk.change(step, { version });
  return Object.assign(mac, { desk, guard, driver, access, picture, strokes });
}
module.exports = { simulate, mailWindow, plainWindow, box, inside };
