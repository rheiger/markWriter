#!/bin/bash
# Real Nautilus gestures and exact editor lifecycle in two disposable runner accounts.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/hosted-common.sh" "$@"
previous=$(asset editor baseline)
candidate=$(asset editor candidate)
previous_elf=$(inner_pin editor baseline)
candidate_elf=$(inner_pin editor candidate)
assert_package "$previous" mark-writer 2.35.10
assert_package "$candidate" mark-writer 2.36.12
for command in ip jq python3 xdotool scrot tesseract timeout xvfb-run runuser unshare dbus-run-session openbox; do command -v "$command"; done
dpkg-query -W nautilus gnome-text-editor libwebkit2gtk-4.1-0 openbox xvfb > "$evidence/runtime.txt"
[[ $(state mark-writer) = absent && ! -e /usr/bin/markwriter && ! -e /usr/share/applications/MarkWriter.desktop ]]
work=$(mktemp -d /tmp/markwriter-ubuntu-files.XXXXXXXX)
chmod 0755 "$work"
phase=preflight
roles=(unselected incumbent)
accounts=()
cleanup() {
  rc=$?
  set +e
  printf 'exit=%s phase=%s package=%s\n' "$rc" "$phase" "$(state mark-writer)" > "$evidence/exit-status.txt"
  for index in "${!accounts[@]}"; do
    account=${accounts[$index]}
    role=${roles[$index]}
    for profile in "$role" "visible-$([[ $role = incumbent ]] && echo existing || echo fresh)"; do
      from="$work/$account/$profile"
      if sudo test -d "$from/evidence"; then
        mkdir "$evidence/$profile"
        sudo cp -R -- "$from/evidence" "$evidence/$profile/evidence"
        if sudo test -d "$from/chooser-fixtures"; then sudo cp -R -- "$from/chooser-fixtures" "$evidence/$profile/"; fi
        if sudo test -d "$from/lifecycle-fixtures"; then sudo cp -R -- "$from/lifecycle-fixtures" "$evidence/$profile/"; fi
        sudo chown -R "$(id -u):$(id -g)" "$evidence/$profile"
      fi
    done
  done
  # The runner is disposable. Retain the final installed package state in the receipt.
  sudo rm -rf -- "$work"
}
trap cleanup EXIT
kit="$work/kit"
mkdir -m 755 "$kit"
for script in chooser.py hosted-tools.py verify-chooser.py; do
  path="$input/chooser/$script"
  test -f "$path"
  test ! -L "$path"
  sha=$(jq -er --arg script "chooser/$script" '.files[$script].sha256' "$metadata")
  printf '%s  %s\n' "$sha" "$path" | sha256sum --check
  install -m 644 "$path" "$kit/$script"
done
for script in files-lifecycle.py incumbent_seed.py visible_body.py x11-session.sh; do install -m 644 "$here/$script" "$kit/$script"; done
# Keep the source chooser pinned and apply the reviewed title/preseed/body overlay to the isolated copy.
python3 -B - "$kit/chooser.py" <<'PY_TITLE'
from pathlib import Path
import sys

p = Path(sys.argv[1])
src = p.read_text()
for old, new in [
    ('r".*Open (?:File|Items).*"', 'r"Open (?:File|Items)"'),
    ('xwin+width//2-180,ywin+12,360,57', 'xwin+width//2-80,ywin+27,160,38'),
    ('import pyatspi',
     'import pyatspi\nfrom incumbent_seed import displace_text_default\nfrom visible_body import body_ocr'),
    ('    incumbent=chooser(window,a[0],"initial-incumbent","Text Editor",True)',
     '    displace_text_default(sys.modules[__name__], window, *a[:3], "initial-incumbent-preseed", initial)\n'
     '    incumbent=chooser(window,a[0],"initial-incumbent","Text Editor",True)'),
    ('''        with Image.open(probe) as image:
            image.crop((x,y,x+w,y+h)).resize((2*w,2*h)).save(crop)
        text=ocr(crop)
        return text if sentinel.lower() in re.sub(r"[^A-Za-z0-9]","",text).lower() else None''',
     '''        variants=evidence/f"{label}-ocr-variants.json"
        text=body_ocr(run,probe,crop,(x,y,w,h),sentinel,variants)
        assert run("xdotool","getactivewindow")==window
        return text'''),
]:
    if src.count(old) != 1:
        raise SystemExit("Unexpected Files chooser title observer")
    src = src.replace(old, new)
compile(src, str(p), 'exec')
p.write_text(src)
PY_TITLE
diff -u "$input/chooser/chooser.py" "$kit/chooser.py" > "$evidence/title-observer.patch" || test "$?" = 1
sha256sum "$kit/chooser.py" > "$evidence/title-observer.sha256"
for suffix in a b; do
  account="mwqual${suffix}${GITHUB_RUN_ID:?}"
  [[ $account =~ ^mwqual[ab][0-9]+$ ]]
  if id "$account" >/dev/null 2>&1; then
    echo 'Synthetic hosted account already exists' >&2
    exit 2
  fi
  sudo useradd -m -U -d "$work/$account" -s /bin/bash "$account"
  accounts+=("$account")
done
run_ui() {
  local account=$1 mode=$2 version=$3 elf=$4
  sudo unshare --net runuser -u "$account" -- env -i PATH=/usr/bin:/bin HOME="$work/$account" USER="$account" LOGNAME="$account" \
    MARKWRITER_SYNTHETIC_X11=1 EXPECTED_ORDINARY_USER="$account" PACKAGE_VERSION="$version" CANDIDATE_ELF_SHA256="$elf" \
    CANDIDATE_SOURCE="$expected_source" bash "$kit/x11-session.sh" "$mode" "$phase" "$kit" 2>&1 | tee "$evidence/$phase-$mode.log"
}
observe() {
  local version=$1 elf=$2
  test "$(state mark-writer)" = "$version"
  if [[ $version = absent ]]; then
    test ! -e /usr/bin/markwriter
    test ! -e /usr/share/applications/MarkWriter.desktop
  else
    test "$(digest /usr/bin/markwriter)" = "$elf"
  fi
  printf '%s\t%s\t%s\n' "$phase" "$version" "$elf" >> "$evidence/package-phases.tsv"
  run_ui "${accounts[0]}" unselected "$version" "$elf"
  run_ui "${accounts[1]}" incumbent "$version" "$elf"
}
install_deb() {
  sudo /usr/bin/dpkg --install "$1" 2>&1 | tee "$evidence/$phase-install.log"
}
phase=before
observe absent ''
phase=baseline
install_deb "$previous"
observe 2.35.10 "$previous_elf"
phase=upgraded
install_deb "$candidate"
observe 2.36.12 "$candidate_elf"
phase=rolled-back
install_deb "$previous"
observe 2.35.10 "$previous_elf"
phase=candidate-return
install_deb "$candidate"
observe 2.36.12 "$candidate_elf"
phase=removed
sudo /usr/bin/dpkg --remove mark-writer 2>&1 | tee "$evidence/$phase-install.log"
observe absent ''
phase=reinstalled
install_deb "$candidate"
observe 2.36.12 "$candidate_elf"
phase=visible-candidate
run_ui "${accounts[0]}" visible-fresh 2.36.12 "$candidate_elf"
run_ui "${accounts[1]}" visible-existing 2.36.12 "$candidate_elf"
phase=complete
