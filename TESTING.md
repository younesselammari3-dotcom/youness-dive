# Testing

| Command | What it checks | Time |
| --- | --- | --- |
| `npm test` | Every unit test, in two halves at once. `npm test -- guard` runs matching files | about 10 s |
| `npm run smoke` | The real windows with simulated access: setup, settings, sharing, voice, questions, languages, quitting | about 15 s |
| `npm run check` | Formatting as well | |
| `npm run live -- <name>` | One check in “Youness Dive Dev.app” on the real desktop | up to 1 min |
| `bash scripts/verify-mac.sh dist/….zip` | Contents, microphone permission, signatures, outside libraries and licenses of the package | 10 s |
| `node scripts/check-package.js dist/….zip` | The packaged app with an empty profile, from a folder of its own | 20 s |
| `node scripts/speech-check.js` | Both recognizers with 16 sample clips | 30 s |

## Live checks

They use a temporary profile and sample files. Leave the mouse and the keyboard alone meanwhile, or Dive gives way to you. No check can reach the real microphone (`scripts/live/harness.js`), and speech is a generated voice. The test windows belong to an app of their own (`scripts/live/other-app`), because Dive treats its own windows differently. “Documents” is a folder of the check. None sends anything.

| Name | Needs | Checks |
| --- | --- | --- |
| `permissions` | nothing | What macOS allows. `--ask` opens its own question |
| `restart`, `crash`, `writing`, `local` | nothing, also on a locked Mac | Settings after a restart, a crash right after Save, the writing, a refused microphone, a lost AI process, no connections |
| `basics`, `looks`, `display`, `session` | an unlocked screen | “Open Downloads”, every window in light and dark, display changes, one typed and spoken session |
| `share`, `reflex` | Screen Recording, and Accessibility for clicks | The picture of the screen and the response benchmark |
| `controls` | Accessibility | A test spreadsheet and a Finder window: typing, dragging, menus, questions, and nothing left held |
| `interrupt` | Accessibility | Escape and a hand on the mouse while Dive types and drags, with the time to its last input |
| `apps` | Accessibility | A sample page in Safari, its text in TextEdit, a spoken change, Finder's selection and an email draft. With `--mail` the mail app really opens |
| `everyday` | Accessibility | “Open Downloads and scroll down” in a folder of its own, marks that touch nothing, Stop during a save |
| `own`, `counts`, `delay`, `trail`, `wheel`, `layer`, `access` | Accessibility | How this version of macOS treats Dive's windows and input. Run them after a macOS update |

Run `crash` and `restart` twice with the same `--profile=<empty folder>`. A check that needs an unlocked screen says “NOT RUN” on a locked Mac.

## Sending is only simulated

`test/desk-mail.test.js` has a pretend Mail app with an outbox that exists only in the test. It tries the Send button, the shortcut, a typed shortcut, a saved workflow, and speech in two ways. Each one drafts without a question and sends after exactly one. A refusal, a timeout, a changed recipient, changed text, Stop and another window each send nothing.

## Before a change is done

1. `npm test` and `npm run smoke`.
2. The live check that covers it.
3. New words need Korean and both Chinese translations. `test/i18n.test.js` finds missing ones.
4. Never change a test so that a wrong result passes.
