const test = require("node:test");
const assert = require("node:assert/strict");
const { createAx } = require("../app/dive/ax");

// A made-up app in memory. Nothing here asks the real desktop anything.
// CFBoolean is a reference, also when it says no.
const bools = new Map([
  [true, { bool: true }],
  [false, { bool: false }],
]);
const asRef = (value) => bools.get(value) ?? value;
const point = (x, y) => ({ kind: 1, pair: [x, y] });
const size = (w, h) => ({ kind: 2, pair: [w, h] });
const pid = process.pid + 1;
function el(role, more = {}, children = []) {
  const { box, ...rest } = more;
  return {
    pid,
    AXRole: role,
    AXEnabled: true,
    AXChildren: children,
    ...(box && {
      AXPosition: point(box[0], box[1]),
      AXSize: size(box[2], box[3]),
    }),
    actions: [],
    ...rest,
  };
}
const item = (title, more = {}) =>
  el("AXMenuItem", { AXTitle: title, actions: ["AXPress"], ...more });
const menuOf = (title, children) =>
  el("AXMenuBarItem", { AXTitle: title }, [el("AXMenu", {}, children)]);

function desktop(t, children = [], menus = []) {
  const win = el(
    "AXWindow",
    {
      AXTitle: "Budget",
      AXDocument: "file:///tmp/Budget.numbers",
      box: [0, 0, 800, 600],
    },
    children,
  );
  const bar = el("AXMenuBar", {}, [
    menuOf("Apple", [item("Sleep"), item("Shut Down…")]),
    ...menus,
  ]);
  const app = {
    pid,
    AXFocusedWindow: win,
    AXWindows: [win],
    AXMenuBar: bar,
    actions: [],
  };
  const state = { trusted: true, app, win, performed: [], put: [], result: 0 };
  const refs = new Map();
  const retain = (ref) => (refs.set(ref, (refs.get(ref) || 0) + 1), ref);
  const give = (out, value) => {
    if (value == null) return -25205;
    out[0] = retain(asRef(value));
    return 0;
  };
  const api = {
    AXIsProcessTrusted: () => state.trusted,
    AXUIElementCreateSystemWide: () => retain(state.system),
    AXUIElementCreateApplication: (id) => {
      assert.equal(id, pid);
      return retain(app);
    },
    AXUIElementGetPid: (ref, out) => ((out[0] = ref.pid), 0),
    AXUIElementSetMessagingTimeout: () => 0,
    AXUIElementCopyAttributeValue: (ref, key, out) => give(out, ref[key]),
    AXUIElementCopyMultipleAttributeValues: (ref, keys, _, out) =>
      give(
        out,
        keys.map((key) => asRef(ref[key])),
      ),
    AXUIElementCopyAttributeValues: (ref, key, start, most, out) =>
      give(out, ref[key]?.slice(start, start + most)),
    AXUIElementCopyElementAtPosition: (ref, x, y, out) => {
      assert.equal(ref, app, "only the app in front is asked");
      return give(out, state.at?.(x, y));
    },
    AXUIElementCopyActionNames: (ref, out) => give(out, ref.actions),
    AXUIElementPerformAction(ref, name) {
      state.performed.push([ref, name]);
      ref.press?.();
      return state.result;
    },
    AXUIElementIsAttributeSettable(ref, key, out) {
      out[0] = ref.fixed?.includes(key) ? 0 : 1;
      return 0;
    },
    AXUIElementSetAttributeValue(ref, key, value) {
      state.put.push(key);
      ref[key] = ref.adjust ? ref.adjust(key, value) : value;
      return 0;
    },
    AXValueGetValue(ref, kind, out) {
      if (ref.kind !== kind) return false;
      out.set(ref.pair);
      return true;
    },
    AXValueCreate: (kind, pair) => retain({ kind, pair: [...pair] }),
    CFRetain: retain,
    CFRelease(ref) {
      const n = refs.get(ref);
      if (n === 1) refs.delete(ref);
      else refs.set(ref, n - 1);
    },
    CFEqual: (a, b) => a === b,
    CFGetTypeID: (ref) =>
      Array.isArray(ref)
        ? "array"
        : ref.kind
          ? "value"
          : "bool" in Object(ref)
            ? "boolean"
            : "url" in Object(ref)
              ? "url"
              : typeof ref,
    CFBooleanGetValue: ({ bool }) => bool,
    CFStringGetLength: (text) => text.length,
    CFStringCreateWithCString: (_, text) => retain(text),
    CFStringGetCString: (text, buffer) => buffer.write(text) >= 0,
    CFURLGetString: (url) => url.path ?? url.number,
    CFURLCreateFilePathURL: (_, url) =>
      url.path ? retain({ url: true, path: url.path }) : null,
    CFArrayCreate: (_, keys) => retain(keys),
    CFArrayGetCount: (list) => list.length,
    CFArrayGetValueAtIndex: (list, i) => list[i],
    AXUIElementGetTypeID: () => "object",
    CFArrayGetTypeID: () => "array",
    CFStringGetTypeID: () => "string",
    CFBooleanGetTypeID: () => "boolean",
    AXValueGetTypeID: () => "value",
    CFURLGetTypeID: () => "url",
  };
  state.system = { AXFocusedApplication: app };
  const ax = createAx({
    func: (proto) => api[proto.match(/(\w+)\(/)[1]],
  });
  t.after(() => {
    ax.dispose();
    assert.equal(refs.size, 0, "every copied reference is released");
  });
  return Object.assign(state, ax);
}

test("a menu item is found by its path, and pressed only when asked", (t) => {
  const save = item("Save As…");
  const ax = desktop(t, [], [menuOf("File", [item("Open…"), save])]);
  const found = ax.menu({ path: ["file", "save as"] });
  assert.deepEqual(found, {
    owner: pid,
    name: "Save As…",
    path: ["File", "Save As…"],
    enabled: true,
    checked: false,
  });
  assert.deepEqual(ax.performed, []);
  const done = ax.menu({ path: found.path, press: true, owner: pid });
  assert.equal(done.pressed, "done");
  assert.deepEqual(ax.performed, [[save, "AXPress"]]);
});

test("a menu item without its menu is found when only one has that name", (t) => {
  const ax = desktop(
    t,
    [],
    [
      menuOf("File", [
        item("Export", {
          AXChildren: [el("AXMenu", {}, [item("PDF…"), item("Copy")])],
        }),
      ]),
      menuOf("Edit", [item("Copy"), item("Paste")]),
    ],
  );
  assert.deepEqual(ax.menu({ path: ["pdf"] }).path, ["File", "Export", "PDF…"]);
  const two = ax.menu({ path: ["copy"], press: true });
  assert.equal(two.error, "several");
  assert.deepEqual(two.options, ["File > Export > Copy", "Edit > Copy"]);
  // Apple's own menu is only used by name.
  assert.equal(ax.menu({ path: ["sleep"], press: true }).error, "missing");
  assert.equal(ax.menu({ path: ["Apple", "Sleep"] }).name, "Sleep");
  assert.deepEqual(ax.performed, []);
});

test("a menu isn’t touched when it’s off, can’t be pressed or another app came to the front", (t) => {
  const off = item("Undo", { AXEnabled: false });
  const dumb = item("Find", { actions: [] });
  const ax = desktop(t, [], [menuOf("Edit", [off, dumb])]);
  assert.equal(ax.menu({ path: ["Edit", "Undo"], press: true }).enabled, false);
  assert.equal(ax.menu({ path: ["Edit", "Find"], press: true }).pressed, "no");
  assert.equal(
    ax.menu({ path: ["Edit", "Find"], press: true, owner: pid + 1 }).error,
    "front",
  );
  ax.trusted = false;
  assert.equal(ax.menu({ path: ["Edit"], press: true }).error, "access");
  assert.deepEqual(ax.performed, []);
});

test("an app that answers too late may still have done it", (t) => {
  const ax = desktop(t, [], [menuOf("File", [item("Close")])]);
  ax.result = -25204;
  assert.equal(
    ax.menu({ path: ["File", "Close"], press: true }).pressed,
    "late",
  );
});

test("a window goes where it’s asked, and its real place is read back", (t) => {
  const ax = desktop(t);
  const area = { x: 0, y: 25, width: 1000, height: 800 };
  const left = ax.arrange({ how: "left", area });
  assert.equal(left.done, true);
  assert.deepEqual(left.box, { x: 0, y: 25, width: 500, height: 800 });
  // This one has a smallest size, so it can't do what was asked.
  ax.win.adjust = (key, value) =>
    key === "AXSize"
      ? size(Math.max(700, value.pair[0]), value.pair[1])
      : value;
  const right = ax.arrange({ how: "right", area });
  assert.equal(right.done, false);
  assert.equal(right.box.width, 700);
  assert.equal(right.id, left.id, "the same window keeps its id");
  ax.win.fixed = ["AXPosition", "AXSize"];
  ax.put.length = 0;
  assert.equal(ax.arrange({ how: "fill", area }).done, false);
  assert.deepEqual(ax.put, [], "nothing is set that the app doesn’t offer");
});

test("windows are listed with their file, and minimized through their button", (t) => {
  const ax = desktop(t);
  const button = el("AXButton", { actions: ["AXPress"] });
  ax.win.AXMinimizeButton = button;
  const { windows } = ax.windows();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].title, "Budget");
  assert.equal(windows[0].front, true);
  assert.equal(windows[0].document, "file:///tmp/Budget.numbers");
  assert.equal(ax.arrange({ how: "minimize" }).done, true);
  assert.deepEqual(ax.performed, [[button, "AXPress"]]);
  assert.equal(ax.arrange({ how: "close" }).done, false);
});

test("controls are listed by name, without hidden ones or what a password is called", (t) => {
  const ax = desktop(t, [
    el("AXButton", { AXTitle: "Format", box: [10, 10, 80, 20] }),
    el("AXButton", { AXTitle: "Gone", AXHidden: true, box: [10, 40, 80, 20] }),
    el("AXButton", { AXTitle: "Off", AXEnabled: false, box: [10, 60, 80, 20] }),
    el("AXButton", { AXTitle: "Away", box: [2000, 60, 80, 20] }),
    el("AXTextField", {
      AXSubrole: "AXSecureTextField",
      AXTitle: "Bank password",
      AXValue: "hunter2",
      box: [10, 90, 80, 20],
    }),
    el("AXRow", { box: [10, 120, 300, 20] }, [
      el("AXCell", { box: [10, 120, 300, 20] }, [
        el("AXStaticText", { AXValue: "Totals", box: [10, 120, 90, 20] }),
      ]),
    ]),
  ]);
  const { items } = ax.survey();
  assert.deepEqual(
    items.map((i) => [i.role, i.name]),
    [
      ["button", "Format"],
      ["field", ""],
      ["row", "Totals"],
      ["cell", "Totals"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(items), /hunter2|Bank/);
  assert.equal(ax.survey({ words: "totals", role: "row" }).items.length, 1);
});

test("columns give the edge that changes their width", (t) => {
  const header = (name, x) =>
    el("AXButton", {
      AXSubrole: "AXSortButton",
      AXTitle: name,
      box: [x, 40, 100, 20],
    });
  const ax = desktop(t, [
    el("AXTable", { box: [0, 40, 400, 300] }, [
      el("AXColumn", { AXHeader: header("Name", 0), box: [0, 40, 100, 300] }),
      el("AXColumn", {
        AXHeader: header("Size", 100),
        box: [100, 40, 100, 300],
      }),
    ]),
  ]);
  assert.deepEqual(
    ax.columns().columns.map(({ name, x, width }) => [name, x + width]),
    [
      ["Name", 100],
      ["Size", 200],
    ],
  );
});

test("a web page is read in order, without what somebody typed into it", (t) => {
  const text = (value, more) => el("AXStaticText", { AXValue: value, ...more });
  const ax = desktop(t, [
    el("AXGroup", {}, [
      el("AXWebArea", { AXURL: "https://example.org/tides" }, [
        el("AXHeading", {}, [text("Tides")]),
        el("AXGroup", {}, [text("Two a day,"), text("mostly.")]),
        el("AXTextField", { AXValue: "my search" }, [text("my search")]),
        text("Hidden", { AXHidden: true }),
        el("AXGroup", {}, [text("The moon does it.")]),
      ]),
    ]),
  ]);
  const page = ax.page();
  assert.equal(page.kind, "page");
  assert.equal(page.url, "https://example.org/tides");
  assert.equal(page.text, "Tides\nTwo a day, mostly.\nThe moon does it.");
  assert.equal(ax.page({ most: 5 }).text.length, 5);
});

test("a document is read from its editor, a password never", (t) => {
  const editor = el("AXTextArea", { AXValue: "Draft" });
  const ax = desktop(t, [editor]);
  assert.equal(ax.page().text, "Draft");
  assert.equal(ax.page().kind, "document");
  editor.AXSubrole = "AXSecureTextField";
  assert.equal(ax.page().text, "");
  assert.equal(ax.field({}).error, "secret");
});

test("a field is set only when it’s the only one, and read back", (t) => {
  const name = el("AXTextField", { AXTitle: "Save As:", AXValue: "Untitled" });
  const ax = desktop(t, [name, el("AXTextField", { AXTitle: "Tags:" })]);
  assert.equal(ax.field({ text: "x" }).error, "several");
  assert.equal(ax.field({ words: "Where:", text: "x" }).error, "missing");
  assert.deepEqual(ax.put, []);
  assert.deepEqual(ax.field({ words: "Save As:", text: "Tides.txt" }), {
    done: true,
  });
  assert.equal(name.AXValue, "Tides.txt");
  // An app may change or refuse what it was given.
  name.adjust = (_, value) => value.slice(0, 3);
  assert.equal(ax.field({ words: "Save As:", text: "Long name" }).done, false);
  name.fixed = ["AXValue"];
  assert.equal(
    ax.field({ words: "Save As:", text: "Other" }).error,
    "unsettable",
  );
});

test("while Dive’s bar has the keyboard, questions are about the app behind it", (t) => {
  const ax = desktop(t);
  ax.system.AXFocusedApplication = { pid: process.pid };
  assert.deepEqual(ax.windows(), { error: "front" });
  assert.equal(ax.windows({ behind: pid }).windows[0].title, "Budget");
  // Dive's own windows are never looked at.
  assert.deepEqual(ax.windows({ behind: process.pid }), { error: "front" });
  // Each question stands for itself.
  assert.deepEqual(ax.windows(), { error: "front" });
  // Another app with the keyboard is still the one that is meant.
  ax.system.AXFocusedApplication = ax.app;
  assert.equal(ax.windows({ behind: pid + 5 }).owner, pid);
});

test("selected files come with their path, and one without a path ends it", (t) => {
  const file = (url) => el("AXRow", {}, [el("AXCell", { AXURL: url })]);
  const named = file({
    url: true,
    number: "file:///.file/id=1.2",
    path: "file:///Users/me/apples.txt",
  });
  const ax = desktop(t);
  const list = el("AXOutline", { AXSelectedRows: [named] });
  ax.app.AXFocusedUIElement = list;
  assert.deepEqual(ax.selection().files, ["file:///Users/me/apples.txt"]);
  list.AXSelectedRows = [named, el("AXRow")];
  assert.deepEqual(ax.selection(), { error: "unreadable" });
});

test("the thing at a place is called by its row, an empty place by its window", (t) => {
  const name = el("AXTextField", { AXValue: "apples.txt" });
  const cell = el("AXCell", {}, [el("AXImage"), name]);
  const row = el("AXRow", {}, [cell]);
  const list = el("AXOutline", {}, [row]);
  const ax = desktop(t, [list]);
  for (const [child, parent] of [
    [name, cell],
    [cell, row],
    [row, list],
    [list, ax.win],
  ])
    child.AXParent = parent;
  ax.at = (x) => (x < 100 ? name : list);
  assert.deepEqual(ax.named({ x: 10, y: 10 }), { name: "apples.txt" });
  assert.deepEqual(ax.named({ x: 500, y: 10 }), { name: "Budget" });
  // What somebody types into a form isn't a name.
  const typed = el("AXTextField", { AXValue: "my secret plan" });
  typed.AXParent = ax.win;
  ax.at = () => typed;
  assert.deepEqual(ax.named({ x: 1, y: 1 }), { name: "Budget" });
});

test("every question that Dive asks has an answer on the Mac", (t) => {
  const { questions } = require("../app/controls/platform");
  const ax = desktop(t);
  for (const name of questions) assert.equal(typeof ax[name], "function", name);
});

test("a question that was stopped gives no answer", (t) => {
  const ax = desktop(t, [], [menuOf("File", [item("Close")])]);
  const signal = { aborted: true };
  for (const answer of [
    ax.menu({ path: ["File", "Close"], press: true, signal }),
    ax.windows({ signal }),
    ax.survey({ signal }),
  ])
    assert.equal(answer.error, "late");
  assert.deepEqual(ax.performed, []);
});
