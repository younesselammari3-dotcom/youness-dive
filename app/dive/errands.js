// Work with files selected in Finder: move them, then start an email with the
// list. Moving always asks, with every name in the question. The email is only
// opened as a draft. Dive has no way to send it.
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { exists } = require("./files");
const { translate } = require("../i18n");
const { filesRequest, folderIn } = require("./wording");

const memory = 10 * 60000;

class Errands {
  // env: desk, selected(), folder(name), home, tell(view), version(), now(), tr(), fs
  constructor(env) {
    this.env = {
      now: Date.now,
      tr: (text, values) => translate("en", text, values),
      ...env,
    };
    this.waiting = null;
  }
  match(text) {
    const wanted = filesRequest(text);
    if (wanted) return { kind: "files", wanted };
    const { waiting } = this;
    if (!waiting || this.env.now() - waiting.at > memory) return null;
    // Only words that can be the answer. Anything else is a new request.
    const folder =
      text.trim().split(/\s+/).length <= 8 &&
      /^(?:in|into|to|the|my|a|documents|downloads|desktop|pictures)\b/i.test(
        text.trim(),
      ) &&
      folderIn(text);
    return folder ? { kind: "files", wanted: { ...waiting, folder } } : null;
  }
  async run({ wanted }) {
    const { env } = this;
    const { desk, tr } = env;
    this.waiting = null;
    const version = env.version();
    const files = wanted.files ?? (await this.selected());
    if (version !== env.version()) throw Error("Cancelled");
    if (!wanted.folder) {
      this.waiting = { files, mail: wanted.mail, at: env.now() };
      return files.length === 1
        ? tr("Where should “{name}” go? Name a folder, like Downloads.", {
            name: path.basename(files[0]),
          })
        : tr("Where should these {number} go? Name a folder, like Downloads.", {
            number: files.length,
          });
    }
    const { folder, make } = this.place(wanted.folder, files);
    const name = path.basename(folder);
    const tell = (move, mail) =>
      env.tell({
        steps: [
          {
            label: tr("Move {number} to {folder}", {
              number: files.length,
              folder: name,
            }),
            state: move,
          },
          ...(wanted.mail
            ? [{ label: tr("Start an email with the list"), state: mail }]
            : []),
        ],
      });
    tell("doing", "todo");
    let moved;
    try {
      ({ files: moved } = await desk.change(
        { action: "move_files", files, folder, name, ...(make && { make }) },
        { version },
      ));
    } catch (error) {
      tell("stopped", "todo");
      throw error;
    }
    const names = moved.map((file) => path.basename(file));
    let drafted = "";
    if (wanted.mail) {
      tell("done", "doing");
      const done = await desk
        .change(
          {
            action: "draft_mail",
            subject: tr("Files in {folder}", { folder: name }),
            body:
              tr("These files are in {folder} now:", { folder: name }) +
              "\n\n" +
              names.map((file) => "• " + file).join("\n") +
              "\n",
          },
          { version },
        )
        .catch((error) => {
          // The files did move. Say both things.
          tell("done", "stopped");
          if (version !== env.version()) throw error;
          return { status: "uncertain" };
        });
      const sure = done.status === "verified";
      if (sure) tell("done", "done");
      drafted = sure
        ? tr("The email is a draft. Nothing was sent.")
        : tr("Dive couldn’t check the email draft. Nothing was sent.");
    } else tell("done");
    return (
      tr("Moved to {folder}.", { folder: name }) +
      (drafted && " " + drafted) +
      "\n\n" +
      names.map((file) => "- " + file).join("\n")
    );
  }
  async selected() {
    const { fs } = this.env;
    const found = await this.env.selected();
    const files = (found?.files ?? []).map((url) => {
      const file = fileURLToPath(url);
      // Finder can give a file’s number instead of its path.
      return file.startsWith("/.file/")
        ? (fs ?? require("node:fs")).realpathSync.native(file)
        : file.replace(/(.)\/$/, "$1");
    });
    if (!files.length || files.some((file) => file.startsWith("/.file/")))
      throw Error("Select the files in Finder first, then ask again.");
    return files;
  }
  // A folder somebody named: one of the usual ones, one next to the files, or
  // one in the usual places. Never a guess between two.
  place({ known, name, make }, files) {
    const { env } = this;
    if (known) return { folder: env.folder(known) };
    const beside = path.dirname(files[0]);
    const wanted = path.join(beside, name);
    if (path.dirname(wanted) !== beside || name.startsWith("."))
      throw Error("Dive can’t use this name for a folder.");
    if (make) return { folder: wanted, make: !exists(wanted, env.fs) };
    const found = [
      beside,
      ...["documents", "desktop", "downloads"].map(env.folder),
    ]
      .map((at) => path.join(at, name))
      .filter((at, i, all) => all.indexOf(at) === i && this.isFolder(at));
    if (found.length === 1) return { folder: found[0] };
    throw Error(
      found.length
        ? "There are several folders with this name. Open the right one in Finder first."
        : "There’s no folder with this name. Say “a new folder called” and its name to make one.",
    );
  }
  isFolder(at) {
    const fs = this.env.fs ?? require("node:fs");
    return fs.statSync(at, { throwIfNoEntry: false })?.isDirectory() ?? false;
  }
}
module.exports = { Errands };
