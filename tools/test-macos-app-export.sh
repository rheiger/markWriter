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

stage_baseline() {
  local baseline_version=$1 baseline_sha256=$2 baseline mount
  baseline="$work/MarkWriter-${baseline_version}-macos-arm64.dmg"
  curl --fail --silent --show-error --location --retry 3 --proto '=https' \
    "https://github.com/rheiger/markWriter/releases/download/v${baseline_version}/${baseline##*/}" -o "$baseline"
  printf '%s  %s\n' "$baseline_sha256" "$baseline" | shasum -a 256 -c
  hdiutil verify "$baseline"
  mount="$work/baseline-mount"
  mkdir "$mount"
  hdiutil attach "$baseline" -nobrowse -readonly -mountpoint "$mount"
  trap 'hdiutil detach "$work/baseline-mount" >/dev/null 2>&1 || true; rm -rf -- "$work"' EXIT
  baseline_app="$work/MarkWriter.app"
  ditto "$mount/MarkWriter.app" "$baseline_app"
  hdiutil detach "$mount"
  trap 'rm -rf -- "$work"' EXIT
  codesign --verify --deep --strict "$baseline_app"
  test "$(lipo -archs "$baseline_app/Contents/MacOS/markwriter")" = arm64
  test "$(plutil -extract CFBundleShortVersionString raw "$baseline_app/Contents/Info.plist")" = "$baseline_version"
}

if [[ "$version" == 2.27.* ]]; then
  baseline_sha256=19a973faf02977851a18340c1deb14c8ed27aa9960af15d042159fb326032f80
  stage_baseline 2.26.2 "$baseline_sha256"
  export MARKWRITER_BACKUP_BASELINE_APP="$baseline_app" MARKWRITER_BACKUP_BASELINE_SHA256="$baseline_sha256"
fi
mixed_fence_baseline=''
case "$version" in
  2.29.*)
    mixed_fence_baseline=2.28.3
    baseline_sha256=28bea20243485cdb985293d26a9b3061d8527240c3da1867012f1d6194833fb4
    ;;
  2.30.*)
    mixed_fence_baseline=2.29.3
    baseline_sha256=70d8a4808f2160b41bf1f67eb6ce7c47a1fed93146c93afe47437d16099a0ed1
    ;;
  2.31.*)
    mixed_fence_baseline=2.30.2
    baseline_sha256=eebe8594f0b7a2412feeef8ffd3e09e378e5bda3a1dbcc6580fb209495762e0b
    ;;
  2.32.*)
    mixed_fence_baseline=2.31.9
    baseline_sha256=fc7cf680e82ca3b8536d2c89726798206db39a8321f5d8d554b2b80895582c35
    ;;
  2.33.*)
    mixed_fence_baseline=2.32.3
    baseline_sha256=ea6e14fdec99a8f3ebcc115092e90dbe6b95b17cca0b31a314a9b00976d62e15
    ;;
  2.34.*)
    mixed_fence_baseline=2.33.3
    baseline_sha256=e3e9853eacf5ca35b06c9141f0ce544693bb96bc7dd587e031e00cc802025bca
    ;;
  2.35.*)
    mixed_fence_baseline=2.34.0
    baseline_sha256=0a18ac3e72001f3d8ce12b20cf39a4c4bea882be7813c75f95cf1058aae7a4ea
    ;;
esac
checks=$(
  cd "$tools/.."
  node --input-type=module -e '
    import { releaseChecksFor } from "./tools/release-policy.mjs";
    const checks = releaseChecksFor(process.argv[1]);
    const { baseline } = checks;
    console.log(checks.sampleHelp, checks.nativeSamples, checks.previewGutters, checks.archivePreview,
      baseline?.version ?? "", baseline?.packages["macos-arm64"].packageSha256 ?? "");
  ' "$version"
)
read -r sample_help native_samples preview_gutters archive_preview pinned_version pinned_digest <<< "$checks"
if [[ -n "$pinned_version" ]]; then
  mixed_fence_baseline=$pinned_version
  baseline_sha256=$pinned_digest
fi
if [[ -n "$mixed_fence_baseline" ]]; then
  stage_baseline "$mixed_fence_baseline" "$baseline_sha256"
  export MARKWRITER_MIXED_FENCE_BASELINE_APP="$baseline_app" MARKWRITER_MIXED_FENCE_BASELINE_SHA256="$baseline_sha256"
  flags+=(-D HOSTED_MIXED_FENCE_ACCEPTANCE)
fi

if [[ "$sample_help" == true ]]; then
  flags+=(-D HOSTED_SAMPLES_ACCEPTANCE)
fi
if [[ "$native_samples" == true ]]; then
  flags+=(-D HOSTED_EDITOR_GUTTERS -D HOSTED_NATIVE_SAMPLE_ACCEPTANCE)
fi

if [[ "$preview_gutters" == true ]]; then
  flags+=(-D HOSTED_PREVIEW_GUTTERS)
fi

if [[ "$archive_preview" == true ]]; then
  flags+=(-D HOSTED_ARCHIVE_PREVIEW)
fi

xcrun swiftc "${flags[@]}" "$tools/macos-app-acceptance.swift" "$tools/macos-app-export-verifier.swift" \
  "$tools/macos-app-acceptance-main.swift" -o "$work/driver"
if [[ "$native_samples" == true ]]; then
  archive="$(dirname "$3")/sample-pack/MarkWriter-$version-samples.zip"
  node "$tools/staged-sample-delivery.mjs" "$version" "$archive" "$work/driver" "$1" "$2" "$3" "$tools/fixtures"
else
  "$work/driver" "$1" "$2" "$3" "$tools/fixtures"
fi
