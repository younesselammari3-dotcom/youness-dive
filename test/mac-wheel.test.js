const { test } = require("node:test");
const assert = require("node:assert/strict");
const ffi = require("koffi");

// The real functions of macOS make the event. It is read and never sent.
test(
  "macOS gets exactly the amount that Dive scrolls, and where",
  { skip: process.platform !== "darwin" },
  (t) => {
    const seen = [];
    const places = [];
    const { load } = ffi;
    t.mock.method(ffi, "load", (...args) => {
      const lib = load(...args);
      const value = lib.func(
        "int64_t CGEventGetIntegerValueField(void *, int)",
      );
      return {
        func: (...declared) =>
          /\bCGEventPost\b/.test(declared[0])
            ? (place, event) => {
                // The type, and how far the first wheel turned in points.
                seen.push([
                  place,
                  Number(value(event, 55)),
                  Number(value(event, 96)),
                ]);
                places.push(where(event));
              }
            : lib.func(...declared),
      };
    });
    const driver = require("../app/native");
    const where = ffi
      .load(
        "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
      )
      .func("CGEventGetLocation", "SkyPoint", ["void *"]);
    for (const dy of [600, -200, 3000]) driver.scroll(dy);
    assert.deepEqual(seen, [
      [1, 22, -600],
      [1, 22, 200],
      [1, 22, -3000],
    ]);
    // Otherwise it could be where the pointer was a moment ago.
    driver.scroll(600, { x: 321, y: 123 });
    assert.deepEqual({ ...places.at(-1) }, { x: 321, y: 123 });
  },
);
