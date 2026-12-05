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
version=$(node -p 'require("./apps/desktop/package.json").version')
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
resources="$app/Contents/Resources"
for resource in app.asar remote/index.html tray.png givetron-edit; do
  test -s "$resources/$resource"
done
case "$(basename "$image")" in
  "Givetron-$version-arm64.dmg") arch=arm64 ;;
  "Givetron-$version-x64.dmg") arch=x86_64 ;;
  *) echo "Unexpected DMG filename" >&2; exit 1 ;;
esac
lipo -verify_arch "$arch" "$binary"
lipo -verify_arch "$arch" "$resources/givetron-edit"
if [[ ${2:-} == --headless ]]; then
  GIVETRON_PACKAGED_RESOURCES="$app/Contents/Resources" node scripts/browser-check.mjs
else
  node scripts/smoke.mjs "$binary"
fi
