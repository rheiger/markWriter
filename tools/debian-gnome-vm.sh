#!/usr/bin/env bash
# Run on a disposable amd64 CI host with QEMU, KVM and cloud-localds.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
mkdir -p "${evidence:?Supply the evidence directory}"
evidence=$(realpath -e "$evidence")
root=$(cd "$(dirname "$0")/.." && pwd)
test "$(git -C "$root" rev-parse HEAD)" = "$GITHUB_SHA"
vm=$(mktemp -d "$RUNNER_TEMP/markwriter-debian-vm.XXXXXX")
image=debian-13-generic-amd64-20261209-2687.qcow2
image_sha512=57c43b80ddfa1d097bbc97d4cade1b13e6804bbd292e529354a5abe492e43a4f9b215f38ec6229cd517621caa2970fba7905a3df5b7869de26faa42e5ad77795
curl --fail --location --retry 3 -o "$vm/$image" "https://cloud.debian.org/images/cloud/trixie/20261209-2687/$image"
(
  cd "$vm"
  printf '%s  %s\n' "$image_sha512" "$image" | sha512sum --check
)
qemu-img create -f qcow2 -b "$vm/$image" -F qcow2 "$vm/desktop.qcow2" 16G
ssh-keygen -q -t ed25519 -N '' -f "$vm/ssh_key"
cat > "$vm/user-data" <<EOF
#cloud-config
users:
  - name: mwqual
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - $(cat "$vm/ssh_key.pub")
EOF
printf 'instance-id: markwriter-debian-gnome\nlocal-hostname: mw-gnome\n' > "$vm/meta-data"
cloud-localds "$vm/seed.img" "$vm/user-data" "$vm/meta-data"
ssh_options=(-i "$vm/ssh_key" -o BatchMode=yes -o ConnectTimeout=3 -o LogLevel=ERROR
  -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$vm/known_hosts")
ssh_guest() { ssh "${ssh_options[@]}" -p 40222 mwqual@127.0.0.1 "$@"; }
scp_guest() { scp "${ssh_options[@]}" -P 40222 "$@"; }
cleanup() {
  if [[ -f "$vm/pid" ]]; then
    scp_guest -r mwqual@127.0.0.1:evidence/. "$evidence/" || true
    kill "$(cat "$vm/pid")" || true
  fi
}
trap cleanup EXIT
qemu-system-x86_64 -accel kvm -cpu host -m 6G -smp 3 -display none -vga virtio \
  -drive "file=$vm/desktop.qcow2,if=virtio,format=qcow2" \
  -drive "file=$vm/seed.img,if=virtio,format=raw,readonly=on" \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:40222-:22 \
  -serial "file:$evidence/vm-console.log" -pidfile "$vm/pid" -daemonize
for _ in {1..60}; do
  if ssh_guest true; then break; fi
  sleep 2
done
ssh_guest 'cloud-init status --wait && mkdir -p fixture evidence'
printf 'source=%s\nimage=%s\nimageSha512=%s\n' "$GITHUB_SHA" "$image" "$image_sha512"

# Run the caller's desktop checks in this same login session after GNOME starts.
run_gnome_guest() {
  {
    cat <<'GUEST'
set -o pipefail
cat /etc/os-release /etc/apt/sources.list.d/*.sources
uname -m
test "$(dpkg --print-architecture)" = amd64
sudo apt-get -o Acquire::Retries=3 update
sudo env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install --no-install-recommends -y \
  gnome-core gdm3 gnome-session-xsession xserver-xorg dbus-user-session xdotool imagemagick
sudo tee /etc/gdm3/daemon.conf >/dev/null <<'GDM'
[daemon]
WaylandEnable=false
AutomaticLoginEnable=true
AutomaticLogin=mwqual
GDM
sudo systemctl restart gdm3
for _ in {1..60}; do
  if pgrep -u "$(id -u)" -x gnome-shell >/dev/null; then break; fi
  sleep 2
done
shell_pid=$(pgrep -u "$(id -u)" -x gnome-shell)
while IFS= read -r -d '' entry; do
  case ${entry%%=*} in
    DISPLAY|XAUTHORITY|XDG_CURRENT_DESKTOP|XDG_SESSION_TYPE|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS) export "$entry" ;;
  esac
done < "/proc/$shell_pid/environ"
test "$XDG_CURRENT_DESKTOP" = GNOME
test "$XDG_SESSION_TYPE" = x11
session=$(loginctl list-sessions --no-legend | awk '$3 == "mwqual" && $4 == "seat0" { print $1 }')
loginctl show-session "$session" --property=Name,Seat,Type,Desktop,Active,Remote
dpkg-query -W gnome-shell gdm3 nautilus
tar -C "$HOME/fixture" -xf "$HOME/fixture/source.tar"
GUEST
    cat
  } | ssh_guest 'bash -se'
}
