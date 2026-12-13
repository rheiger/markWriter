#!/bin/bash
# Use the same WebKit bundle and PDF renderer as the Finder extension.
set -euo pipefail
cd "$(dirname "$0")/../../.."
out=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/quicklook-source.XXXXXXXX")
trap 'rm -rf "$out"' EXIT
out=$(cd "$out" && pwd -P)
(cd frontend && ./node_modules/.bin/vite build --config vite.quicklook.config.ts --outDir "$out/assets")
xcrun swiftc -parse-as-library -O \
  native/quicklook/PreviewRenderer.swift native/quicklook/FinderPDF.swift \
  native/quicklook/QuickLookWebRenderer.swift native/quicklook/SimpleXMLFormatter.swift \
  native/quicklook/JSONFormatter.swift native/quicklook/FinderBinaryPlist.swift \
  native/quicklook/tests/LongSourcePDF.swift -o "$out/long-source"
"$out/long-source" "$out/assets/quicklook-render.js"
