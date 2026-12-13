#!/bin/bash
# For an authorized disposable GitHub-hosted Ubuntu 26.04 amd64 runner.
# Requires the audited production editor already installed. Does not install packages.
set -euo pipefail
umask 077
test "${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}" = true:github-hosted
test "$(id -u)" -ne 0
test "${MARKWRITER_S8_SYNTHETIC_OFFLINE:-}" = 1
test "$#" = 6
repo=$(realpath -e "$1")
deb=$(realpath -e "$2")
manifest=$(realpath -e "$3")
manifest_pin=$4
out=$5
lane=$6
case "$lane" in sushi-apt-cancel) ;; *) exit 2 ;; esac
[[ $manifest_pin =~ ^[0-9a-f]{64}$ ]]
[[ $out = /* && ! -e $out && ! -L $out ]]
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
reviewed=a0f004b844fc20e8f100b63189667f5173419091
tree=1b9c2a5e9aa2f49e1264075a51f28f997623b38a
test "$(git -C "$repo" rev-parse "$reviewed^{tree}")" = "$tree"
sha() { sha256sum "$1" | cut -d ' ' -f 1; }
test "$(sha "$manifest")" = "$manifest_pin"
jq -e '.version=="2.36.14" and .platform=="ubuntu-26.04-x64" and .architecture=="x64" and .acceptance.passed == true' "$manifest" >/dev/null
build_source=$(jq -er .source "$manifest")
build_deb=$(jq -er .asset.sha256 "$manifest")
build_elf=$(jq -er .binaryInspection.sha256 "$manifest")
[[ $build_source =~ ^[0-9a-f]{40}$ && $build_deb =~ ^[0-9a-f]{64}$ && $build_elf =~ ^[0-9a-f]{64}$ ]]
test "$build_source" = 4f2d8757affcdd571581c1938dbcf17361753759
test "$manifest_pin" = 86886ab242ad9104f93db1a2df34416ddf23bddf337d16f0f0e4fb8e1585960c
test "$build_deb" = 08e9077d75228504b3c384fc83eb35960087b813edc93c3a336fd446ab3761b4
test "$build_elf" = 5ff92a2435f85411bfd599d1455623cf7a7dee21ee7a8cb4ab55193b8dbf47d7
test "$(git -C "$repo" rev-parse "$build_source^{tree}")" = "$tree"
test "$(sha "$deb")" = "$build_deb"
test "$(stat -c %s "$deb")" = "$(jq -er .asset.size "$manifest")"
test "$(dpkg-query -W -f='${db:Status-Status}:${Version}:${Architecture}' mark-writer)" = installed:2.36.14:amd64
test "$(sha /usr/bin/markwriter)" = "$build_elf"
test "$(dpkg-deb --fsys-tarfile "$deb" | tar -xOf - usr/bin/markwriter | sha256sum | cut -d ' ' -f 1)" = "$build_elf"
here=$(cd "$(dirname "$0")" && pwd)
mkdir "$out"
work=$(mktemp -d /tmp/s8-real-tools.XXXXXXXX)
export MARKWRITER_PREVIEW_WORKSPACE
MARKWRITER_PREVIEW_WORKSPACE=$(mktemp -d /tmp/markwriter-preview-setup.XXXXXXXX)
finalize() {
  local status=$? preserve=0
  trap - EXIT
  set +e
  if [[ -f $MARKWRITER_PREVIEW_WORKSPACE/openbox.log ]]; then
    cp "$MARKWRITER_PREVIEW_WORKSPACE/openbox.log" "$out/openbox.log" || preserve=1
  fi
  if [[ -d $work/package-acceptance-results/ubuntu-preview-setup ]]; then
    cp -R "$work/package-acceptance-results/ubuntu-preview-setup" "$out/evidence" || preserve=1
  elif test "$status" = 0; then
    status=1
  fi
  if test "$preserve" = 1; then
    test "$status" != 0 || status=1
    printf '%s\n' "$MARKWRITER_PREVIEW_WORKSPACE" "$work" > "$out/recovery-paths.txt"
  else
    rm -rf -- "$MARKWRITER_PREVIEW_WORKSPACE" "$work"
  fi
  printf '%s\n' "$status" > "$out/exit"
  exit "$status"
}
trap finalize EXIT
printf 'source=%s\nreviewed=%s\ntree=%s\nmode=%s\ndeb=%s\nelf=%s\nmanifest=%s\n' \
  "$build_source" "$reviewed" "$tree" "$lane" "$build_deb" "$build_elf" "$manifest_pin" > "$out/identity.txt"
cp "$manifest" "$out/package-manifest.json"
git -C "$repo" archive "$reviewed" tools src-tauri/tauri.conf.json | tar -xf - -C "$work"
printf '%s\n' "$lane" > "$work/S8-CONDITION"
cp "$here/supplemental.mjs" "$work/tools/ubuntu-preview-setup-acceptance.mjs"
cp "$here"/{apt-cancel.py,stock-pins.json} "$work/tools/"
# Keep the scratch window-manager log private to this test.
python3 - "$work/tools/package-desktop-linux.sh" <<'PY_PATH'
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
assert s.count('/tmp/markwriter-openbox.log') == 1
p.write_text(s.replace('/tmp/markwriter-openbox.log', '"$MARKWRITER_PREVIEW_WORKSPACE/openbox.log"'))
PY_PATH
python3 - "$work/tools/preview-setup-native-linux.py" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
original='label not in ("Cancel", "Install viewer")'
assert s.count(original)==1
p.write_text(s.replace(original,'label not in ("Cancel", "Open package handler")'))
PY
{
  sha256sum "$deb" /usr/bin/markwriter "$work/tools/ubuntu-preview-setup-acceptance.mjs" "$work/tools/preview-setup-native-linux.py" "$work/tools/apt-cancel.py" "$work/tools/stock-pins.json"
  dpkg-query -W nautilus dolphin gnome-sushi markwriter-dolphin-preview 2>&1 || true
} > "$out/pins-and-prerequisites.txt"
export MARKWRITER_BINARY=/usr/bin/markwriter
export MARKWRITER_PROFILE_DIR="$MARKWRITER_PREVIEW_WORKSPACE/profile"
mkdir -m 700 "$MARKWRITER_PROFILE_DIR" "$MARKWRITER_PREVIEW_WORKSPACE"/{cache,config,data,runtime,state}
export GITHUB_SHA=$build_source GDK_BACKEND=x11 LC_ALL=C.UTF-8 LANGUAGE=en
cd "$work"
# Same privilege separation as the production test. Only network-namespace creation
# runs under sudo. The stock harness drops to the originating ordinary runner user.
sudo -n --preserve-env=MARKWRITER_BINARY,MARKWRITER_PROFILE_DIR,MARKWRITER_PREVIEW_WORKSPACE,PATH,GITHUB_SHA,ImageOS,ImageVersion,GITHUB_ACTIONS,RUNNER_ENVIRONMENT \
  unshare --net bash tools/package-test-linux.sh --preview-setup > "$out/journey.log" 2>&1
