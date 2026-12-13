#!/bin/bash
set -euo pipefail
umask 077
die() { printf 'S8: %s\n' "$*" >&2; exit 2; }

case "${1:-}:$#" in verify:7|run:8) ;; *) die 'Usage: s8.sh verify|run LANE CHECKOUT SOURCE DEB MANIFEST MANIFEST_SHA [OUTPUT]';; esac
action=$1 lane=$2 repo=$3 source_ref=$4 deb=$5 manifest=$6 pin=$7
case "$lane" in dolphin-offline|sushi-no-handler) ;; *) die 'Unknown S8 lane';; esac
[[ $source_ref =~ ^[0-9a-f]{40}$ && $pin =~ ^[0-9a-f]{64}$ ]] || die 'Supply independent full source and manifest pins'
kit=$(cd "$(dirname "$0")" && pwd -P)
reviewed=055d266424a9bd1c295c7cef64129cab66792d4a
tree=817986951162f6454acba0c7e2cea2784d27bc1f
for ref in "$reviewed" "$source_ref"; do
  test "$(git -C "$repo" rev-parse --verify "$ref^{tree}")" = "$tree" || die "Wrong checkout tree for $ref"
done
(cd "$kit"; shasum -a 256 -c INPUTS.sha256 >&2)
python3 - "$source_ref" "$deb" "$manifest" "$pin" <<'PY'
from pathlib import Path
from hashlib import sha256
import json
import re
import sys

source, deb_path, manifest_path, pin = sys.argv[1:]
deb, manifest = Path(deb_path), Path(manifest_path)
def require(condition, detail):
    if not condition:
        raise SystemExit("S8: " + detail)
require(all(p.is_file() and not p.is_symlink() for p in (deb, manifest)), "Use regular retained inputs")
raw = manifest.read_bytes()
require(sha256(raw).hexdigest() == pin, "Manifest hash does not match the independent pin")
m = json.loads(raw)
require((m["source"], m["version"], m["platform"], m["architecture"]) ==
        (source, "2.36.16", "ubuntu-26.04-x64", "x64"), "Wrong producer or platform")
require((m["schemaVersion"], m["product"], m["technology"]) ==
        (1, "MarkWriter", "Tauri 2"), "Unexpected manifest schema or product")
a = m["acceptance"]
require(a["passed"] is True and (a["source"], a["version"], a["platform"], a["arch"], a["binary"]) ==
        (source, "2.36.16", "linux", "x64", "/usr/bin/markwriter"), "Wrong producer installed acceptance")
asset, inspection = m["asset"], m["binaryInspection"]
elf = inspection["sha256"]
require((inspection["format"], inspection["architecture"]) == ("ELF", "x64"), "Wrong binary inspection")
name = "MarkWriter-2.36.16-ubuntu-26.04-x64.deb"
require(asset["name"] == deb.name == name and
        isinstance(asset["size"], int) and asset["size"] == deb.stat().st_size > 0, "Wrong DEB name or size")
require(re.fullmatch(r"[0-9a-f]{64}", elf), "Malformed executable pin")
digest = sha256()
with deb.open("rb") as stream:
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
require(digest.hexdigest() == asset["sha256"], "DEB hash mismatch")
require((source, pin, asset["sha256"], elf, m["buildRun"]) == (
    "64795ad80cca27f2ec67552e80607361e932a198", "b6d0c8cc51dd47cc07deb065fb6750fc609a17a34ed5d77168915844338ced20",
    "657b86b09c908092bc64d4c46cd20d9fcb985d46158c05a19d4c1b50149d23eb",
    "26ae4380a2fff40093005b6fd00219640ad52b77628346492884282780823354", "49092004776"), "Wrong approved producer")
print(json.dumps(dict(source=source, manifest=pin, deb=asset["sha256"], elf=elf, size=asset["size"])))
PY
if [[ $action = verify ]]; then exit 0; fi
[[ ${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}:${MARKWRITER_S8_SYNTHETIC_OFFLINE:-} = true:github-hosted:1 && $(id -u) != 0 ]] ||
  die 'Live mode requires an explicitly opted-in, ordinary GitHub-hosted runner'
source /etc/os-release
[[ $ID:$VERSION_ID:$(dpkg --print-architecture) = ubuntu:26.04:amd64 ]] || die 'Live mode requires Ubuntu 26.04 amd64'
runner_temp=$(realpath -e "${RUNNER_TEMP:?RUNNER_TEMP is required}")
out=$8
[[ $out = "$runner_temp/"* && $(realpath -m -- "$out") = "$out" && ! -e $out && ! -L $out ]] || die 'Use a fresh canonical path under RUNNER_TEMP'
mkdir -m 700 -- "$out"
{
  for tool in node jq xdotool WebKitWebDriver xvfb-run xauth dbus-run-session openbox scrot ip gio sudo unshare; do
    command -v "$tool"
  done
  test "$(node --version)" = v24.22.2
  test -x "$HOME/.cargo/bin/tauri-driver"
  test -x /usr/bin/gio
  test -z "${MARKWRITER_NATIVE_DRIVER:-}"
  /usr/bin/python3 -c 'import pyatspi; from gi.repository import Gio'
  printf '%s\n' "$PRETTY_NAME" "lane=$lane" "scratch_workflow_sha=${GITHUB_SHA:-missing}" "producer_source=$source_ref"
  shasum -a 256 "$HOME/.cargo/bin/tauri-driver" "$(command -v WebKitWebDriver)"
  if [[ $lane = dolphin-offline ]]; then
    manager=dolphin
    absent=markwriter-dolphin-preview
  else
    manager=nautilus
    absent=gnome-sushi
  fi
  state() { dpkg-query -W -f='${db:Status-Status}:${Architecture}:${Version}\n' "$1" 2>/dev/null || true; }
  have=$(state "$manager"); unwanted=$(state "$absent")
  printf '%s %s\n' "$manager" "$have" "$absent" "${unwanted:-absent}"
  [[ $have = installed:amd64:* && $unwanted != installed:* ]] || die 'Wrong lane package state'
} > "$out/preflight.log" 2>&1
rc=0
bash "$kit/run-hosted.sh" "$repo" "$deb" "$manifest" "$pin" "$out/journey" "$lane" > "$out/dispatch.log" 2>&1 || rc=$?
printf '%s\n' "$rc" > "$out/dispatch.exit"
exit "$rc"
