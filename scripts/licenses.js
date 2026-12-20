// Collects the license texts that ship with the app into licenses/.
//   npm run licenses
// The list is written down here, so a new dependency without an entry fails
// the packaging check instead of shipping without its notice.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const out = path.join(root, "licenses");
const module_ = (...parts) => path.join(root, "node_modules", ...parts);
const read = (file) => fs.readFileSync(file, "utf8").trim() + "\n";

const version = (name) =>
  JSON.parse(read(module_(name, "package.json"))).version;
// Texts that can't be collected from a package stay in licenses/ as they are.
const items = () => [
  { id: "opensky", name: "Opensky 0.9.4", license: "MIT", keep: true },
  {
    id: "noca",
    name: "NVIDIA Open Computer Agent",
    license: "Apache-2.0",
    keep: true,
  },
  {
    id: "electron",
    name: "Electron " + version("electron"),
    license: "MIT",
    from: module_("electron", "dist", "LICENSE"),
  },
  {
    id: "chromium",
    name: "Chromium and its components",
    license: "BSD and others",
    keep: true,
  },
  {
    id: "ws",
    name: "ws " + version("ws"),
    license: "MIT",
    from: module_("ws", "LICENSE"),
  },
  {
    id: "koffi",
    name: "Koffi " + version("koffi"),
    license: "MIT",
    from: module_("koffi", "LICENSE.txt"),
  },
  {
    id: "tesseract-wasm",
    name: "tesseract-wasm " + version("tesseract-wasm"),
    license: "BSD-2-Clause",
    from: module_("tesseract-wasm", "LICENSE.md"),
  },
  {
    id: "tesseract",
    name: "Tesseract OCR and English data",
    license: "Apache-2.0",
    keep: true,
  },
  {
    id: "whisper",
    name: "whisper.cpp 1.9.6 and ggml",
    license: "MIT",
    keep: true,
  },
  {
    id: "whisper-model",
    name: "Whisper base model",
    license: "MIT",
    keep: true,
  },
  { id: "llama", name: "llama.cpp", license: "MIT", keep: true },
  {
    id: "qwen",
    name: "Qwen3-VL 2B (optional download)",
    license: "Apache-2.0",
    keep: true,
  },
];

function build() {
  fs.mkdirSync(out, { recursive: true });
  const list = items();
  for (const item of list) {
    const file = path.join(out, item.id + ".txt");
    if (item.from) fs.writeFileSync(file, read(item.from));
    if (!fs.existsSync(file)) throw Error("Missing license text: " + file);
  }
  fs.writeFileSync(
    path.join(out, "index.json"),
    JSON.stringify(
      list.map(({ id, name, license }) => ({ id, name, license })),
      null,
      2,
    ) + "\n",
  );
  fs.copyFileSync(
    module_("electron", "dist", "LICENSES.chromium.html"),
    path.join(out, "chromium.html"),
  );
  return list;
}
module.exports = { items, build };
if (require.main === module)
  console.log("Collected " + build().length + " licenses");
