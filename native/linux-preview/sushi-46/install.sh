#!/bin/sh
# User-local renderer. The ZIP builder selects exactly one release target.
set -eu
platform=ubuntu-26.04
mode=${1:-}
data=${XDG_DATA_HOME:-"$HOME/.local/share"}
base=$data/sushi/viewers
source_file=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/markwriterMarkdown.js
target=$base/markwriterMarkdown.js
refuse() { echo "$1" >&2; exit 1; }

case "$data" in /*) ;; *) refuse 'An absolute XDG data directory is required.' ;; esac
[ "$(id -u)" != 0 ] || refuse 'Run as the desktop user without sudo.'
[ ! -L "$data/sushi" ] && [ ! -L "$base" ] || refuse 'Refusing a symbolic link in the Sushi directory.'
[ -f "$source_file" ] && [ ! -L "$source_file" ] || refuse 'Packaged renderer missing.'
case "$mode" in
  enable)
    # Match installed status, architecture and exact distribution build, not just upstream version.
    . /etc/os-release
    sushi=$(dpkg-query -W -f='${db:Status-Status}:${Architecture}:${Version}' gnome-sushi 2>/dev/null || :)
    case "$platform:$ID:$VERSION_ID:$(dpkg --print-architecture):$sushi" in
      ubuntu-26.04:ubuntu:26.04:amd64:installed:amd64:50.0-0ubuntu0.1|\
      debian-13:debian:13:amd64:installed:amd64:46.0-2) ;;
      *) refuse "Unsupported system or Sushi build for $platform x64." ;;
    esac
    mkdir -p "$base"
    other=$(find "$base" -mindepth 1 -maxdepth 1 ! -name markwriterMarkdown.js -print -quit)
    [ -z "$other" ] || refuse 'Existing user viewer detected; refusing possible provider collision.'
    if [ -e "$target" ] || [ -L "$target" ]; then
      [ -f "$target" ] && [ ! -L "$target" ] && cmp -s "$source_file" "$target" ||
        refuse 'Renderer differs. Disable an unmodified older viewer using its original package before upgrading.'
      echo 'Matching renderer already installed.'
      exit 0
    fi
    tmp=$(mktemp "$base/.markwriter.XXXXXXXX")
    trap 'rm -f "$tmp"' EXIT HUP INT TERM
    cp "$source_file" "$tmp"
    chmod 0644 "$tmp"
    ln -T "$tmp" "$target" || refuse 'Renderer already exists; leaving it unchanged.'
    echo 'Renderer installed. Restart Sushi before testing. No file associations changed.'
    ;;
  disable)
    # Removal must still work after an OS or Sushi upgrade.
    [ -f "$target" ] && [ ! -L "$target" ] || refuse 'Owned renderer not found.'
    cmp -s "$source_file" "$target" || refuse 'Renderer differs from this package; refusing removal.'
    rm -- "$target"
    echo 'Matching renderer removed. Restart Sushi to restore its previous behavior.'
    ;;
  *) echo "Usage: $0 enable|disable" >&2; exit 2 ;;
esac
