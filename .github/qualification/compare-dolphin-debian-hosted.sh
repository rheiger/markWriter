#!/bin/bash
# Supplemental CI-only lifecycle. Run from the isolated scratch checkout.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "$#" = 6
previous=$(realpath -e "$1")
candidate=$(realpath -e "$2")
probe=$(realpath -e "$3")
candidate_sha=$4
build_source=$5
evidence=$6
reviewed=055d266424a9bd1c295c7cef64129cab66792d4a
previous_sha=2b40e70944af7e08d75121d2d1dfd2aa9f0a4c0dc8647d27fb6a8e6471f9dcab
probe_sha=76c18db321b2e504c128add95e093820c8dc0ca260945a639d977fd95bf8428c
[[ $candidate_sha =~ ^[0-9a-f]{64}$ && $build_source =~ ^[0-9a-f]{40}$ ]]
guest_script=$(realpath -e "$(dirname "$0")/compare-dolphin-debian-guest.sh")
test "${previous##*/}" = MarkWriter-2.35.10-debian-13-x64-dolphin-preview.deb
test "${candidate##*/}" = MarkWriter-2.36.16-debian-13-x64-dolphin-preview.deb
repo_root=$(git rev-parse --show-toplevel)
test "$(git -C "$repo_root" rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git -C "$repo_root" rev-parse "$build_source^{commit}")" = "$build_source"
test "$(git -C "$repo_root" rev-parse "$build_source^{tree}")" = "$(git -C "$repo_root" rev-parse "$reviewed^{tree}")"
paths=(LICENSE src-tauri/tauri.conf.json native/linux-preview/kde
       tools/build-dolphin-preview-deb.sh tools/debian-gnome-vm.sh)
git -C "$repo_root" diff --exit-code "$build_source" "$GITHUB_SHA" -- "${paths[@]}" ':(exclude)src-tauri/tauri.conf.json'
git -C "$repo_root" show "$build_source:src-tauri/tauri.conf.json" | \
  python3 -c 'import pathlib,sys
old=pathlib.Path("src-tauri/tauri.conf.json").read_bytes()
before=b"\"version\": \"2.36.12\""
after=b"\"version\": \"2.36.16\""
if old.count(before)!=1 or old.replace(before,after)!=sys.stdin.buffer.read():
    raise SystemExit("Unexpected configuration drift")'
git -C "$repo_root" diff --exit-code "$GITHUB_SHA" -- "${paths[@]}"
mkdir "$evidence"
evidence=$(realpath -e "$evidence")
printf 'reviewed=%s\nbuildSource=%s\nscratchSource=%s\nsourceDateEpoch=%s\n' \
  "$reviewed" "$build_source" "$GITHUB_SHA" "$(git -C "$repo_root" show -s --format=%ct "$build_source")" \
  > "$evidence/source.txt"
{
  printf '%s  %s\n' "$previous_sha" "$previous" "$candidate_sha" "$candidate" "$probe_sha" "$probe" | sha256sum -c
  for package in "$previous" "$candidate"; do
    ar -tv "$package"
    dpkg-deb -f "$package" Package Version Architecture Depends
  done
} 2>&1 | tee "$evidence/host-package-verification.log"
# Project helper starts the pinned Debian VM and gathers guest evidence on every exit.
source "$repo_root/tools/debian-gnome-vm.sh"
git -C "$repo_root" archive "$build_source" LICENSE native/linux-preview/kde/desktop-test.sh > "$vm/source.tar"
install -m 0644 "$previous" "$vm/previous.deb"
install -m 0644 "$candidate" "$vm/candidate.deb"
install -m 0755 "$probe" "$vm/baseline-kio_test"
install -m 0644 "$guest_script" "$vm/compare-dolphin-debian-guest.sh"
printf '%s  %s\n' "$previous_sha" previous.deb "$candidate_sha" candidate.deb "$probe_sha" baseline-kio_test > "$vm/SHA256SUMS"
cp "$vm/SHA256SUMS" "$evidence/staged-payloads.sha256"
scp_guest "$vm/source.tar" "$vm/previous.deb" "$vm/candidate.deb" "$vm/baseline-kio_test" \
  "$vm/compare-dolphin-debian-guest.sh" "$vm/SHA256SUMS" mwqual@127.0.0.1:fixture/
run_gnome_guest <<'GUEST' 2>&1 | tee "$evidence/gnome-lifecycle.log"
sudo env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install --no-install-recommends -y \
  dolphin kio-extras python3-opencv nftables
cd "$HOME/fixture"
sha256sum -c SHA256SUMS
MARKWRITER_DISPOSABLE=1 MARKWRITER_TEST_IN_SESSION=1 bash compare-dolphin-debian-guest.sh "$HOME/evidence"
GUEST
scp_guest mwqual@127.0.0.1:evidence/dolphin-lifecycle.json "$evidence/"
jq -e --arg before "$previous_sha" --arg after "$candidate_sha" --arg probe "$probe_sha" '
  .passed == true and .baselineSha256 == $before and .candidateSha256 == $after and .kioProbeSha256 == $probe and
  .cases == ["previous-installed-disabled", "previous-enabled", "upgraded", "direct-rollback",
             "candidate-return", "removed", "previous-restored"]' "$evidence/dolphin-lifecycle.json"
