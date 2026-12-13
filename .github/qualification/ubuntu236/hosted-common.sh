#!/bin/bash
# Shared admission for Ubuntu-only disposable GitHub runner scripts. Source with four arguments.
set -euo pipefail
umask 077
test "$#" = 4
test "${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}:${RUNNER_OS:-}:${GITHUB_REPOSITORY:-}" = true:github-hosted:Linux:rheiger/markWriter
test "$(id -u)" -ne 0
source /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64
input=$(realpath -e "$1")
metadata="$input/pins.json"
expected_pins=$2
expected_source=$3
[[ $expected_pins =~ ^[a-f0-9]{64}$ && $expected_source =~ ^[a-f0-9]{40}$ && $GITHUB_SHA =~ ^[a-f0-9]{40}$ ]]
test "$(git -C "$GITHUB_WORKSPACE" rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git -C "$GITHUB_WORKSPACE" rev-parse "$expected_source^{tree}")" = 84b66864b6d9c3f964535ae9084e56bfe3ec2bdd
printf '%s  %s\n' "$expected_pins" "$metadata" | sha256sum --check
jq -e --arg expected "$expected_source" '
  .schemaVersion == 1 and .source == $expected and .version == "2.36.12" and
  (.role == "candidate" or .role == "tagged") and
  (.tree == "84b66864b6d9c3f964535ae9084e56bfe3ec2bdd")
' "$metadata" >/dev/null
runtime=$(realpath -e "$RUNNER_TEMP")
evidence_parent=$(realpath -e "$(dirname "$4")")
[[ $evidence_parent = "$runtime" || $evidence_parent = "$runtime/"* ]]
evidence="$evidence_parent/$(basename "$4")"
mkdir "$evidence"
cp "$metadata" "$evidence/pins.json"
printf 'scratch=%s\nsource=%s\nrunner=%s\nubuntu=%s\n' "$GITHUB_SHA" "$expected_source" "${ImageOS:-github-hosted}" "$PRETTY_NAME" > "$evidence/host.txt"

asset() {
  local kind=$1 role=$2 name digest size path
  name=$(jq -er --arg kind "$kind" --arg role "$role" '.packages[$kind][$role].name' "$metadata") || return 2
  [[ $name =~ ^MarkWriter-2\.(35\.10|36\.12)-ubuntu-26\.04-x64([-a-z.]+)?\.(deb|zip)$ ]] || return 2
  digest=$(jq -er --arg kind "$kind" --arg role "$role" '.packages[$kind][$role].sha256' "$metadata") || return 2
  size=$(jq -er --arg kind "$kind" --arg role "$role" '.packages[$kind][$role].size' "$metadata") || return 2
  [[ $digest =~ ^[a-f0-9]{64}$ && $size =~ ^[1-9][0-9]*$ ]] || return 2
  path="$input/$role/$name"
  [[ -f $path && ! -L $path ]] || return 2
  test "$(stat -c %s "$path")" = "$size" || return 2
  printf '%s  %s\n' "$digest" "$path" | sha256sum --check >&2 || return 2
  printf '%s\n' "$path"
}

inner_pin() {
  jq -er --arg kind "$1" --arg role "$2" '.packages[$kind][$role].installedSha256' "$metadata"
}

digest() {
  sha256sum "$1" | cut -d' ' -f1
}

assert_package() {
  local archive=$1 package=$2 version=$3
  test "$(dpkg-deb -f "$archive" Package)" = "$package"
  test "$(dpkg-deb -f "$archive" Version)" = "$version"
  test "$(dpkg-deb -f "$archive" Architecture)" = amd64
}

state() {
  local package=$1
  if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true) = installed ]]; then
    dpkg-query -W -f='${Version}' "$package"
  else
    printf 'absent'
  fi
}
