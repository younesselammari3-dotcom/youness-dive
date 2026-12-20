// The only way anything on the desktop gets clicked, typed, opened or changed.
// Voice, text, saved workflows, numbers and every AI hand their steps to
// `submit`. One batch runs at a time, and each step leaves a result that says
// what was seen, not what was hoped for:
//
//   verified   the expected effect was observed
//   uncertain  input may have gone out, and nothing proves what it did
//   blocked    nothing was sent
//
// It has no Electron in it. The app passes in the screen, the input driver and
// the guard, and the tests pass in a simulated Mac.
const { randomUUID } = require("node:crypto");
const { validate, menuPath } = require("../commands");
const path = require("node:path");
const { needsFocus } = require("../controls/guard");
const files = require("./files");
const { Holds } = require("./holds");

const took = "Paused · You took control";
const moved = "Paused · The target changed. Ask again.";
const marks = ["label", "line", "box"];
const fileChanges = ["save_file", "replace_file", "move_files"];
const fileWindows = ["open_file", "show_file", "draft_mail"];
const changesNothing = [...marks, "wait", "copy_region", "record", "move"];
const keyed = (action) => action === "type" || action === "press";
const pointed = (action) =>
  action.includes("click") || action === "scroll" || action === "drag";

// What may be kept about a step. Typed words and names of files stay out.
function outline({ action, text, dy, hold }) {
  return {
    action,
    ...(action === "type" && { characters: [...text].length }),
    ...(["press", "open", "menu", "window"].includes(action) && { text }),
    ...(dy != null && { dy }),
    ...(hold?.length && { hold }),
  };
}

class Controller {
  // `version` counts every new request, correction, Stop and takeover. A step
  // belongs to the version it was submitted under and dies with it.
  constructor(env) {
    this.env = env;
    this.holds = new Holds(env.driver);
    this.results = [];
    this.running = undefined;
  }
  get busy() {
    return this.running !== undefined;
  }
  // Let go of whatever Dive is holding, and nothing else.
  cancel() {
    this.holds.release();
  }
  // A workflow finds its controls as the desktop changes, so `resolve` can
  // replace each step right before it runs.
  async submit(steps, { source = "model", resolve, version: asked } = {}) {
    const { version, reviewing } = this.env;
    // An answer to something that was stopped or corrected meanwhile.
    if (asked != null && asked !== version()) throw Error("Cancelled");
    if (!resolve) validate(steps);
    if (this.running === version() || reviewing())
      throw Error("Paused · Another action is pending.");
    const token = (this.running = version());
    this.env.begin?.(source);
    try {
      return await this.perform(steps, { source, resolve, token });
    } finally {
      // A newer request may already hold something of its own.
      if (this.running === token) {
        this.running = undefined;
        this.holds.release();
      }
    }
  }
  open(step, { source, token, index }) {
    const app = this.env.front();
    return {
      id: randomUUID(),
      version: token,
      source,
      index,
      ...outline(step),
      app: app && { id: app.id, name: app.name },
      window: null,
      control: null,
      effect: null,
      asked: false,
      sent: false,
      status: null,
      observation: "",
      at: Date.now(),
    };
  }
  close(result, status, observation) {
    if (result.status) return;
    Object.assign(result, {
      status,
      observation,
      took: Date.now() - result.at,
    });
    this.results.push(result);
    if (this.results.length > 200) this.results.shift();
    this.env.settled?.(result);
  }
  async perform(steps, context) {
    const { env } = this;
    const { source, resolve, token } = context;
    const { guard, ownPointer } = env;
    const local = source === "local";
    const batch = {
      steps,
      source,
      local,
      token,
      signal: guard.signal,
      bounds: await env.bounds(),
      split: env.multiple(),
      last: await env.cursor(),
      result: "",
      away: false,
      background: false,
      physical: false,
    };
    if (token !== env.version()) throw Error("Cancelled");
    env.takeover?.start();
    const check = (batch.check = (reviewed) => this.check(batch, reviewed));
    for (const [index, step] of steps.entries()) {
      batch.away = batch.background = batch.physical = false;
      let next = step;
      if (resolve) {
        await check();
        next = await resolve(step, check);
        await check();
        if (!next) continue;
        validate([next]);
      }
      const result = this.open(next, { source, token, index });
      try {
        const more = await this.step(next, { batch, index, result });
        this.close(
          result,
          ...(guard.unverified
            ? ["uncertain", guard.lost ? moved : "The screen didn’t change"]
            : (result.seen ?? ["verified", "Shown on the screen"])),
        );
        if (!more) break;
      } catch (error) {
        const uncertain = result.sent || error.uncertain;
        this.close(
          result,
          uncertain ? "uncertain" : "blocked",
          uncertain
            ? "Stopped after input was sent: " + error.message
            : error.message,
        );
        throw error;
      }
      // The pointer Dive left somewhere is where the next step starts.
      if (!ownPointer && result.place) batch.last = result.place;
    }
    return batch.result;
  }
  async check(batch, reviewed = false) {
    const { env } = this;
    const { guard, driver } = env;
    const late = () => {
      if (batch.token !== env.version()) throw Error("Cancelled");
    };
    late();
    // The question just closed. Its app may not have the keyboard back yet.
    if (reviewed && env.platform === "win32")
      await env.inFront(() => this.check(batch));
    if (
      batch.split &&
      batch.physical &&
      (await guard.otherScreen()) !== batch.away
    )
      throw Error(needsFocus);
    const current = await env.cursor();
    if (reviewed) {
      if (!env.ownPointer) batch.last = current;
      // Going to the question and answering it isn't a takeover.
      env.takeover?.start({ asked: true });
    }
    late();
    const by =
      (env.tookMouse(batch.last, current) && "pointer") ||
      (!batch.background && env.takeover?.took(batch.dragging) && "hand") ||
      (env.barFocused() && "bar") ||
      (driver.typing() &&
        !batch.background &&
        (batch.physical || !guard.concurrent) &&
        "keys");
    if (by) throw Object.assign(Error(took), { by });
    return current;
  }
  // Returns whether the steps after this one may run.
  async step(original, { batch, index, result }) {
    const { env } = this;
    const { guard, driver, platform, ownPointer, mac } = env;
    const { steps, local, token, signal, bounds, check } = batch;
    let s = original;
    const a = s.action;
    if (token !== env.version()) throw Error("Cancelled");
    const pointerInput = pointed(a);
    batch.physical = pointerInput || keyed(a) || ["move", "open"].includes(a);
    if (env.talking() && ownPointer && driver.typing()) guard.concurrent = true;
    if (batch.split && batch.physical) {
      batch.away = await guard.otherScreen();
      signal.throwIfAborted();
      if (batch.away == null) throw Error(needsFocus);
      if (
        pointerInput &&
        s.x == null &&
        (batch.last.x < bounds.x ||
          batch.last.y < bounds.y ||
          batch.last.x >= bounds.x + bounds.width ||
          batch.last.y >= bounds.y + bounds.height)
      )
        throw Error(needsFocus);
    }
    if (
      batch.physical &&
      (batch.away || guard.concurrent || guard.backgroundWindow)
    ) {
      if (local || a !== "click" || s.x == null || s.hold?.length)
        throw Error(needsFocus);
      batch.background = true;
    }
    if (![...marks, "open", "record"].includes(a)) await check();
    env.status(s);
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!local && a.includes("click") && s.x == null) {
      const x = ((batch.last.x - bounds.x) * 1000) / bounds.width,
        y = ((batch.last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the shared display.");
      s = { ...s, x, y };
    }
    // Bind each key step before review. An earlier click may legitimately
    // select a window, but approval must never transfer to another one.
    const target = keyed(a) ? await this.keyboard(signal, check) : null;
    let stays = null;
    const checkKeys = async () => {
      if (
        target &&
        platform !== "win32" &&
        (await this.keyboard(signal, check, target)) !== target
      )
        throw Error(moved);
      await stays?.();
      // A focus lookup can itself await a helper. Check takeover again.
      await check();
      // The window can be away for a moment. A click meanwhile still counts.
      const both = async () => {
        await check();
        await stays?.();
      };
      if (platform === "win32" && (await env.inFront(both, target)) !== target)
        throw Error(moved);
      await stays?.();
    };
    // The menu is read first, so the question names what is really there.
    let menu;
    if (a === "menu") {
      menu = await this.menu(s);
      s = { ...s, text: menu.path.join(" > ") };
    }
    // It arrives while the target is checked, and before any question.
    const shown =
      ownPointer && s.x != null && (a === "move" || pointerInput)
        ? env.showPointer(s)
        : null;
    // The same question for every way to ask for this step. It comes before
    // Accessibility, the pointer, a key or a file is touched.
    guard.decision = null;
    const before = local
      ? await guard.consent(s, check)
      : await guard.before(s, check, {
          source: batch.source,
          background: batch.background,
        });
    Object.assign(result, guard.decision);
    result.window ??= target ?? null;
    if (token !== env.version()) throw Error("Cancelled");
    if (batch.background && !before.pressed) throw Error(needsFocus);
    const turn = { arrived: false, hand: null };
    // What the person does from here on isn't part of this step. `own` is what
    // Dive is about to add to the counts. A Mac counts its shortcuts too.
    const starts = (own = {}) => {
      turn.hand = {
        ...guard.hands(),
        own,
        window: env.frontNow(),
        there: a === "open" && env.alreadyThere(s.text),
        // Whether keys follow. They must not go where the person just clicked.
        keys: steps.slice(index + 1).some(({ action }) => keyed(action)),
      };
    };
    const clicking = async (place) => {
      const double = a === "double_click" ? 2 : 1;
      // Windows tells that a button went down, not how often. A Mac only
      // counts the person's own clicks and keys.
      starts({ clicks: mac ? 0 : 1 });
      result.sent = true;
      await this.holds.with(s.hold, (flags) =>
        driver.click(
          place,
          a === "right_click" ? "right" : "left",
          double,
          flags,
        ),
      );
      // Look once, so the next press counts by itself.
      driver.clicks?.();
    };
    starts({ strokes: 0 });
    stays = !local && target ? guard.stays() : null;
    const verify = async () => {
      if (local) return;
      if (token !== env.version()) throw Error("Cancelled");
      if (a === "move") return guard.hover(s, before);
      const feedback = await guard.after(s, steps[index + 1], {
        arrived: turn.arrived,
        settle: true,
        hand: turn.hand,
      });
      if (feedback)
        batch.result = [batch.result, feedback].filter(Boolean).join(" ");
      // An unchanged picture proves nothing, even where the next step may run.
      result.seen = guard.unchanged
        ? ["uncertain", "The screen didn’t change"]
        : ["verified", "The screen changed"];
    };
    if (before.pressed) {
      result.sent = true;
      Object.assign(turn.hand, before.hands);
      env.tap();
      await env.delay(55);
      await verify();
      return !guard.unverified;
    }
    if (marks.includes(a)) {
      env.mark(s);
      return true;
    }
    if (a === "copy_region" || a === "record") {
      const said = await env.take(s, { check, local, token });
      if (said) batch.result = said;
      result.seen = ["verified", a === "record" ? "Saved" : "Copied"];
      return true;
    }
    if (a === "wait") {
      await env.delay(400);
      return true;
    }
    if (a === "open") {
      if (!local) await check();
      signal.throwIfAborted();
      result.sent = true;
      const opened = await env.open(s.text, s.path);
      if (!local) await env.delay(220);
      await verify();
      if (opened) result.seen = opened;
      return !guard.unverified;
    }
    if (!env.trusted())
      throw Error("Allow Accessibility in Settings to control apps.");
    if (a === "menu" || a === "window") {
      await check();
      const said =
        a === "menu"
          ? await this.choose(menu, result)
          : await this.arrange(s.text, result);
      await env.delay(local ? 120 : 55);
      await verify();
      // What was read back says more than a picture, also when nothing moved.
      if (said && !guard.lost) {
        guard.unverified = guard.unverifiedClick = false;
        result.seen = said;
      }
      result.seen ??= ["uncertain", "Sent. Nobody looked at the result"];
      return !guard.unverified;
    }
    const at = (x, y) => ({
      x:
        bounds.x +
        Math.min(bounds.width - 1, Math.round((x * bounds.width) / 1000)),
      y:
        bounds.y +
        Math.min(bounds.height - 1, Math.round((y * bounds.height) / 1000)),
    });
    const p = s.x != null && (a === "move" || pointerInput) && at(s.x, s.y);
    if (ownPointer && (a === "move" || pointerInput))
      await this.point(s, { batch, before, shown, p, at, turn, clicking });
    else if (p || pointerInput)
      await this.drive(s, { batch, before, p, at, turn, clicking });
    if (pointerInput || a === "move") result.sent = true;
    if (!ownPointer) result.place = batch.last;
    if (a === "press") {
      await checkKeys();
      result.sent = true;
      await env.pressing(s.text, token, () => driver.press(s.text, signal));
    }
    if (a === "type") {
      await env.typing(s.text, {
        check,
        checkKeys,
        stays: () => stays?.(),
        signal,
        target,
        local,
        token,
        sending: () => (result.sent = true),
      });
      guard.wrote(s.text);
    }
    if (!local) await env.delay(env.config().slow ? 250 : 55);
    await verify();
    if (a === "type" && !guard.unverified && !guard.lost) {
      // The box itself says more than a picture of it.
      const there = await guard.access.typed?.(s.text);
      if (there === true) result.seen = ["verified", "The text is in the box"];
    }
    if (local && !result.seen) {
      result.seen = changesNothing.includes(a)
        ? ["verified", "Done"]
        : ["uncertain", "Sent. Nobody looked at the result"];
    }
    return !guard.unverified;
  }
  // Changes a file. The same rules as for a click: one batch at a time, only
  // for the request it was made for, a question for whatever matters, and the
  // result read from the disk. A new file needs no question, because it can't
  // land on top of another one.
  //
  //   save_file     {file, text}
  //   replace_file  {file, text, expected}   expected: digest of what's there
  //   move_files    {files, folder}
  //   open_file     {file, app}
  //   show_file     {file}
  async change(step, { source = "task", version: asked } = {}) {
    const { env } = this;
    const { version, reviewing, guard } = env;
    if (![...fileChanges, ...fileWindows].includes(step.action))
      throw Error("Unknown file change");
    if (asked != null && asked !== version()) throw Error("Cancelled");
    if (this.running === version() || reviewing())
      throw Error("Paused · Another action is pending.");
    const token = (this.running = version());
    const result = this.open(
      { action: step.action },
      { source, token, index: 0 },
    );
    const fs = env.fs;
    const late = () => {
      if (token !== version()) throw Error("Cancelled");
    };
    try {
      env.status(step);
      const kind = { replace_file: "replace", move_files: "move" }[step.action];
      Object.assign(result, { effect: kind ?? null, asked: !!kind });
      if (kind) {
        const { signal } = guard;
        const yes = await guard.approve({
          step,
          kind,
          hand: kind === "replace",
          app: null,
          frame: null,
          signal,
        });
        late();
        if (!yes) throw Error("Action cancelled");
      }
      late();
      let done;
      if (fileWindows.includes(step.action)) {
        if (step.file && !files.exists(step.file, fs))
          throw Error(
            "“" + path.basename(step.file) + "” isn’t there any more.",
          );
        result.sent = true;
        done = await env.openFile(step);
        late();
      } else done = this.write(step, result, fs);
      this.close(result, ...done);
      return { ...result, ...done[2] };
    } catch (error) {
      this.close(result, result.sent ? "uncertain" : "blocked", error.message);
      throw error;
    } finally {
      if (this.running === token) this.running = undefined;
    }
  }
  // Runs in one go, so a Stop comes before all of it or after all of it.
  write(step, result, fs) {
    const { action, file, text, expected, files: list, folder } = step;
    if (action === "move_files") {
      const moved = [];
      if (!step.make && !files.exists(folder, fs))
        throw Error("The folder isn’t there any more.");
      // Look at every name first, so a conflict stops all of them.
      for (const from of list) {
        if (!files.exists(from, fs))
          throw Error("“" + path.basename(from) + "” isn’t there any more.");
        if (files.exists(path.join(folder, path.basename(from)), fs))
          throw Object.assign(
            Error("“" + path.basename(from) + "” is already in that folder."),
            { code: "EEXIST" },
          );
      }
      if (step.make) {
        result.sent = true;
        files.makeFolder(folder, fs);
      }
      for (const from of list) {
        result.sent = true;
        moved.push(files.move(from, folder, fs));
      }
      const there = moved.every((name) => files.exists(name, fs));
      const gone = list.every((name) => !files.exists(name, fs));
      return there && gone
        ? ["verified", `${moved.length} in the new folder`, { files: moved }]
        : ["uncertain", "Not all of them arrived", { files: moved }];
    }
    const wanted = files.digestOf(text);
    try {
      if (action === "save_file") files.create(file, text, fs);
      else files.replace(file, text, expected, fs);
    } catch (error) {
      // These two say that nothing happened. Anything else may have.
      if (error.code === "EEXIST")
        throw Object.assign(
          Error("There’s already a file called “" + path.basename(file) + "”."),
          { code: "EEXIST" },
        );
      if (error.code === "ECHANGED")
        throw Error("“" + path.basename(file) + "” changed in the meantime.");
      result.sent = files.digest(file, fs) === wanted;
      throw Error("Dive couldn’t save “" + path.basename(file) + "”.", {
        cause: error,
      });
    }
    result.sent = true;
    return files.digest(file, fs) === wanted
      ? ["verified", "Saved and read back", { file, digest: wanted }]
      : ["uncertain", "The file isn’t what was written", { file }];
  }
  // Finds one menu item in the app in front, without opening anything.
  async menu({ text }) {
    const { access } = this.env.guard;
    const found = await access.look("menu", { path: menuPath(text) });
    const last = menuPath(text).at(-1);
    if (found.error === "several")
      throw Error("Which one do you mean? " + found.options.join(" · "));
    if (found.error === "missing")
      throw Error("There’s no “" + last + "” in this app’s menus.");
    if (found.error === "access")
      throw Error("Allow Accessibility in Settings to control apps.");
    if (found.error) throw Error("Paused · This app’s menus didn’t answer.");
    if (!found.enabled)
      throw Error("“" + found.name + "” can’t be used right now.");
    return found;
  }
  async choose({ path, owner, checked }, result) {
    const { access } = this.env.guard;
    result.sent = true;
    const done = await access.look("menu", { path, owner, press: true });
    if (done.error || done.pressed === "no" || !done.enabled) {
      // The app says it did nothing, or another one is in front now.
      if (done.error !== "late") result.sent = false;
      throw Error(moved);
    }
    // A check mark is the only thing a menu can tell afterwards.
    const now = await access.look("menu", { path, owner });
    if (!now.error && now.checked !== checked)
      return ["verified", now.checked ? "It’s checked now" : "It’s off now"];
    return null;
  }
  async arrange(how, result) {
    const { access } = this.env.guard;
    result.sent = true;
    const done = await access.look("arrange", {
      how,
      area: this.env.workArea(),
    });
    if (done.error === "window") {
      result.sent = false;
      throw Error("There’s no window to move here.");
    }
    if (done.error) throw Error("Paused · This window didn’t answer.");
    return done.done
      ? ["verified", "The window is where you wanted it"]
      : ["uncertain", "This window doesn’t go there"];
  }
  async keyboard(signal, check, expected) {
    const { env } = this;
    signal.throwIfAborted();
    const target = await env.keyboardTarget(signal, check, expected);
    signal.throwIfAborted();
    // Undefined means this system has no answer to give.
    if (target === undefined) return null;
    if (!target) throw Error(moved);
    return target;
  }
  // Dive's own pointer. The real one is only borrowed for a moment.
  async point(s, { batch, before, shown, p, at, turn, clicking }) {
    const { env } = this;
    const { guard, driver, pointer } = env;
    const { check, local } = batch;
    const pointerInput = s.action !== "move";
    // Without a place, it means where the person is pointing.
    const place = p || (await check());
    if (p) batch.last = p;
    await shown;
    await check();
    if (pointerInput && env.park(place)) await env.delay(35);
    // Without a question, a command typed word for word needs no picture.
    if (
      (s.action.includes("click") && !local) ||
      (s.action === "drag" && (before.frame || !local))
    )
      await guard.recheck(before, s);
    if (s.action === "drag") {
      await this.drag(s, { batch, from: place, to: at(s.tx, s.ty) });
      turn.arrived = true;
      return;
    }
    const send = (where) => {
      if (s.action === "scroll") return driver.scroll(s.dy, where);
      env.tap();
      return clicking(where);
    };
    if (p && pointerInput) {
      await pointer.borrow(place, check, send);
      turn.arrived = true;
    } else {
      await pointer.free(check);
      // Hovering only works while the real pointer stays there.
      if (pointerInput) await send(pointer.toScreen(place));
      else await driver.move(pointer.toScreen(place));
    }
  }
  // A real drag, in small steps so the app under it follows. Anything that
  // goes wrong lets go of the button, and the file or column stays with the
  // app that has it. Only a look at the result says where it landed.
  async drag(s, { batch, from, to }) {
    const { env, holds } = this;
    const { driver, pointer, guard } = env;
    if (!driver.down) throw Error("Dragging isn’t supported here yet.");
    const { check } = batch;
    await pointer.free(check);
    const home = env.position();
    const window = (await guard.focused())?.window;
    const size = JSON.stringify(await env.bounds());
    // Taking hold can bring the app under the pointer to the front. Any other
    // one that comes up would get the drop.
    const apps = [env.front?.()?.pid, env.ownerAt?.(from)];
    const steady = async () => {
      await check();
      const front = env.front?.()?.pid;
      if (front && apps.some(Boolean) && !apps.includes(front) && !s.across)
        throw Error(moved);
      if (JSON.stringify(await env.bounds()) !== size) throw Error(moved);
    };
    await driver.move(from);
    await env.delay(30);
    await steady();
    batch.dragging = true;
    await holds.with(s.hold, async (flags) => {
      holds.down(from, flags);
      try {
        const distance = Math.hypot(to.x - from.x, to.y - from.y);
        const frames = Math.max(8, Math.min(40, Math.round(distance / 24)));
        for (let i = 1; i <= frames; i++) {
          // Leave slowly, so the app sees a drag and not a jump.
          const t = i / frames,
            eased = t * t * (3 - 2 * t);
          holds.drag(
            {
              x: Math.round(from.x + (to.x - from.x) * eased),
              y: Math.round(from.y + (to.y - from.y) * eased),
            },
            flags,
          );
          await env.delay(env.config().slow ? 24 : 12);
          await steady();
        }
        // Finder opens a folder or makes room only after a moment.
        await env.delay(120);
        await steady();
        const now = (await guard.focused())?.window;
        if (window && now && now !== window && !s.across) throw Error(moved);
        holds.up(to, flags);
      } catch (error) {
        // Lets go where it started, so nothing is dropped somewhere new.
        holds.release();
        throw Object.assign(error, { uncertain: true });
      } finally {
        batch.dragging = false;
      }
    });
    await env.delay(40);
    await driver.move(home);
  }
  // Linux has one pointer, and Dive moves it there for real.
  async drive(s, { batch, before, p, clicking }) {
    const { env } = this;
    const { guard, driver } = env;
    const { check, local } = batch;
    const a = s.action;
    const pointerInput = a !== "move";
    if (a === "drag") throw Error("Dragging isn’t supported here yet.");
    if (p) {
      const start = batch.last;
      const frames = env.config().slow ? 16 : 1;
      if (pointerInput && env.park(p)) await env.delay(35);
      for (let i = 1; i <= frames; i++) {
        // Compare before the pointer gets there. A link that lights up under it
        // is Dive's own doing.
        if (i === frames && a.includes("click") && !local)
          await guard.recheck(before, s);
        await check();
        batch.last = {
          x: Math.round(start.x + ((p.x - start.x) * i) / frames),
          y: Math.round(start.y + ((p.y - start.y) * i) / frames),
        };
        await driver.move(env.toScreen(batch.last));
        if (frames > 1) await env.delay(12);
      }
      if (a.includes("click")) await env.delay(15);
      if (a.includes("click")) await check();
    }
    if (!pointerInput) return;
    if (!p && env.park(batch.last)) {
      await env.delay(35);
      await check();
    }
    if (a.includes("click")) {
      if (!p && !local) {
        await guard.recheck(before, s);
        await check();
      }
      await clicking(batch.last);
    }
    if (a === "scroll") {
      await check();
      await driver.scroll(s.dy);
    }
  }
}
module.exports = { Controller, outline };
