#!/bin/bash
# Runs only as an ordinary account on an explicitly reviewed, ephemeral scratch push.
set -euo pipefail
umask 077
test "${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}" = true:github-hosted
test "$GITHUB_REPOSITORY:$GITHUB_REF:$GITHUB_EVENT_NAME" = rheiger/markWriter:refs/heads/codex/pi236-public-check:push
test "$(id -u)" != 0
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
kit="$GITHUB_WORKSPACE/.github/qualification/public-dolphin-16"
out="$RUNNER_TEMP/public-dolphin-16"
mkdir "$out"
cp "$kit/public.json" "$out/"
cd "$kit"
pin() { jq -er ".$1" public.json; }
source_sha=$(pin source)
tag=v2.36.16
ref="refs/tags/$tag"
test "$(git rev-parse "$ref")" = "$(pin annotation)"
test "$(git cat-file -t "$ref")" = tag
test "$(git rev-parse "$ref^{}")" = "$source_sha"
test "$(git rev-parse "$source_sha^{tree}")" = 817986951162f6454acba0c7e2cea2784d27bc1f
test "$(git show -s --format=%P "$source_sha")" = "b0ca28c54f81d69f4b7ca4f272e05f1ca194f06e 055d266424a9bd1c295c7cef64129cab66792d4a"
test "$(git show -s --format=%P 055d266424a9bd1c295c7cef64129cab66792d4a)" = "aae425f0656ce112e113bf03e7be4dccb5ac4f80"
test "$(git show -s --format=%P aae425f0656ce112e113bf03e7be4dccb5ac4f80)" = "22b95e788de5afef8aea140fdc0833c1c67024c1"
test "$(git show -s --format=%P 22b95e788de5afef8aea140fdc0833c1c67024c1)" = "62caffd85ef2e4982ca61e799ad206b944449299"
test "$(git show -s --format=%P 62caffd85ef2e4982ca61e799ad206b944449299)" = "b0ca28c54f81d69f4b7ca4f272e05f1ca194f06e"
git cat-file tag "$ref" > "$out/annotation.txt"
head -3 "$out/annotation.txt" | diff - <(printf 'object %s\ntype commit\ntag %s\n' "$source_sha" "$tag")
printf '%s\n' "$GITHUB_SHA" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" > "$out/run.txt"
editor=MarkWriter-2.36.16-ubuntu-26.04-x64.deb
# The companion DEB is never downloaded by this harness. Only MarkWriter fetches it.
curl --disable -fLsS --proto '=https' --proto-redir '=https' --max-redirs 5 --max-time 180 \
  "https://github.com/rheiger/markWriter/releases/download/$tag/$editor" -o "$RUNNER_TEMP/$editor"
printf '%s  %s\n' "$(pin editor)" "$RUNNER_TEMP/$editor" | sha256sum -c
test "$(dpkg-deb --show --showformat='${Package}:${Version}:${Architecture}' "$RUNNER_TEMP/$editor")" = mark-writer:2.36.16:amd64
prep=$(mktemp -d "$RUNNER_TEMP/prepare.XXXXXXXX")
git -C "$GITHUB_WORKSPACE" archive "$source_sha" tools src-tauri/tauri.conf.json | tar -x -C "$prep"
bash "$prep/tools/setup-linux-packages.sh" package
source "$prep/tools/ubuntu-ci-apt.sh"
handler=
for opt in gdebi qapt-deb-installer; do
  if apt-get --simulate install --no-install-recommends dolphin kio-extras "$opt" > "$out/plan-$opt.log" 2>&1; then
    handler=$opt
    break
  fi
done
test -n "$handler" || { echo 'HOLD no ordinary graphical DEB installer available'; exit 2; }
ubuntu_apt_install -y --no-install-recommends dolphin kio-extras "$handler" python3-gi xauth ca-certificates
rustup toolchain install 1.90.0 --profile minimal
cargo +1.90.0 install tauri-driver --version 2.1.0 --locked
test ! -e /usr/bin/markwriter
sudo -n dpkg --install "$RUNNER_TEMP/$editor"
printf '%s  /usr/bin/markwriter\n' "$(pin elf)" | sha256sum -c
test "$(dpkg-query -W -f='${db:Status-Status}:${Architecture}:${Version}' mark-writer)" = installed:amd64:2.36.16
dpkg-query -W mark-writer "$handler" dolphin kio-extras > "$out/packages.tsv"
absent() {
  dpkg-query -W -f='${Package} ${db:Status-Status}\n' |
    awk '$1=="markwriter-dolphin-preview"{bad=1} $1=="mark-writer"&&$2=="installed"{ok=1} END {exit bad||!ok}'
  printf 'Editor present. Companion absent.\n' > "$out/$1.txt"
}
absent before
# Separate non-admin synthetic login. No device, clipboard, token, host profile or remote session.
account=mwdolphin16
sudo -n useradd --create-home --user-group --shell /bin/bash "$account"
home=/home/$account
test "$(id -Gn "$account")" = "$account"
work=$(mktemp -d /tmp/markwriter-preview-setup.XXXXXXXX)
mkdir "$work"/{profile,cache,config,data,runtime,state}
cp -R "$prep" "$work/product"
cp "$kit"/{public.json,window.py} "$work/product/"
cp "$kit/journey.mjs" "$work/product/tools/ubuntu-preview-setup-acceptance.mjs"
python3 - "$work/product/tools/preview-setup-native-linux.py" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
k='label not in ("Cancel", "Install viewer")'
assert s.count(k)==1
p.write_text(s.replace(k,'label not in ("Cancel", "Download and open")'))
PY
sudo -n install -D -m755 "$HOME/.cargo/bin/tauri-driver" "$home/.cargo/bin/tauri-driver"
sudo -n install -m755 "$(command -v node)" "$home/node"
sudo -n chown -R "$account:$account" "$work"
# Keep all real inputs confined to the product dialog. Never drive the external installer.
rc=0
sudo -n -u "$account" env -i HOME="$home" USER="$account" LOGNAME="$account" \
  PATH="$home:/usr/local/bin:/usr/bin:/bin" MARKWRITER_BINARY=/usr/bin/markwriter \
  MARKWRITER_PREVIEW_WORKSPACE="$work" MARKWRITER_PROFILE_DIR="$work/profile" \
  XDG_DATA_HOME="$work/data" XDG_CONFIG_HOME="$work/config" XDG_STATE_HOME="$work/state" \
  XDG_RUNTIME_DIR="$work/runtime" XDG_CACHE_HOME="$work/cache" XDG_DATA_DIRS=/usr/local/share:/usr/share \
  GDK_BACKEND=x11 XDG_CURRENT_DESKTOP=GNOME NO_AT_BRIDGE=0 LC_ALL=C.UTF-8 LANGUAGE=en \
  GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted GITHUB_SHA="$source_sha" \
  timeout -k 10s 5m bash -ec 'cd "$MARKWRITER_PREVIEW_WORKSPACE/product"
    exec xvfb-run -a -s "-screen 0 1440x900x24" dbus-run-session -- bash tools/package-desktop-linux.sh --preview-setup' \
  > "$out/ordinary.log" 2>&1 || rc=$?
printf '%s\n' "$rc" > "$out/exit.txt"
sudo -n cp -R "$work/product/package-acceptance-results/ubuntu-preview-setup" "$out/ui"
sudo -n chown -R "$(id -u):$(id -g)" "$out/ui"
test "$rc" = 0
absent after
printf '%s  /usr/bin/markwriter\n' "$(pin elf)" | sha256sum -c
echo 'No companion installed. Inspect the original foreground handler and package evidence independently.'
