#!/bin/sh
# Run on a disposable GNOME login or isolated D-Bus/Xvfb desktop.
# Requires nautilus, gnome-sushi, xdotool and python3-pyatspi.
set -eu
mode=${1:-formatted}
case "$mode" in formatted|raw) ;; *) echo "Expected formatted or raw" >&2; exit 2 ;; esac
export MARKWRITER_PREVIEW_EXPECT="$mode"
phase=${MARKWRITER_PREVIEW_PHASE:-$mode}
evidence=${MARKWRITER_EVIDENCE_DIR:-${RUNNER_TEMP:-/tmp}/shell-preview-evidence}
mkdir -p "$evidence"
if [ "${MARKWRITER_TEST_IN_SESSION:-}" = 1 ]; then
  test "${MARKWRITER_DISPOSABLE:-}" = 1
fi
: "${DISPLAY:?run under Xvfb}"
: "${DBUS_SESSION_BUS_ADDRESS:?run under dbus-run-session}"
testdir=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-nautilus-XXXXXX")
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    xdotool search --onlyvisible --name '.*' getwindowname %@ > "$evidence/sushi-$phase-windows.txt" 2>&1 || :
    import -window root "$evidence/sushi-$phase-failure.png" || :
  fi
  [ -z "${nautilus_pid:-}" ] || kill "$nautilus_pid" 2>/dev/null || :
  rm -rf "$testdir"
}
trap cleanup EXIT HUP INT TERM
printf '# MarkWriterSushiAcceptanceHeading\n\nMarkWriterSushiAcceptanceBody\n\n![offline](https://example.invalid/image.png)\n' > "$testdir/preview.md"
fixture="$testdir/preview.md"
before_hash=$(sha256sum "$fixture" | cut -d' ' -f1)
before_stat=$(stat -c '%s %y' "$fixture")
nautilus --new-window --select "$fixture" >"$evidence/sushi-$phase-nautilus.log" 2>&1 &
nautilus_pid=$!
window=''
for unused in $(seq 1 45); do
  window=$(xdotool search --onlyvisible --name "$(basename "$testdir")" 2>/dev/null | head -1 || :)
  [ -n "$window" ] && break
  sleep 1
done
[ -n "$window" ] || { echo 'Nautilus window did not appear' >&2; exit 1; }
if [ "${MARKWRITER_TEST_IN_SESSION:-}" = 1 ]; then
  # GNOME can still own the keyboard in its first-login Activities overview.
  # Leave it before activating Files and verify the foreground window.
  xdotool key --clearmodifiers Escape
  sleep 1
  timeout 15 xdotool windowactivate --sync "$window"
  [ "$(xdotool getactivewindow)" = "$window" ] || { echo 'Files did not gain focus' >&2; exit 1; }
else
  xdotool windowfocus --sync "$window"
fi
# The directory contains exactly one synthetic file. Avoid theme-dependent tile coordinates.
xdotool windowsize "$window" 890 550
sleep 4
xdotool key --clearmodifiers ctrl+a
sleep 1
xdotool key space
/usr/bin/python3 - "$testdir/sushi-pid" <<'PY'
import sys
from gi.repository import Gio, GLib
import time
import os
import pyatspi
needle1 = 'MarkWriterSushiAcceptanceHeading'
needle2 = 'MarkWriterSushiAcceptanceBody'
expect = os.environ['MARKWRITER_PREVIEW_EXPECT']
def matches(value):
    return value.startswith(('# ' if expect == 'raw' else '') + needle1 + '\n') and needle2 in value
def find(node, depth=0):
    if depth > 40: return False
    try:
        if matches(node.name or ''): return True
        try:
            t = node.queryText()
            value = t.getText(0, t.characterCount)
            if matches(value): return True
        except Exception: pass
        return any(find(child, depth+1) for child in node)
    except Exception: return False
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
for _ in range(60):
    try:
        pid, = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
            GLib.Variant('(s)', ('org.gnome.NautilusPreviewer',)),
            GLib.VariantType.new('(u)'), Gio.DBusCallFlags.NONE, 1000, None).unpack()
    except GLib.Error:
        time.sleep(.25)
        continue
    if any(app.get_process_id() == pid and find(app) for app in pyatspi.Registry.getDesktop(0)):
        with open(sys.argv[1], 'x') as record:
            record.write(str(pid))
        print('org.gnome.NautilusPreviewer pid=' + str(pid))
        print('Nautilus Space exposed the expected ' + expect + ' Markdown text')
        break
    time.sleep(.25)
else:
    def dump(node, depth=0):
        if depth > 8: return
        try:
            text = ''
            try:
                value = node.queryText()
                text = value.getText(0, min(value.characterCount, 300))
            except Exception: pass
            print('  ' * depth + repr((node.getRoleName(), node.name, text)), flush=True)
            for child in node: dump(child, depth + 1)
        except Exception: pass
    dump(pyatspi.Registry.getDesktop(0))
    raise SystemExit('No accessible ' + expect + ' Sushi document after Nautilus Space')
PY
sleep 1
import -window root "$evidence/sushi-$phase.png"
if [ "${MARKWRITER_TEST_IN_SESSION:-}" = 1 ]; then
  # A login bus survives between phases. Restart only its identified preview service.
  pid=$(cat "$testdir/sushi-pid")
  kill "$pid"
  # Nautilus 48 can return 255 even after the primary instance has quit.
  # Require the service to disappear from this session bus before starting a new phase.
  nautilus --quit || {
    status=$?
    [ "$status" = 255 ] || exit "$status"
    echo 'Nautilus quit returned 255, verifying service shutdown'
  }
  for unused in 1 2 3 4 5; do
    owned=$(gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
      --method org.freedesktop.DBus.NameHasOwner org.gnome.Nautilus)
    if [ "$owned" = '(false,)' ] && ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 1
  done
  [ "$owned" = '(false,)' ] || { echo 'Nautilus did not stop' >&2; exit 1; }
  if kill -0 "$pid" 2>/dev/null; then echo 'Sushi did not stop' >&2; exit 1; fi
fi

after_hash=$(sha256sum "$fixture" | cut -d' ' -f1)
after_stat=$(stat -c '%s %y' "$fixture")
[ "$before_hash" = "$after_hash" ] && [ "$before_stat" = "$after_stat" ] || { echo 'Preview changed the input file' >&2; exit 1; }
printf 'Fixture preserved: sha256=%s size/mtime=%s\n' "$after_hash" "$after_stat"
