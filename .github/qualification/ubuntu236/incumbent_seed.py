"""Expose the native explicit-choice switch when Text Editor is the effective fallback."""
import os
from pathlib import Path

MOUSEPAD = 'org.xfce.mousepad.desktop'
VERSION = '0.7.0-1'
LAUNCHER = Path('/usr/share/applications')/MOUSEPAD
LAUNCHER_SHA256 = '07d42e90bce58b2642ebfd15a11249923bfecd3f628623af2a7af34deaa92220'
LAUNCH_COMMAND = 'mousepad %U'


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def displace_text_default(visible, window, path, raw, sentinel, label, initial):
    check(os.environ.get('MARKWRITER_SYNTHETIC_X11') == '1' and os.getuid() != 0 and os.environ.get('DISPLAY')
          and visible.root.name in ('incumbent','visible-existing'),
          'Alternate editor selection requires the ordinary isolated incumbent profile')
    check(not initial['explicit'] and visible.choice() == initial,
          'Incumbent preseed requires the same fresh explicit-empty preference snapshot')
    if initial['effective'] != visible.TEXT:
        visible.record(label, {'used':False, 'initialChoice':initial})
        return

    mtime = path.stat().st_mtime_ns
    check(path.read_bytes() == raw, 'Wrong synthetic fixture before alternate editor selection')
    version = visible.run('dpkg-query', '-W', '-f=${Version}', 'mousepad:amd64')
    check(version == VERSION, 'Wrong runner Mousepad package version')
    check(LAUNCHER.is_file() and not LAUNCHER.is_symlink(), 'Missing distro Mousepad launcher')
    launcher_sha = visible.digest(LAUNCHER.read_bytes())
    check(launcher_sha == LAUNCHER_SHA256, 'Distro Mousepad launcher bytes differ')
    app = visible.hosted.Gio.DesktopAppInfo.new(MOUSEPAD)
    check(app is not None and app.get_id() == MOUSEPAD and app.get_filename() == str(LAUNCHER) and
          app.get_display_name() == 'Mousepad' and app.get_commandline() == LAUNCH_COMMAND,
          'Exact ordinary Mousepad desktop registration is unavailable')
    # The packaged %U launcher receives the local file URI. GIO's %f/%F predicate is separate.
    check(app.supports_uris(), 'Exact Mousepad URI launcher is unavailable')
    consent = visible.chooser(window, path, label, 'Mousepad', True)
    check((consent['fixture'],consent['app'],consent['persistent']) == (path.name,'Mousepad',True) and
          [state['checked'] for state in consent['switches']][-2:] == [False,True],
          'Alternate editor did not receive a visible explicit choice')
    current = visible.wait('Mousepad active for fixture', lambda: visible.foreground_title(path.name), 40)
    pid = int(visible.run('xdotool', 'getwindowpid', current))
    check(pid > 0, 'Alternate foreground editor lacked an owned process')
    image = visible.process_image(pid,'/usr/bin/mousepad')
    frame = visible.editor_frame(label, sentinel, current)
    selected = visible.expect_choice(MOUSEPAD,MOUSEPAD)
    visible.close({'window':current, 'pid':pid})
    check(path.read_bytes() == raw and path.stat().st_mtime_ns == mtime, 'Alternate editor changed the synthetic fixture')
    check(visible.expect_choice(MOUSEPAD,MOUSEPAD) == selected, 'Closing the alternate editor changed the preference')
    visible.record(label, {'used':True, 'initialChoice':initial, 'choice':selected, 'consent':consent,
                           'packageVersion':version, 'launcherSha256':launcher_sha, 'opened':{'fixture':path.name,'pid':pid,'window':current,
                           'contentSha256':visible.digest(raw),'frameSha256':visible.digest(frame.read_bytes()),**image}})
