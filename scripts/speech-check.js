// Compares the two ways Dive can turn speech into text on this Mac: Whisper,
// which comes with Dive, and Apple's recognizer. The clips are made with the
// Mac's own voices, so nobody is recorded. Real voices are harder.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Helper } = require("../app/dive/helper");
const { macSpeech } = require("../app/dive/speech");
const { transcribe, usePackagedWhisper } = require("../app/local-services");
const { WhisperServer } = require("../app/whisper");

const phrases = [
  "Open Downloads and scroll down",
  "Make it three bullets instead",
  "Summarize this Safari page in TextEdit and save it in Documents",
  "Actually, put it in my Downloads folder",
  "Click the second row and press Return",
  "Move the window to the left",
  "Press command shift N",
  "Stop",
];
const plain = (text) =>
  text
    .toLowerCase()
    .replace(/\b3\b/g, "three")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
const middle = (list) =>
  Math.round([...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]);

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dive-speech-"));
  const vendor = path.join(__dirname, "../vendor");
  const helper = new Helper({
    file: () => path.join(vendor, "helper/mac-" + process.arch, "dive-helper"),
  });
  const whisper = new WhisperServer(
    path.join(vendor, "whisper/mac-" + process.arch),
  );
  usePackagedWhisper(whisper);
  const apple = macSpeech(helper);
  const never = new AbortController().signal;
  const ways = {
    whisper: (clip) => transcribe(clip, fetch, never, "en"),
    apple: (clip) => apple(clip, never, "en"),
  };
  try {
    const clips = phrases.flatMap((text, i) =>
      ["Samantha", "Daniel"].map((voice) => {
        const file = path.join(dir, `${i}-${voice}.wav`);
        execFileSync("/usr/bin/say", [
          ...["-v", voice, "-o", file],
          "--data-format=LEI16@16000",
          text,
        ]);
        return {
          text,
          data:
            "data:audio/wav;base64," + fs.readFileSync(file).toString("base64"),
        };
      }),
    );
    for (const [name, hear] of Object.entries(ways)) {
      const began = performance.now();
      await hear(clips[0].data);
      const cold = Math.round(performance.now() - began);
      const times = [];
      const wrong = [];
      for (const { text, data } of clips) {
        const start = performance.now();
        const heard = await hear(data);
        times.push(performance.now() - start);
        if (plain(heard) !== plain(text)) wrong.push(`${text} → ${heard}`);
      }
      console.log(
        JSON.stringify({
          name,
          cold,
          median: middle(times),
          slowest: Math.round(Math.max(...times)),
          right: `${clips.length - wrong.length}/${clips.length}`,
          wrong,
        }),
      );
    }
  } finally {
    helper.close();
    whisper.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
