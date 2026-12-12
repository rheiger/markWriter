#!/usr/bin/env bash
set -euo pipefail

# Never launch an online process in the offline SupportOS qualification helper.
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${RUNNER_OS:-}" != macOS || "$(/usr/bin/id -un)" != runner ||
      -n "${MARKWRITER_STAGED_SAMPLE_SCENARIO:-}" ]]; then
  echo 'Updates require a disposable hosted Mac outside staged sample delivery.' >&2
  exit 1
fi
if [[ $# != 2 || -z "${MARKWRITER_PUBLIC_VERSION:-}" ]]; then
  echo 'Usage: MARKWRITER_PUBLIC_VERSION=x.y.z test-macos-updates.sh APP RESULTS' >&2
  exit 2
fi

tools=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-update-driver.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
version=$(plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist")
(
  cd "$tools"
  node --input-type=module - "$version" <<'JS'
import { expectedUpdateDialog } from './update-check-acceptance.mjs'
const version = process.argv[2], publicVersion = process.env.MARKWRITER_PUBLIC_VERSION
const expected = network => expectedUpdateDialog({ network, version, publicVersion, platform: 'darwin', arch: 'arm64' })
console.log(JSON.stringify({ version, publicVersion, offline: expected('offline'), online: expected('online') }))
JS
) > "$work/expected.json"
xcrun swiftc -D HOSTED_UPDATE_ACCEPTANCE "$tools/macos-app-acceptance.swift" "$tools/macos-app-export-verifier.swift" \
  "$tools/macos-update-acceptance.swift" -o "$work/updates"
"$work/updates" "$1" "$2" "$work/expected.json"
