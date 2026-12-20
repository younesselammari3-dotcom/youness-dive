// Adapted from NVIDIA Open Computer Agent (NOCA),
// controllers/computer_controller/platforms/macos/semantic.py,
// revision c0b61d3ed4c209803c2dbb524343b788b86af27a.
// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0
// Changed for Youness Dive: JavaScript over koffi in a worker thread instead of
// PyObjC in a process, menus found by name, pages and documents read for the
// person, and a place on the screen for every element.
//
// What a screen reader can do with the app in front: its menus, windows,
// tables, pages and documents. An operation runs only if the element offers it,
// a result is read back, and a password field says nothing but that it is one.
const { randomUUID } = require("node:crypto");
const { cleanName } = require("../controls/map");

const roles = new Map([
  ["AXWindow", "window"],
  ["AXSheet", "dialog"],
  ["AXDialog", "dialog"],
  ["AXButton", "button"],
  ["AXPopUpButton", "popup"],
  ["AXMenuButton", "popup"],
  ["AXDisclosureTriangle", "disclosure"],
  ["AXLink", "link"],
  ["AXCheckBox", "checkbox"],
  ["AXSwitch", "switch"],
  ["AXRadioButton", "radio"],
  ["AXTab", "tab"],
  ["AXTabButton", "tab"],
  ["AXMenuItem", "menuitem"],
  ["AXMenuBarItem", "menuitem"],
  ["AXTextField", "field"],
  ["AXComboBox", "field"],
  ["AXSearchField", "field"],
  ["AXTextArea", "area"],
  ["AXSlider", "slider"],
  ["AXIncrementor", "stepper"],
  ["AXRow", "row"],
  ["AXOutlineRow", "row"],
  ["AXCell", "cell"],
  ["AXColumn", "column"],
  ["AXStaticText", "text"],
  ["AXHeading", "heading"],
  ["AXImage", "image"],
  ["AXTable", "table"],
  ["AXOutline", "table"],
  ["AXList", "list"],
]);
// These are worth a name of their own in a list of what can be used.
const useful = new Set([
  "button",
  "popup",
  "disclosure",
  "link",
  "checkbox",
  "switch",
  "radio",
  "tab",
  "menuitem",
  "field",
  "area",
  "slider",
  "stepper",
  "row",
  "cell",
]);
// A menu says “Save As…” and a person says “save as”.
const plain = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/(?:…|\.\.\.)/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const late = -25204;

function createAx(lib) {
  const bind = (prototype) => lib.func(prototype);
  const trusted = bind("bool AXIsProcessTrusted(void)");
  const system = bind("void *AXUIElementCreateSystemWide(void)");
  const application = bind("void *AXUIElementCreateApplication(int)");
  const getPid = bind("int AXUIElementGetPid(void *, _Out_ int *)");
  const limit = bind("int AXUIElementSetMessagingTimeout(void *, float)");
  const attribute = bind(
    "int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)",
  );
  const multiple = bind(
    "int AXUIElementCopyMultipleAttributeValues(void *, void *, uint32_t, _Out_ void **)",
  );
  const slice = bind(
    "int AXUIElementCopyAttributeValues(void *, void *, long, long, _Out_ void **)",
  );
  const hit = bind(
    "int AXUIElementCopyElementAtPosition(void *, float, float, _Out_ void **)",
  );
  const actionNames = bind(
    "int AXUIElementCopyActionNames(void *, _Out_ void **)",
  );
  const perform = bind("int AXUIElementPerformAction(void *, void *)");
  const set = bind("int AXUIElementSetAttributeValue(void *, void *, void *)");
  const settable = bind(
    "int AXUIElementIsAttributeSettable(void *, void *, _Out_ uint8_t *)",
  );
  const unbox = bind("bool AXValueGetValue(void *, uint32_t, void *)");
  const makeBox = bind("void *AXValueCreate(uint32_t, const void *)");
  const retain = bind("void *CFRetain(void *)");
  const release = bind("void CFRelease(void *)");
  const equal = bind("bool CFEqual(void *, void *)");
  const type = bind("unsigned long CFGetTypeID(void *)");
  const bool = bind("bool CFBooleanGetValue(void *)");
  const length = bind("long CFStringGetLength(void *)");
  const makeString = bind(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const getString = bind(
    "bool CFStringGetCString(void *, void *, long, uint32_t)",
  );
  const urlString = bind("void *CFURLGetString(void *)");
  const urlWithPath = bind(
    "void *CFURLCreateFilePathURL(void *, void *, void *)",
  );
  const makeArray = bind("void *CFArrayCreate(void *, void **, long, void *)");
  const count = bind("long CFArrayGetCount(void *)");
  const at = bind("void *CFArrayGetValueAtIndex(void *, long)");
  const types = {
    element: bind("unsigned long AXUIElementGetTypeID(void)")(),
    array: bind("unsigned long CFArrayGetTypeID(void)")(),
    string: bind("unsigned long CFStringGetTypeID(void)")(),
    boolean: bind("unsigned long CFBooleanGetTypeID(void)")(),
    box: bind("unsigned long AXValueGetTypeID(void)")(),
    url: bind("unsigned long CFURLGetTypeID(void)")(),
  };
  const utf8 = 0x08000100;

  function string(ref, most = 400) {
    if (!ref) return "";
    if (type(ref) === types.url) ref = urlString(ref);
    if (!ref || type(ref) !== types.string) return "";
    const size = Math.min(length(ref), most);
    if (!size || length(ref) > most) return "";
    const buffer = Buffer.alloc(size * 4 + 1);
    if (!getString(ref, buffer, buffer.length, utf8)) return "";
    return buffer.toString("utf8", 0, buffer.indexOf(0));
  }
  const flag = (ref) =>
    ref && type(ref) === types.boolean ? !!bool(ref) : null;
  function pid(el) {
    const out = [0];
    return el && type(el) === types.element && !getPid(el, out) ? out[0] : 0;
  }
  function rect(position, size) {
    const point = new Float64Array(2),
      extent = new Float64Array(2);
    if (
      !position ||
      !size ||
      type(position) !== types.box ||
      type(size) !== types.box ||
      !unbox(position, 1, point) ||
      !unbox(size, 2, extent)
    )
      return null;
    const [x, y] = point,
      [width, height] = extent;
    return [x, y, width, height].every(Number.isFinite) &&
      width > 0 &&
      height > 0
      ? { x, y, width, height }
      : null;
  }

  // Windows keep the same id while they exist, so a later step can tell that
  // it is still the one a question was about.
  const known = [];
  function idOf(ref) {
    let found = known.find((k) => equal(k.ref, ref));
    if (!found) {
      known.unshift((found = { ref: retain(ref), id: randomUUID() }));
      if (known.length > 24) release(known.pop().ref);
    }
    return found.id;
  }
  function dispose() {
    while (known.length) release(known.pop().ref);
  }

  // Everything one question needs, and nothing that outlives it.
  let behind;
  function scope(signal, ms, work) {
    const end = performance.now() + ms;
    const owned = [],
      keys = new Map();
    const own = (ref) => {
      if (ref) owned.push(ref);
      return ref;
    };
    const s = {
      get over() {
        return signal?.aborted || performance.now() >= end;
      },
      check() {
        if (s.over) throw Error("AX cancelled");
      },
      key(name) {
        if (!keys.has(name)) keys.set(name, own(makeString(null, name, utf8)));
        return keys.get(name);
      },
      one(el, name) {
        s.check();
        const out = [null];
        return attribute(el, s.key(name), out) ? null : own(out[0]);
      },
      read(el, ...names) {
        s.check();
        const id = names.join();
        if (!keys.has(id))
          keys.set(
            id,
            own(makeArray(null, names.map(s.key), names.length, null)),
          );
        const out = [null];
        if (multiple(el, keys.get(id), 0, out)) return [];
        const values = own(out[0]);
        if (!values || type(values) !== types.array) return [];
        return names.map((_, i) => at(values, i));
      },
      // Elements only, and only those that belong to the app.
      list(el, name, most = 400) {
        s.check();
        const out = [null];
        if (slice(el, s.key(name), 0, most, out)) return [];
        const values = own(out[0]);
        if (!values || type(values) !== types.array) return [];
        const items = [];
        for (let i = 0; i < count(values); i++) {
          const item = at(values, i);
          if (pid(item) !== s.owner) continue;
          limit(item, 0.25);
          items.push(item);
        }
        return items;
      },
      offers(el, name) {
        s.check();
        const out = [null];
        if (actionNames(el, out)) return false;
        const values = own(out[0]);
        for (let i = 0; i < count(values); i++)
          if (equal(at(values, i), s.key(name))) return true;
        return false;
      },
      // 0 worked, “late” may have, anything else didn't.
      act(el, name) {
        if (!s.offers(el, name)) return "no";
        s.check();
        const error = perform(el, s.key(name));
        return !error ? "done" : error === late ? "late" : "no";
      },
      put(el, name, value) {
        s.check();
        const can = [0];
        if (settable(el, s.key(name), can) || !can[0]) return false;
        return !set(el, s.key(name), value);
      },
      own,
    };
    try {
      if (!trusted()) return { error: "access" };
      const desktop = own(system());
      let app = s.one(desktop, "AXFocusedApplication");
      // While Dive's bar has the keyboard, people mean the app behind it.
      if (
        behind > 0 &&
        behind !== process.pid &&
        (!app || pid(app) === process.pid)
      )
        app = own(application(behind));
      s.owner = pid(app);
      if (s.owner <= 0 || s.owner === process.pid) return { error: "front" };
      limit(app, 0.25);
      s.app = app;
      return work(s);
    } catch (error) {
      return { error: s.over ? "late" : "failed" };
    } finally {
      while (owned.length) release(owned.pop());
    }
  }
  const lists = new Set([
    "AXOutline",
    "AXTable",
    "AXList",
    "AXBrowser",
    "AXScrollArea",
    "AXSplitGroup",
    "AXWebArea",
  ]);
  const frontWindow = (s) =>
    s.one(s.app, "AXFocusedWindow") || s.one(s.app, "AXMainWindow");

  function node(s, el) {
    const [kind, sub, title, about, pos, size, enabled, selected, hidden] =
      s.read(
        el,
        "AXRole",
        "AXSubrole",
        "AXTitle",
        "AXDescription",
        "AXPosition",
        "AXSize",
        "AXEnabled",
        "AXSelected",
        "AXHidden",
      );
    const role = roles.get(string(kind)) || "";
    const subrole = string(sub);
    const secret = subrole === "AXSecureTextField";
    return {
      el,
      role: role === "button" && subrole === "AXSortButton" ? "header" : role,
      secret,
      name: secret ? "" : string(title) || string(about),
      box: rect(pos, size),
      enabled: flag(enabled) !== false,
      selected: flag(selected) === true,
      hidden: flag(hidden) === true,
    };
  }
  // A row or a button without a title is called what is written in it.
  function called(s, n, depth = 2) {
    if (n.name || n.secret) return n.name;
    if (n.role === "text" || n.role === "heading")
      return string(s.one(n.el, "AXValue"));
    if (!depth) return "";
    for (const child of s.list(n.el, "AXChildren", 8)) {
      const name = called(s, node(s, child), depth - 1);
      if (name) return name;
      // A file name in a list can be edited, so it's a field.
      const [kind, value] = s.read(child, "AXRole", "AXValue");
      if (string(kind) === "AXTextField" && string(value)) return string(value);
    }
    return "";
  }
  function walk(s, root, visit, { most = 1500, skip } = {}) {
    const queue = [root];
    for (let i = 0; i < queue.length && i < most && !s.over; i++) {
      const n = node(s, queue[i]);
      if (n.hidden) continue;
      if (visit(n) === false) return;
      if (skip?.(n)) continue;
      const inside = s.list(queue[i], "AXVisibleChildren");
      queue.push(...(inside.length ? inside : s.list(queue[i], "AXChildren")));
    }
  }

  // MARK: menus
  const title = (s, el) => string(s.one(el, "AXTitle"));
  function items(s, el) {
    const kids = s.list(el, "AXChildren");
    const menu = kids.find((k) => string(s.one(k, "AXRole")) === "AXMenu");
    return menu ? s.list(menu, "AXChildren") : kids;
  }
  // “File > Export as PDF…”. Without the menu's name, the item is looked for in
  // all of them, and two with the same name are a question for the person.
  function findMenu(s, path) {
    const bar = s.one(s.app, "AXMenuBar");
    if (!bar) return { error: "menu" };
    const wanted = path.map(plain).filter(Boolean);
    const tops = s.list(bar, "AXChildren");
    let from = tops;
    const names = [];
    if (wanted.length === 1) {
      const found = [];
      const search = (el, trail, depth) => {
        for (const item of items(s, el)) {
          const name = title(s, item);
          if (!name) continue;
          if (plain(name) === wanted[0])
            found.push({ item, trail: [...trail, name] });
          else if (depth) search(item, [...trail, name], depth - 1);
        }
      };
      // The first one is Apple's own menu. It has to be named.
      for (const top of tops.slice(1)) search(top, [title(s, top)], 1);
      if (found.length !== 1)
        return {
          error: found.length ? "several" : "missing",
          options: found.map((f) => f.trail.join(" > ")),
        };
      return { item: found[0].item, names: found[0].trail };
    }
    let item;
    for (const [i, word] of wanted.entries()) {
      const list = i ? items(s, item) : from;
      const exact = list.filter((el) => plain(title(s, el)) === word);
      const near = exact.length
        ? exact
        : list.filter((el) => plain(title(s, el)).startsWith(word));
      if (near.length !== 1)
        return {
          error: near.length ? "several" : "missing",
          options: (near.length ? near : list)
            .map((el) => title(s, el))
            .filter(Boolean)
            .slice(0, 40),
        };
      item = near[0];
      names.push(title(s, item));
    }
    return { item, names };
  }
  const menu = ({ path, press, owner, signal }) =>
    scope(signal, 1800, (s) => {
      if (owner && owner !== s.owner) return { error: "front" };
      const found = findMenu(s, path);
      if (found.error) return found;
      const { item, names } = found;
      const [enabled, mark] = s.read(item, "AXEnabled", "AXMenuItemMarkChar");
      const result = {
        owner: s.owner,
        name: names.at(-1),
        path: names,
        enabled: flag(enabled) !== false,
        checked: !!string(mark),
      };
      if (!press || !result.enabled) return result;
      return { ...result, pressed: s.act(item, "AXPress") };
    });

  // MARK: windows
  const windows = ({ signal } = {}) =>
    scope(signal, 900, (s) => {
      const front = frontWindow(s);
      return {
        owner: s.owner,
        windows: s.list(s.app, "AXWindows", 40).map((el) => {
          const n = node(s, el);
          const [minimized, modal, document] = s.read(
            el,
            "AXMinimized",
            "AXModal",
            "AXDocument",
          );
          return {
            id: idOf(el),
            title: n.name,
            box: n.box,
            front: !!front && equal(el, front),
            minimized: flag(minimized) === true,
            modal: flag(modal) === true,
            document: string(document, 4000),
          };
        }),
      };
    });
  const frames = {
    left: (b) => ({ ...b, width: b.width / 2 }),
    right: (b) => ({ ...b, x: b.x + b.width / 2, width: b.width / 2 }),
    top: (b) => ({ ...b, height: b.height / 2 }),
    bottom: (b) => ({ ...b, y: b.y + b.height / 2, height: b.height / 2 }),
    fill: (b) => ({ ...b }),
    center: (b) => ({
      x: b.x + b.width / 6,
      y: b.y + b.height / 8,
      width: (b.width * 2) / 3,
      height: (b.height * 3) / 4,
    }),
  };
  // Moves, sizes or shows the window in front. What it became is read back.
  const arrange = ({ how, id, area, owner, signal }) =>
    scope(signal, 1500, (s) => {
      if (owner && owner !== s.owner) return { error: "front" };
      const all = s.list(s.app, "AXWindows", 40);
      const el = id ? all.find((w) => idOf(w) === id) : frontWindow(s);
      if (!el) return { error: "window" };
      limit(el, 0.4);
      if (how === "raise") {
        s.act(el, "AXRaise");
        return { done: equal(frontWindow(s) ?? el, el), id: idOf(el) };
      }
      if (how === "minimize") {
        const button = s.one(el, "AXMinimizeButton");
        return {
          done: !!button && s.act(button, "AXPress") !== "no",
          id: idOf(el),
        };
      }
      if (how === "close") {
        const button = s.one(el, "AXCloseButton");
        return {
          done: !!button && s.act(button, "AXPress") !== "no",
          id: idOf(el),
        };
      }
      const wanted = frames[how]?.(area);
      if (!wanted) return { error: "unknown" };
      const place = (box) => {
        const point = s.own(makeBox(1, new Float64Array([box.x, box.y])));
        const size = s.own(
          makeBox(2, new Float64Array([box.width, box.height])),
        );
        // A window on the edge can refuse to grow until it has moved.
        s.put(el, "AXPosition", point);
        s.put(el, "AXSize", size);
        s.put(el, "AXPosition", point);
      };
      place(wanted);
      const now = rect(...s.read(el, "AXPosition", "AXSize"));
      const near = (a, b) => Math.abs(a - b) <= 24;
      return {
        id: idOf(el),
        box: now,
        done:
          !!now &&
          near(now.x, wanted.x) &&
          near(now.y, wanted.y) &&
          near(now.width, wanted.width) &&
          near(now.height, wanted.height),
      };
    });

  // MARK: what can be used in the window in front
  const survey = ({ words, role, most = 120, signal } = {}) =>
    scope(signal, words ? 1500 : 900, (s) => {
      const win = frontWindow(s);
      if (!win) return { error: "window" };
      const frame = node(s, win).box;
      const found = [];
      const wanted = words && plain(words);
      walk(
        s,
        win,
        (n) => {
          if (!n.box || !n.enabled || n.el === win) return;
          if (role ? n.role !== role : !(wanted || useful.has(n.role))) return;
          if (!n.role) return;
          const inside =
            !frame ||
            (n.box.x < frame.x + frame.width &&
              n.box.y < frame.y + frame.height &&
              n.box.x + n.box.width > frame.x &&
              n.box.y + n.box.height > frame.y);
          if (!inside) return;
          const name = called(s, n, ["row", "cell"].includes(n.role) ? 2 : 1);
          if (wanted && plain(name) !== wanted) return;
          const label = wanted ? name : cleanName(name);
          if (!label && !["field", "area"].includes(n.role)) return;
          found.push({
            role: n.role,
            name: label,
            ...n.box,
            ...(n.selected && { selected: true }),
          });
          return found.length < most;
        },
        { skip: (n) => n.role === "text" },
      );
      return {
        window: idOf(win),
        owner: s.owner,
        title: node(s, win).name,
        items: found,
      };
    });

  // MARK: what people call the thing at a place, such as a file in a window
  const named = ({ x, y, signal } = {}) =>
    scope(signal, 900, (s) => {
      // Only the app in front is asked, so this never reaches Dive itself.
      const out = [null];
      if (hit(s.app, x, y, out)) return { name: "" };
      let el = s.own(out[0]);
      for (let i = 0; i < 8 && el && pid(el) === s.owner; i++) {
        const n = node(s, el);
        if (n.secret) return { name: "" };
        const kind = string(s.one(el, "AXRole"));
        // An empty part of a window stands for the window.
        if (kind === "AXWindow") return { name: n.name };
        // What is written in a field is read only as the name of its row.
        const field = kind === "AXTextField" || kind === "AXTextArea";
        const name = field ? "" : called(s, n);
        if (name && kind !== "AXGroup" && !lists.has(kind)) return { name };
        el = s.one(el, "AXParent");
      }
      return { name: "" };
    });

  // MARK: columns of a table, with the edge that changes each width
  const columns = ({ signal } = {}) =>
    scope(signal, 1500, (s) => {
      const win = frontWindow(s);
      if (!win) return { error: "window" };
      const found = [];
      walk(s, win, (n) => {
        if ((n.role === "column" || n.role === "header") && n.box) {
          const head = n.role === "column" ? s.one(n.el, "AXHeader") : null;
          const from = head ? node(s, head) : n;
          found.push({
            name: called(s, from, 1) || called(s, n, 1),
            ...(from.box ?? n.box),
          });
        }
        return found.length < 80;
      });
      return { window: idOf(win), columns: found };
    });

  // MARK: a page or a document, read because the person asked about it
  const page = ({ most = 24000, signal } = {}) =>
    scope(signal, 6000, (s) => {
      const win = frontWindow(s);
      if (!win) return { error: "window" };
      const [name, document] = s.read(win, "AXTitle", "AXDocument");
      let web = null,
        editor = null;
      walk(
        s,
        win,
        (n) => {
          const kind = string(s.one(n.el, "AXRole"));
          if (kind === "AXWebArea") web = n.el;
          else if (n.role === "area" && !n.secret) editor ??= n.el;
          return !web;
        },
        { most: 600 },
      );
      const result = {
        owner: s.owner,
        window: idOf(win),
        title: string(name),
        url: string(document, 4000),
      };
      if (!web) {
        if (!editor) return { ...result, text: "" };
        return {
          ...result,
          kind: "document",
          text: string(s.one(editor, "AXValue"), 400000).slice(0, most),
        };
      }
      result.kind = "page";
      result.url = string(s.one(web, "AXURL"), 4000) || result.url;
      const parts = [];
      let size = 0;
      const stack = [web];
      for (let i = 0; stack.length && i < 12000 && size < most; i++) {
        if (s.over) {
          result.cut = true;
          break;
        }
        const el = stack.pop();
        const [kind, sub, value, hidden] = s.read(
          el,
          "AXRole",
          "AXSubrole",
          "AXValue",
          "AXHidden",
        );
        const role = string(kind);
        if (flag(hidden) || string(sub) === "AXSecureTextField") continue;
        if (role === "AXStaticText") {
          const text = string(value, 20000).trim();
          if (text) {
            parts.push(text);
            size += text.length;
          }
          continue;
        }
        // What somebody typed in a form is theirs.
        if (["AXTextField", "AXTextArea", "AXComboBox"].includes(role))
          continue;
        const heading = role === "AXHeading";
        if (heading || ["AXGroup", "AXList", "AXRow"].includes(role))
          parts.push("\n");
        stack.push(...s.list(el, "AXChildren", 800).reverse());
      }
      result.text = parts
        .join(" ")
        .replace(/ *\n[ \n]*/g, "\n")
        .trim()
        .slice(0, most);
      return result;
    });

  // MARK: the files someone selected in Finder
  const selection = ({ most = 200, signal } = {}) =>
    scope(signal, 2500, (s) => {
      const list = s.one(s.app, "AXFocusedUIElement");
      if (!list || pid(list) !== s.owner) return { error: "window" };
      const address = (el, depth) => {
        const ref = s.one(el, "AXURL");
        // Finder gives a file's number, and people need its name.
        const named =
          ref && type(ref) === types.url && s.own(urlWithPath(null, ref, null));
        const url = string(named || ref, 4000);
        if (url.startsWith("file://")) return url;
        if (!depth) return "";
        for (const child of s.list(el, "AXChildren", 12)) {
          const found = address(child, depth - 1);
          if (found) return found;
        }
        return "";
      };
      const rows = s.list(list, "AXSelectedRows", most);
      const picked = rows.length
        ? rows
        : s.list(list, "AXSelectedChildren", most);
      const urls = picked.map((el) => address(el, 3));
      // Moving fewer files than somebody sees selected would be a surprise.
      if (urls.some((url) => !url)) return { error: "unreadable" };
      return { owner: s.owner, files: [...new Set(urls)] };
    });

  // MARK: one field, set and read back
  const field = ({ words, text, signal }) =>
    scope(signal, 2000, (s) => {
      const win = frontWindow(s);
      if (!win) return { error: "window" };
      const found = [];
      walk(s, win, (n) => {
        if (!["field", "area"].includes(n.role)) return;
        if (!words || plain(n.name) === plain(words)) found.push(n);
      });
      if (found.length !== 1)
        return { error: found.length ? "several" : "missing" };
      const [n] = found;
      if (n.secret) return { error: "secret" };
      if (text == null)
        return { text: string(s.one(n.el, "AXValue"), 20000), box: n.box };
      const value = s.own(makeString(null, text, utf8));
      if (!s.put(n.el, "AXValue", value)) return { error: "unsettable" };
      return { done: string(s.one(n.el, "AXValue"), 20000) === text };
    });

  // Each question can say which app is behind Dive's bar.
  const about = (question) => (options) => {
    behind = options?.behind;
    return question(options);
  };
  return {
    menu: about(menu),
    windows: about(windows),
    arrange: about(arrange),
    survey: about(survey),
    named: about(named),
    columns: about(columns),
    page: about(page),
    selection: about(selection),
    field: about(field),
    dispose,
  };
}
module.exports = { createAx, plain };
if (process.platform === "darwin") {
  const lib = require("koffi").load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const ax = createAx(lib);
  process.once("exit", ax.dispose);
  Object.assign(module.exports, ax);
}
