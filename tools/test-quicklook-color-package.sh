#!/usr/bin/env bash
# Controlled color rendering using native source at the package's checkout and
# that package's bundled JS. This does not register the app or exercise Finder.
set -euo pipefail
if [[ $# != 4 && $# != 5 ]] || [[ $# == 5 && "$5" != "--observe" ]]; then
  echo "Usage: $0 APP DMG FIXTURES NEW_OUTPUT [--observe]" >&2
  exit 2
fi
app="$1"
package="$2"
fixtures="$3"
output="$4"
[[ "$output" == /* && ! -e "$output" && ! -L "$output" ]]
root=$(cd "$(dirname "$0")/.." && pwd)
extension="$app/Contents/PlugIns/MarkWriterQuickLook.appex"
script="$extension/Contents/Resources/quicklook-render.js"
codesign --verify --deep --strict "$app"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$output"
git -C "$root" rev-parse HEAD > "$output/native-source-commit.txt"
sw_vers > "$output/system.txt"
shasum -a 256 "$package" "$extension/Contents/MacOS/QuickLookPrototype" "$script" > "$output/package-sha256.txt"
src="$root/native/quicklook"
xcrun swiftc "$src/PreviewRenderer.swift" "$src/SimpleXMLFormatter.swift" "$src/JSONFormatter.swift" "$src/FinderBinaryPlist.swift" \
  "$src/SafeFileReader.swift" "$src/QuickLookWebRenderer.swift" "$src/FinderPDF.swift" \
  "$root/tools/quicklook-color-package-probe.swift" -o "$work/probe"
if [[ $# == 5 ]]; then
  "$work/probe" "$script" "$fixtures" "$output/controlled" --observe > "$output/stdout.txt" 2> "$output/stderr.txt"
else
  "$work/probe" "$script" "$fixtures" "$output/controlled" > "$output/stdout.txt" 2> "$output/stderr.txt"
fi
shasum --algorithm 256 --check "$output/package-sha256.txt"
