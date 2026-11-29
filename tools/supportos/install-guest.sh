#!/bin/bash
# Install exactly one sealed helper into this SupportOS GUI user's home.
set -euo pipefail
umask 077
if [[ $# != 1 || ! $1 =~ ^[a-f0-9]{40}$ ]]; then
  echo "Usage in SupportOS: install-guest.sh REVIEWED_HELPER_CDHASH" >&2
  exit 2
fi
if [[ $(/usr/sbin/sysctl -n kern.hv_vmm_present 2>/dev/null) != 1 ||
      ! -d '/Volumes/My Shared Files/MarkWriterSupportOS' ||
      $(/usr/bin/stat -f '%Su' /dev/console) != "$(/usr/bin/id -un)" ]]; then
  echo "Run this installer from the logged-in SupportOS desktop." >&2
  exit 1
fi
kit=$(cd "$(dirname "$0")" && pwd -P)
label=com.markwriter.supportos-qualification
source="$kit/MarkWriter SupportOS Qualification.app"
app="$HOME/Applications/MarkWriter SupportOS Qualification.app"
cache="$HOME/Library/Caches/$label"
agent="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
requirement="identifier \"$label\" and cdhash H\"$1\""
verify() { /usr/bin/codesign --verify --deep --strict "-R=$requirement" "$1"; }
verify "$source"
mkdir -p "$HOME/Applications" "$HOME/Library/LaunchAgents" "$cache"
if [[ -e "$app" ]]; then
  verify "$app"
else
  stage=$(mktemp -d "$HOME/Applications/.supportos-qualification.XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  /usr/bin/ditto "$source" "$stage/helper.app"
  verify "$stage/helper.app"
  /bin/mv "$stage/helper.app" "$app"
fi
temporary=$(mktemp "$HOME/Library/LaunchAgents/.supportos-qualification.XXXXXX")
/usr/bin/plutil -create xml1 "$temporary"
/usr/bin/plutil -insert Label -string "$label" "$temporary"
/usr/bin/plutil -insert ProgramArguments -xml '<array/>' "$temporary"
/usr/bin/plutil -insert ProgramArguments.0 -string "$app/Contents/MacOS/qualify" "$temporary"
/usr/bin/plutil -insert LimitLoadToSessionType -string Aqua "$temporary"
/usr/bin/plutil -insert ProcessType -string Interactive "$temporary"
/usr/bin/plutil -insert RunAtLoad -bool true "$temporary"
/usr/bin/plutil -insert StartInterval -integer 5 "$temporary"
/usr/bin/plutil -insert StandardErrorPath -string "$cache/helper.log" "$temporary"
/usr/bin/plutil -lint "$temporary"
/bin/mv "$temporary" "$agent"
if ! /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then
  /bin/launchctl bootstrap "$domain" "$agent"
fi
printf '%s\n' "Installed and verified helper CDHash $1 at $app"
printf '%s\n' "In SupportOS System Settings, enable Accessibility for this app. Enable Screen Recording only when the chosen capture mode is guest."
printf '%s\n' "The GUI LaunchAgent retries every five seconds. Read preflight.json on the host to confirm the required grants."
