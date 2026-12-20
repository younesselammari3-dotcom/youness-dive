# Youness Dive

A desktop assistant for your Mac. Type or say what you want, and Dive does it in the apps you already use. You can take over, correct it or stop it at any moment.

## Install

1. Open `Youness-Dive-1.0.0-mac-arm64.dmg` and drag **Youness Dive** to Applications. It needs an Apple silicon Mac with macOS 14 or later.
2. Open it. This build isn't signed with an Apple Developer ID, so macOS may refuse the first time if the file was downloaded. Open **System Settings → Privacy & Security** and choose **Open Anyway**.
3. Setup asks for the microphone, then which AI to use, then for **Accessibility** (to click and type) and **Screen Recording** (to see). Dive explains each one first. Without Accessibility it can only answer questions about what's on the screen, mark things and open apps.

## Use

Press the shortcut shown in setup, or click Dive in the menu bar, then type or speak.

| Say or type | What happens |
| --- | --- |
| “Open Downloads”, “Scroll down”, “Press Command A” | Done on this Mac at once, without any AI |
| “Open Downloads and scroll down” | Two or more such commands in one sentence |
| “Choose File > Export as PDF…”, “Move the window left” | Uses the app's own menus and windows |
| “Summarize this Safari page in TextEdit and save it in Documents” | Reads, writes, saves and opens one file, with the source link |
| “Make it three bullets instead” | Changes that same file, after one question |
| “Move these files to Downloads, then draft an email with the list” | Moves what is selected in Finder after one question, and opens a draft. Dive can't send it |
| “Point to the Search button”, “Show numbers” | Marks things on the screen and changes nothing |

**Stop:** press Escape, press the stop button, or say “Stop”. Moving the mouse on purpose or typing also takes over.

**Questions:** Dive asks before it sends, publishes, pays, deletes, overwrites, moves files, changes permissions, runs commands, shares something confidential or clicks something it can't name. One answer counts for one action.

## What leaves your Mac

Nothing, until you choose a cloud AI and say yes to what it gets. The yes belongs to that one service. While something is being shared, the bar shows a cloud. Turn it off under **Settings → Your AI**. Without a cloud AI, Dive uses Apple Intelligence on this Mac, if that is turned on, or a model you download or run yourself. Speech becomes text on the Mac in every case, unless you choose a live voice service.

## Remove

Quit Dive, delete it from Applications, and delete `~/Library/Application Support/Youness Dive`.

## For developers

```bash
npm install
npm run servers
npm run dev
```

`npm run servers` builds the speech and model servers and the Mac helper. It needs CMake and Apple's command line tools. See [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](TESTING.md) and [KNOWN-ISSUES.md](KNOWN-ISSUES.md).
