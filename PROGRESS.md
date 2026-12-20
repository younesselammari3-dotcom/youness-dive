# Progress

Last updated: 20 December 2026

| Milestone | State |
| --- | --- |
| 1. Independent app | Done. Own ID, settings, icon, licenses. “Open Downloads and scroll down” and the restart passed live |
| 2. One safe controller | Done, also live: Escape, Stop and a hand on the mouse end typing and dragging with nothing held |
| 3. Visual response benchmark | Done. Six trials with the test component, two with Apple's model, which hit nothing |
| 4. Broader Mac controls | Done. Finder and a test spreadsheet passed live. Numbers and Excel aren't installed |
| 5. Planning and recovery | Done. A crash right after Save passed live |
| 6. Voice, text and hybrid AI | Done with the AI on this Mac: Safari to TextEdit to a file, changed by voice. No cloud AI was tried, because there is no key |
| 7. Standalone package | Done with a local signature: app, ZIP, DMG, empty profile, restart, offline licenses, nothing left running |
| 8. Acceptance | Done with the development app, which has the same code. Open: the same tasks and click trials with the package |

## Results

| Check | Result |
| --- | --- |
| `npm test` | 990 tests: 986 passed, none failed, 4 skipped (3 need Windows, 1 needs GNOME libraries) |
| `npm run smoke` | Passed |
| Live `controls` | 10 of 10 |
| Live `apps` | 6 of 6. The mail app was a stand-in |
| Live `everyday` | 3 of 3 |
| Live `interrupt` | Escape and a hand on the mouse, 15 drags each and 5 times while typing, nothing held |
| Live `reflex` | Fast pointer 105–110 right clicks per minute, animated 87–89, none missed. With Apple's model 0 of 40 |
| Live `session` | 11 of 11 before the last three fixes: typed, spoken, “Stop” said aloud, questions, both files kept, refused microphone, no connections. The repeat with the final code was interrupted, because somebody was using the Mac |
| Live `local`, `writing`, `restart`, `crash`, `looks`, `basics`, `display`, `share`, `own`, `wheel` | Passed |
| Package | Complete and unchanged, all 119 files of the app match the source, the DMG is intact. With an empty profile it starts, keeps its settings, talks to nobody and leaves nothing running |
| Original sources | Both ZIP checksums and all 4,491 files match, before and after |

Package checksums (SHA-256), version 1.0.0:

- ZIP `6453da3b96375dd661381daec2b6bfe46ffa77b6b5e2bd520df422b12fddaa3a`
- DMG `c155ff0b641bea1a5655f56721640d139c45c4d5907c619d544a9ff47bcbf31b`

## Needs the owner

1. **Permissions for the packaged “Youness Dive”**: Accessibility, Screen Recording and Microphone. The development app has its own.
2. **A cloud AI**, if it should be tried: a key, and a yes to sharing in Dive's settings.
3. **An Apple Developer ID**, if the app should be given to others without a warning from macOS.

## Next steps

1. `npm run live -- session` once more, while nobody uses the Mac.
2. The everyday tasks with the package, once it has its permissions.
3. “Make these columns wider and format the totals” in a real spreadsheet app with an AI that can see.
