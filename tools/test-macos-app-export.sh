#!/usr/bin/env bash
set -euo pipefail

# The offline guest calls the same Swift driver inside its fixed GUI helper.
# This entry point is only for the disposable GitHub-hosted desktop.
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${RUNNER_OS:-}" != macOS || "$(/usr/bin/id -un)" != runner ]]; then
  echo 'Installed app automation requires a disposable GitHub-hosted macOS runner.' >&2
  exit 1
fi

if [[ $# != 3 ]]; then
  echo "Usage: test-macos-app-export.sh APP DMG RESULTS" >&2
  exit 2
fi

tools=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-macos-app-driver.XXXXXX")
trap 'rm -rf -- "$work"' EXIT

xcrun swiftc -D HOSTED_MARKDOWN_COMPARISON "$tools/macos-app-acceptance.swift" "$tools/macos-app-export-verifier.swift" \
  "$tools/macos-app-acceptance-main.swift" -o "$work/driver"
"$work/driver" "$1" "$2" "$3" "$tools/fixtures"
