# Youness Dive

A desktop assistant for macOS (Electron, plain CommonJS, no framework). People type or speak, Dive controls the regular desktop, and Stop or Escape always works.

Read `PROGRESS.md` first. It says what is finished, what was measured and what comes next. `ARCHITECTURE.md` explains the parts, `DECISIONS.md` the reasons, `TESTING.md` how to check a change.

## Rules that always apply

- Work only in this folder. `../opensky-main`, `../NOCA-main` and their ZIPs are read-only references. Never change, rename, move, install in or build in them, and never download them again.
- Every desktop action goes through `app/dive/controller.js`. Nothing else clicks, types, drags or changes a file.
- An approval covers one action, one target and one effect. Sending, publishing, paying, deleting, overwriting, moving important files, permissions, commands, disclosing and unclear targets always ask.
- Dive never replays an action whose result is unknown.
- Nothing is sent to a cloud service until the person turned sharing on for that service. Never switch service silently.
- Tests use sample files, the simulated outbox and temporary folders. Never send a real message or touch personal files.
- Never put keys, personal files or screenshots in this folder, logs or reports.
- Don't weaken a test to make it pass. Report what really ran.
- Nothing is published without the owner's explicit yes.

## Commands

- `npm test` runs all unit tests in two parallel halves. `npm test -- guard` runs matching files.
- `npm run smoke` runs the real windows with simulated access.
- `npm run dev` starts “Youness Dive Dev.app”, which keeps its own settings and permissions.
- `npm run design`, `npm run icons` and `npm run licenses` rebuild generated files.
- `npm run check` adds the formatting check.
- `npm run live -- <name>` runs one check on the real desktop. `TESTING.md` lists them.
- `npm run dist` builds the app, ZIP and DMG without publishing. Then run `bash scripts/verify-mac.sh` and `node scripts/check-package.js` on the ZIP.
