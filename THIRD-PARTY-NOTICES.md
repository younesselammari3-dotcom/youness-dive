# Third-party notices

Complete license texts are in `licenses/` and in the app under **Settings → More → About Youness Dive → Open-source licenses**, also without a connection. `npm run licenses` rebuilds them from the installed packages and fails when one is missing.

## Reused source

**Opensky 0.9.4**, revision `84115c51439e8a81d809c53bdbe83d024b00e413`, MIT, Copyright (c) 2026 Saad Kamal and Opensky contributors. It is the base of this app. Everything in `app/`, `assets/`, `scripts/` and `test/` that isn't listed below as new or from NOCA comes from it, and most of it was changed. Left out: the headless tool, the updater, the website, demos and release scripts. Its own adaptations keep the notices in their files.

**NVIDIA Open Computer Agent (NOCA)**, revision `c0b61d3ed4c209803c2dbb524343b788b86af27a`, Apache-2.0, Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. No NOCA program, image or viewer ships. These files were rewritten in JavaScript from its source, and each one says so at the top:

| File here | Source in NOCA | What changed |
| --- | --- | --- |
| `app/dive/task/plan.js` | `agent/src/noca_agent/planner.py`, `orchestrator.py` | Mac actions instead of profiles, no shell actions |
| `app/dive/task/ledger.js` | `agent/src/noca_agent/ledger.py`, `orchestrator.py`, `audit.py` | Four step outcomes, stricter redaction |
| `app/dive/task/store.js` | `agent/src/noca_agent/store.py` | One private file per task instead of SQLite |
| `app/dive/task/recovery.js` | `agent/src/noca_agent/orchestrator.py` | Looks at the Mac before it asks the person |
| `app/dive/ax.js` | `controllers/computer_controller/platforms/macos/semantic.py` | JavaScript in a worker, menus by name, pages, selections and places on the screen |
| `test/task-plan.test.js` | `agent/tests/test_planner.py`, `test_orchestrator.py` | Tests the port directly |
| `test/task-ledger.test.js` | `agent/tests/test_ledger.py`, `test_orchestrator.py` | Four outcomes |
| `test/task-store.test.js` | `agent/tests/test_store.py` | Files instead of SQLite |
| `test/task-recovery.test.js` | `agent/tests/test_recovery.py`, `test_recovery_cycles.py`, `test_orchestrator.py` | Crashes around a local Save |

`app/dive/holds.js` is new code that follows the rules in NOCA's `controllers/computer_controller/docs/input-controller.md`.

**New for Youness Dive:** the other files in `app/dive/`, `native/helper.swift`, `scripts/live*`, `scripts/{check-package,dev-app,dev-entry,helper,icons,licenses,speech-check,test}.js`, the icon, and the tests for them.

## In the Mac package

| Component | Version | License |
| --- | --- | --- |
| Electron | 45.7.0 | MIT |
| Chromium and its components | from Electron | BSD and others, see `licenses/chromium.html` |
| Koffi | 3.5.0 | MIT |
| ws | 8.23.2 | MIT |
| tesseract-wasm | 0.11.0 | BSD-2-Clause |
| Tesseract OCR and English data | in tesseract-wasm, 4.0.0_best_int | Apache-2.0 |
| whisper.cpp with ggml | 1.9.6 | MIT |
| Whisper base model | `ggml-base-q5_1.bin` | MIT |
| llama.cpp | 1.2.0 | MIT |

**Downloaded only when somebody asks for it:** Qwen3-VL 2B (Apache-2.0), and the Codex connector from OpenAI for people who sign in with ChatGPT (Apache-2.0).

**Part of macOS, not included:** Apple's on-device model, speech recognition, text recognition and ScreenCaptureKit.
