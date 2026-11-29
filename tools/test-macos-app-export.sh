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

version=$(
  cd "$tools/.."
  node -p 'require("./src-tauri/tauri.conf.json").version'
)
backup_qualification=$(
  cd "$tools/.."
  node --input-type=module -e '
    import { includesBackupQualification } from "./tools/backup-acceptance.mjs";
    console.log(includesBackupQualification(process.argv[1]));
  ' "$version"
)
flags=(-D HOSTED_MARKDOWN_COMPARISON)
if [[ "$backup_qualification" == true ]]; then
  flags+=(-D HOSTED_BACKUP_ACCEPTANCE)
fi

if [[ "$version" == 2.27.* ]]; then
  baseline="$work/MarkWriter-2.26.2-macos-arm64.dmg"
  baseline_sha256=19a973faf02977851a18340c1deb14c8ed27aa9960af15d042159fb326032f80
  curl --fail --silent --show-error --location --retry 3 --proto '=https' \
    https://github.com/rheiger/markWriter/releases/download/v2.26.2/MarkWriter-2.26.2-macos-arm64.dmg -o "$baseline"
  printf '%s  %s\n' "$baseline_sha256" "$baseline" | shasum -a 256 -c
  hdiutil verify "$baseline"
  mount="$work/baseline-mount"
  mkdir "$mount"
  hdiutil attach "$baseline" -nobrowse -readonly -mountpoint "$mount"
  trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true; rm -rf -- "$work"' EXIT
  baseline_app="$work/MarkWriter.app"
  ditto "$mount/MarkWriter.app" "$baseline_app"
  hdiutil detach "$mount"
  trap 'rm -rf -- "$work"' EXIT
  codesign --verify --deep --strict "$baseline_app"
  test "$(lipo -archs "$baseline_app/Contents/MacOS/markwriter")" = arm64
  test "$(plutil -extract CFBundleShortVersionString raw "$baseline_app/Contents/Info.plist")" = 2.26.2
  export MARKWRITER_BACKUP_BASELINE_APP="$baseline_app" MARKWRITER_BACKUP_BASELINE_SHA256="$baseline_sha256"
fi

xcrun swiftc "${flags[@]}" "$tools/macos-app-acceptance.swift" "$tools/macos-app-export-verifier.swift" \
  "$tools/macos-app-acceptance-main.swift" -o "$work/driver"
"$work/driver" "$1" "$2" "$3" "$tools/fixtures"
