#!/bin/sh
# Disposable desktop only. Reference PNG comes from kio_test against the installed plugin.
set -eu
mode=${1:?expected enabled or disabled}
reference=${2:?expected reference PNG from kio_test}
output=${3:?expected screenshot output path}
case "$mode" in enabled|disabled) ;; *) exit 2 ;; esac
: "${DISPLAY:?run on a disposable X11 display}"
: "${DBUS_SESSION_BUS_ADDRESS:?run under dbus-run-session}"
: "${XDG_CONFIG_HOME:?use an isolated configuration directory}"
: "${XDG_CACHE_HOME:?use an isolated cache directory}"
[ "${MARKWRITER_DISPOSABLE:-}" = 1 ] || { echo 'Requires an explicitly disposable profile' >&2; exit 1; }
mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
if [ "$mode" = enabled ]; then plugin=markwriterthumbnail; else plugin=imagethumbnail; fi
printf '[PreviewSettings]\nPlugins=%s\n' "$plugin" > "$XDG_CONFIG_HOME/dolphinrc"
testdir=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-dolphin-XXXXXX")
cleanup() {
  if [ -n "${dolphin_pid:-}" ]; then
    kill "$dolphin_pid" 2>/dev/null || :
    wait "$dolphin_pid" 2>/dev/null || :
  fi
  rm -rf "$testdir"
}
trap cleanup EXIT HUP INT TERM
printf '# MarkWriter KIO Preview\n\n**Rendered** content\n' > "$testdir/acceptance.md"
fixture="$testdir/acceptance.md"
before_hash=$(sha256sum "$fixture" | cut -d' ' -f1)
before_stat=$(stat -c '%s %y' "$fixture")
printf '[Dolphin]\nVersion=4\nViewMode=0\nPreviewsShown=true\n' > "$testdir/.directory"
log="${output%.png}.log"
dolphin --new-window "$testdir" >"$log" 2>&1 &
dolphin_pid=$!
window=''
for unused in 1 2 3 4 5 6 7 8 9 10; do
  window=$(xdotool search --onlyvisible --name "$(basename "$testdir")" 2>/dev/null | head -1 || :)
  [ -n "$window" ] && break
  sleep 1
done
[ -n "$window" ] || { echo 'Dolphin window did not appear' >&2; cat "$log" >&2; exit 1; }
sleep 8
import -window "$window" "$output"
if [ "${MARKWRITER_TEST_IN_SESSION:-}" = 1 ]; then
  import -window root "${output%.png}-desktop.png"
fi
expected=${4:-$mode}
/usr/bin/python3 - "$mode" "$expected" "$reference" "$output" <<'PY'
import sys
import cv2
mode, expected, refpath, screenshot = sys.argv[1:]
ref = cv2.imread(refpath, cv2.IMREAD_GRAYSCALE)
colour = cv2.imread(screenshot, cv2.IMREAD_COLOR)
screen = cv2.cvtColor(colour, cv2.COLOR_BGR2GRAY) if colour is not None else None
if ref is None or screen is None or ref.std() < 5:
    raise SystemExit('Missing or featureless reference/screenshot')
best = 0.0
for side in range(32, 257):
    if side > min(screen.shape): break
    scaled = cv2.resize(ref, (side, side), interpolation=cv2.INTER_AREA)
    if scaled.std() < 5: continue
    score = float(cv2.minMaxLoc(cv2.matchTemplate(screen, scaled, cv2.TM_CCOEFF_NORMED))[1])
    best = max(best, score)
paper_pixels = int(((colour[:, :, 0] == 227) & (colour[:, :, 1] == 241) & (colour[:, :, 2] == 248)).sum())
print(f'Dolphin {mode} (expected {expected}): thumbnail correlation {best:.3f}, paper-coloured pixels {paper_pixels}')
found = best >= .92 and paper_pixels >= 30
if found != (expected == 'enabled'):
    raise SystemExit('Dolphin thumbnail did not match expected enabled/disabled state')
PY

after_hash=$(sha256sum "$fixture" | cut -d' ' -f1)
after_stat=$(stat -c '%s %y' "$fixture")
[ "$before_hash" = "$after_hash" ] && [ "$before_stat" = "$after_stat" ] || { echo 'Preview changed the input file' >&2; exit 1; }
printf 'Fixture preserved: sha256=%s size/mtime=%s\n' "$after_hash" "$after_stat"
