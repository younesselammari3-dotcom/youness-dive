#!/bin/bash
# Checks the archive somebody downloads: what is in it, who may listen, and that
# nothing changed since it was signed. A version for other people also needs a
# Developer ID signature and Apple's notarization (--release checks both).
set -euo pipefail
archive=${1:?Pass a macOS ZIP}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ditto -x -k "$archive" "$work"
app="$work/Youness Dive.app"
plist="$app/Contents/Info.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = app.younessdive.desktop
test -n "$(/usr/libexec/PlistBuddy -c 'Print :NSMicrophoneUsageDescription' "$plist")"
helpers="$app/Contents/Frameworks/Youness Dive Helper"
for target in "$app" "$helpers.app" "$helpers (Renderer).app"; do
  codesign --display --entitlements - --xml "$target" > "$work/entitlements.plist" 2>/dev/null
  test "$(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.device.audio-input' "$work/entitlements.plist")" = true || {
    echo "Missing microphone entitlement in $target" >&2
    exit 1
  }
done
codesign --verify --deep --strict "$app"
for program in whisper/whisper-server llama/llama-server helper/dive-helper; do
  codesign --verify --strict "$app/Contents/Resources/$program"
  # Only what macOS itself brings may be needed from outside the app.
  if otool -L "$app/Contents/Resources/$program" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib/|/System/Library/|@rpath/libswift)'; then
    echo "$program needs something that isn't in the app" >&2
    exit 1
  fi
done
test -s "$app/Contents/Resources/whisper/ggml-base-q5_1.bin"
for file in index.json opensky.txt noca.txt electron.txt chromium.html whisper.txt llama.txt; do
  test -s "$app/Contents/Resources/licenses/$file" || {
    echo "Missing license file $file" >&2
    exit 1
  }
done
if [ "${2:-}" = --release ]; then
  signature=$(codesign --display --verbose=4 "$app" 2>&1)
  grep -F 'Authority=Developer ID Application:' <<< "$signature"
  grep -F '(runtime)' <<< "$signature"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
fi
echo "The app in this archive is complete and unchanged."
shasum -a 256 "$archive"
