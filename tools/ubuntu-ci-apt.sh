#!/usr/bin/env bash
# Shared setup for disposable GitHub-hosted Ubuntu 26.04 runners.
ubuntu_archive_sources=/etc/apt/sources.list.d/ubuntu.sources
ubuntu_apt_options=(
  -o "Dir::Etc::sourcelist=$ubuntu_archive_sources" -o Dir::Etc::sourceparts=-
  -o Acquire::Retries=2 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30
)

ubuntu_apt() {
  sudo apt-get "${ubuntu_apt_options[@]}" "$@"
}

prepare_ubuntu_apt() {
  local ID VERSION_ID VERSION_CODENAME architecture archive security keyring indexes pocket component
  if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ]]; then
    echo 'Ubuntu APT setup requires a disposable GitHub-hosted runner' >&2
    return 1
  fi
  # shellcheck source=/dev/null
  source /etc/os-release
  architecture=$(dpkg --print-architecture)
  case "$ID:$VERSION_ID:$VERSION_CODENAME:$architecture" in
    ubuntu:26.04:resolute:amd64)
      archive=https://archive.ubuntu.com/ubuntu
      security=https://security.ubuntu.com/ubuntu ;;
    ubuntu:26.04:resolute:arm64)
      archive=https://ports.ubuntu.com/ubuntu-ports
      security=$archive ;;
    *) echo "Unsupported Ubuntu APT baseline: $ID $VERSION_ID $VERSION_CODENAME $architecture" >&2; return 1 ;;
  esac

  keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg
  if [[ ! -s "$keyring" || $(dpkg-query -W -f='${db:Status-Status}' ubuntu-keyring) != installed ]]; then
    echo 'The runner must supply the Ubuntu archive keyring' >&2
    return 1
  fi

  # The runner can lack its Ubuntu sources. Restore them at the standard path
  # so later installed-package checks can also use ordinary apt commands.
  if [[ -s "$ubuntu_archive_sources" ]]; then
    printf 'Using signed canonical Ubuntu archives in %s\n' "$ubuntu_archive_sources"
  else
    printf 'Restoring missing Ubuntu archive sources in %s\n' "$ubuntu_archive_sources"
  fi
  sudo tee "$ubuntu_archive_sources" >/dev/null <<SOURCES
Types: deb
URIs: $archive
Suites: resolute resolute-updates resolute-backports
Components: main restricted universe multiverse
Architectures: $architecture
Signed-By: $keyring

Types: deb
URIs: $security
Suites: resolute-security
Components: main restricted universe multiverse
Architectures: $architecture
Signed-By: $keyring
SOURCES
  ubuntu_apt -o APT::Update::Error-Mode=any update
  indexes=$(LC_ALL=C apt-cache "${ubuntu_apt_options[@]}" policy)
  for pocket in resolute resolute-updates resolute-security; do
    for component in main universe; do
      if [[ "$indexes" != *"$pocket/$component $architecture Packages"* ]]; then
        printf 'Missing Ubuntu APT index for %s/%s %s\n%s\n' "$pocket" "$component" "$architecture" "$indexes" >&2
        return 1
      fi
    done
  done
  printf 'Verified signed Ubuntu 26.04 APT indexes for %s\n' "$architecture"
}
