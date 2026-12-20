# Known issues

## Not checked on the real desktop

- **The packaged app's clicks and keys.** All live checks ran in “Youness Dive Dev”, which has the same code. The package needs its own permissions.
- **Numbers and Excel.** Neither is installed here. The spreadsheet checks use a test page in a window of another app.
- **A real mail app.** The text of the draft was checked, and a stand-in received it. Dive has no way to send it.
- **Formatting cells**, and a request that needs a model to find its way through an unknown app.

## Limits

- **The signature is local.** Without an Apple Developer ID the app can't be notarized. macOS warns when the file was downloaded, and Accessibility has to be allowed again after each new build.
- **Apple Intelligence makes mistakes.** In one test the summary said something wrong about the second tide bulge. Dive checks the form, such as three bullets, and the source link. It can't check facts.
- **Apple's model can't point at things.** It hit 0 of 51 targets. It works with controls that have names. Apps that draw everything themselves, such as games, need a cloud AI or Qwen3-VL on this Mac (about 1.9 GB, never downloaded or tried here).
- **Cloud connections were never tried live.** No key was available. Their unit tests use recorded formats from Opensky.
- **Long pages** are summarized in parts, because Apple's model reads about 4,000 tokens at once.
- **Scrolling isn't checked afterwards.** Dive says that it was sent and doesn't look whether the page moved.
- **“And” joins only routine commands**, such as opening, scrolling and arranging a window, and only in English. Everything else goes to the AI.
- **File moves** work for what is selected in Finder, and the folder must be named.
- **Whisper's first use is slow**, about 7 seconds. Dive only uses it for languages that Apple's recognizer doesn't have installed.
- **Only Apple silicon and macOS 14 or later.** Windows and Linux code from Opensky is still there but untested.
- **Updates are manual.** Nothing looks for a new version.

## Fixed on 20 December 2026

- **Scrolling did nothing on Apple silicon.** Opensky passes the amount in a way that macOS reads wrong there, so it got 0 or a random number. Some scrolls also went to another window. `test/mac-wheel.test.js` now reads the amount and the place from a real event.
- **Dive stood still for up to 0.45 seconds** when its marks or its pointer went away, for example at the next typed command or at Stop.
- **Dive took itself for a hand** and stopped with “You took control”. Now it knows where it just put the pointer.
- **Dive ended** when it examined one of its own windows while a screen reader was on.
- **Dive didn't start after a crash** until somebody answered a question from macOS about its windows.

## Fixed, but not seen again

A request once stopped with “Display changed. Ask again.” although nothing had changed. Dive now compares the size and place of the displays. What macOS had reported is unknown.
