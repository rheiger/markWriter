#!/usr/bin/env bash
set -euo pipefail
test "${MARKWRITER_DISPOSABLE:-}" = 1
root=$(cd "$(dirname "$0")/.." && pwd)
archive=$(realpath -e "${1:?Supply the packaged Dolphin DEB}")
kio_test=$(realpath -e "${2:?Supply the built KIO test executable}")
mkdir -p "${3:?Supply the evidence directory}"
evidence=$(realpath -e "$3")
test_root=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/markwriter-dolphin-install.XXXXXX")
# shellcheck source=/dev/null
source /etc/os-release
test "$(dpkg-deb -f "$archive" Package)" = markwriter-dolphin-preview
test "$(dpkg-deb -f "$archive" Architecture)" = "$(dpkg --print-architecture)"
archive_digest=$(sha256sum "$archive" | cut -d ' ' -f 1)
dpkg-deb -f "$archive"
dpkg-deb --extract "$archive" "$test_root/extracted"
plugin=$(find "$test_root/extracted" -type f -path '*/kf6/thumbcreator/markwriterthumbnail.so')
test -f "$plugin"
plugin=${plugin#"$test_root/extracted"}
test ! -e "$plugin"
test "$(dpkg-query -W -f='${db:Status-Status}' markwriter-dolphin-preview 2>/dev/null || true)" != installed
install_options=()
if [[ ${MARKWRITER_TEST_IN_SESSION:-} != 1 ]]; then
  install_options=(--no-install-recommends)
fi
trap 'sudo apt-get remove -y markwriter-dolphin-preview' EXIT
sudo apt-get install -y "${install_options[@]}" "$archive"
cmp "$plugin" "$test_root/extracted$plugin"
copyright=/usr/share/doc/markwriter-dolphin-preview/copyright
cmp "$root/LICENSE" "$test_root/extracted$copyright"
cmp "$root/LICENSE" "$copyright"
plugin_digest=$(sha256sum "$plugin" | cut -d ' ' -f 1)
export XDG_CONFIG_HOME="$test_root/config" XDG_DATA_HOME="$test_root/data" XDG_CACHE_HOME="$test_root/cache"
export QT_QPA_PLATFORM=xcb
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
desktop_test() {
  if [[ ${MARKWRITER_TEST_IN_SESSION:-} = 1 ]]; then
    "$@"
  else
    XDG_CURRENT_DESKTOP=KDE xvfb-run -a -s '-screen 0 1280x800x24' dbus-run-session -- "$@"
  fi
}
reference="$evidence/dolphin-reference.png"
desktop_test "$kio_test" "$reference"
desktop_test "$root/native/linux-preview/kde/desktop-test.sh" disabled "$reference" "$evidence/dolphin-disabled.png"
desktop_test "$root/native/linux-preview/kde/desktop-test.sh" enabled "$reference" "$evidence/dolphin-enabled.png"
cmp "$plugin" "$test_root/extracted$plugin"
baseline="$PRETTY_NAME $(dpkg --print-architecture), $(dpkg-query -W dolphin kio-extras libqt6core6t64 libkf6kiogui6 | paste -sd ';' -)"
printf 'Runtime baseline: %s\n' "$baseline"
sudo apt-get remove -y markwriter-dolphin-preview
trap - EXIT
test ! -e "$plugin"
desktop_test "$root/native/linux-preview/kde/desktop-test.sh" enabled "$reference" "$evidence/dolphin-removed.png" absent
/usr/bin/python3 - "$evidence/dolphin-acceptance.json" "$baseline" "$archive_digest" "$plugin_digest" <<'PY'
import json
import sys

path, baseline, archive_digest, plugin_digest = sys.argv[1:]
with open(path, 'x') as result:
    json.dump({
        'passed': True,
        'baseline': baseline,
        'assetSha256': archive_digest,
        'installedSha256': plugin_digest,
        'cases': [
            'Installed KF6 KIO worker output matches the MarkWriter renderer',
            'Packaged and installed copyright files match the complete project MIT license',
            'Dolphin omits the MarkWriter thumbnail when the provider is disabled',
            'Dolphin shows the matching MarkWriter thumbnail when the installed provider is enabled',
            'Uninstall removes the plugin and a fresh Dolphin view has no MarkWriter thumbnail with the previous choice retained',
        ],
    }, result)
    result.write('\n')
PY
