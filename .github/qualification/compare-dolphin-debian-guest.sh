#!/bin/bash
# Loaded only in the synthetic GNOME X11 login provisioned by the hosted helper.
set -euo pipefail
umask 077
test "${MARKWRITER_DISPOSABLE:-}" = 1
test "${MARKWRITER_TEST_IN_SESSION:-}" = 1
test "$(id -u)" -ne 0
test "$(id -un)" = mwqual
test "${XDG_CURRENT_DESKTOP:-}:${XDG_SESSION_TYPE:-}" = GNOME:x11
test -n "${DISPLAY:-}" && test -n "${DBUS_SESSION_BUS_ADDRESS:-}"
pgrep -u "$(id -u)" -x gnome-shell >/dev/null
test "$#" = 1
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = debian:13:amd64
evidence=$(realpath -e "$1")
private=$(mktemp -d)
phase=offline-setup
cleanup() {
  local rc=$?
  set +e
  printf 'exit=%s phase=%s\n' "$rc" "$phase" > "$evidence/exit-status.txt"
  dpkg-query -W -f='${db:Status-Status} ${Version}\n' markwriter-dolphin-preview > "$evidence/final-package-status.txt" 2>&1
  sudo -n nft list table inet mw_offline > "$evidence/offline-final.txt" 2>&1
  if (( rc != 0 )); then import -window root "$evidence/failure-desktop.png" 2>/dev/null; fi
  rm -rf "$private"
}
trap cleanup EXIT
dpkg-query -W gnome-shell nautilus dolphin kio-extras libqt6core6t64 libkf6kiogui6 | tee "$evidence/runtime.txt"
if pgrep -u "$(id -u)" -x dolphin; then
  echo 'Dolphin must start from the synthetic profile.' >&2
  exit 1
fi

# Same isolation as test-debian-sushi-gnome.sh: no new off-box connections by the
# desktop UID. Already established and freshly host-initiated SSH control remain.
sudo -n nft add table inet mw_offline
sudo -n nft 'add chain inet mw_offline output { type filter hook output priority 0; policy accept; }'
sudo -n nft add rule inet mw_offline output meta skuid "$(id -u)" oifname != lo ct state new counter reject
sudo -n nft list table inet mw_offline | tee "$evidence/offline-initial.txt"
rejected_packets() {
  sudo -n nft -j list chain inet mw_offline output | /usr/bin/python3 -c '
import json, sys
rules = [entry["rule"] for entry in json.load(sys.stdin)["nftables"] if "rule" in entry]
assert len(rules) == 1
print(next(item["counter"]["packets"] for item in rules[0]["expr"] if "counter" in item))
'
}
before_probe=$(rejected_packets)
/usr/bin/python3 - <<'PY'
import socket

# A numeric TEST-NET address exercises the reject rule without a DNS lookup.
try:
    with socket.create_connection(("192.0.2.1", 9), timeout=2):
        raise SystemExit("Test desktop unexpectedly connected off-box")
except OSError as error:
    print(f"Off-box desktop socket refused ({error.__class__.__name__})")
PY
test "$(rejected_packets)" -gt "$before_probe"
printf 'Confirmed desktop UID rule rejected a new non-loopback connection.\n'

phase=package-preflight
sha256sum -c SHA256SUMS
package=markwriter-dolphin-preview
previous=previous.deb
candidate=candidate.deb
probe=./baseline-kio_test
before_version=2.35.10
after_version=2.36.12
test "$(dpkg-deb -f "$previous" Version)" = "$before_version"
test "$(dpkg-deb -f "$candidate" Version)" = "$after_version"
test "$(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true)" != installed
for archive in "$previous" "$candidate"; do
  test "$(dpkg-deb -f "$archive" Package)" = "$package"
  test "$(dpkg-deb -f "$archive" Architecture)" = amd64
  dpkg-deb --control "$archive" "$private/$archive-control"
  test "$(find "$private/$archive-control" -type f -printf '%f\n')" = control
  dpkg-deb -x "$archive" "$private/$archive-data"
done
old_prefix="$private/$previous-data"
new_prefix="$private/$candidate-data"
old_plugin=$(find "$old_prefix" -type f -path '*/kf6/thumbcreator/markwriterthumbnail.so')
new_plugin=$(find "$new_prefix" -type f -path '*/kf6/thumbcreator/markwriterthumbnail.so')
test -f "$old_plugin" && test -f "$new_plugin"
plugin=${new_plugin#"$new_prefix"}
test "$plugin" = "${old_plugin#"$old_prefix"}"
test ! -e "$plugin" && test ! -L "$plugin"
copyright="/usr/share/doc/$package/copyright"
cmp LICENSE "$old_prefix$copyright"
cmp LICENSE "$new_prefix$copyright"

export QT_QPA_PLATFORM=xcb
export XDG_CONFIG_HOME="$private/config" XDG_DATA_HOME="$private/data" XDG_CACHE_HOME="$private/cache"
mkdir "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
config="$XDG_CONFIG_HOME/dolphinrc"
stock=native/linux-preview/kde/desktop-test.sh
observer="$private/desktop-test-no-reseed.sh"
# Remove the stock helper's single settings write. Keep all actual desktop controls.
# The original is used unchanged for the deliberate disabled control.
python3 - "$stock" "$observer" <<'PY_OBSERVER'
from pathlib import Path
import sys

source, target = map(Path, sys.argv[1:])
original = source.read_text()
setting = r"""printf '[PreviewSettings]\nPlugins=%s\n' "$plugin" > "$XDG_CONFIG_HOME/dolphinrc" """
setting = setting.rstrip() + "\n"
if original.count(setting) != 1:
    raise SystemExit("Review the changed Dolphin observer before running the lifecycle")
target.write_text(original.replace(setting, ""))
PY_OBSERVER
diff -u "$stock" "$observer" > "$evidence/observer-diff.patch" || test "$?" = 1

digest() {
  sha256sum "$1" | cut -d ' ' -f1
}
config_state() {
  if [[ -f $config ]]; then digest "$config"; else printf 'absent\n'; fi
}
assert_choice() {
  /usr/bin/python3 - "$config" "$1" <<'PY_CHOICE'
from configparser import ConfigParser
import sys

profile = ConfigParser(interpolation=None)
with open(sys.argv[1]) as file:
    profile.read_file(file)
assert profile.get("PreviewSettings", "Plugins", fallback=None) == sys.argv[2]
PY_CHOICE
}
installed_version() {
  local status
  status=$(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true)
  if [[ $status = installed ]]; then
    dpkg-query -W -f='${Version}' "$package"
  else
    printf 'absent'
  fi
}
install_exact() {
  local archive=$1 version=$2 payload=$3 prior
  prior=$(config_state)
  sudo -n /usr/bin/dpkg --install "$archive"
  test "$(installed_version)" = "$version"
  cmp "$payload" "$plugin"
  cmp LICENSE "$copyright"
  test "$(config_state)" = "$prior"
  printf 'package transition=%s version=%s configBeforeAndAfter=%s pluginSha256=%s\n' \
    "$phase" "$version" "$prior" "$(digest "$plugin")"
}
verify_frame() {
  local mode=$1 expected=$2 selector=$3 helper=$4
  sh "$helper" "$mode" "$evidence/$phase-reference.png" "$evidence/$phase.png" "$expected"
  assert_choice "$selector"
  printf '%s\t%s\t%s\t%s\n' "$phase" "$(installed_version)" "$selector" "$(config_state)" \
    >> "$evidence/checked-phases.tsv"
}
frame_enabled() {
  "$probe" "$evidence/$phase-reference.png"
  verify_frame enabled enabled markwriterthumbnail "$observer"
}

phase=previous-installed-disabled
install_exact "$previous" "$before_version" "$old_plugin"
test ! -e "$config"
"$probe" "$evidence/$phase-reference.png"
verify_frame disabled disabled imagethumbnail "$stock"

phase=previous-enabled
# Select the provider explicitly once for the isolated profile.
printf '[PreviewSettings]\nPlugins=markwriterthumbnail\n' > "$config"
frame_enabled

phase=upgraded
install_exact "$candidate" "$after_version" "$new_plugin"
frame_enabled

phase=direct-rollback
install_exact "$previous" "$before_version" "$old_plugin"
frame_enabled

phase=candidate-return
install_exact "$candidate" "$after_version" "$new_plugin"
frame_enabled

phase=removed
prior=$(config_state)
sudo -n /usr/bin/dpkg --remove "$package"
test "$(installed_version)" = absent
test ! -e "$plugin" && test ! -L "$plugin"
test "$(config_state)" = "$prior"
cp "$evidence/candidate-return-reference.png" "$evidence/$phase-reference.png"
verify_frame enabled absent markwriterthumbnail "$observer"

phase=previous-restored
install_exact "$previous" "$before_version" "$old_plugin"
frame_enabled

/usr/bin/python3 - "$evidence" "$(digest "$previous")" "$(digest "$candidate")" "$(digest "$probe")" \
  "$(digest "$old_plugin")" "$(digest "$new_plugin")" <<'PY_RESULT'
import json
from pathlib import Path
import sys

folder = Path(sys.argv[1])
before, after, probe, old_plugin, new_plugin = sys.argv[2:]
rows = [line.split("\t") for line in (folder / "checked-phases.tsv").read_text().splitlines()]
data = {
    "passed": True,
    "baselineSha256": before,
    "candidateSha256": after,
    "kioProbeSha256": probe,
    "baselinePluginSha256": old_plugin,
    "candidatePluginSha256": new_plugin,
    "previousVersionRestored": "2.35.10",
    "desktop": "Debian 13 amd64 GNOME Shell X11",
    "cases": [row[0] for row in rows],
}
with (folder / "dolphin-lifecycle.json").open("x") as receipt:
    json.dump(data, receipt, indent=2)
    receipt.write("\n")
PY_RESULT
phase=complete
printf 'PASS exact Debian Dolphin package lifecycle in the actual GNOME desktop.\n'
