#!/usr/bin/env bash
set -euo pipefail
arch=$(node -p process.arch)
case "$arch" in
  arm64) deb_arch=arm64; rpm_arch=aarch64; rpm_suffix=arm64 ;;
  x64) deb_arch=amd64; rpm_arch=x86_64; rpm_suffix=x86_64 ;;
  *) echo "Unsupported Linux architecture: $arch" >&2; exit 1 ;;
esac
version=$(node -p 'require("./apps/desktop/package.json").version')
make_dir="$PWD/apps/desktop/out/make"
deb="$make_dir/deb/$arch/givetron_${version}_$deb_arch.deb"
rpm="$make_dir/rpm/$arch/givetron-$version-1.$rpm_suffix.rpm"
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"
test "$(rpm -qp --qf '%{ARCH}' "$rpm")" = "$rpm_arch"
test "$(dpkg-deb -f "$deb" Version | cut -d- -f1)" = "$version"
test "$(rpm -qp --qf '%{VERSION}' "$rpm")" = "$version"

deb_depends=$(dpkg-deb -f "$deb" Depends | tr ',' '\n' | sed 's/^ *//;s/ *$//')
rpm_requires=$(rpm -qp --requires "$rpm")
for dependency in 'libasound2t64 | libasound2' 'libcups2t64 | libcups2' 'libudev1'; do
  grep -Fx -- "$dependency" <<< "$deb_depends"
done
for library in libasound.so.2 libcups.so.2 libudev.so.1; do
  grep -Fx -- "${library}()(64bit)" <<< "$rpm_requires"
done

temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
dpkg-deb -x "$deb" "$temp/deb"
mkdir "$temp/rpm"
rpm2cpio "$rpm" | (cd "$temp/rpm" && cpio -idm --quiet)
for extracted in "$temp/deb" "$temp/rpm"; do
  app="$extracted/usr/lib/givetron"
  test -x "$app/Givetron"
  test -x "$app/resources/givetron-edit"
  test -s "$app/resources/remote/index.html"
  xvfb-run -a node scripts/smoke.mjs "$app/Givetron"
done

if [[ ${1:-} == --install ]]; then
  # A preprovisioned build runner can mask an undeclared runtime library.
  docker run --rm -v "$deb:/tmp/givetron.deb:ro" ubuntu:24.04 sh -ec '
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install --yes --no-install-recommends /tmp/givetron.deb
    ELECTRON_RUN_AS_NODE=1 /usr/bin/givetron -p "process.versions.electron"
    status=0; /usr/lib/givetron/resources/givetron-edit || status=$?
    test "$status" = 2
  '
  docker run --rm -v "$rpm:/tmp/givetron.rpm:ro" fedora:44 sh -ec '
    dnf --assumeyes --setopt=install_weak_deps=False install /tmp/givetron.rpm
    ELECTRON_RUN_AS_NODE=1 /usr/bin/givetron -p "process.versions.electron"
    status=0; /usr/lib/givetron/resources/givetron-edit || status=$?
    test "$status" = 2
  '
fi
