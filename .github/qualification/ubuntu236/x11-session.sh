#!/bin/bash
# Started only by the hosted guard after account isolation and exact byte checks.
set -euo pipefail
umask 077
test "$#" = 3
test "$MARKWRITER_SYNTHETIC_X11" = 1
test "$(id -u)" -ne 0
test "$(id -un)" = "$EXPECTED_ORDINARY_USER"
test "$(ip -o link show | wc -l)" -eq 1
ip -o link show lo >/dev/null
test -z "$(ip route show)$(ip -6 route show)"
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
mode=$1
phase=$2
kit=$3
case "$mode" in incumbent|unselected|visible-existing|visible-fresh) ;; *) exit 2 ;; esac
export GDK_BACKEND=x11 GSK_RENDERER=cairo NO_AT_BRIDGE=0 XDG_CURRENT_DESKTOP=GNOME LC_ALL=C.UTF-8 LANGUAGE=en
export XDG_DATA_DIRS=/usr/local/share:/usr/share
export MARKWRITER_ASSOCIATION_ROOT="$HOME/$mode"
export MARKWRITER_ASSOCIATION_EVIDENCE="$MARKWRITER_ASSOCIATION_ROOT/evidence"
export MARKWRITER_PROFILE_DIR="$MARKWRITER_ASSOCIATION_ROOT/profile"
export XDG_DATA_HOME="$MARKWRITER_ASSOCIATION_ROOT/data" XDG_CONFIG_HOME="$MARKWRITER_ASSOCIATION_ROOT/config"
export XDG_CACHE_HOME="$MARKWRITER_ASSOCIATION_ROOT/cache" XDG_RUNTIME_DIR="$MARKWRITER_ASSOCIATION_ROOT/runtime"
if [[ $phase = before || $mode = visible-* ]]; then
  mkdir "$MARKWRITER_ASSOCIATION_ROOT"
  mkdir -m 700 "$MARKWRITER_ASSOCIATION_EVIDENCE" "$MARKWRITER_PROFILE_DIR" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
  printf '%s\n' '{"version":1,"config":{"automaticUpdateChecks":false}}' > "$MARKWRITER_PROFILE_DIR/preferences.json"
fi
cd "$kit"
timeout --verbose --kill-after=15s 9m xvfb-run -a -s '-screen 0 1440x900x24' dbus-run-session -- bash -euo pipefail -c '
  openbox >"$MARKWRITER_ASSOCIATION_EVIDENCE/$2-openbox.log" 2>&1 &
  manager=$!
  trap "kill $manager 2>/dev/null || true" EXIT
  case "$1" in
    visible-*) /usr/bin/python3 -B chooser.py "${1#visible-}" ;;
    *) /usr/bin/python3 -B files-lifecycle.py "$1" "$2" ;;
  esac
' bash "$mode" "$phase"
