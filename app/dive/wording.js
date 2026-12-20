// What somebody asked for, in words: read this, write that, put it there. Only
// clear requests are recognized here. Everything else goes to the AI.
const numbers = {
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const count = (word) => numbers[word] ?? (/^\d+$/.test(word) ? +word : null);
const amount = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";

// The form a text should have, when it was said: “three bullets”.
function shapeOf(text) {
  const said = text.toLowerCase();
  const found = new RegExp(
    `\\b${amount}[ -](?:short |brief |key |main |simple )?(bullet points?|bullets?|points?|sentences?|paragraphs?|lines?|words?)\\b`,
  ).exec(said);
  if (found) {
    const n = count(found[1]);
    const unit = /bullet|point/.test(found[2])
      ? "bullets"
      : found[2].replace(/s$/, "") + "s";
    if (n) return { n, unit };
  }
  if (/\bbullet(?:s|ed| points?| list)\b/.test(said))
    return { unit: "bullets" };
  return null;
}
const starts = /^\s*(?:[-*•‣–]|\d{1,2}[.)])\s+/;
const sentences = (text) =>
  text
    .split(/(?<=[.!?。！？])["”’)]*\s+(?=[\p{Lu}\p{N}“"])/u)
    .map((part) => part.trim())
    .filter(Boolean);
// Whether a text has the form that was asked for, and how it differs.
function checkShape(text, shape) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return "It is empty.";
  if (!shape) return "";
  const { n, unit } = shape;
  const have = {
    bullets: () => lines.filter((line) => starts.test(line)).length,
    sentences: () => sentences(lines.join(" ")).length,
    paragraphs: () => text.trim().split(/\n\s*\n/).length,
    lines: () => lines.length,
    words: () => text.trim().split(/\s+/).length,
  }[unit]();
  if (unit === "bullets" && lines.some((line) => !starts.test(line)))
    return "Every line has to be a bullet that starts with “• ”.";
  // Nobody counts words exactly.
  if (unit === "words")
    return have > n * 1.15 ? `It has ${have} words. Use at most ${n}.` : "";
  return n && have !== n ? `It has ${have} ${unit}. Use exactly ${n}.` : "";
}
// One kind of bullet, no headings or stars that a plain text file can't show.
function tidy(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^```\w*\n?|```$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^[ \t]*[-*‣–•][ \t]+/gm, "• ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const makes =
  /\b(summari[sz]e|sum up|condense|shorten|outline|translate|rewrite|take notes (?:on|from|about)|make (?:me )?(?:a |an )?(?:short |brief |quick )?(?:summary|outline|translation|notes|list)(?: of)?|write (?:me )?(?:a |an )?(?:short |brief |quick )?(?:summary|outline|translation)(?: of)?|(?:list|give me|get|pull out|extract) the (?:key|main) points(?: of| from)?|turn)\b/;
const sources =
  /\b(?:this|the|that|my) (?:(?:safari|chrome|web|open|current|whole|front) )*(page|article|site|website|web ?page|tab|story|post|document|doc|text|note|window)\b|\b(safari)\b|\b(?:what(?:’|')?s|what is) (?:in|on) (?:this|the) (?:page|document|window)\b/;
const bare = /\b(?:this|it)\b/;
const places = /\b(documents|downloads|desktop|pictures)\b/;
const quoted = /(?:called|named|as|titled) [“"']([^”"'\n]{1,80})[”"']/i;
const unquoted =
  /\b(?:called|named|titled) ([\p{L}\p{N}][\p{L}\p{N} '’-]{0,60}?)(?=$|[.,;]| (?:in|to|and|then|on)\b)/iu;

// {make, shape, app, folder, name, show}, or null when it isn't clearly this.
function documentRequest(text) {
  const said = text.trim().replace(/\s+/g, " ").replaceAll("’", "'");
  const low = said.toLowerCase();
  const make = makes.exec(low);
  if (!make) return null;
  const source = sources.exec(low);
  if (!source && !bare.test(low)) return null;
  const app = /\btext ?edit\b/.test(low);
  const save =
    /\b(?:save|store|keep|put|write|export)\b/.test(low) ||
    /\b(?:text |new )?(?:file|note)\b/.test(
      low.slice(make.index + make[0].length),
    );
  if (!app && !save) return null;
  const name = (quoted.exec(said) ?? unquoted.exec(said))?.[1]?.trim();
  return {
    // The writing part, without where it goes.
    make: said
      .replace(
        /[,;]?\s*(?:(?:and|then|and then) )*(?:save|store|keep|put|show|reveal|open|export)\b.*$/i,
        "",
      )
      .replace(
        /\s*\b(?:in|into|to|using|with) (?:a |the )?(?:new )?(?:text ?edit|text file|file|document)\b.*$/i,
        "",
      )
      .trim(),
    shape: shapeOf(said),
    app: app ? "TextEdit" : null,
    folder: places.exec(low)?.[1] ?? "documents",
    ...(name && { name }),
    show: /\b(?:show|reveal|find)\b.*\b(?:finder|folder|file|me|it)\b/.test(
      low,
    ),
  };
}

// “Move these files to Downloads, then draft an email with the list”.
const moving =
  /^(?:please |can you |could you )?(?:move|put) (?:these|those|the selected|my selected|all (?:the )?selected|this|that) ?(?:files?|documents?|photos?|pictures|items?|folders?)?\b/;
function folderIn(text) {
  const said = text.trim().replace(/[.!]+$/, "");
  const fresh =
    /\b(?:a )?new folder (?:called |named )?[“"']?([^”"'/:\n]{1,80}?)[”"']?$/i.exec(
      said,
    );
  if (fresh) return { name: fresh[1].trim(), make: true };
  const known =
    /^(?:(?:in|into|to) )?(?:the |my )?(documents|downloads|desktop|pictures)(?: folder)?$/i.exec(
      said,
    );
  if (known) return { known: known[1].toLowerCase() };
  // Something else to do is never part of a name that has no quotes.
  if (/\b(?:and|then)\b/i.test(said) && !/[“"']/.test(said)) return null;
  const named =
    /^(?:(?:in|into|to) )?(?:the |my |a )?(?:folder (?:called |named )?)?[“"']?([^”"'/:\n]{1,80}?)[”"']?(?: folder)?$/i.exec(
      said,
    );
  return named ? { name: named[1].trim() } : null;
}
function filesRequest(text) {
  const said = text.trim().replace(/\s+/g, " ");
  if (!moving.test(said.toLowerCase())) return null;
  // What follows the move is a second thing to do, not part of the folder.
  const [first, ...rest] = said.split(
    /[,;.]? (?:and then|then|and) (?=(?:draft|write|prepare|start|make|create|compose)\b)/i,
  );
  const after = rest.join(" then ");
  const mail = /\b(?:e-?mail|mail)\b/i.test(after);
  if (after && !mail) return null;
  const to = /\b(?:in|into|to) (.+)$/i.exec(first);
  // “this” alone can be anything. With a folder it is a file.
  if (!to && !/\b(?:file|document|photo|picture|item|folder)s?\b/i.test(first))
    return null;
  const folder = to && folderIn(to[0]);
  return to && !folder ? null : { folder, mail };
}

// A change to what Dive just wrote: “Make it three bullets instead”.
const opener =
  /^(?:(?:no|actually|wait|sorry|ok(?:ay)?|hmm|oh|and|please|now|dive|can you|could you)[,.]? )*/;
const changes =
  /^(?:make|turn|change|rewrite|shorten|lengthen|expand|translate|simplify|keep|use|add|include|remove|drop|leave out|cut|write|say|put|do)\b/;
const about =
  /\b(?:it|this|that|them|those|they|bullets?|points?|sentences?|words?|paragraphs?|lines?|summary|draft|text|list|shorter|longer|simpler|clearer|friendlier|formal|casual|instead|english|french|german|spanish|korean|japanese|chinese|italian|portuguese|arabic|dutch)\b/;
// These are about the screen or about something else entirely.
const otherwise =
  /\b(?:click|press|open|close|scroll|window|button|menu|email|mail|send|font|bold|colou?r|size|volume|brightness|reminder|appointment|delete)\b/;
function correction(text) {
  const said = text
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s+/g, " ")
    .replace(opener, "");
  if (said.length > 200 || otherwise.test(said)) return null;
  const short = shapeOf(said);
  if (!changes.test(said) && !(short && /\binstead\b|^\S+ \S+$/.test(said)))
    return null;
  if (!about.test(said)) return null;
  const name = quoted.exec(text)?.[1] ?? null;
  if (
    /^(?:make|change|put) (?:it|that|this) (?:in|to) (?:the |my )?(documents|downloads|desktop|pictures)\b/.test(
      said,
    )
  )
    return { folder: places.exec(said)[1] };
  return {
    make: text.trim(),
    ...(short && { shape: short }),
    ...(name && { name }),
  };
}
module.exports = {
  checkShape,
  correction,
  documentRequest,
  filesRequest,
  folderIn,
  shapeOf,
  tidy,
};
