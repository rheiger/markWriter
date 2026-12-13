#!/usr/bin/env bash
set -euo pipefail
# Called by sudo unshare --net. Reset to the real runner account with runuser's
# normal environment initialization; preserve only the explicit test context.
ip link set lo up
package_test_user=${SUDO_USER:?Original runner user required}
test "$(id -u "$package_test_user")" -ne 0
package_desktop_env=()
if [[ ${1:-} == --preview-setup ]]; then
  test "${GITHUB_ACTIONS:-}:${RUNNER_ENVIRONMENT:-}" = true:github-hosted
  preview_workspace=${MARKWRITER_PREVIEW_WORKSPACE:?Isolated preview setup workspace required}
  [[ "$preview_workspace" =~ ^/tmp/markwriter-preview-setup\.[[:alnum:]]+$ ]]
  test "$(stat -c '%u:%a' "$preview_workspace")" = "$(id -u "$package_test_user"):700"
  package_desktop_env=(
    "MARKWRITER_PREVIEW_WORKSPACE=$preview_workspace"
    "XDG_DATA_HOME=$preview_workspace/data" "XDG_CONFIG_HOME=$preview_workspace/config"
    "XDG_CACHE_HOME=$preview_workspace/cache" "XDG_STATE_HOME=$preview_workspace/state"
    "XDG_RUNTIME_DIR=$preview_workspace/runtime" "XDG_DATA_DIRS=/usr/local/share:/usr/share"
    XDG_CURRENT_DESKTOP=GNOME LC_ALL=C.UTF-8 LANGUAGE=en
  )
fi
exec runuser -u "$package_test_user" -- env \
  PATH="$PATH" MARKWRITER_BINARY="$MARKWRITER_BINARY" MARKWRITER_PROFILE_DIR="$MARKWRITER_PROFILE_DIR" \
  GITHUB_SHA="${GITHUB_SHA:-}" ImageOS="${ImageOS:-}" ImageVersion="${ImageVersion:-}" GDK_BACKEND=x11 NO_AT_BRIDGE=0 \
  GITHUB_ACTIONS="${GITHUB_ACTIONS:-}" RUNNER_ENVIRONMENT="${RUNNER_ENVIRONMENT:-}" \
  MARKWRITER_ROLLBACK_WORKSPACE="${MARKWRITER_ROLLBACK_WORKSPACE:-}" \
  "${package_desktop_env[@]}" xvfb-run -a dbus-run-session -- bash tools/package-desktop-linux.sh "$@"
