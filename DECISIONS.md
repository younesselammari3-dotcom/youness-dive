# Decisions

**Opensky is the foundation, adapted in place.** Its Electron shell, bar, voice, overlays, Mac input and question window were copied into this folder and changed here. The headless command line tool, website, demos, release scripts and translated READMEs were left out because the product doesn't need them.

**NOCA logic runs as JavaScript in the same app.** Planning, the evidence ledger, the task states and recovery were ported. The Go tool, containers, virtual machines and viewer were not, so there is one process tree and one interface.

**Its own identity.** The release ID is `app.younessdive.desktop` and the development ID `app.younessdive.desktop.dev`. Each has its own settings folder. Dive never reads Opensky's settings.

**No updater.** Opensky's updater and release feed were removed completely. Dive contacts nobody on its own. Updates are manual until there is a signed release channel.

**No license chosen for the owner.** `package.json` is private and unlicensed. The notices of reused work are in `licenses/`.

**The Windows and Linux adapters stay in the source.** They mark where another system plugs in. Only macOS is tested here.

**A stable development app.** macOS ties permissions to a signature. `scripts/dev-app.js` signs a shell once and loads the code from this folder, so one grant survives code changes.

**A local signature for the package.** There is no Developer ID certificate on this Mac. `scripts/verify-mac.sh … --release` already checks a real one.

**Questions come from the control, not from the AI.** `app/dive/policy.js` names the effect from the element that would be clicked. There is no setting that turns questions off.

**Moving the mouse on purpose takes over.** A hand resting on the trackpad doesn't, and neither does going to the question and answering it. Dive compares where the pointer is with where it put it. macOS also counts hardware moves, but tells up to 0.4 seconds later. It sometimes tells a place that is 27 ms old, so any place where Dive had the pointer in the last 60 ms is no hand.

**Marks become transparent first and are put away later.** Hiding their window at once sometimes held up all of Dive for 0.4 seconds, also Stop.

**Input says where it belongs.** macOS can still know the pointer's last place when Dive scrolls. Without a place in the event, 2 of 12 scrolls went to another window.

**Routine commands can share a sentence.** “Open Downloads and scroll down” needs no AI, so it works offline and in about a second. If one part isn't a routine command, the AI gets the whole sentence.

**Dive's input enters behind the hardware.** macOS counts input that enters earlier as the person's own, so Dive stopped itself with “You took control”. Dive also tells macOS not to hold back the person's mouse. By default it does that while a program drags, and nobody could have stopped a drag by hand.

**Dive never asks macOS about its own windows.** macOS answers such a question inside Dive on the wrong thread, and the app ended when a screen reader was on. `app/controls/owner.js` finds out first whose window it is.

**Dive starts at once after a crash.** macOS would first ask whether to reopen the windows, and nothing runs until somebody answers. Dive has its own notes about unfinished work.

**A locked screen stops Dive.** Nobody is there to watch, and macOS gives no pictures then.

**A small Swift helper.** Apple's model, speech recognizer, text recognition and fast pictures have no JavaScript interface. The helper is a child process, gets no permission of its own and ends with Dive. It only uses the model on this Mac, never Private Cloud Compute.

**Apple's model only picks named controls.** Asked for positions, it hit 0 of 11 targets. See BENCHMARKS.md.

**Apple's recognizer first, Whisper for the rest.** Both were right 11 times out of 16. Apple's starts in under half a second, Whisper in seven.

**Files are written directly.** For “save it in Documents”, Dive creates the file itself instead of typing into TextEdit. That can be proved, never overwrites without a question, and survives a crash. TextEdit only shows it.

**Saved and shown are two things.** When nobody can tell whether a window opened, Dive says so and marks the step, and the notes don't call the task finished.

**One yes per cloud service.** It is stored for the service it was given to, with the address for a custom server. A key found in the environment never turns sharing on.

**Email is only a draft.** Dive hands the text to the default mail app. A pretend Mail app tests what happens when an AI tries to press Send.

**Display changes are compared by size and place.** macOS reports changes that change nothing, and those must not stop a request.

**A typed request outlives voice.** When the microphone fails after something was typed, only listening ends.

**Setup's water rests.** It redrew at full resolution all the time and used half a core. It is drawn at lower resolution and stops behind other windows.
