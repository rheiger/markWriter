#!/usr/bin/env bash
# Independent Debian GNOME login, using the staged ZIP and a pinned public Ubuntu control.
set -euo pipefail
archive=$(realpath -e "${1:?Supply the Debian Sushi ZIP}")
evidence=${2:?Supply the evidence directory}
source "$(dirname "$0")/debian-gnome-vm.sh"
baseline=MarkWriter-2.35.10-ubuntu-26.04-x64-sushi-preview.zip
baseline_sha256=022b86440e2e2e555037eb8b911f4c7c2b697eeb6c47e7262d1ac67f6b853cf2
curl --fail --location --retry 3 -o "$vm/$baseline" "https://github.com/rheiger/markWriter/releases/download/v2.35.10/$baseline"
printf '%s  %s\n' "$baseline_sha256" "$vm/$baseline" | sha256sum --check
git -C "$root" archive "$GITHUB_SHA" LICENSE native/linux-preview/sushi-46 tools/test-sushi-preview-package.sh > "$vm/source.tar"
scp_guest "$vm/source.tar" "$vm/$baseline" "$archive" mwqual@127.0.0.1:fixture/
sha256sum "$archive"
run_gnome_guest <<'GUEST'
apt-cache policy gnome-shell nautilus gnome-sushi
sudo env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install --no-install-recommends -y \
  gnome-sushi gjs libglib2.0-bin at-spi2-core python3-pyatspi unzip nftables
cd "$HOME/fixture"
unzip -q ./*-ubuntu-26.04-x64-sushi-preview.zip -d baseline
if sh baseline/install.sh enable; then echo 'Ubuntu baseline unexpectedly enabled on Debian' >&2; exit 1; fi
test ! -e "$HOME/.local/share/sushi/viewers/markwriterMarkdown.js"
# The fresh guest needs only local sockets for preview. Preserve the established SSH control connection.
sudo nft add table inet mw_offline
sudo nft 'add chain inet mw_offline output { type filter hook output priority 0; policy accept; }'
sudo nft add rule inet mw_offline output meta skuid "$(id -u)" oifname != lo ct state new counter reject
sudo nft list table inet mw_offline
export MARKWRITER_DISPOSABLE=1 MARKWRITER_TEST_IN_SESSION=1
gsettings set org.gnome.desktop.interface toolkit-accessibility true
./tools/test-sushi-preview-package.sh ./*-debian-13-x64-sushi-preview.zip "$HOME/evidence"
GUEST
scp_guest mwqual@127.0.0.1:evidence/sushi-acceptance.json "$evidence/"
test "$(jq -r .assetSha256 "$evidence/sushi-acceptance.json")" = "$(sha256sum "$archive" | cut -d' ' -f1)"
