# Benchmarks

Measured on 20 December 2026 on this Mac: Apple M1 Pro, 16 GB, macOS 27.3, built-in display 1512 × 982 at 2x and 120 Hz, power adapter connected. Dive ran as the development app unless the table says “package”.

**Parity with Skydive is unverified.** Its published 276 ms (from a visible change to an action) and 178 ms (from deciding to acting) belong to its own model and tests. The clicks below follow a known color without a model. With the model on this Mac, Dive hit none of the targets.

## Clicking a moving target

A colored target appears at a random place in a window of another app. Dive sees it, checks, clicks and looks at the result. Then the next one appears. Each trial ran 60 seconds, the order alternated, and every click was checked like any other.

| Trial | Right | Missed | Per minute | Mean | Median | p95 | Longest | Cold start |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fast pointer, 1st | 110 | 0 | 110 | 194 ms | 146 ms | 408 ms | 1,828 ms | 85 ms |
| Animated pointer, 1st | 89 | 0 | 89 | 323 ms | 336 ms | 653 ms | 1,924 ms | 87 ms |
| Fast pointer, 2nd | 106 | 0 | 106 | 198 ms | 156 ms | 402 ms | 1,829 ms | 96 ms |
| Animated pointer, 2nd | 87 | 0 | 87 | 315 ms | 321 ms | 601 ms | 2,060 ms | 91 ms |
| Animated pointer, final code | 87 | 0 | 87 | 312 ms | 262 ms | 583 ms | 2,050 ms | 85 ms |
| Fast pointer, final code | 105 | 0 | 105 | 197 ms | 151 ms | 414 ms | 1,878 ms | 97 ms |

The times run from the moment the target was painted until the window received the click. The animated pointer adds 110 to 190 ms to the median. The longest one in each trial waited about 1.7 seconds for a picture of the screen.

| Stage, median | Fast | Animated |
| --- | --- | --- |
| Getting a picture with the target | 32–57 ms | 75–85 ms |
| Checks and pointer, before the click | 29–46 ms | 93–98 ms |
| **Looking at the result, after the click** | **329–333 ms** | **326–347 ms** |

Looking at the result is the slowest stage. It doesn't delay the click, but it does delay the next one. It stays, because without it Dive couldn't tell whether a click did anything.

With Apple's on-device model choosing the place, 60 seconds each: **0 right and 20 missed** with the fast pointer, and the same with the animated one. An answer took 1.05–1.08 seconds (median). Dive noticed nearly every miss (“That action had no visible effect”, 19 and 18 of 20) and stopped.

## Seeing a change

A target appears at a random place in a test window. Dive finds it in a live picture of the screen. 30 seconds, no clicks.

| Found | Mean | Median | p95 | Longest | Start of the stream |
| --- | --- | --- | --- | --- | --- |
| 119 of 119 | 27.9 ms | 25.7 ms | 44.1 ms | 47.4 ms | 150 ms |
| 80 of 80, on battery, 20 seconds | 25.8 ms | 22.6 ms | 39.3 ms | 44.9 ms | 79 ms |

This is only the first stage: recognizing a known color, not a model understanding a screen. Earlier runs in an ordinary window missed 7 of 38, 0 of 75, 9 of 30 and 3 of 59 targets, because the window was moved or covered. The check uses a fixed window now.

## A real model pointing at the same target

Apple's on-device model, 30 seconds, 11 answers.

| On the target | Distance, median | Model, median | Model, p95 | First answer | Taking the picture |
| --- | --- | --- | --- | --- | --- |
| 0 of 11 | 94 points | 2,135 ms | 3,392 ms | 5,601 ms | 46 ms |

The model is the slowest stage by far, and it can't point. That is why Dive never takes a position from it. It only lets it pick from controls that macOS names.

## Words

| Recognizer | First clip | Later clips, median | Right, of 16 |
| --- | --- | --- | --- |
| Apple, on this Mac | 435 ms | 134 ms | 11 |
| Whisper base, on this Mac | 7,230 ms | 93 ms | 11 |

The clips are short commands read by a synthetic voice. Most mistakes are names, such as “text edit” for TextEdit. Dive corrects the names of installed apps afterwards.

## Work

| From | To | Time |
| --- | --- | --- |
| Typed request (“Summarize this page…”) | First sign in the bar | 63–90 ms |
| The same | Saved and shown file | 6.1–12.0 s |
| Last spoken word (“Make it three bullets instead”) | The question before replacing | 3.0–4.7 s |
| “Stop”, said aloud | Microphone closed | 0.7 s |
| Change of a text | First words | 1.1–1.3 s |
| The same | Finished text | 1.3–2.7 s |

The page is a sample of 202 words and Apple's on-device model writes.

## Bar

| What | Result |
| --- | --- |
| Typed label to dispatch, the first one | 20–159 ms |
| Warm submit to the mark on the screen, five runs of 20 | median 8.6–38 ms, p95 21–80 ms. The slowest run shared the Mac with the unit tests |
| Package: first start with an empty profile | 2.8 s |
| Package: next start | 0.9 s |
| Package: typed label to “Done”, 20 times | median 5.5 ms, p95 14.7 ms. Before the last fix up to 522 ms |
| Package at rest | 194 MB in 6 processes, 1.0% of one core |
| Setup's window in front | 20% of one core. It was 48% before its background was made lighter |
| Setup's window behind another one | under 1% of one core |

## Letting go

From the interruption to Dive's last input, in the test spreadsheet. Nothing stayed held and no column changed.

| Interruption | While typing, 5 times | While dragging, 15 times |
| --- | --- | --- |
| Escape | 0–28 ms | median 28 ms, longest 59 ms |
| A hand on the mouse | 24–33 ms | median 39 ms, longest 98 ms |

The hand is input that the check sends the way hardware does. 48 drags without a hand, half of them with a busy processor, raised no false alarm.

## Everyday requests on the real desktop

| Request | Result |
| --- | --- |
| “Open Downloads and scroll down” | 0.9–1.3 s until the folder was seen in front. The list moved by exactly the amount |
| “Summarize this Safari page in TextEdit and save it in Documents” | 6.4–9.8 s until the file was open in TextEdit |
| “Make it three bullets instead”, spoken | 3.1–5.8 s to the question, then the same file changed |
| “Move these files, then draft an email with the list” | Two files moved after one question. The draft's text was right. The mail app itself was replaced by a stand-in |

## Not measured yet

- The click trials and the everyday requests with the packaged app. It needs its own Accessibility permission.
- “Make these columns wider and format the totals” as one request. Widening a column works, and formatting was never tried.
- “Show me how to change this setting” as a whole. Only its marks were tried.
- Numbers, Excel or another real spreadsheet app.
- Any cloud AI. No key was used.
