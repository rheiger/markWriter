#!/usr/bin/env bash
set -euo pipefail
# Exercise GTK's real path entry, never an app-side explicit-path command.
package_dialog_path=$1
package_dialog_capture() {
  scrot --overwrite "${MARKWRITER_PACKAGE_DIALOG_EVIDENCE:-package-acceptance-results}/os-dialog-$1.png" || true
  xdotool getwindowfocus getwindowname || true
}
trap 'package_dialog_capture failure' ERR
package_dialog_titles='^(Open( File)?|Save( File| As)?|Save a Copy|Export.*|Choose a SQL DDL file)$'
package_sample_action=${2:-}
case "$package_sample_action" in
  choose-folder|dismiss-chooser) package_dialog_titles='^Choose Folder for MarkWriter Samples$' ;;
  replace) package_dialog_titles='^Replace Existing Sample ZIP\?$' ;;
  '') ;;
  *) echo "Unknown sample dialog action: $package_sample_action" >&2; exit 2 ;;
esac
package_dialog_window=''
for package_dialog_attempt in {1..100}; do
  package_dialog_window=$(xdotool search --onlyvisible --name "$package_dialog_titles" 2>/dev/null | tail -1 || true)
  if [[ -n "$package_dialog_window" ]]; then break; fi
  sleep 0.1
done
if [[ -z "$package_dialog_window" ]]; then
  xdotool search --onlyvisible --name '.' getwindowname %@ || true
  exit 1
fi
package_dialog_capture before
case "$package_sample_action" in
  dismiss-chooser)
    xdotool windowactivate --sync "$package_dialog_window"
    xdotool key --clearmodifiers Escape
    exit 0
    ;;
  replace)
    # On the disposable Xvfb desktop the GTK confirmation has two equal
    # buttons along the bottom. The captured prompt shows Replace on the left.
    # Scope the pointer to the verified foreground dialog and require closure.
    xdotool windowactivate --sync "$package_dialog_window"
    [[ "$(xdotool getactivewindow)" == "$package_dialog_window" ]]
    package_geometry=$(xdotool getwindowgeometry --shell "$package_dialog_window")
    package_width=$(sed -n 's/^WIDTH=//p' <<< "$package_geometry")
    package_height=$(sed -n 's/^HEIGHT=//p' <<< "$package_geometry")
    [[ "$package_width" =~ ^[0-9]+$ && "$package_height" =~ ^[0-9]+$ ]]
    ((package_width >= 400 && package_width <= 1000 && package_height >= 75 && package_height <= 240))
    xdotool mousemove --sync --window "$package_dialog_window" "$((package_width / 4))" "$((package_height - 17))" click 1
    for package_close_attempt in {1..30}; do
      if ! xdotool search --onlyvisible --name "$package_dialog_titles" 2>/dev/null | grep -qx "$package_dialog_window"; then exit 0; fi
      sleep 0.1
    done
    package_dialog_capture failure
    echo 'Native sample replacement dialog did not close' >&2
    exit 1
    ;;
esac
package_dialog_name=$(xdotool getwindowname "$package_dialog_window")
if [[ "$package_dialog_name" == Open || "$package_dialog_name" == 'Open File' ]]; then
  # Bound the helper as a whole as well as each accessibility/readiness wait.
  exec timeout --kill-after=2 30 /usr/bin/python3 -B "$(dirname "$0")/package-open-linux.py" \
    "$package_dialog_window" "$package_dialog_name" "$package_dialog_path"
fi
for package_input_attempt in {1..3}; do
  xdotool windowactivate --sync "$package_dialog_window"
  xdotool windowfocus --sync "$package_dialog_window"
  xdotool key --clearmodifiers ctrl+l
  # GTK creates the location widget asynchronously. Captured failures showed
  # unrealized-widget warnings and a dropped path prefix during immediate typing.
  sleep 0.25
  xdotool key --clearmodifiers ctrl+a
  xdotool type --clearmodifiers --delay 3 -- "$package_dialog_path"
  package_dialog_capture entered
  xdotool key --clearmodifiers Return
  # Location commit can precede acceptance. A bounded retry replaces the entire
  # entry; downstream tests still require the exact chosen/saved file bytes.
  for package_close_attempt in {1..30}; do
    if ! xdotool search --onlyvisible --name "$package_dialog_titles" 2>/dev/null | grep -qx "$package_dialog_window"; then exit 0; fi
    if [[ "$package_close_attempt" == 10 ]]; then xdotool key --clearmodifiers Return; fi
    sleep 0.1
  done
done
xdotool getwindowname "$package_dialog_window" || true
echo 'Native file dialog did not complete' >&2
package_dialog_capture failure
exit 1
