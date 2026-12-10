#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
build=$(realpath -e "${1:?Supply the configured KF6 build directory}")
output=$(realpath -e "${2:?Supply the release asset directory}")
version=$(node -p "require(process.argv[1]).version" "$root/src-tauri/tauri.conf.json")
# shellcheck source=/dev/null
source /etc/os-release
case "$ID:$VERSION_ID:$(dpkg --print-architecture)" in
  debian:13:amd64|ubuntu:26.04:amd64) ;;
  *) echo "Unsupported Dolphin build target: $PRETTY_NAME $(dpkg --print-architecture)" >&2; exit 1 ;;
esac
stage=$(mktemp -d "${RUNNER_TEMP:-/tmp}/markwriter-dolphin-package.XXXXXX")
trap 'rm -rf "$stage"' EXIT
DESTDIR="$stage" cmake --install "$build" --prefix /usr
qt_plugins=$(qtpaths6 --query QT_INSTALL_PLUGINS)
plugin="$stage$qt_plugins/kf6/thumbcreator/markwriterthumbnail.so"
test -f "$plugin"
test "$(find "$stage" -type f | wc -l)" -eq 1

package=markwriter-dolphin-preview
mkdir "$stage/DEBIAN" "$stage/debian"
cat > "$stage/debian/control" <<CONTROL
Source: $package
Maintainer: MarkWriter maintainers
Section: utils
Priority: optional

Package: $package
Architecture: any
Description: Markdown thumbnails for Dolphin
CONTROL
depends=$(cd "$stage" && dpkg-shlibdeps -O -e "$plugin" | sed -n 's/^shlibs:Depends=//p')
test -n "$depends"
unlink "$stage/debian/control"
rmdir "$stage/debian"

cat > "$stage/DEBIAN/control" <<CONTROL
Package: $package
Version: $version
Architecture: amd64
Maintainer: MarkWriter maintainers
Section: utils
Priority: optional
Depends: dolphin, kio-extras, $depends
Description: MarkWriter Markdown thumbnails for Dolphin
 Adds an optional KF6 thumbnail provider for text/markdown files.
CONTROL
install -Dm644 "$root/LICENSE" "$stage/usr/share/doc/$package/copyright"
asset="$output/MarkWriter-$version-$ID-$VERSION_ID-x64-dolphin-preview.deb"
test ! -e "$asset"
dpkg-deb --root-owner-group --build "$stage" "$asset"
dpkg-deb --contents "$asset"
