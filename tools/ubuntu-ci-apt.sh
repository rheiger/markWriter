#!/usr/bin/env bash
# Shared setup for disposable GitHub-hosted Ubuntu 26.04 runners.
ubuntu_archive_sources=/etc/apt/sources.list.d/ubuntu.sources
ubuntu_fallback_sources=/etc/apt/sources.list.d/markwriter-ubuntu-ci.sources

ubuntu_apt() {
  sudo env LC_ALL=C apt-get "$@"
}

ubuntu_apt_install() {
  local plan
  if ! plan=$(LC_ALL=C apt-get --simulate install "$@" 2>&1); then
    printf '%s\n' "$plan" >&2
    return 1
  fi
  if [[ "$plan" == *'The following packages will be DOWNGRADED:'* ]]; then
    printf '%s\nUbuntu APT preflight rejected a downgrade.\n' "$plan" >&2
    return 1
  fi
  ubuntu_apt -o APT::Get::allow-Downgrades=false install "$@"
}

ubuntu_archive_indexes_ready() {
  local indexes=$1$'\n' index_arch=$2 pocket component
  for pocket in resolute resolute-updates resolute-security; do
    for component in main universe; do
      if [[ "$indexes" != *"o=Ubuntu,a=$pocket,n=resolute,l=Ubuntu,c=$component,b=$index_arch"$'\n'* ]]; then
        return 1
      fi
    done
  done
}

prepare_ubuntu_apt() {
  local ID VERSION_ID VERSION_CODENAME architecture index_arch variants archive security keyring indexes
  local representative=(libfontconfig1 libglib2.0-0t64 libglx0 libselinux1 systemd util-linux)
  if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ]]; then
    echo 'Ubuntu APT setup requires a disposable GitHub-hosted runner' >&2
    return 1
  fi
  # shellcheck source=/dev/null
  source /etc/os-release
  architecture=$(dpkg --print-architecture)
  case "$ID:$VERSION_ID:$VERSION_CODENAME:$architecture" in
    ubuntu:26.04:resolute:amd64|ubuntu:26.04:resolute:arm64) ;;
    *) echo "Unsupported Ubuntu APT baseline: $ID $VERSION_ID $VERSION_CODENAME $architecture" >&2; return 1 ;;
  esac

  keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg
  if [[ ! -s "$keyring" || $(dpkg-query -W -f='${db:Status-Status}' ubuntu-keyring) != installed ]]; then
    echo 'The runner must supply the Ubuntu archive keyring' >&2
    return 1
  fi

  variants=$(apt-config dump APT::Architecture-Variants)
  index_arch=$architecture
  if [[ "$architecture" == amd64 && "$variants" == *'"amd64v3"'* ]]; then
    index_arch=amd64v3
  fi
  printf 'Ubuntu package architecture %s, archive index %s\n%s\n' "$architecture" "$index_arch" "$variants"

  if [[ ! -s "$ubuntu_archive_sources" ]] && command -v cloud-init >/dev/null; then
    timeout 45 cloud-init status --wait || true
  fi
  ubuntu_apt update
  indexes=$(LC_ALL=C apt-cache policy)
  if [[ "$indexes" != *'o=Ubuntu,'* ]]; then
    printf 'Stock APT has no Ubuntu indexes. Installed versions and candidates before fallback:\n'
    LC_ALL=C apt-cache policy "${representative[@]}"
    archive=https://archive.ubuntu.com/ubuntu
    security=https://security.ubuntu.com/ubuntu
    if [[ -s /etc/apt/apt-mirrors.txt ]]; then
      archive=mirror+file:/etc/apt/apt-mirrors.txt
      security=$archive
    fi
    printf 'Restoring Ubuntu archive indexes in %s using %s\n' "$ubuntu_fallback_sources" "$archive"
    # APT must inherit the runner's configured architectures and variants.
    sudo tee "$ubuntu_fallback_sources" >/dev/null <<SOURCES
Types: deb
URIs: $archive
Suites: resolute resolute-updates resolute-backports
Components: main restricted universe multiverse
Signed-By: $keyring

Types: deb
URIs: $security
Suites: resolute-security
Components: main restricted universe multiverse
Signed-By: $keyring
SOURCES
    ubuntu_apt -o "Dir::Etc::sourcelist=$ubuntu_fallback_sources" -o Dir::Etc::sourceparts=- \
      -o APT::Update::Error-Mode=any update
    indexes=$(LC_ALL=C apt-cache policy)
  else
    echo 'Using existing Ubuntu package sources from the runner'
  fi

  LC_ALL=C apt-cache policy "${representative[@]}"
  if ! ubuntu_archive_indexes_ready "$indexes" "$index_arch"; then
    printf 'Missing required Ubuntu 26.04 indexes for %s\n%s\n' "$index_arch" "$indexes" >&2
    return 1
  fi
  printf 'Verified Ubuntu 26.04 APT indexes for %s\n' "$index_arch"
}
