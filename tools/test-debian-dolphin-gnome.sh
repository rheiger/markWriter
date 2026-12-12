#!/usr/bin/env bash
# Run on a disposable amd64 CI host with QEMU, KVM and cloud-localds.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
archive=$(realpath -e "${1:?Supply the tested Debian Dolphin DEB}")
kio_test=$(realpath -e "${2:?Supply the built KIO test executable}")
evidence=${3:?Supply the evidence directory}
source "$(dirname "$0")/debian-gnome-vm.sh"
baseline=MarkWriter-2.34.0-ubuntu-26.04-x64-dolphin-preview.deb
baseline_sha256=8d777b7bbd8a4baed0d99818ea6b9607edbb177bb2b0e1715210e55e666af009
curl --fail --location --retry 3 -o "$vm/$baseline" "https://github.com/rheiger/markWriter/releases/download/v2.34.0/$baseline"
(
  cd "$vm"
  printf '%s  %s\n' "$baseline_sha256" "$baseline" | sha256sum --check
)
git -C "$root" archive "$GITHUB_SHA" LICENSE native/linux-preview/kde/desktop-test.sh tools/test-dolphin-preview-package.sh > "$vm/source.tar"
scp_guest "$vm/source.tar" "$vm/$baseline" "$archive" "$kio_test" mwqual@127.0.0.1:fixture/
sha256sum "$archive" "$kio_test"
run_gnome_guest <<'GUEST'
sudo env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install --no-install-recommends -y python3-opencv
{
  apt-cache policy dolphin kio-extras libqt6core6t64 libkf6kiogui6
  baseline=("$HOME"/fixture/*-ubuntu-26.04-x64-dolphin-preview.deb)
  sha256sum "${baseline[0]}"
  dpkg-deb -f "${baseline[0]}"
  status=0
  sudo apt-get install -y "${baseline[0]}" > "$HOME/evidence/ubuntu-2.34.0-apt.log" 2>&1 || status=$?
  cat "$HOME/evidence/ubuntu-2.34.0-apt.log"
  printf 'Ubuntu 2.34.0 apt exit=%s\n' "$status"
  test "$status" -eq 100
  grep -F 'libqt6core6t64 (>= 6.10.2)' "$HOME/evidence/ubuntu-2.34.0-apt.log"
} 2>&1 | tee "$HOME/evidence/debian-apt-baseline.log"
export MARKWRITER_DISPOSABLE=1 MARKWRITER_TEST_IN_SESSION=1
"$HOME/fixture/tools/test-dolphin-preview-package.sh" "$HOME"/fixture/*-debian-13-x64-dolphin-preview.deb "$HOME/fixture/kio_test" "$HOME/evidence"
GUEST
