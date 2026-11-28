# Finder qualification for PlantUML component diagrams

Use the exact candidate arm64 DMG and synthetic Markdown only. Use a disposable
macOS account or test VM with no competing MarkWriter provider. If testing
requires replacing a registered provider, get authorization for that change and
record the restoration procedure before starting. The
[v2.22.2 trial](https://github.com/rheiger/markWriter/blob/59f66e6/research/pi-2.22-attended28/README.md)
documents a prior attended, reversible exchange and the limits of its evidence.
Its exchange controller pins the former trial's versions and identities.

## Direct packaged WebKit

Verify the DMG against its expected SHA-256. Mount it read-only and use the
candidate app on the mount or an exact extraction. The package workflow runs
this probe before registering the extracted app. To reproduce it from the
matching source revision, set `app` to the exact bundle path and run:

```sh
work=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-plantuml-finder.XXXXXX")
extension="$app/Contents/PlugIns/MarkWriterQuickLook.appex"
executable="$extension/Contents/MacOS/QuickLookPrototype"
script="$extension/Contents/Resources/quicklook-render.js"
codesign --verify --deep --strict --verbose=2 "$app"
codesign --verify --deep --strict --verbose=2 "$extension"
shasum -a 256 "$executable" "$script"
wc -c "$script"
xcrun swiftc native/quicklook/{PreviewRenderer,SimpleXMLFormatter,JSONFormatter,QuickLookWebRenderer}.swift \
  tools/quicklook-plantuml-package-probe.swift -o "$work/probe"
"$work/probe" "$script" native/quicklook/tests/fixtures/components
```

The probe uses the native enrichment path, the packaged script and the
existing offline WebKit rules. It checks inline PNGs, the static source
disclosures, exact fallback text and diagram placement under the shared slot
and aggregate budgets. It records direct enrichment durations. It does not
exercise provider selection or show when Finder displays a result.

## Actual Finder

Stage the candidate and verify the package SHA-256, both strict seals, the
extension CDHash, script and executable SHA-256, and the executable's arm64
image UUID. Record the OS and architecture. Prepare trial tooling before
disconnecting the isolated guest's network. Record how networking is disabled.
Perform the trial with no competing provider in the isolated session and
restore any authorized setup changes afterwards.

Copy the fixtures to fresh, single-file directories so previews cannot reuse
cached results and the Finder selection is unambiguous. Include a short nonce
in each filename and heading. Generate an aggregate and timeout variant using
the script below. Avoid selecting or displaying the timeout file in a Finder
preview sidebar before arming capture.

```sh
cases=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-component-cases.XXXXXX")
python3 - "$cases" <<'PY'
from pathlib import Path
import hashlib
import secrets
import sys

root = Path(sys.argv[1])
fixtures = Path("native/quicklook/tests/fixtures/components")
nonce = secrets.token_hex(4)
texts = {path.stem: path.read_text() for path in sorted(fixtures.glob("*.md"))}
chain = texts["components"]
padded = chain.replace("@enduml", (" " * 140 + "\n") * 41 + "@enduml")
texts["aggregate"] = "\n".join(padded.replace("Calls", f"Calls{index}", 1) for index in range(1, 4))
texts["timeout"] = chain.replace("Calls", "TimeoutSentinel", 1) + (
    "\n```json\n[\n" + ",\n".join(map(str, range(55000))) + "\n]\n```\n"
)
texts["recovery"] = chain.replace("Calls", "RecoverySentinel", 1)
texts["warm"] = chain
manifest = []
for name, text in texts.items():
    case = root / name
    case.mkdir()
    fixture = case / f"{name}-{nonce}.md"
    fixture.write_text(f"# Finder {name} {nonce}\n\n" + text)
    manifest.append(f"{hashlib.sha256(fixture.read_bytes()).hexdigest()}  {fixture.relative_to(root)}")
(root / "SHA256SUMS").write_text("\n".join(manifest) + "\n")
PY
(cd "$cases" && shasum -a 256 -c SHA256SUMS)
```

Hide the Finder preview sidebar, close other Quick Look windows and confirm
which app and extension processes are running. Press Space on exactly the
freshly selected Markdown fixture and use the visible filename to identify
the result. Record each outcome, the app's open/closed state and elapsed time
from pressing Space to visible completion separately from native log duration.

| Case | Acceptance |
| --- | --- |
| Components, app closed | Three visible labeled component glyphs. The Calls arrow ends at Service and the Writes arrow ends at Storage. Expand Diagram source and compare the fence. If the extension process was absent before the request, record this as cold. |
| Warm, app closed | A fresh path shows the same diagram while the candidate extension process remains live. |
| Reverse, app open | Launch the exact candidate in an isolated profile. The Returns arrow originates at Service and ends at Gateway. |
| Mixed, app open | Component, Mermaid, DOT and DBML render. The fifth fence is readable through `FifthSlotSentinel` and `@enduml`. |
| Fallback and aggregate, app open | The undeclared, include and mixed-notation fences remain text through their closing lines. The aggregate case renders two diagrams, then leaves the third dependency `Calls3` readable as source. |
| Controlled timeout and recovery | The timed-out preview visibly keeps `TimeoutSentinel` and its full PlantUML fence. The immediate next selection shows the RecoverySentinel component dependency. Confirm native timeout and the next successful request. |

Capture the native logs using the renderer subsystem:

```sh
/usr/bin/log stream --level info --style ndjson \
  --predicate 'subsystem == "com.markwriter.app.quicklook" AND category == "renderer"'
```

Use the
[previous trial capture tool](https://github.com/rheiger/markWriter/blob/8bae8ab/research/pi-2.22-finder/capture_finder_case.py)
for exact process identity and the controlled timeout. It supports
`--case timeout` and `--case recovery` and accepts the new extension path,
CDHash and image UUID. A controlled timeout temporarily suspends only the
verified candidate provider and arms an independent resume watchdog. Run it
only in the isolated test session. For each case wait for `READY` before
selecting the fixture, record the visible result, close Quick Look, then put
the stop marker at the path printed by the capture tool. Open the recovery
case immediately after the timeout case. Check that each request ID has the
expected event sequence, verified image path and matching CDHash/UUID, and
that the recovery is the next completed request. Report if concurrent Finder
requests prevent unique attribution.

For programmatic observations, compile `tools/finder-window-id.swift`,
`tools/finder-capture-accessibility.swift` and `tools/finder-capture-text.swift`
with `xcrun swiftc`. Pass the exact selected filename to the window-ID tool,
capture that window with `screencapture -x -l "$window_id" "$case.png"`, and
pass the captured PNG to the OCR tool. Collect accessibility output when
available. OCR can confirm visible text, while screenshots or attended visual
observations establish glyphs and arrow direction. Only capture this isolated
Finder window. Record OS permissions or unavailable evidence explicitly.

Finally verify `SHA256SUMS` again, retain the case evidence and record the
restored network, original provider if applicable, and any changes in
registration. Keep direct, Finder, exported HTML and app evidence separate.
