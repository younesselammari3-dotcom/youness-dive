// Changes to files, each one checked before and read back after. A new file
// never lands on top of another, and half a file is never left under the name
// the person asked for. Only the controller calls what changes something here.
const { createHash, randomUUID } = require("node:crypto");
const nodeFs = require("node:fs");
const path = require("node:path");

const digestOf = (data) => createHash("sha256").update(data).digest("hex");
function digest(file, fs = nodeFs) {
  try {
    return digestOf(fs.readFileSync(file));
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
    throw error;
  }
}
const exists = (file, fs = nodeFs) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
    throw error;
  }
};

// A name people can read and every disk accepts.
function fileName(title, ending = ".txt") {
  const name = String(title ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[/:\\]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const short = [...name].slice(0, 80).join("").trim() || "Untitled";
  return short.toLowerCase().endsWith(ending) ? short : short + ending;
}
// “Tides.txt”, then “Tides 2.txt”.
function freeName(folder, name, fs = nodeFs) {
  const { name: stem, ext } = path.parse(name);
  for (let i = 1; i < 1000; i++) {
    const next = i === 1 ? name : `${stem} ${i}${ext}`;
    if (!exists(path.join(folder, next), fs)) return next;
  }
  throw Error("There are too many files with this name.");
}

// A hidden file beside the real one. It becomes the real one in one step.
function draft(file, data, fs) {
  const beside = path.join(
    path.dirname(file),
    `.${path.basename(file)}.dive-${randomUUID().slice(0, 8)}`,
  );
  const handle = fs.openSync(beside, "wx", 0o644);
  try {
    fs.writeFileSync(handle, data);
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  return beside;
}
// Makes a new file, or fails with EEXIST and changes nothing.
function create(file, data, fs = nodeFs) {
  if (exists(file, fs))
    throw Object.assign(Error("exists"), { code: "EEXIST" });
  const beside = draft(file, data, fs);
  try {
    // A link can't replace what is already there, unlike a rename.
    fs.linkSync(beside, file);
  } catch (error) {
    if (!["EPERM", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) throw error;
    // Some disks have no links. This also never replaces anything.
    fs.copyFileSync(beside, file, nodeFs.constants.COPYFILE_EXCL);
  } finally {
    fs.rmSync(beside, { force: true });
  }
}
// Replaces exactly the version somebody said yes to.
function replace(file, data, expected, fs = nodeFs) {
  if (digest(file, fs) !== expected)
    throw Object.assign(Error("changed"), { code: "ECHANGED" });
  const beside = draft(file, data, fs);
  try {
    fs.renameSync(beside, file);
  } catch (error) {
    fs.rmSync(beside, { force: true });
    throw error;
  }
}
function makeFolder(folder, fs = nodeFs) {
  if (!exists(folder, fs)) fs.mkdirSync(folder);
}
// Moves one file into a folder without ever landing on another.
function move(from, folder, fs = nodeFs) {
  const to = path.join(folder, path.basename(from));
  if (exists(to, fs)) throw Object.assign(Error("exists"), { code: "EEXIST" });
  fs.renameSync(from, to);
  return to;
}
module.exports = {
  create,
  digest,
  digestOf,
  exists,
  fileName,
  freeName,
  makeFolder,
  move,
  replace,
};
