# Architecture

Electron with plain CommonJS. One app, one main process that decides, and windows that only show.

```
bar, setup, settings (app/*.html, *.js)      draw and listen, decide nothing
            │ typed text, sound, buttons
app/main.js                                   one request at a time, one epoch
            │
   ┌────────┼─────────────┬───────────────┐
local       tasks         AI client       numbers, workflows
commands    (dive/tasks,  (apple, here,
(shortcuts, dive/errands) ollama, cloud)
commands)         │             │
   └──────────────┴──────┬──────┘
              app/dive/controller.js          the only way to the desktop
                         │
        guard (controls/guard.js) + policy (dive/policy.js) + holds, takeover
                         │
      AX worker (dive/ax.js), input (native.js), files (dive/files.js), helper
```

## Rules the code keeps

- **One way in.** `Controller.submit()` runs input steps and `Controller.change()` runs file work. Both check the whole batch first, belong to one epoch, ask through the same window, and end as `verified`, `blocked` or `uncertain` with what was seen.
- **An epoch per instruction.** Stop, Escape, a correction, a takeover or a locked screen raises it. Anything that belongs to an older one ends with “Cancelled”, also an answer that arrives late.
- **A question is for one action.** `policy.js` names the effect from the control itself, not from what the AI claims. After the yes, `guard.js` looks again. A changed recipient, text, window or picture blocks the action. The question window accepts only real clicks.
- **Nothing is repeated on its own** when its result is unknown.
- **Only what Dive holds is let go** (`holds.js`). An interrupted drag goes back to where it began.
- **A drag belongs to one app.** If another app comes to the front, it ends where it began. In Finder the question names the file and the folder, and both are read again after the yes.

## Parts

| Part | What it does |
| --- | --- |
| `app/commands.js`, `shortcuts.js` | Words that need no AI. Installed apps come from `dive/apps.js` |
| `app/dive/wording.js` | Recognizes document requests, corrections and file moves |
| `app/dive/tasks.js` | Read, write, save, open, show. Every step is on disk before it starts |
| `app/dive/errands.js` | Files selected in Finder: move, then an email draft |
| `app/dive/task/` | Plan checks, evidence, notes on disk, recovery, and the one conversation that typing and voice share |
| `app/dive/write.js` | Long pages in parts, and a check of the form by counting |
| `app/dive/apple.js` | The AI that is part of macOS. It picks named controls and never gives a position |
| `app/dive/sharing.js` | Who may get anything. A key in the environment is never a yes |
| `app/dive/speech.js` | Apple's recognizer. Whisper does the languages it lacks |
| `app/dive/helper.js`, `native/helper.swift` | A child process for Apple's model, speech, text recognition and pictures. It ends with Dive |
| `app/dive/ax.js` | Menus, windows, tables, pages and selections through Accessibility, in a worker |
| `app/controls/owner.js` | Whose window is at a place. Dive's own are never examined |
| `app/controls/review.*`, `question.js` | The question window and its words |

## What is kept

`~/Library/Application Support/Youness Dive` holds the settings, keys encrypted with the Mac's keychain, workflows, an optional model, and up to 20 task notes. Notes contain paths, digests and short remarks. They never contain page text, drafts, pictures, sound or keys.

## Other systems

`app/linux.js`, `app/windows-apps.js` and `app/controls/{linux,windows}.js` come from Opensky and mark where another system plugs in. The parts in `app/dive/` that need macOS are only loaded there. Only macOS is tested.
