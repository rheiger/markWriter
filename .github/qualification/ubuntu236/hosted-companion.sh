#!/bin/bash
# Run one genuine prior/candidate companion cycle in a fresh disposable runner.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
test "$#" = 5
kind=$5
case "$kind" in sushi|dolphin) ;; *) exit 2 ;; esac
source "$here/hosted-common.sh" "${@:1:4}"
previous=$(asset "$kind" baseline)
candidate=$(asset "$kind" candidate)
previous_inner=$(inner_pin "$kind" baseline)
candidate_inner=$(inner_pin "$kind" candidate)
work=$(mktemp -d /tmp/markwriter-ubuntu-companion.XXXXXXXX)
phase=prepare
cleanup() {
  rc=$?
  printf 'exit=%s phase=%s\n' "$rc" "$phase" > "$evidence/exit-status.txt"
  rm -rf -- "$work"
}
trap cleanup EXIT
account=$(id -un)
case "$kind" in sushi) desktop=GNOME ;; dolphin) desktop=KDE ;; esac
export LC_ALL=C.UTF-8 LANGUAGE=en NO_AT_BRIDGE=0 GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb
export MARKWRITER_DISPOSABLE=1 MARKWRITER_EVIDENCE_DIR="$evidence"
export XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data" XDG_CACHE_HOME="$work/cache" XDG_RUNTIME_DIR="$work/runtime"
mkdir -m 700 "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR" "$work/home" "$work/source"
HOME="$work/home"
export HOME
# Read only reviewed source, regardless of helper files on the scratch branch.
git -C "$GITHUB_WORKSPACE" archive "$expected_source" LICENSE native/linux-preview/kde native/linux-preview/sushi-46 |
  tar -x -C "$work/source"
# Pass only diagnostic settings to the ordinary user in an empty network namespace.
run_gui() {
  sudo unshare --net runuser -u "$account" -- env -i PATH=/usr/bin:/bin HOME="$HOME" USER="$account" LOGNAME="$account" \
    GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb XDG_CURRENT_DESKTOP="$desktop" LC_ALL=C.UTF-8 LANGUAGE=en NO_AT_BRIDGE=0 \
    XDG_CONFIG_HOME="$XDG_CONFIG_HOME" XDG_DATA_HOME="$XDG_DATA_HOME" XDG_CACHE_HOME="$XDG_CACHE_HOME" XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" \
    MARKWRITER_DISPOSABLE=1 MARKWRITER_PREVIEW_PHASE="$phase" MARKWRITER_EVIDENCE_DIR="$evidence" \
    bash -euo pipefail -c '
      test "$(id -u)" -ne 0
      test "$(ip -o link show | wc -l)" -eq 1
      ip -o link show lo >/dev/null
      test -z "$(ip route show)$(ip -6 route show)"
      timeout --verbose --kill-after=10s 100s xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- "$@"
    ' bash "$@" 2>&1 | tee -a "$evidence/$phase-desktop.log"
}

if [[ $kind = sushi ]]; then
  stock="$work/source/native/linux-preview/sushi-46"
  test "$(dpkg-query -W -f='${db:Status-Status}:${Architecture}:${Version}' gnome-sushi)" = installed:amd64:50.0-0ubuntu0.1
  dpkg-query -W gnome-sushi nautilus gjs > "$evidence/runtime.txt"
  for role in baseline candidate; do
    if [[ $role = baseline ]]; then archive=$previous expected=$previous_inner; else archive=$candidate expected=$candidate_inner; fi
    test "$(unzip -Z1 "$archive")" = $'install.sh\nmarkwriterMarkdown.js\nLICENSE'
    target="$work/$role"
    mkdir "$target"
    for entry in install.sh markwriterMarkdown.js LICENSE; do unzip -p "$archive" "$entry" > "$target/$entry"; done
    test "$(digest "$target/markwriterMarkdown.js")" = "$expected"
    cmp "$work/source/LICENSE" "$target/LICENSE"
    if [[ $role = candidate ]]; then
      cmp "$stock/install.sh" "$target/install.sh"
      cmp "$stock/markwriterMarkdown.js" "$target/markwriterMarkdown.js"
    fi
  done
  old="$work/baseline/install.sh"
  new="$work/candidate/install.sh"
  viewer="$XDG_DATA_HOME/sushi/viewers/markwriterMarkdown.js"
  refuse() { if sh "$@"; then echo 'Conflicting viewer should have been refused' >&2; exit 1; fi; }
  run_sushi() {
    local expected=$1 inner=$2
    if [[ $inner = absent ]]; then test ! -e "$viewer"; else test "$(digest "$viewer")" = "$inner"; fi
    run_gui sh "$stock/desktop-test.sh" "$expected"
    printf '%s\t%s\t%s\n' "$phase" "$expected" "$inner" >> "$evidence/phases.tsv"
  }
  phase=before; run_sushi raw absent
  phase=baseline; sh "$old" enable; run_sushi formatted "$previous_inner"
  phase=upgraded
  if [[ $previous_inner != "$candidate_inner" ]]; then
    refuse "$new" enable
    test "$(digest "$viewer")" = "$previous_inner"
    sh "$old" disable
  fi
  sh "$new" enable
  sh "$new" enable
  run_sushi formatted "$candidate_inner"
  phase=rolled-back
  # The public 2.35.10 installer refuses even its own existing viewer.
  test "$(digest "$viewer")" = "$candidate_inner"
  sh "$new" disable
  test ! -e "$viewer" && test ! -L "$viewer" || exit 1
  sh "$old" enable
  run_sushi formatted "$previous_inner"
  phase=removed
  sh "$old" disable
  run_sushi raw absent
  phase=reinstalled
  sh "$new" enable
  run_sushi formatted "$candidate_inner"
else
  assert_package "$previous" markwriter-dolphin-preview 2.35.10
  assert_package "$candidate" markwriter-dolphin-preview 2.36.12
  test "$(state markwriter-dolphin-preview)" = absent
  dpkg-query -W dolphin kio-extras libqt6core6t64 libkf6kiogui6 > "$evidence/runtime.txt"
  for role in baseline candidate; do
    if [[ $role = baseline ]]; then archive=$previous expected=$previous_inner; else archive=$candidate expected=$candidate_inner; fi
    dpkg-deb --control "$archive" "$work/$role-control"
    test "$(find "$work/$role-control" -mindepth 1 -printf '%f\n')" = control
    dpkg-deb -x "$archive" "$work/$role-data"
    mapfile -t libraries < <(find "$work/$role-data" -type f -path '*/kf6/thumbcreator/markwriterthumbnail.so')
    test "${#libraries[@]}" = 1
    test "$(digest "${libraries[0]}")" = "$expected"
    cmp "$work/source/LICENSE" "$work/$role-data/usr/share/doc/markwriter-dolphin-preview/copyright"
    path=${libraries[0]#"$work/$role-data"}
    if [[ $role = baseline ]]; then plugin=$path; else test "$plugin" = "$path"; fi
  done
  test ! -e "$plugin"
  test ! -L "$plugin"
  stock="$work/source/native/linux-preview/kde"
  # No stock Ubuntu shell job uploads this executable. Build the comparison probe from the reviewed source.
  cmake -S "$stock" -B "$work/kde" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr -DKDE_INSTALL_USE_QT_SYS_PATHS=ON -DBUILD_TESTING=ON
  cmake --build "$work/kde" --target kio_test --parallel 2
  probe="$work/kde/kio_test"
  printf 'source=%s\nprobeSha256=%s\n' "$expected_source" "$(digest "$probe")" > "$evidence/probe.txt"
  observer="$work/desktop-test-no-reseed.sh"
  python3 - "$stock/desktop-test.sh" "$observer" <<'PY'
from pathlib import Path
import sys
source, target = map(Path, sys.argv[1:])
original = source.read_text()
line = r'''printf '[PreviewSettings]\nPlugins=%s\n' "$plugin" > "$XDG_CONFIG_HOME/dolphinrc"''' + '\n'
if original.count(line) != 1:
    raise SystemExit('Review the changed Dolphin observer before running the lifecycle')
target.write_text(original.replace(line, ''))
PY
  diff -u "$stock/desktop-test.sh" "$observer" > "$evidence/observer-diff.patch" || test "$?" = 1
  config="$XDG_CONFIG_HOME/dolphinrc"
  config_sha() { if [[ -f $config ]]; then digest "$config"; else printf 'absent'; fi; }
  dolphin_install() {
    local archive=$1 version=$2 inner=$3 config_before
    config_before=$(config_sha)
    sudo dpkg --install "$archive" 2>&1 | tee "$evidence/$phase-install.log"
    test "$(state markwriter-dolphin-preview)" = "$version"
    test "$(digest "$plugin")" = "$inner"
    cmp "$work/source/LICENSE" /usr/share/doc/markwriter-dolphin-preview/copyright
    test "$(config_sha)" = "$config_before"
    printf '%s\t%s\t%s\t%s\n' "$phase" "$version" "$inner" "$config_before" >> "$evidence/install.tsv"
  }
  first=$evidence/baseline-disabled-reference.png
  phase=baseline-disabled
  dolphin_install "$previous" 2.35.10 "$previous_inner"
  test "$(config_sha)" = absent
  run_gui "$probe" "$first"
  run_gui sh "$stock/desktop-test.sh" disabled "$first" "$evidence/$phase.png" disabled
  printf '%s\t%s\t%s\n' "$phase" disabled "$(config_sha)" >> "$evidence/phases.tsv"
  printf '[PreviewSettings]\nPlugins=markwriterthumbnail\n' > "$config"
  # Dolphin persists unrelated window state on exit. Check the actual choice after each UI run,
  # and keep the byte-for-byte comparison across every package change.
  choice_sha() {
    python3 -B - "$config" <<'PY_CHOICE'
import configparser
import hashlib
from pathlib import Path
import sys

path = Path(sys.argv[1])
if not path.is_file() or path.is_symlink():
    raise SystemExit("Missing isolated Dolphin settings")
cfg = configparser.ConfigParser(interpolation=None)
cfg.optionxform = str
cfg.read_string(path.read_text())
value = cfg.get("PreviewSettings", "Plugins", fallback=None)
if value != "markwriterthumbnail":
    raise SystemExit("Dolphin preview opt-in changed")
print(hashlib.sha256(value.encode()).hexdigest())
PY_CHOICE
  }
  selected=$(choice_sha)
  dolphin_frame() {
    local expected=$1 ref="$evidence/$phase-reference.png"
    if [[ $expected = absent ]]; then cp "$first" "$ref"; else run_gui "$probe" "$ref"; fi
    test "$(choice_sha)" = "$selected"
    local before_ui
    before_ui=$(config_sha)
    run_gui sh "$observer" enabled "$ref" "$evidence/$phase.png" "$expected"
    test "$(choice_sha)" = "$selected"
    printf '%s\t%s\t%s\t%s\n' "$phase" "$selected" "$before_ui" "$(config_sha)" >> "$evidence/preview-choice.tsv"
    printf '%s\t%s\t%s\n' "$phase" "$expected" "$selected" >> "$evidence/phases.tsv"
  }
  phase=baseline-enabled; dolphin_frame enabled
  phase=upgraded; dolphin_install "$candidate" 2.36.12 "$candidate_inner"; dolphin_frame enabled
  phase=rolled-back; dolphin_install "$previous" 2.35.10 "$previous_inner"; dolphin_frame enabled
  phase=candidate-return; dolphin_install "$candidate" 2.36.12 "$candidate_inner"; dolphin_frame enabled
  phase=removed
  removal_config=$(config_sha)
  sudo dpkg --remove markwriter-dolphin-preview 2>&1 | tee "$evidence/$phase-install.log"
  test "$(state markwriter-dolphin-preview)" = absent
  test ! -e "$plugin"
  test ! -L "$plugin"
  test "$(config_sha)" = "$removal_config"
  dolphin_frame absent
  phase=restored; dolphin_install "$previous" 2.35.10 "$previous_inner"; dolphin_frame enabled
fi
phase=complete
