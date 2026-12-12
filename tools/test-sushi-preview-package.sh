#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
source_dir="$root/native/linux-preview/sushi-46"
if [[ $# = 0 ]]; then
  : "${RUNNER_TEMP:?Use an isolated CI runner}"
  assets="$root/release-assets"
  "$root/tools/build-sushi-preview-zip.sh" ubuntu-26.04 "$assets"
  set -- "$assets"/*-ubuntu-26.04-x64-sushi-preview.zip "$root/shell-preview-evidence"
  record_asset=1
else
  test "${MARKWRITER_DISPOSABLE:-}" = 1
fi
test $# = 2
archive=$(realpath -e "$1")
mkdir -p "$2"
MARKWRITER_EVIDENCE_DIR=$(realpath -e "$2")
export MARKWRITER_EVIDENCE_DIR GDK_BACKEND=x11 NO_AT_BRIDGE=0
test_root=$(mktemp -d "${RUNNER_TEMP:-/tmp}/markwriter-sushi-package.XXXXXX")
# shellcheck source=/dev/null
source /etc/os-release
platform=$ID-$VERSION_ID
[[ $archive = *-"$platform"-x64-sushi-preview.zip ]]
archive_digest=$(sha256sum "$archive" | cut -d ' ' -f 1)
test "$(unzip -Z1 "$archive")" = $'install.sh\nmarkwriterMarkdown.js\nLICENSE'
unzip -q "$archive" -d "$test_root/extracted"
plugin="$test_root/extracted/markwriterMarkdown.js"
installer="$test_root/extracted/install.sh"
sed "s/^platform=ubuntu-26\.04$/platform=$platform/" "$source_dir/install.sh" | cmp - "$installer"
cmp "$source_dir/markwriterMarkdown.js" "$plugin"
cmp "$root/LICENSE" "$test_root/extracted/LICENSE"
typelib=$(dpkg-query -L gnome-sushi | grep '/Sushi-1.0.typelib$')
test -f "$typelib"
baseline="$PRETTY_NAME $(dpkg --print-architecture), $(dpkg-query -W gnome-sushi nautilus gjs | paste -sd ';' -), $typelib"
if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
  baseline="$baseline, $(dpkg-query -W gnome-shell) $XDG_SESSION_TYPE"
fi
printf 'Runtime baseline: %s\n' "$baseline"

runtime=(env "GI_TYPELIB_PATH=$(dirname "$typelib")" "LD_LIBRARY_PATH=$(dirname "$(dirname "$typelib")")"
  gjs "$source_dir/runtime-test.js")
refused() {
  if "$@"; then echo 'Unexpected installer success' >&2; exit 1; fi
}
# Exercise the extracted package under a separate non-default data directory.
(
  export XDG_DATA_HOME="$test_root/custom data"
  base="$XDG_DATA_HOME/sushi/viewers"
  viewer="$base/markwriterMarkdown.js"
  mkdir -p "$base" "$test_root/bin"
  printf '#!/bin/sh\necho installed:amd64:99.0-unsupported\n' > "$test_root/bin/dpkg-query"
  chmod +x "$test_root/bin/dpkg-query"
  refused env PATH="$test_root/bin:$PATH" "$installer" enable
  refused env XDG_DATA_HOME=relative "$installer" enable
  test ! -e "$viewer"
  printf 'competing viewer placeholder\n' > "$base/other.js"
  refused "$installer" enable
  test "$(cat "$base/other.js")" = 'competing viewer placeholder'
  test ! -e "$viewer"
  unlink "$base/other.js"
  ln -s "$plugin" "$viewer"
  refused "$installer" enable
  refused "$installer" disable
  test -L "$viewer"
  unlink "$viewer"
  # First Debian release. Represent a byte-different previous package with a synthetic fixture.
  cp -R "$test_root/extracted" "$test_root/previous"
  printf '\n// Previous test build\n' >> "$test_root/previous/markwriterMarkdown.js"
  "$test_root/previous/install.sh" enable
  refused "$installer" enable
  refused "$installer" disable
  cmp "$viewer" "$test_root/previous/markwriterMarkdown.js"
  "$test_root/previous/install.sh" disable
  "$installer" enable
  "$installer" enable
  cmp "$viewer" "$plugin"
  if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
    "${runtime[@]}"
  else
    xvfb-run -a "${runtime[@]}"
  fi
  printf '\n// Local change\n' >> "$viewer"
  cp "$viewer" "$test_root/modified"
  refused "$installer" enable
  refused "$installer" disable
  cmp "$viewer" "$test_root/modified"
)
if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
  # Use the same default data directory as the login's D-Bus-activated Sushi process.
  test -z "${XDG_DATA_HOME:-}"
  viewer_dir="$HOME/.local/share/sushi/viewers"
else
  export XDG_DATA_HOME="$test_root/data" XDG_CONFIG_HOME="$test_root/config" XDG_CACHE_HOME="$test_root/cache"
  mkdir -p "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
  viewer_dir="$XDG_DATA_HOME/sushi/viewers"
fi
target="$viewer_dir/markwriterMarkdown.js"
test ! -e "$target"
desktop_test() {
  export MARKWRITER_PREVIEW_PHASE=$1
  if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
    "$source_dir/desktop-test.sh" "$2"
  else
    xvfb-run -a -s '-screen 0 1280x800x24' dbus-run-session -- "$source_dir/desktop-test.sh" "$2"
  fi
}
desktop_test before raw
"$installer" enable
trap '"$installer" disable' EXIT
cmp "$plugin" "$target"
plugin_digest=$(sha256sum "$target" | cut -d ' ' -f 1)
if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
  "${runtime[@]}"
fi
desktop_test enabled formatted
cmp "$plugin" "$target"
"$installer" disable
trap - EXIT
test ! -e "$target"
desktop_test removed raw
result="$MARKWRITER_EVIDENCE_DIR/sushi-acceptance.json"
/usr/bin/python3 - "$result" "$baseline" "$archive_digest" "$plugin_digest" <<'PY'
import json
import sys
path, baseline, archive_digest, plugin_digest = sys.argv[1:]
with open(path, 'x') as result:
    json.dump(dict(passed=True, baseline=baseline, assetSha256=archive_digest,
                   installedSha256=plugin_digest, cases=[
        'Nautilus Space displays literal Markdown before enablement',
        'Extracted installer, viewer and complete MIT license match source',
        'Unsupported Sushi, competing viewer, symlink and changed renderer refused and preserved',
        'Previous test package disabled, new one enabled twice under a custom XDG data directory',
        'Sushi 1.0 dispatch, heading style and oversized file refusal verified',
        'Nautilus Space displays formatted Markdown using the extracted component',
        'Viewer removal restores literal Markdown on a fresh file',
    ]), result)
    result.write('\n')
PY
if [[ ${record_asset:-} = 1 ]]; then
  node "$root/tools/shell-preview-assets.mjs" sushi "$assets" "$result"
fi
