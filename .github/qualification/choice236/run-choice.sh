#!/bin/bash
# Ordinary hosted Ubuntu X11 observer. All installation is completed before entry.
set -euo pipefail
umask 077
test "$#" = 6
test "${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}:${RUNNER_OS:-}:${GITHUB_REPOSITORY:-}" = true:github-hosted:Linux:rheiger/markWriter
test "$(id -u)" -ne 0
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
source_pin=$1
asset=$(realpath -e "$2")
deb_pin=$3
elf_pin=$4
mode=$6
[[ $source_pin =~ ^[a-f0-9]{40}$ && $deb_pin =~ ^[a-f0-9]{64}$ && $elf_pin =~ ^[a-f0-9]{64}$ ]]
case "$mode" in inventory|lifecycle) ;; *) exit 2 ;; esac
test "$(ip -o link show | wc -l)" -eq 1
ip -o link show lo >/dev/null
test -z "$(ip route show)$(ip -6 route show)"
test -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}${DBUS_SESSION_BUS_ADDRESS:-}"
test "$(git -C "$GITHUB_WORKSPACE" rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git -C "$GITHUB_WORKSPACE" rev-parse "$source_pin^{tree}")" = 817986951162f6454acba0c7e2cea2784d27bc1f
printf '%s  %s\n' "$deb_pin" "$asset" "$elf_pin" /usr/bin/markwriter | sha256sum --check
test "$(dpkg-deb -f "$asset" Package)" = mark-writer
test "$(dpkg-deb -f "$asset" Version)" = 2.36.16
test "$(dpkg-deb -f "$asset" Architecture)" = amd64
test "$(dpkg-query -W -f='${db:Status-Status}:${Version}:${Architecture}' mark-writer)" = installed:2.36.16:amd64
runtime=$(realpath -e "$RUNNER_TEMP")
parent=$(realpath -e "$(dirname "$5")")
[[ $parent = "$runtime" || $parent = "$runtime/"* ]]
evidence="$parent/$(basename "$5")"
mkdir "$evidence"
for tool in xprop xwininfo xdotool scrot tesseract gdbus dbus-update-activation-environment kbuildsycoca6; do
  command -v "$tool" >/dev/null || { printf 'Missing disposable desktop prerequisite: %s\n' "$tool" >&2; exit 2; }
done
/usr/bin/python3 -B -c 'from PIL import Image'
menu=/etc/xdg/menus/gnome-applications.menu
test -r "$menu" || { printf 'Install the Ubuntu gnome-menus package before the scratch observation.\n' >&2; exit 2; }
printf 'xdgMenuPrefix=gnome-\n' > "$evidence/session-readiness.txt"
sha256sum "$menu" >> "$evidence/session-readiness.txt"
work=$(mktemp -d "$runtime/mw-dolphin-choice.XXXXXXXX")
cleanup_profile() {
  status=$?
  trap - EXIT
  if [[ $work != "$runtime"/mw-dolphin-choice.* || -L $work ]]; then exit 2; fi
  # The isolated session bus and KDE service shutdown can briefly overlap profile writes.
  for retry in 1 2 3; do
    if rm -rf -- "$work" 2>> "$evidence/profile-cleanup.log"; then
      printf 'Synthetic profile removed after attempt %s\n' "$retry" >> "$evidence/profile-cleanup.log"
      exit "$status"
    fi
    sleep 0.25
  done
  printf 'Synthetic profile cleanup exhausted its three bounded attempts\n' >> "$evidence/profile-cleanup.log"
  if [[ $status = 0 ]]; then exit 2; fi
  exit "$status"
}
trap cleanup_profile EXIT
here=$(cd "$(dirname "$0")" && pwd)
mkdir "$work"/{home,config,data,cache,state,runtime,profile}
printf '%s\n' '{"version":1,"config":{"automaticUpdateChecks":false}}' > "$work/profile/preferences.json"
dpkg-query -W dolphin kate libkf6kiowidgets6 libwebkit2gtk-4.1-0 at-spi2-core > "$evidence/environment.txt"
printf 'source=%s\nscratch=%s\ndebSha256=%s\nelfSha256=%s\nmode=%s\n' "$source_pin" "$GITHUB_SHA" "$deb_pin" "$elf_pin" "$mode" >> "$evidence/environment.txt"
env -i PATH=/usr/bin:/bin HOME="$work/home" XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data" XDG_CACHE_HOME="$work/cache" \
  XDG_STATE_HOME="$work/state" XDG_RUNTIME_DIR="$work/runtime" XDG_CURRENT_DESKTOP=KDE XDG_SESSION_TYPE=x11 XDG_MENU_PREFIX=gnome- \
  QT_QPA_PLATFORM=xcb QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1 GDK_BACKEND=x11 NO_AT_BRIDGE=0 GSK_RENDERER=cairo LANGUAGE=en LC_ALL=C.UTF-8 \
  MARKWRITER_PROFILE_DIR="$work/profile" MW_DOLPHIN_EVIDENCE="$evidence" MW_DOLPHIN_ROOT="$work" \
  timeout --verbose --kill-after=10s 9m xvfb-run -a -s '-screen 0 1440x900x24' dbus-run-session -- bash -euo pipefail -c '
    openbox >"$MW_DOLPHIN_EVIDENCE/window-manager.log" 2>&1 &
    manager=$!
    trap "kill $manager 2>/dev/null || true" EXIT
    ready=0
    for unused in {1..40}; do
      kill -0 "$manager" || { echo "Openbox exited before becoming ready"; exit 2; }
      check=$(xprop -root _NET_SUPPORTING_WM_CHECK)
      if [[ $check =~ (0x[1-9a-f][0-9a-f]*)$ ]]; then
        name=$(xprop -id "${BASH_REMATCH[1]}" _NET_WM_NAME)
        if [[ $name == *\"Openbox\" ]]; then
          printf "%s\n%s\n" "$check" "$name" >> "$MW_DOLPHIN_EVIDENCE/session-readiness.txt"
          ready=1
          break
        fi
      fi
      sleep 0.25
    done
    test "$ready" = 1 || { echo "Openbox did not register as the X11 window manager"; exit 2; }
    dbus-update-activation-environment DISPLAY XAUTHORITY XDG_CURRENT_DESKTOP XDG_MENU_PREFIX
    timeout 8s gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress >/dev/null
    printf "a11yBus=ready\n" >> "$MW_DOLPHIN_EVIDENCE/session-readiness.txt"
    timeout 15s kbuildsycoca6 --noincremental > "$MW_DOLPHIN_EVIDENCE/kservice.log" 2>&1
    /usr/bin/python3 -B "$1" "$2" "$3"
  ' bash "$here/dolphin-choice.py" "$mode" "$elf_pin" 2>&1 | tee "$evidence/suite.log"
