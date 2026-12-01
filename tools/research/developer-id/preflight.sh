#!/usr/bin/env bash
# Read-only local check. Report availability without printing identity metadata.
set -euo pipefail

if [[ $# -gt 1 ]] || { [[ $# -eq 1 ]] && [[ ! $1 =~ ^[A-Z0-9]{10}$ ]]; }; then
  printf 'Usage: %s [EXPECTED_TEAM_ID]\n' "${0##*/}" >&2
  exit 2
fi
if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
  printf 'Pending: run this preflight in a native Apple silicon macOS shell.\n' >&2
  exit 1
fi

if ! identities=$(LC_ALL=C /usr/bin/security find-identity -v -p codesigning 2>/dev/null); then
  printf 'Pending: macOS could not query valid code-signing identities.\n' >&2
  exit 1
fi

count=$(awk -v team="${1:-}" '
  /^[[:space:]]*[0-9]+\)[[:space:]]+[[:xdigit:]]+[[:space:]]+"Developer ID Application: / {
    if (team == "" || $0 ~ ("\\(" team "\\)\"[[:space:]]*$")) matches++
  }
  END { print matches + 0 }
' <<<"$identities")
unset identities

if [[ $count == 0 ]]; then
  printf 'Pending: no valid Developer ID Application identity in the searched keychains for this request.\n' >&2
  exit 1
fi
printf 'Matching valid Developer ID Application identities: %s\n' "$count"
printf 'Confirm the intended team, private-key access, and exact candidate authorization locally.\n'
