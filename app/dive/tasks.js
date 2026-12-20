// Work that takes several steps: read what's open, write something from it,
// save it, open it and show it. Every step is on disk before it starts and is
// checked after it ends, so a crash, a Stop or a correction never leaves two
// files or a step that is done twice.
//
// The controller does everything that changes the desktop or a file. This only
// decides what comes next. Page text and drafts stay in memory.
const path = require("node:path");
const { digest, digestOf, exists, fileName, freeName } = require("./files");
const { validatePlan } = require("./task/plan");
const { planContext } = require("./task/store");
const {
  ledgerFrom,
  reconcile,
  recover,
  reviewAssessment,
} = require("./task/recovery");
const { translate } = require("../i18n");
const { correction, documentRequest } = require("./wording");
const { write } = require("./write");

const actions = [
  "read_page",
  "write_text",
  "save_file",
  "replace_file",
  "open_file",
  "show_file",
];
// How long a correction can still mean the last text.
const memory = 30 * 60000;

class Tasks {
  // env: store, session, desk, look(), ask(), size(), folder(name), tell(view),
  //      version(), signal(), front(), now(), tr(), fs
  constructor(env) {
    this.env = {
      now: Date.now,
      tr: (text, values) => translate("en", text, values),
      ...env,
    };
    this.work = null;
    this.waiting = null;
  }
  // What these words mean for this part of Dive, or null when they're not for it.
  match(text) {
    const { work } = this;
    const fresh = work && this.env.now() - work.at < memory;
    if (this.waiting && fresh) {
      const answer = this.answerTo(text);
      if (answer) return answer;
    }
    const wanted = documentRequest(text);
    if (wanted) return { kind: "new", wanted, text };
    const change = fresh && work.source && correction(text);
    return change ? { kind: "change", change, text } : null;
  }
  answerTo(text) {
    const said = text
      .trim()
      .toLowerCase()
      .replace(/[.!]+$/, "");
    if (
      /^(?:keep both|both|save (?:it )?(?:as )?(?:a )?(?:copy|new one|another)|(?:use )?another name)$/.test(
        said,
      )
    )
      return { kind: "answer", answer: "both", text };
    if (/^(?:replace(?: it| that)?|overwrite(?: it)?)$/.test(said))
      return { kind: "answer", answer: "replace", text };
    const name =
      /^(?:call it|name it|save it as) [“"']?([^”"']{1,80})[”"']?$/i.exec(
        text.trim().replace(/[.!]+$/, ""),
      );
    return name ? { kind: "answer", name: name[1], text } : null;
  }
  // Runs to the end, to a question, or until something stops it. Resolves with
  // the words for the bar.
  async run(found) {
    if (found.change?.folder && this.work.saved) return this.moveTo(found);
    if (found.kind === "new") await this.begin(found);
    else if (found.kind === "change") this.change(found);
    else await this.settleName(found);
    return this.carryOn();
  }

  // MARK: one piece of work
  begin({ wanted, text }) {
    const { store } = this.env;
    this.drop("A new request came in.");
    this.waiting = null;
    this.work = {
      id: store.create({ request: text }).id,
      request: text,
      ...wanted,
      changes: [],
      round: 1,
      at: this.env.now(),
      version: this.env.version(),
    };
    this.plan();
  }
  // Keeps what was read. Whatever was written for the earlier wording is void,
  // and if it was already saved, the new text replaces that same file.
  change({ change, text }) {
    const { work, env } = this;
    const { store } = env;
    this.waiting = null;
    work.round++;
    work.at = env.now();
    work.version = env.version();
    if (change.make) work.changes.push(change.make);
    if (change.shape) work.shape = change.shape;
    if (change.name) work.name = change.name;
    // Only another place: the words stay as they are.
    if (change.make) work.text = work.saved = null;
    if (change.folder) work.folder = change.folder;
    const task = store.read(work.id);
    if (["succeeded", "failed", "stopped"].includes(task.state)) {
      work.id = store.create({ request: text }).id;
      work.sourceKnown = true;
    } else this.void("Corrected before it was finished.");
    this.plan();
  }
  // “Put it in my Downloads”, after it was saved. The file moves; there is
  // never a second one.
  async moveTo({ change }) {
    const { env, work } = this;
    const { desk, session, tr } = env;
    const folder = env.folder(change.folder);
    const name = path.basename(folder);
    if (path.dirname(work.file) !== folder) {
      const done = await desk.change(
        { action: "move_files", files: [work.file], folder, name },
        { version: env.version() },
      );
      work.file = work.saved = done.files[0];
      session.note({ path: work.file, text: work.text });
    }
    work.folder = change.folder;
    work.at = env.now();
    return tr("“{file}” is in {folder} now.", {
      file: path.basename(work.file),
      folder: name,
    });
  }
  // Settles the steps that were cut off. None of them can be half done: text is
  // only text, and the controller writes a file whole or not at all.
  void(why) {
    const { store } = this.env;
    const { work } = this;
    let task = store.read(work.id);
    for (const step of task.steps.filter((s) => s.state === "started"))
      task = store.settle(task.id, task.revision, step.id, {
        outcome: "blocked",
        observation: why,
      });
    return task;
  }
  drop(why) {
    const { store } = this.env;
    if (!this.work) return;
    const task = this.void(why);
    if (!["succeeded", "failed", "stopped"].includes(task.state))
      store.update(task.id, task.revision, { state: "stopped", reason: why });
    this.work = null;
  }
  // Writing comes first. The steps that touch a file get their exact place and
  // the fingerprint of the text only when both are known.
  plan() {
    const { store } = this.env;
    const { work } = this;
    const { round } = work;
    const task = store.read(work.id);
    const { previous, evidence } = planContext(task);
    const proven = (id) => evidence[id]?.length;
    const steps = [];
    const add = (id, action, args, after, description, verify) =>
      steps.push({
        id,
        action,
        args,
        description,
        verify,
        effect: ["save_file", "replace_file"].includes(action)
          ? "file"
          : "none",
        depends_on: after ? [after] : [],
      });
    const keep = (id, after) =>
      steps.push({ id, reuse: true, depends_on: after ? [after] : [] });
    let last;
    if (!work.sourceKnown) {
      if (proven("read")) keep("read");
      else add("read", "read_page", {}, null, "Read the page", "It has text.");
      last = "read";
    }
    const writing = "write-" + round;
    if (proven(writing)) keep(writing, last);
    else if (work.text == null)
      add(
        writing,
        "write_text",
        { round, form: work.shape ?? null },
        last,
        "Write it",
        "It has the form that was asked for.",
      );
    else {
      const earlier = Object.keys(evidence).findLast((id) =>
        id.startsWith("write-"),
      );
      if (earlier) keep(earlier, last);
      work.writing = earlier ?? null;
    }
    if (work.text == null || proven(writing)) work.writing = writing;
    last = work.writing ?? last;
    if (work.file) {
      const saving = "save-" + round;
      if (proven(saving)) keep(saving, last);
      else
        add(
          saving,
          work.old ? "replace_file" : "save_file",
          {
            file: work.file,
            digest: digestOf(work.content),
            ...(work.old && { expected: work.old }),
          },
          last,
          "Save it",
          "The file has exactly this text.",
        );
      if (work.app)
        add(
          "open-" + round,
          "open_file",
          { file: work.file, app: work.app },
          saving,
          "Open it in " + work.app,
          work.app + " shows the file.",
        );
      if (work.show || !work.app)
        add(
          "show-" + round,
          "show_file",
          { file: work.file },
          saving,
          "Show it in Finder",
          "Finder is in front.",
        );
    }
    const proposal = {
      goal: work.request.slice(0, 400),
      requirements: [
        { id: "text", description: "The text is what was asked for." },
        ...(work.file
          ? [{ id: "file", description: "It is saved in one file." }]
          : []),
      ],
      steps,
    };
    const { attempted } = planContext(task);
    const checked = validatePlan(proposal, {
      attempted,
      previous,
      evidence,
      limits: { actions },
    });
    if (!checked.ok) throw Error("Dive couldn’t plan this: " + checked.message);
    store.update(task.id, task.revision, {
      ...(task.state !== "running" && { state: "running" }),
      plan: checked.plan,
    });
    this.tell();
  }
  // The list in the bar. It names everything from the start.
  tell(extra = {}) {
    const { work, env } = this;
    const { tr } = env;
    if (!work) return;
    const task = env.store.read(work.id);
    const of = (id) =>
      task.steps.find((step) => step.id === `${id}-${work.round}`)?.state ??
      (id === "read" && task.steps.find((step) => step.id === "read")?.state);
    const view = (state) =>
      ({
        verified: "done",
        started: "doing",
        uncertain: "unsure",
        blocked: "stopped",
        failed: "stopped",
      })[state] ?? "todo";
    const written = work.text != null;
    env.tell({
      steps: [
        {
          label: work.source?.title
            ? tr("Read “{name}”", { name: work.source.title })
            : tr("Read the page"),
          state: work.source ? "done" : view(of("read")),
        },
        {
          label: tr("Write the text"),
          state: written ? "done" : view(of("write")),
        },
        {
          label: work.file
            ? tr("Save “{name}”", { name: path.basename(work.file) })
            : tr("Save the file"),
          state: work.saved ? "done" : view(of("save")),
        },
        ...(work.app
          ? [
              {
                label: tr("Open it in {app}", { app: work.app }),
                state: view(of("open")),
              },
            ]
          : []),
        ...(work.show || !work.app
          ? [{ label: tr("Show it in Finder"), state: view(of("show")) }]
          : []),
      ],
      ...extra,
    });
  }
  // One step: on disk as started, done, then settled with what was seen.
  async step(id, run) {
    const { store, version } = this.env;
    const { work } = this;
    const asked = work.version;
    const late = () => {
      if (asked !== version() || this.work !== work) throw Error("Cancelled");
    };
    late();
    let task = store.read(work.id);
    if (task.steps.find((step) => step.id === id)?.state === "verified") return;
    task = store.begin(task.id, task.revision, id);
    this.tell();
    let seen;
    try {
      seen = await run(late);
    } catch (error) {
      // A correction may have settled it already.
      const now = store.read(task.id);
      if (now.steps.find((step) => step.id === id)?.state === "started")
        store.settle(now.id, now.revision, id, {
          outcome: error.uncertain ? "uncertain" : "blocked",
          observation: error.message,
        });
      if (this.work === work) this.tell();
      throw error;
    }
    const [status, observation] = seen;
    task = store.read(task.id);
    store.settle(task.id, task.revision, id, {
      outcome: status === "verified" ? "verified" : "uncertain",
      observation,
    });
    this.tell();
    if (status !== "verified")
      throw Object.assign(
        Error("Dive can’t tell whether this worked: " + observation),
        { uncertain: true },
      );
  }

  async carryOn() {
    const { env, work } = this;
    const { desk, session, tr } = env;
    const signal = env.signal();
    const { round } = work;
    const doing = { version: work.version };
    if (!work.source && !work.sourceKnown)
      await this.step("read", async (late) => {
        const page = await env.look(work, signal);
        late();
        if (!page?.text?.trim())
          throw Error("There’s no text to read in this window.");
        work.source = page;
        session.note({ url: page.url, title: page.title });
        return [
          "verified",
          `${page.text.length} characters from “${page.title}”`,
        ];
      });
    if (work.text == null) {
      await this.step("write-" + round, async (late) => {
        const { text, wrong } = await write({
          ask: env.ask,
          size: env.size(),
          source: work.source,
          make: work.make,
          shape: work.shape,
          draft: work.changes.length ? work.draft : undefined,
          changes: work.changes,
          signal,
          on: env.hear,
        });
        late();
        work.text = work.draft = text;
        work.wrong = wrong;
        session.note({ text, title: work.source.title, url: work.source.url });
        return [
          "verified",
          wrong
            ? "Written. " + wrong
            : "Written in the form that was asked for",
        ];
      });
    }
    if (!work.saved) {
      work.content = this.content();
      const folder = env.folder(work.folder);
      const name = fileName(work.name ?? work.source.title);
      if (work.old === undefined || work.old === null) {
        work.file = path.join(folder, name);
        if (exists(work.file, env.fs)) return this.askName(name);
      }
      this.plan();
      await this.save(doing);
    }
    work.unseen = false;
    await this.present(doing);
    return this.done(tr);
  }
  // The source belongs to the text, so nobody has to ask where it came from.
  content() {
    const { source, text } = this.work;
    const from = source.url ? "\n\nSource: " + source.url : "";
    return text + from + "\n";
  }
  async save(doing) {
    const { desk, session } = this.env;
    const { work } = this;
    await this.step("save-" + work.round, async () => {
      const done = await desk.change(
        {
          action: work.old ? "replace_file" : "save_file",
          file: work.file,
          name: path.basename(work.file),
          place: path.dirname(work.file),
          text: work.content,
          ...(work.old && { expected: work.old }),
        },
        doing,
      );
      work.saved = work.file;
      work.old = done.digest;
      session.note({
        path: work.file,
        text: work.text,
        url: work.source.url,
        title: path.basename(work.file),
      });
      return [done.status, done.observation];
    });
  }
  // The text is saved by now. When nobody can tell whether a window came to the
  // front, the step says so, and the work still counts.
  async present(doing) {
    const { desk } = this.env;
    const { work } = this;
    const open = async (id, step) =>
      this.step(id, async () => {
        const done = await desk.change(step, doing);
        return [done.status, done.observation];
      }).catch((error) => {
        if (!error.uncertain || doing.version !== this.env.version())
          throw error;
        work.unseen = true;
      });
    if (work.app)
      await open("open-" + work.round, {
        action: "open_file",
        file: work.file,
        app: work.app,
      });
    if (work.show || !work.app)
      await open("show-" + work.round, {
        action: "show_file",
        file: work.file,
      });
  }
  askName(name) {
    const { store, tr } = this.env;
    const { work } = this;
    const task = store.read(work.id);
    this.waiting = name;
    const question = tr("There’s already a file called “{name}”.", { name });
    work.file = null;
    store.update(task.id, task.revision, { state: "awaiting_input", question });
    this.tell();
    return {
      title: tr("Keep both files?"),
      text: question,
      left: { label: tr("Replace…"), act: "task:replace" },
      right: { label: tr("Keep both"), act: "task:both" },
    };
  }
  // Replacing still gets its own question from the controller.
  settleName({ answer, name }) {
    const { env, work } = this;
    const folder = env.folder(work.folder);
    const wanted = this.waiting;
    this.waiting = null;
    work.at = env.now();
    work.version = env.version();
    work.round++;
    if (answer === "replace") {
      work.file = path.join(folder, wanted);
      work.old = digest(work.file, env.fs);
      work.name = wanted;
    } else {
      work.old = null;
      work.name = name ?? freeName(folder, wanted, env.fs);
    }
  }
  done(tr) {
    const { store } = this.env;
    const { work } = this;
    const task = store.read(work.id);
    const ledger = ledgerFrom(task);
    const eligible = ledger.eligibleEvidence(task.plan);
    const cite = (prefix) =>
      Object.entries(eligible)
        .filter(([id]) => id.startsWith(prefix))
        .slice(-1)
        .map(([step_id, ids]) => ({ step_id, observation_id: ids[0] }));
    const saved = cite("save-");
    const { next, patch, errors } = reviewAssessment(
      task,
      {
        requirements: [
          {
            requirement_id: "text",
            status: "satisfied",
            evidence: work.writing ? cite("write-") : saved,
          },
          { requirement_id: "file", status: "satisfied", evidence: saved },
        ],
      },
      ledger,
    );
    if (next !== "succeed")
      throw Error("Dive can’t prove that this worked: " + errors.join(", "));
    // The notes call something done only when every step was seen to work.
    store.update(
      task.id,
      task.revision,
      work.unseen
        ? {
            state: "stopped",
            reason: "Saved. Nobody could tell whether its window opened.",
          }
        : patch,
    );
    store.prune(20);
    this.tell({ file: work.file, finished: true });
    const said =
      tr("Saved “{name}” in {folder}.", {
        name: path.basename(work.file),
        folder: path.basename(path.dirname(work.file)),
      }) +
      (work.wrong
        ? " " + tr("It isn’t exactly in the form you asked for.")
        : "") +
      (work.unseen
        ? " " + tr("Dive can’t tell whether its window opened.")
        : "");
    return said + "\n\n" + work.text;
  }

  // MARK: after a crash
  // Looks at what an interrupted task left. It never repeats a step that may
  // have happened, and it starts nothing before somebody says so.
  async recover() {
    const { store, fs, tr } = this.env;
    const { interrupted } = recover(store);
    const left = [];
    for (const task of interrupted) {
      const { patch, state, question } = await reconcile(task, (step) =>
        probe(step, fs),
      );
      const now = store.update(task.id, task.revision, patch);
      const saved = now.steps.find(
        (step) => /^save-/.test(step.id) && step.state === "verified",
      );
      const file = now.plan?.steps.find((step) => step.id === saved?.id)?.args
        .file;
      left.push({ id: now.id, request: now.request, state, question, file });
    }
    store.prune(20);
    const [last] = left;
    if (!last) return null;
    this.left = last;
    const ask = (title, text, left, right) => ({ title, text, left, right });
    if (last.file)
      return ask(
        tr("Dive closed before it was finished"),
        tr("“{name}” was saved. Nothing has to be done again.", {
          name: path.basename(last.file),
        }),
        { label: tr("OK"), act: "task:leave" },
        { label: tr("Show in Finder"), act: "task:show" },
      );
    if (last.question)
      return ask(
        tr("Dive closed before it was finished"),
        tr(
          "It can’t tell whether the file was saved. Check it before you start again.",
        ),
        { label: tr("OK"), act: "task:leave" },
        { label: tr("Start again"), act: "task:again" },
      );
    return ask(
      tr("Dive closed before it was finished"),
      tr("Nothing was saved yet."),
      { label: tr("OK"), act: "task:leave" },
      { label: tr("Start again"), act: "task:again" },
    );
  }
  // The answer to that. “again” returns the request, to be run like a new one.
  async resume(choice) {
    const { store, desk, version } = this.env;
    const { left } = this;
    this.left = null;
    if (!left) return null;
    const task = store.read(left.id);
    if (!["succeeded", "failed", "stopped"].includes(task.state))
      store.update(task.id, task.revision, {
        state: "stopped",
        reason: "Closed after Dive was interrupted.",
      });
    if (choice === "show" && left.file)
      await desk.change(
        { action: "show_file", file: left.file },
        { version: version() },
      );
    return choice === "again" ? left.request : null;
  }
}

// What an interrupted step left behind. Reads only.
function probe({ action, args }, fs) {
  const no = (observation) => ({ state: "not_done", observation });
  if (action === "read_page" || action === "write_text")
    return no("It only made text, and that is gone.");
  if (action === "open_file" || action === "show_file")
    return no("It only opens a window.");
  const now = digest(args.file, fs);
  if (now === args.digest)
    return { state: "done", observation: "The file is there and complete." };
  if (action === "save_file" && now === null)
    return no("There is no file with this name.");
  if (action === "replace_file" && now === args.expected)
    return no("The file is still the old version.");
  return { state: "unknown", observation: "Something else is in the file." };
}
module.exports = { Tasks, probe };
