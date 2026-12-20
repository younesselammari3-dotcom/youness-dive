// Whose window gets a click at a place, as a process ID. Windows that let
// clicks through don't count. Points start at the top left of the main screen.
function owner() {
  const ffi = require("koffi");
  const from = (name) =>
    ffi.load(`/System/Library/Frameworks/${name}.framework/${name}`);
  from("AppKit");
  const quartz = from("ApplicationServices");
  const core = from("CoreFoundation");
  const objc = ffi.load("/usr/lib/libobjc.A.dylib");
  const point = ffi.struct({ x: "double", y: "double" });
  const size = ffi.struct({
    x: "double",
    y: "double",
    w: "double",
    h: "double",
  });
  const main = quartz.func("uint32_t CGMainDisplayID(void)");
  const display = quartz.func("CGDisplayBounds", size, ["uint32_t"]);
  const list = quartz.func(
    "void *CGWindowListCopyWindowInfo(uint32_t, uint32_t)",
  );
  const count = core.func("long CFArrayGetCount(void *)");
  const at = core.func("void *CFArrayGetValueAtIndex(void *, long)");
  const value = core.func("void *CFDictionaryGetValue(void *, void *)");
  const integer = core.func("bool CFNumberGetValue(void *, long, _Out_ int *)");
  const string = core.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const release = core.func("void CFRelease(void *)");
  const top = objc.func("objc_msgSend", "long", [
    "void *",
    "void *",
    point,
    "long",
  ]);
  const window = objc.func("void *objc_getClass(const char *)")("NSWindow");
  const find = objc.func("void *sel_registerName(const char *)")(
    "windowNumberAtPoint:belowWindowWithWindowNumber:",
  );
  const key = string(null, "kCGWindowOwnerPID", 0x08000100);
  return (x, y) => {
    // AppKit counts from the bottom of the main screen.
    const id = top(window, find, { x, y: display(main()).h - y }, 0);
    if (id <= 0) return 0;
    const info = list(8, id);
    if (!info) return 0;
    try {
      const pid = [0];
      const number = count(info) && value(at(info, 0), key);
      return number && integer(number, 9, pid) ? pid[0] : 0;
    } finally {
      release(info);
    }
  };
}

module.exports = { owner };
