#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || $(id -u) == 0 ]]; then
  echo 'Preview setup acceptance requires an ordinary user on a disposable GitHub-hosted runner.' >&2
  exit 2
fi
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
candidate=$(realpath "${1:?Path to the installed MarkWriter DEB required}")
binary=/usr/bin/markwriter
version=$(dpkg-deb -f "$candidate" Version)
test "$(dpkg-query -W -f='${db:Status-Status}:${Version}:${Architecture}' mark-writer)" = "installed:$version:amd64"
package_binary_hash=$(dpkg-deb --fsys-tarfile "$candidate" | tar -xOf - usr/bin/markwriter | sha256sum | cut -d ' ' -f 1)
test "$package_binary_hash" = "$(sha256sum "$binary" | cut -d ' ' -f 1)"

evidence=package-acceptance-results/ubuntu-preview-setup
mkdir -p "$evidence"
sha256sum "$candidate" "$binary" > "$evidence/sha256sums.txt"
# The shared build prerequisites step has already verified the archive indexes.
# Provision only the exact supported distribution package in the disposable VM.
source tools/ubuntu-ci-apt.sh
sushi_version=50.0-0ubuntu0.1
LC_ALL=C apt-cache policy gnome-sushi | tee "$evidence/sushi-apt-policy.txt"
if ! ubuntu_apt_install -y --no-install-recommends "gnome-sushi:amd64=$sushi_version" 2>&1 | tee "$evidence/sushi-provisioning.log"; then
  printf '%s\n' 'Blocked: the exact supported Ubuntu Sushi prerequisite could not be installed.' >&2
  exit 1
fi
test "$(dpkg-query -W -f='${db:Status-Status}:${Architecture}:${Version}' gnome-sushi)" = "installed:amd64:$sushi_version"
printf '%s\n' "$PRETTY_NAME" "MarkWriter $version" "$(dpkg-query -W gnome-sushi nautilus)" \
  "Desktop display: Xvfb / Openbox; XDG_CURRENT_DESKTOP=GNOME control" > "$evidence/platform.txt"

# The installer refuses unsafe ancestor directories. A private child of sticky
# root-owned /tmp is supported, independent of hosted checkout permissions.
export MARKWRITER_PREVIEW_WORKSPACE
MARKWRITER_PREVIEW_WORKSPACE=$(mktemp -d /tmp/markwriter-preview-setup.XXXXXX)
trap 'rm -rf -- "$MARKWRITER_PREVIEW_WORKSPACE"' EXIT
export MARKWRITER_BINARY="$binary"
export MARKWRITER_PROFILE_DIR="$MARKWRITER_PREVIEW_WORKSPACE/profile"
mkdir -m 700 "$MARKWRITER_PROFILE_DIR" "$MARKWRITER_PREVIEW_WORKSPACE"/{cache,config,data,runtime,state}
export LC_ALL=C.UTF-8 LANGUAGE=en
sudo --preserve-env=MARKWRITER_BINARY,MARKWRITER_PROFILE_DIR,MARKWRITER_PREVIEW_WORKSPACE,PATH,GITHUB_SHA,ImageOS,ImageVersion,GITHUB_ACTIONS,RUNNER_ENVIRONMENT \
  unshare --net bash tools/package-test-linux.sh --preview-setup
