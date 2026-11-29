#!/usr/bin/env bash
# Finder observations for the exact ad-hoc sealed package extracted by install-package-macos.sh.
# This records evidence; a successful invocation alone is not Finder acceptance.
set -euo pipefail
# Refuse before starting Finder or taking screenshots outside a GitHub-hosted VM.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == macOS && "$(/usr/bin/id -un)" == runner ]] || {
  echo 'Finder automation is restricted to a disposable GitHub-hosted macOS runner.' >&2; exit 1;
}
app=$1
package=$2
results=$3
suite=$4
case "$suite" in
  dbml) fixture_dir=dbml; cases=(representative multiple fallback oversized) ;;
  plantuml) fixture_dir=components; cases=(components reverse fallback) ;;
  *) echo "Unknown Finder fixture suite: $suite" >&2; exit 1 ;;
esac
extension="$app/Contents/PlugIns/MarkWriterQuickLook.appex"
executable="$extension/Contents/MacOS/QuickLookPrototype"
script="$extension/Contents/Resources/quicklook-render.js"
mkdir -p "$results"
results=$(cd "$results" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-finder-$suite.XXXXXX")
work=$(cd "$work" && pwd -P)
preview_created=false
cleanup() {
  if [[ -n "${log_pid:-}" ]]; then kill "$log_pid" 2>/dev/null || true; wait "$log_pid" 2>/dev/null || true; fi
  if [[ "$preview_created" == true ]]; then
    /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if exists window "Quick Look" then key code 53' -e 'end tell' >/dev/null 2>&1 || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
for name in "${cases[@]}"; do
  if [[ "$name" != oversized ]]; then
    cp "native/quicklook/tests/fixtures/$fixture_dir/$name.md" "$work/"
  fi
done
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
/usr/bin/shasum -a 256 "$work"/*.md > "$results/fixtures-before.txt"
/usr/bin/xcrun swiftc tools/finder-capture-text.swift -o "$work/ocr"
/usr/bin/xcrun swiftc tools/finder-capture-accessibility.swift -o "$work/accessibility"
/usr/bin/xcrun swiftc tools/finder-window-id.swift -o "$work/window-id"
/usr/bin/xcrun swiftc tools/finder-scroll.swift -o "$work/scroll"
/usr/bin/pluginkit -m -ADvv -i com.markwriter.app.quicklook > "$results/registration.txt" 2>&1 || true
# Record the process state before the first request; do not claim cold start if present.
/bin/ps -axo pid=,command= | /usr/bin/awk -v executable="$executable" 'index($0, executable) && $0 !~ /awk/' > "$results/process-before.txt"
assert_visible() {
  if ! /usr/bin/grep -Fiq -- "$1" "$results/$name-ocr.txt"; then
    echo "$suite/$name: expected visible text '$1'" >&2
    cat "$results/$name-ocr.txt" >&2
    exit 1
  fi
}

for name in "${cases[@]}"; do
  # An existing window could otherwise be mistaken for the new preview.
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if exists window "Quick Look" then key code 53' -e 'end tell'
  sleep 1
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if exists window "Quick Look" then error "Quick Look did not close"' -e 'end tell'
  fixture="$work/$name.md"
  /usr/bin/log stream --level info --style ndjson --predicate 'subsystem == "com.markwriter.app.quicklook" AND category == "renderer"' > "$results/$name-renderer.ndjson" 2> "$results/$name-renderer-error.txt" &
  log_pid=$!
  sleep 1
  date -u '+%Y-%m-%dT%H:%M:%SZ' > "$results/$name-start.txt"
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
  # The native renderer has an eight-second deadline. Capture after it, allowing
  # time for the final Finder view to update; elapsed here is not render time.
  sleep 10
  date -u '+%Y-%m-%dT%H:%M:%SZ' > "$results/$name-capture.txt"
  /bin/ps -axo pid=,command= | /usr/bin/awk -v executable="$executable" 'index($0, executable) && $0 !~ /awk/' > "$results/$name-processes.txt"
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder" to get name of every window' > "$results/$name-windows.txt"
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder"' -e 'if not (exists window "Quick Look") then error "Quick Look did not open"' -e 'end tell'
  selected=$(/usr/bin/osascript -e 'tell application "Finder" to POSIX path of (selection as alias)')
  [[ "$selected" -ef "$fixture" ]] || { echo "Finder selection changed before capture" >&2; exit 1; }
  "$work/accessibility" > "$results/$name-accessibility.json"
  window_id=$("$work/window-id" "$name.md")
  /usr/sbin/screencapture -x -l "$window_id" "$results/$name.png"
  "$work/ocr" "$results/$name.png" > "$results/$name-ocr.txt"
  # The preview's visible title must name the fresh fixture, not a stale window.
  /usr/bin/grep -Fiq "$name.md" "$results/$name-ocr.txt" || { echo "Preview title not identified by OCR: $name" >&2; exit 1; }
  if [[ "$name" == multiple || "$name" == oversized || "$name" == representative ]]; then
    direction=vertical
    [[ "$name" == representative ]] && direction=horizontal
    "$work/scroll" "$direction"
    sleep 1
    /usr/sbin/screencapture -x -l "$window_id" "$results/$name-scrolled.png"
    "$work/ocr" "$results/$name-scrolled.png" > "$results/$name-scrolled-ocr.txt"
    if [[ "$name" == oversized ]]; then
      /usr/bin/grep -Fiq 'FINAL-SENTINEL' "$results/$name-scrolled-ocr.txt" || { echo 'Oversized source sentinel not visible' >&2; exit 1; }
    fi
  fi
  if [[ "$suite/$name" == dbml/fallback ]]; then assert_visible 'missing.id'; fi
  if [[ "$suite" == plantuml ]]; then
    node --input-type=module - "$name" "$results/$name-accessibility.json" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const [, , fixture, path] = process.argv
const { tree } = JSON.parse(readFileSync(path, 'utf8'))
function* walk(node) {
  yield node
  for (const child of node.children ?? []) yield* walk(child)
}
const elements = [...walk(tree)]
const images = elements.filter(element => element.AXRole === 'AXImage' && element.AXDescription === 'PlantUML diagram')
assert.equal(images.length, fixture === 'fallback' ? 0 : 1, 'PlantUML images in actual Finder')
if (fixture === 'fallback') {
  const text = elements.filter(element => element.AXRole === 'AXStaticText').map(element => element.AXValue ?? element.AXTitle).join('\n')
  for (const sentinel of ['UndeclaredEndpoint', 'offline-sentinel.puml', 'MixedDiagram']) {
    assert.ok(text.includes(sentinel), `Readable PlantUML fallback: ${sentinel}`)
  }
  assert.equal(text.match(/@enduml/g)?.length, 3, 'All three rejected fences retain their closing lines')
}
JS
    case "$name" in
      components)
        for label in Gateway Service Storage Calls Writes; do assert_visible "$label"; done
        ;;
      reverse)
        # OCR is supplementary. Direct packaged assertions check direction and the exact edge label.
        for label in Service Gateway; do assert_visible "$label"; done
        ;;
    esac
  fi
  /usr/bin/osascript -e 'tell application "System Events" to tell process "Finder" to key code 53'
  preview_created=false
  kill "$log_pid" 2>/dev/null || true
  wait "$log_pid" 2>/dev/null || true
  log_pid=
  receipt="$results/$name-renderer-summary.json"
  node tools/summarize-finder-logs.mjs "$results/$name-renderer.ndjson" "$executable" > "$receipt"
  if [[ "$suite" == plantuml ]]; then
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      const { outcome } = JSON.parse(readFileSync(process.argv[1], "utf8"));
      if (outcome !== "completed") throw new Error("Expected packaged Finder rendering to complete");
    ' "$receipt"
  fi
done
/usr/bin/shasum -a 256 "$work"/*.md > "$results/fixtures-after.txt"
cmp "$results/fixtures-before.txt" "$results/fixtures-after.txt"
cat > "$results/README.txt" <<'TEXT'
Finder observations and visible text checks on a disposable hosted runner.
Review screenshots, OCR, accessibility tree and renderer log process paths against the extracted app.
Renderer summaries pair one request ID from the exact extension during a controlled selection interval; the ID does not encode a filename. Screenshots after 10 seconds do not establish time to visible preview or visual completeness.
OCR labels do not establish arrow direction. Direct packaged WebKit tests cover diagram structure separately.
No controlled network-off, document access attempt or forced timeout test is performed here.
The process-before receipt indicates whether the first extension process was absent. Those acceptance conditions require separate evidence.
TEXT
