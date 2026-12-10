#!/bin/bash
# Build the external test helper on an arm64 macOS host. No guest toolchain is needed.
set -euo pipefail
umask 077
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
if [[ $# != 1 || $(uname -m) != arm64 ]]; then
  echo "Usage on arm64 macOS: tools/supportos/build-helper.sh /absolute/path/to/bootstrap-output" >&2
  exit 2
fi
case "$1" in
  /*) output=$1 ;;
  *) echo "Use an absolute bootstrap output path." >&2; exit 2 ;;
esac
inputs=(
  tools/supportos/{build-helper.sh,install-guest.sh,Info.plist,qualification.swift,qualification-runtime.swift,qualification-finder.swift,qualification-capture.swift,qualification-vision.swift,qualification-aggregate.swift}
  tools/{macos-app-acceptance,macos-app-export-verifier}.swift
  native/quicklook/tests/fixtures/components/{components,reverse,fallback,mixed}.md
  tools/fixtures/{plantuml-component,plantuml-component-edited,plantuml-component-tab}.md
)
git ls-files --error-unmatch -- "${inputs[@]}" >/dev/null
if ! git diff --quiet HEAD -- "${inputs[@]}"; then
  echo "Build the sealed guest helper from committed Swift, fixture and installer inputs." >&2
  exit 1
fi
test ! -e "$output"
mkdir -p "$(dirname "$output")"
scratch=$(mktemp -d "$(dirname "$output")/.supportos-bootstrap.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
app="$scratch/MarkWriter SupportOS Qualification.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources"/{finder,editor}
/usr/bin/install -m 0644 tools/supportos/Info.plist "$app/Contents/Info.plist"
/usr/bin/install -m 0644 native/quicklook/tests/fixtures/components/{components,reverse,fallback,mixed}.md "$resources/finder"
/usr/bin/install -m 0644 tools/fixtures/{plantuml-component,plantuml-component-edited,plantuml-component-tab}.md "$resources/editor"
git rev-parse HEAD > "$resources/source-revision.txt"
(cd "$resources" && /usr/bin/shasum -a 256 finder/*.md editor/*.md) > "$resources/fixture-hashes.txt"
/usr/bin/xcrun swiftc -O -parse-as-library -target arm64-apple-macos15.0 \
  tools/supportos/qualification.swift tools/supportos/qualification-runtime.swift tools/supportos/qualification-finder.swift tools/supportos/qualification-capture.swift tools/supportos/qualification-vision.swift \
  tools/supportos/qualification-aggregate.swift \
  tools/macos-app-acceptance.swift tools/macos-app-export-verifier.swift \
  -o "$app/Contents/MacOS/qualify"
/usr/bin/codesign --force --sign - --timestamp=none "$app"
/usr/bin/codesign --verify --deep --strict "$app"
/usr/bin/codesign -dvvv "$app" > "$scratch/helper-signature.txt" 2>&1
/usr/bin/install -m 0644 "$resources/fixture-hashes.txt" "$scratch/fixture-hashes.txt"
(cd "$scratch" && /usr/bin/shasum -a 256 "MarkWriter SupportOS Qualification.app/Contents/MacOS/qualify") > "$scratch/helper-sha256.txt"
/usr/bin/install -m 0755 tools/supportos/install-guest.sh "$scratch/install-guest.sh"
/usr/bin/install -m 0644 "$resources/source-revision.txt" "$scratch/source-revision.txt"
/bin/mv "$scratch" "$output"
trap - EXIT
printf 'Guest bootstrap staged at %s\n' "$output"
cat "$output/helper-signature.txt" "$output/helper-sha256.txt"
