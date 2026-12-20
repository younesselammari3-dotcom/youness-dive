// Apple's speech recognizer, on this Mac only. It takes the same clips as
// Whisper, so either one can be used for every way of talking to Dive.
const { languageCode } = require("../languages");

// 16-bit mono samples and their rate, from a WAV in a data address.
function samples(clip) {
  const wav = Buffer.from(clip.slice(clip.indexOf(",") + 1), "base64");
  let rate = 16000;
  for (let at = 12; at + 8 <= wav.length;) {
    const name = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (name === "fmt ") rate = wav.readUInt32LE(at + 12);
    if (name === "data")
      return { rate, data: wav.subarray(at + 8, at + 8 + size) };
    at += 8 + size + (size % 2);
  }
  throw Error("This isn’t a sound Dive can read.");
}
const locales = { zh: "zh-CN", "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" };

// What Dive knows by name, the way it was said. “Text, edit” is an app, and
// nobody says the commas in “press Command, Shift, N”.
function heardAs(text) {
  const said = text
    .replace(/\btext,? ?edit\b/gi, "TextEdit")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?。]+$/u, "");
  return /^press\b/i.test(said) && !/\band\b/i.test(said)
    ? said.replace(/,\s*/g, " ")
    : said;
}
function macSpeech(helper) {
  return async (clip, signal, language) => {
    const { rate, data } = samples(clip);
    const code = languageCode(language);
    const said = [];
    let finish, fail;
    const over = new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    over.catch(() => {});
    const stream = await helper.stream(
      "listen",
      {
        locale:
          code === "auto"
            ? Intl.DateTimeFormat().resolvedOptions().locale
            : (locales[code] ?? code),
      },
      (message) => {
        if (message.error) return fail(Error(message.text));
        if (message.done) return finish();
        if (message.final) said.push(message.heard);
      },
    );
    const stop = () => {
      stream.stop();
      fail(signal.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
    try {
      signal?.throwIfAborted();
      const block = rate * 2; // One second.
      for (let at = 0; at < data.length; at += block)
        stream.send("hear", {
          rate,
          data: data.subarray(at, at + block).toString("base64"),
        });
      await stream.ask("finish");
      await over;
      return heardAs(said.join(" "));
    } finally {
      signal?.removeEventListener("abort", stop);
      stream.stop();
    }
  };
}
module.exports = { heardAs, macSpeech, samples };
