#!/usr/bin/env bash
set -euo pipefail
case "$(node -p process.arch)" in
  arm64) deb_arch=arm64; rpm_arch=aarch64 ;;
  x64) deb_arch=amd64; rpm_arch=x86_64 ;;
  *) exit 1 ;;
esac
make_dir=apps/desktop/out/make
deb=$(find "$make_dir/deb" -name '*.deb' -print -quit)
rpm=$(find "$make_dir/rpm" -name '*.rpm' -print -quit)
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"
test "$(rpm -qp --qf '%{ARCH}' "$rpm")" = "$rpm_arch"
version=$(node -p 'require("./apps/desktop/package.json").version')
test "$(dpkg-deb -f "$deb" Version | cut -d- -f1)" = "$version"
test "$(rpm -qp --qf '%{VERSION}' "$rpm")" = "$version"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
dpkg-deb -x "$deb" "$temp/deb"
mkdir "$temp/rpm"
rpm2cpio "$rpm" | (cd "$temp/rpm" && cpio -idm --quiet)
for extracted in "$temp/deb" "$temp/rpm"; do
  binary=$(find "$extracted" -type f -name Givetron -print -quit)
  test -x "$binary"
  xvfb-run -a node scripts/smoke.mjs "$binary"
done
