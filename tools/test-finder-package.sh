#!/usr/bin/env bash
# Qualify actual Finder on the exact sealed package extracted by install-package-macos.sh.
set -euo pipefail
# Refuse before starting Finder or taking screenshots outside a GitHub-hosted VM.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == macOS && "$(/usr/bin/id -un)" == runner ]] || {
  echo 'Finder automation is restricted to a disposable GitHub-hosted macOS runner.' >&2
  exit 1
}
if [[ $# != 4 ]]; then echo 'Expected APP DMG RESULTS SUITE' >&2; exit 2; fi
app=$1
package=$2
results=$3
suite=$4
case "$suite" in
  dbml) fixture_dir=dbml; cases=(representative multiple fallback oversized) ;;
  plantuml) fixture_dir=components; cases=(components reverse fallback) ;;
  *) echo "Unknown Finder fixture suite: $suite" >&2; exit 2 ;;
esac
extension="$app/Contents/PlugIns/MarkWriterQuickLook.appex"
executable="$extension/Contents/MacOS/QuickLookPrototype"
script="$extension/Contents/Resources/quicklook-render.js"
mkdir -p "$results"
results=$(cd "$results" && pwd -P)
if [[ -n "$(/bin/ls -A "$results")" ]]; then echo "Finder evidence directory must be empty: $results" >&2; exit 2; fi
work=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-finder-$suite.XXXXXX")
work=$(cd "$work" && pwd -P)
preview_created=false
log_pid=
name=
phase='setup'
step='verify package and prepare fixtures'
stop_log() {
  if [[ -n "$log_pid" ]]; then
    kill "$log_pid" 2>/dev/null || true
    wait "$log_pid" 2>/dev/null || true
    log_pid=
  fi
}
close_preview() {
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if exists window "Quick Look" then key code 53' -e 'end tell'
}
finish() {
  local status=$1
  trap - EXIT
  if [[ "$preview_created" == true ]]; then close_preview >/dev/null 2>&1 || true; fi
  stop_log
  if [[ "$status" != 0 && -n "$name" && ! -f "$results/$name.json" ]]; then
    node tools/finder-package-evidence.mjs case "$results" "$suite" "$name" "$work/$name.md" "$executable" "Failed to $step" || true
  fi
  node tools/finder-package-evidence.mjs result "$results" "$suite" "$status" "$phase" "${cases[@]}" || status=1
  rm -rf -- "$work"
  exit "$status"
}
trap 'finish $?' EXIT

for name in "${cases[@]}"; do
  if [[ "$name" != oversized ]]; then cp "native/quicklook/tests/fixtures/$fixture_dir/$name.md" "$work/"; fi
done
name=
if [[ "$suite" == dbml ]]; then
  {
    printf '# Oversized Finder DBML\n\n```dbml\nTable t {\n id int [pk]\n}\n'
    for ((i=0;i<900;i++)); do printf '// padding %04d\n' "$i"; done
    printf '// FINAL-SENTINEL\n```\n'
  } > "$work/oversized.md"
fi
/usr/bin/sw_vers > "$results/system.txt"
/usr/bin/uname -m >> "$results/system.txt"
/usr/bin/shasum -a 256 "$package" "$executable" "$script" > "$results/package-hashes.txt"
/usr/bin/wc -c "$script" > "$results/script-size.txt"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app" > "$results/host-seal.txt" 2>&1
/usr/bin/codesign --verify --deep --strict --verbose=2 "$extension" > "$results/extension-seal.txt" 2>&1
/usr/bin/codesign -dvvv "$extension" > "$results/provider-identity.txt" 2>&1
/usr/bin/grep -Fxq 'Identifier=com.markwriter.app.quicklook' "$results/provider-identity.txt"
/usr/bin/shasum -a 256 "$work"/*.md > "$results/fixtures-before.txt"
/usr/bin/xcrun swiftc tools/finder-capture-text.swift -o "$work/ocr"
/usr/bin/xcrun swiftc tools/finder-capture-accessibility.swift -o "$work/accessibility"
/usr/bin/xcrun swiftc tools/finder-window-id.swift -o "$work/window-id"
/usr/bin/xcrun swiftc tools/finder-scroll.swift -o "$work/scroll"
/usr/bin/pluginkit -m -ADvv -i com.markwriter.app.quicklook > "$results/registration.txt" 2>&1 || true
# Record the process state before the first request; a started provider is not cold.
/bin/ps -axo pid=,command= | /usr/bin/awk -v executable="$executable" 'index($0, executable) && $0 !~ /awk/' > "$results/process-before.txt"

timestamp() {
  node -p 'new Date().toISOString()'
}
assert_visible() {
  if ! /usr/bin/grep -Fiq -- "$1" "$2"; then
    echo "$suite/$name: expected visible text '$1'" >&2
    cat "$2" >&2
    return 1
  fi
}

for name in "${cases[@]}"; do
  phase="the $name case"
  step='start a fresh Finder selection'
  # An existing window could otherwise be mistaken for the new preview.
  close_preview
  sleep 1
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if exists window "Quick Look" then error "Quick Look did not close"' -e 'end tell'
  fixture="$work/$name.md"
  cp "$fixture" "$results/$name.md"
  /usr/bin/log stream --level info --style ndjson --predicate 'subsystem == "com.markwriter.app.quicklook" AND category == "renderer"' > "$results/$name-renderer.ndjson" 2> "$results/$name-renderer-error.txt" &
  log_pid=$!
  sleep 1
  kill -0 "$log_pid"
  timestamp > "$results/$name-start.txt"
  /usr/bin/osascript - "$fixture" <<'APPLESCRIPT'
on run argv
  set fixtureAlias to (POSIX file (item 1 of argv)) as alias
  tell application "Finder"
    activate
    reveal fixtureAlias
  end tell
end run
APPLESCRIPT
  selected=$(/usr/bin/osascript -e 'tell application "Finder" to POSIX path of (selection as alias)')
  [[ "$selected" -ef "$fixture" ]] || { echo "Finder selected unexpected fixture: $selected" >&2; exit 1; }
  preview_created=true
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'set frontmost to true' -e 'key code 49' -e 'end tell'
  # Allow the eight-second native deadline and the Finder view update.
  sleep 10
  step='capture the selected Finder Quick Look window'
  /bin/ps -axo pid=,command= | /usr/bin/awk -v executable="$executable" 'index($0, executable) && $0 !~ /awk/' > "$results/$name-processes.txt"
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder" to get name of every window' > "$results/$name-windows.txt"
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if not (exists window "Quick Look") then error "Quick Look did not open"' -e 'end tell'
  selected=$(/usr/bin/osascript -e 'tell application "Finder" to POSIX path of (selection as alias)')
  [[ "$selected" -ef "$fixture" ]] || { echo 'Finder selection changed before capture' >&2; exit 1; }
  window_id=$("$work/window-id" "$name.md")
  /usr/sbin/screencapture -x -l "$window_id" "$results/$name.png"
  timestamp > "$results/$name-capture.txt"
  if [[ "$suite" == plantuml ]]; then
    "$work/accessibility" "$name.md" > "$results/$name-accessibility.json"
  else
    "$work/accessibility" > "$results/$name-accessibility.json"
  fi
  if [[ "$suite" == dbml ]]; then
    step='verify visible DBML evidence and retain scrolled views'
    "$work/ocr" "$results/$name.png" > "$results/$name-ocr.txt"
    assert_visible "$name.md" "$results/$name-ocr.txt"
    if [[ "$name" == fallback ]]; then
      assert_visible 'missing.id' "$results/$name-ocr.txt"
    else
      direction=vertical
      [[ "$name" == representative ]] && direction=horizontal
      [[ "$name" == oversized ]] && direction=bottom
      "$work/scroll" "$direction"
      sleep 1
      /usr/sbin/screencapture -x -l "$window_id" "$results/$name-scrolled.png"
      "$work/ocr" "$results/$name-scrolled.png" > "$results/$name-scrolled-ocr.txt"
      if [[ "$name" == oversized ]]; then
        # Some Finder versions handle the wheel while the End key leaves focus on the toolbar.
        if ! "$work/ocr" "$results/$name-scrolled.png" --dbml-tail > "$results/$name-tail-ocr.txt"; then
          "$work/scroll" vertical
          sleep 1
          /usr/sbin/screencapture -x -l "$window_id" "$results/$name-scrolled.png"
          "$work/ocr" "$results/$name-scrolled.png" > "$results/$name-scrolled-ocr.txt"
          "$work/ocr" "$results/$name-scrolled.png" --dbml-tail > "$results/$name-tail-ocr.txt"
        fi
      fi
    fi
  else
    # In a PDF, verify rendered node labels above the caption independently of the source appendix.
    "$work/ocr" "$results/$name.png" > "$results/$name-ocr.txt"
  fi
  step='close Finder Quick Look and correlate the exact packaged renderer request'
  close_preview
  preview_created=false
  timestamp > "$results/$name-end.txt"
  stop_log
  node tools/summarize-finder-logs.mjs "$results/$name-renderer.ndjson" "$executable" > "$results/$name-renderer-summary.json"
  step='write the Finder case receipt'
  node tools/finder-package-evidence.mjs case "$results" "$suite" "$name" "$fixture" "$executable"

done
name=
phase='post-run hash verification'
/usr/bin/shasum -a 256 "$work"/*.md > "$results/fixtures-after.txt"
cmp "$results/fixtures-before.txt" "$results/fixtures-after.txt"
/usr/bin/shasum -a 256 --check "$results/package-hashes.txt"
