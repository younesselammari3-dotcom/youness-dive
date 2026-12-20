// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const {
  windowsKeys,
  windowsKeyboard,
  windowsTyping,
  windowsClick,
  countPresses,
  countStrokes,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  // The first amount isn't one of the variable arguments. Apple silicon passes
  // those elsewhere, and macOS would scroll by whatever happens to be there.
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, int32_t)",
  );
  const locate = lib.func("CGEventSetLocation", "void", ["void *", point]);
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const held = lib.func("bool CGEventSourceButtonState(int, uint32_t)");
  const counter = lib.func(
    "uint32_t CGEventSourceCounterForEventType(int, uint32_t)",
  );
  // While a program drags, and shortly after its other input, macOS holds back
  // the person's mouse unless the program allows it. People come first here.
  const source = lib.func("void *CGEventSourceCreate(int)")(0);
  const permit = lib.func(
    "void CGEventSourceSetLocalEventsFilterDuringSuppressionState(void *, uint32_t, uint32_t)",
  );
  const everything = 7;
  for (const state of [0, 1]) permit(source, everything, state);
  lib.func(
    "void CGEventSourceSetLocalEventsSuppressionInterval(void *, double)",
  )(source, 0);
  // Everything enters after the hardware (1). macOS counts what comes earlier
  // (0) as the person's own, late and not every time, and then Dive would take
  // itself for a hand. scripts/live/counts.js shows both.
  const emit = (e) => {
    post(1, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    // What a hand did with the mouse. Nothing that Dive sends is in here.
    moves: () => [5, 6, 7, 27].reduce((sum, type) => sum + counter(1, type), 0),
    pressing: () => [0, 1, 2].some((button) => held(1, button)),
    // How often a mouse button has gone down. Only the difference means something.
    clicks: () => [1, 3, 25].reduce((sum, type) => sum + counter(1, type), 0),
    // The same for keys. What Dive types isn't in here.
    strokes: () => counter(1, 10),
    move(p) {
      emit(mouse(source, 5, p, 0));
    },
    // The parts of a drag. app/dive/holds.js makes sure each “down” gets its
    // “up”, whatever happens in between.
    down(p, mask = 0) {
      const e = mouse(source, 1, p, 0);
      field(e, 1, 1);
      flags(e, mask);
      emit(e);
    },
    drag(p, mask = 0) {
      const e = mouse(source, 6, p, 0);
      field(e, 1, 1);
      flags(e, mask);
      emit(e);
    },
    up(p, mask = 0) {
      const e = mouse(source, 2, p, 0);
      field(e, 1, 1);
      flags(e, mask);
      emit(e);
    },
    click(p, button, count, mask = 0) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(source, type, p, +right);
          field(e, 1, i);
          if (mask) flags(e, mask);
          emit(e);
        }
    },
    // Without a place, macOS takes the one where it knows the pointer. That can
    // be the one before, and then another window scrolls.
    scroll(dy, p) {
      const e = wheel(source, 0, 1, -dy);
      if (p) locate(e, p);
      emit(e);
    },
    key(code, down, mask) {
      const e = keyboard(source, code, down);
      flags(e, mask);
      emit(e);
    },
    // Takes the key events that macText prepares.
    type(events) {
      for (const text of events) {
        for (const down of [true, false]) {
          const e = keyboard(source, 0, down);
          flags(e, 0);
          unicode(e, text.length, Buffer.from(text, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const classOf = lib.func("int GetClassNameW(void *, void *, int)");
  const keyboard = windowsKeyboard(lib.func("int16_t GetAsyncKeyState(int)"));
  const held = countPresses(keyboard);
  const strokes = countStrokes(held);
  const metric = lib.func("int GetSystemMetrics(int)");
  const clip = lib.func("int ClipCursor(const void *)");
  const affinity = lib.func(
    "int GetWindowDisplayAffinity(void *, _Out_ uint32_t *)",
  );
  const device = lib.func(
    "int EnumDisplayDevicesW(const void *, uint32_t, void *, uint32_t)",
  );
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  return {
    active,
    focus,
    // The taskbar has the keyboard for a moment while it moves between apps.
    passing(window) {
      const name = Buffer.alloc(64);
      const length = classOf(window, name, 32);
      return /^Shell_(?:Secondary)?TrayWnd$/.test(
        name.toString("utf16le", 0, length * 2),
      );
    },
    typing: () => windowsTyping(held),
    beginInput: keyboard.begin,
    pressing: () => [1, 2, 4].some((button) => held(button) < 0),
    clicks: () => held.clicks(),
    strokes,
    enterHeld: () => held(13) < 0,
    heldKeys: () => [...windowsKeys(held)],
    // The number Windows gives the main display, or null if that's unclear.
    // Chromium numbers the screens it captures in the same order.
    primaryScreen() {
      const main = [];
      for (let i = 0; i < 64; i++) {
        const info = Buffer.alloc(840); // DISPLAY_DEVICEW
        info.writeUInt32LE(info.length);
        if (!device(null, i, info, 0)) break;
        // Switched on (1) and main (4).
        if ((info.readUInt32LE(324) & 5) === 5) main.push(i);
      }
      return main.length === 1 ? main[0] : null;
    },
    // Did Windows agree to leave this window out of pictures of the screen?
    leftOut(handle) {
      const value = [0];
      return (
        !!affinity(ffi.decode(handle, "void *"), value) && value[0] === 0x11
      );
    },
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) => {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    // Keep the pointer on one spot for a moment. A click goes wherever it is
    // when the app gets to it, and a hand on the mouse would move that.
    pin({ x, y }) {
      const area = Buffer.alloc(16);
      [x, y, x + 1, y + 1].forEach((v, i) => area.writeInt32LE(v, i * 4));
      clip(area);
    },
    unpin: () => clip(null),
    // The click also carries its own position.
    click(p, button, count) {
      const flag = button === "right" ? 8 : 2;
      const area = [76, 77, 78, 79].map((index) => metric(index));
      const events = windowsClick(p, area, flag, count);
      const size = events.length / 40;
      if (send(size, events, 40) !== size)
        throw Error("Windows blocked input to this window.");
    },
    scroll: (dy) => mouse(2048, 0, 0, -dy >>> 0, 0),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
const modifiers = {
  primary: 1 << 20,
  meta: 1 << 20,
  shift: 1 << 17,
  ctrl: 1 << 18,
  alt: 1 << 19,
};
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  let mask = 0;
  const held = [];
  let releaseError;
  try {
    for (const k of chord) {
      const flags = mask | (modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], true, flags);
      mask = flags;
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      try {
        driver.key(keys[k][mac ? 0 : 1], false, mask);
      } catch (error) {
        // Attempt every remaining release without masking a failed press.
        releaseError ??= error;
      }
    }
  }
  if (releaseError) throw releaseError;
};
// Keep one modifier down until `release`. Only a Mac needs the flags.
if (mac)
  driver.hold = (name, flags = 0) => {
    const key = normalizeShortcut(name + "+a").split("+")[0];
    if (!Object.hasOwn(modifiers, key)) throw Error("Unsupported shortcut");
    const code = keys[key][0];
    const now = flags | modifiers[key];
    driver.key(code, true, now);
    return { flags: now, release: () => driver.key(code, false, flags) };
  };
module.exports = driver;
