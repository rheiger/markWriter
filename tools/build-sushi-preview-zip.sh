#!/usr/bin/env bash
# Build a deterministic, distro-bound archive with the complete project license.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
platform=${1:?Supply ubuntu-26.04 or debian-13}
case "$platform" in ubuntu-26.04|debian-13) ;; *) exit 2 ;; esac
version=$(node -p "require(process.argv[1]).version" "$root/src-tauri/tauri.conf.json")
mkdir -p "${2:?Supply the release assets directory}"
archive=$(cd "$2" && pwd)/MarkWriter-$version-$platform-x64-sushi-preview.zip
test ! -e "$archive"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
source_dir="$root/native/linux-preview/sushi-46"
sed "s/^platform=ubuntu-26\.04$/platform=$platform/" "$source_dir/install.sh" > "$stage/install.sh"
grep -Fxq "platform=$platform" "$stage/install.sh"
cp "$root/LICENSE" "$source_dir/markwriterMarkdown.js" "$stage/"
(
  cd "$stage"
  chmod 0755 install.sh
  chmod 0644 LICENSE markwriterMarkdown.js
  export TZ=UTC
  touch -t 200001010000 install.sh markwriterMarkdown.js LICENSE
  zip -X "$archive" install.sh markwriterMarkdown.js LICENSE
)
