#!/bin/bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$GITHUB_REPOSITORY" = rheiger/markWriter
test "$GITHUB_REF" = refs/heads/codex/pi236-public-check
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "$SOURCE^{tree}")" = 1b9c2a5e9aa2f49e1264075a51f28f997623b38a
git diff --exit-code "$SOURCE" HEAD -- tools/ubuntu-ci-apt.sh tools/setup-linux-packages.sh
printf '%s  %s\n' "$INPUT_PIN" "$ROOT/input/pins.json" | sha256sum --check
(
  cd "$ROOT/input"
  jq -e --arg source "$SOURCE" --arg phase "$PHASE" --arg kind "$KIND" '
    .version=="2.36.14" and .source==$source and .role==$phase and
    .packages[$kind].baseline.version=="2.35.10"' pins.json
  mkdir baseline
  old=$(jq -er --arg kind "$KIND" '.packages[$kind].baseline.name' pins.json)
  [[ "$old" =~ ^MarkWriter-2\.35\.10-ubuntu-26\.04-x64(-[a-z-]+)?\.(deb|zip)$ ]]
  curl -fsSL --proto '=https' --proto-redir '=https' --max-time 120 \
    "https://github.com/rheiger/markWriter/releases/download/v2.35.10/$old" -o "baseline/$old"
  python3 -B - "$KIND" "$SOURCE" <<'PY'
import sys, json, hashlib
from pathlib import Path
assert __debug__
kind, source = sys.argv[1:]
pins = json.loads(Path("pins.json").read_text())
package = pins["packages"][kind]
manifest = {"editor":"ubuntu-26.04-x64.manifest.json", "sushi":"sushi.preview.json", "dolphin":"dolphin.preview.json"}[kind]
for f in ["baseline/"+package["baseline"]["name"], "candidate/"+package["candidate"]["name"], "candidate/"+manifest]:
    p = Path(f)
    assert p.resolve().is_relative_to(Path.cwd()) and p.is_file() and not p.is_symlink()
    assert p.stat().st_size == pins["files"][f]["size"]
    assert hashlib.sha256(p.read_bytes()).hexdigest() == pins["files"][f]["sha256"]
    print(f, pins["files"][f]["sha256"])
m = json.loads(Path("candidate",manifest).read_text())
assert m["version"] == "2.36.14" and m["source"] == source and m["acceptance"]["passed"] is True
assert m["asset"]["sha256"] == package["candidate"]["sha256"]
PY
)
source tools/ubuntu-ci-apt.sh
common=(iproute2 dbus-x11 desktop-file-utils xauth xvfb fonts-dejavu-core xdotool imagemagick python3-pil)
case "$KIND" in
  editor)
    bash tools/setup-linux-packages.sh package
    ubuntu_apt_install --no-install-recommends -y "${common[@]}" gnome-text-editor python3-gi mousepad:amd64=0.7.0-1
    ;;
  sushi)
    prepare_ubuntu_apt
    ubuntu_apt_install --no-install-recommends -y "${common[@]}" gnome-sushi:amd64=50.0-0ubuntu0.1 \
      nautilus gjs at-spi2-core python3-pyatspi zip unzip
    ;;
  dolphin)
    prepare_ubuntu_apt
    ubuntu_apt_install --no-install-recommends -y "${common[@]}" cmake g++ dpkg-dev extra-cmake-modules \
      qt6-base-dev libkf6coreaddons-dev libkf6kio-dev dolphin kio-extras python3-opencv
    ;;
  *) exit 13 ;;
esac
