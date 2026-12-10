#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=tools/ubuntu-ci-apt.sh
source "$(dirname "$0")/ubuntu-ci-apt.sh"
prepare_ubuntu_apt
package_driver=webkitgtk-webdriver
if ! apt-cache "${ubuntu_apt_options[@]}" show "$package_driver" >/dev/null 2>&1; then package_driver=webkit2gtk-driver; fi
package_dependencies=(libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev patchelf "$package_driver" xvfb fonts-dejavu-core)
if [[ "${1:-native}" == package ]]; then package_dependencies+=(xdotool openbox dbus-x11 scrot nautilus at-spi2-core python3-pyatspi desktop-file-utils tesseract-ocr); fi
ubuntu_apt install -y --no-install-recommends "${package_dependencies[@]}"
