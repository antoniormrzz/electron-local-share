#!/usr/bin/env bash
set -euo pipefail
image=$1
hdiutil verify "$image"
mkdir -p .test-work
mountpoint=$(mktemp -d "$PWD/.test-work/mount-XXXXXX")
trap 'rmdir "$mountpoint"' EXIT
hdiutil attach -readonly -nobrowse -mountpoint "$mountpoint" "$image"
trap 'hdiutil detach "$mountpoint" && rmdir "$mountpoint"' EXIT
app="$mountpoint/Givetron.app"
binary="$app/Contents/MacOS/Givetron"
codesign --verify --deep --strict "$app"
case "$image" in
  *-arm64.dmg) lipo -verify_arch arm64 "$binary" ;;
  *-x64.dmg) lipo -verify_arch x86_64 "$binary" ;;
  *) echo "Unknown DMG architecture" >&2; exit 1 ;;
esac
if [[ ${2:-} == --headless ]]; then
  GIVETRON_PACKAGED_RESOURCES="$app/Contents/Resources" node scripts/browser-check.mjs
else
  node scripts/smoke.mjs "$binary"
fi
