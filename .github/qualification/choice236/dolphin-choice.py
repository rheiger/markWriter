"""Observe real Dolphin/KIO gestures in a disposable X11 session."""
import configparser
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

MIME = 'text/markdown'
KATE = 'org.kde.kate.desktop'
MARK = 'MarkWriter.desktop'
APPS = {'Kate': '/usr/bin/kate', 'MarkWriter': '/usr/bin/markwriter'}
DOLPHIN = "/usr/bin/dolphin"
FIXTURES = (('a-cold-md','AlphaCold.md','VisibleDolphinAlpha42'), ('b-warm-markdown','BetaWarm.markdown','VisibleDolphinBeta42'),
            ('c-cold-markdown','GammaCold.markdown','VisibleDolphinGamma42'), ('d-warm-md','DeltaWarm.md','VisibleDolphinDelta42'))


def check(value, message):
    if not value:
        raise RuntimeError(message)


def command(*args, timeout=7):
    return subprocess.check_output(args, text=True, timeout=timeout, stderr=subprocess.DEVNULL).strip()


def stamp(raw):
    return sha256(raw).hexdigest()


def wait(label, function, seconds=15):
    until = time.monotonic()+seconds
    while time.monotonic() < until:
        try:
            value = function()
            if value:
                return value
        except (OSError, LookupError, subprocess.CalledProcessError, subprocess.TimeoutExpired, json.JSONDecodeError):
            pass
        time.sleep(.25)
    raise RuntimeError('Timed out waiting for '+label)


def explicit_choices(paths):
    result = {}
    for path in paths:
        parser = configparser.ConfigParser(interpolation=None, strict=False)
        parser.read(path)
        value = parser.get('Default Applications', MIME, fallback='')
        if value:
            result[str(path)] = [item for item in value.split(';') if item]
    return result


def compact(value):
    return ' '.join((value or '').replace('&','').split()).casefold()


def process(pid):
    folder = Path('/proc')/str(pid)
    if folder.stat().st_uid != os.getuid():
        return None
    fields = (folder/'stat').read_text().rsplit(') ',1)[1].split()
    if fields[0] in ('Z','X'):
        return None
    return {'pid': pid, 'startTick': fields[19], 'exe': os.readlink(folder/'exe')}


def workspace_observation(path, raw, workspace):
    state = json.loads(workspace.read_bytes())
    document = next((doc for doc in state['documents'] if doc['id'] == state['activeId'] and doc.get('path') == str(path)), None)
    if document is None:
        return None
    check(document['content'].encode() == raw and document['savedContent'].encode() == raw and document['isDirty'] is False,
          'MarkWriter active owner, body or saved text differs')
    return document['id']


class Observer:
    def __init__(self, root, evidence, expected_elf, ats, gio):
        self.root, self.evidence, self.expected_elf, self.ats, self.gio = root, evidence, expected_elf, ats, gio
        self.phase = 'preflight'
        self.dolphin = None

    def emit(self, record):
        with (self.evidence/'events.ndjson').open('a') as stream:
            stream.write(json.dumps({'phase': self.phase, **record})+'\n')

    def screen(self, label, window=None):
        path = self.evidence/(label+'.png')
        check(not path.exists(), 'Evidence screenshot already exists')
        argv = ['scrot'] + (['--window',window] if window else []) + [str(path)]
        command(*argv)
        return path, stamp(path.read_bytes())

    def preference(self, expected=None):
        config = Path(os.environ['XDG_CONFIG_HOME'])
        data = Path(os.environ['XDG_DATA_HOME'])/'applications'
        paths = sorted(config.glob('*mimeapps.list')) + sorted(data.glob('*mimeapps.list'))
        personal = explicit_choices(paths)
        explicit = sorted({apps[0] for apps in personal.values()})
        app = self.gio.AppInfo.get_default_for_type(MIME, False)
        effective = app.get_id() if app else None
        check(explicit == ([expected] if expected else []), 'Wrong explicit per-user Markdown choice')
        if expected:
            check(effective == expected, 'Effective Markdown choice differs from user choice')
        self.emit({'preference': {'explicit': explicit, 'effective': effective,
                                 'configDigests': {path.name: stamp(path.read_bytes()) for path in paths}}})
        return personal

    def nodes(self):
        desktop = self.ats.Registry.getDesktop(0)
        queue = [app for app in desktop if app.get_process_id() == self.dolphin.pid]
        visited = 0
        while queue:
            node = queue.pop()
            visited += 1
            check(visited <= 1400, 'Accessibility inspection exceeded the expected Dolphin tree')
            try:
                queue.extend(node)
                if node.getState().contains(self.ats.STATE_SHOWING):
                    yield node
            except (LookupError, RuntimeError, NotImplementedError):
                continue

    def find(self, label, roles, pattern):
        def unique():
            rows = [node for node in self.nodes() if node.getRoleName() in roles and re.fullmatch(pattern, compact(node.name))]
            if len(rows) == 1:
                return rows[0]
        return wait(label, unique)

    def click(self, node, button='1', repeat='1'):
        x,y,w,h = node.queryComponent().getExtents(self.ats.DESKTOP_COORDS)
        check(0 <= x < 1440 and 0 <= y < 900 and w > 0 and h > 0 and x+w <= 1440 and y+h <= 900,
              'Accessible gesture target lies outside the synthetic X11 display')
        base = ('xdotool','mousemove','--sync',str(x+w//2),str(y+h//2))
        command(*base, 'click','--repeat',repeat,'--delay','100',button)

    def owned_window(self, wid, app, pid=None):
        if not wid.isdecimal() or int(wid) <= 0:
            return None
        window_pid = int(command('xdotool','getwindowpid',wid))
        if pid is not None and window_pid != pid:
            return None
        ident = process(window_pid)
        if ident and ident['exe'] == app:
            return {'window':wid, 'title':command('xdotool','getwindowname',wid), **ident}

    def window(self, app, fixture=None):
        wid = command('xdotool','getactivewindow')
        owned = self.owned_window(wid,app)
        if owned and (fixture is None or fixture in owned['title']):
            return owned

    def find_dolphin_window(self, folder):
        pid = self.dolphin.pid
        check(self.dolphin.poll() is None, 'Owned Dolphin process exited before its window was mapped')
        visible = command('xdotool','search','--onlyvisible','--pid',str(pid)).splitlines()
        matching = []
        for wid in dict.fromkeys(visible):
            try:
                owned = self.owned_window(wid,DOLPHIN,pid)
            except (FileNotFoundError, subprocess.CalledProcessError):
                continue
            if owned and folder in owned['title']:
                matching.append(owned)
        if len(matching) == 1:
            return matching[0]

    def open_dolphin(self, path):
        with (self.evidence/'dolphin.log').open('a') as log:
            self.dolphin = subprocess.Popen([DOLPHIN,'--new-window','--select',str(path)], stdout=log, stderr=log)
        owned = wait('mapped file window of the owned Dolphin process', lambda: self.find_dolphin_window(path.parent.name))
        command('xdotool','windowactivate','--sync',owned['window'])
        def foreground():
            window = self.window(DOLPHIN,path.parent.name)
            return window if window == owned else None
        self.emit({'ownedDolphinWindow':wait('activated exact Dolphin window', foreground, 8)})
        return self.find('selected synthetic Dolphin file', {'list item','tree item','table cell','icon'}, re.escape(compact(path.name)))

    def chooser(self, row, app, persistent, apply=True):
        self.click(row,'3')
        self.screen(self.phase+'-context')
        menu = self.find('Dolphin Open With entry', {'menu','menu item'}, r'open with(?:…|\.\.\.)?')
        submenu = compact(menu.name) == 'open with'
        self.click(menu)
        if submenu:
            self.click(self.find('Dolphin Other Application', {'menu item'}, r'other application(?:…|\.\.\.)?'))
        def observed_chooser():
            window = self.window(DOLPHIN)
            return window if (window and window['pid'] == self.dolphin.pid and compact(window['title']) in ('open with','choose application')) else None
        dialog = wait('owned Dolphin chooser window', observed_chooser)
        checkbox = self.find('remember association checkbox', {'check box'}, r'remember application association .*')
        check(not checkbox.getState().contains(self.ats.STATE_CHECKED), 'Chooser initially remembered an association')
        command('xdotool','type','--clearmodifiers',app)
        candidate = self.find('registered application result', {'tree item','table cell','list item'}, re.escape(compact(app)))
        self.click(candidate)
        wait('application selection', lambda: candidate.getState().contains(self.ats.STATE_SELECTED) or candidate.getState().contains(self.ats.STATE_FOCUSED))
        if persistent:
            self.click(checkbox)
            wait('checked remember state', lambda: checkbox.getState().contains(self.ats.STATE_CHECKED))
        check(checkbox.getState().contains(self.ats.STATE_CHECKED) is persistent, 'Wrong remember state before confirmation')
        _, frame = self.screen(self.phase+'-dialog')
        self.emit({'chooser': {'application': app, 'rememberBefore': False, 'rememberAtConfirmation': persistent,
                               'window': dialog['window'], 'pid': dialog['pid'], 'frameSha256': frame}})
        if apply:
            self.click(self.find('Open With OK', {'push button'}, r'ok'))
        else:
            command('xdotool','key','Escape')
            wait('actual chooser dismissal',lambda: not observed_chooser())

    def body(self, app, path, raw, sentinel):
        seen = wait(app+' foreground and filename', lambda: self.window(APPS[app],path.name),40)
        if app == 'MarkWriter':
            check(stamp((Path('/proc')/str(seen['pid'])/'exe').read_bytes()) == self.expected_elf, 'Running ELF differs from admitted bytes')
            workspace = Path(os.environ['MARKWRITER_PROFILE_DIR'])/'workspace.json'
            seen['owner'] = wait('active MarkWriter document workspace',lambda: workspace_observation(path,raw,workspace),25)
        crop = self.evidence/(self.phase+'-body-last.png')
        def visible_body():
            command('scrot','--overwrite','--window',seen['window'],str(crop))
            text = command('tesseract',str(crop),'stdout','--psm','11',timeout=9)
            return sentinel.casefold() in re.sub(r'[^a-zA-Z0-9]','',text).casefold()
        wait('foreground editor body', visible_body, 22)
        candidate = stamp(crop.read_bytes())
        crop.rename(self.evidence/(self.phase+'-body.png'))
        check(self.window(APPS[app],path.name) == {key:value for key,value in seen.items() if key != 'owner'}, 'Editor foreground changed during capture')
        seen.update({'fixture':path.name,'contentSha256':stamp(raw),'frameSha256':candidate})
        self.emit({'editor':seen})
        return seen

    def close(self, editor):
        command('xdotool','windowactivate','--sync',editor['window'],'key','alt+F4')
        def ended():
            try:
                return process(editor['pid']) is None
            except FileNotFoundError:
                return True
        wait('ordinary editor exit',ended,25)
        self.emit({'closedEditor': {'pid': editor['pid'], 'startTick': editor['startTick']}})

    def failure(self):
        if (self.evidence/'first-failure.png').exists():
            return
        try:
            self.screen('first-failure')
        except Exception:
            pass
        for args in (('xprop','-root','_NET_SUPPORTING_WM_CHECK','_NET_ACTIVE_WINDOW','_NET_CLIENT_LIST'),
                     ('xdotool','getactivewindow')):
            try:
                self.emit({'x11Command':list(args),'output':command(*args)})
            except (OSError, subprocess.SubprocessError):
                pass
        if self.dolphin and self.dolphin.poll() is None:
            try:
                self.emit({'dolphinPid': self.dolphin.pid,
                           'visibleWindowIds': command('xdotool','search','--onlyvisible','--pid',str(self.dolphin.pid)).splitlines()})
            except (OSError, subprocess.SubprocessError):
                pass
            try:
                self.emit({'visibleWidgets': [[node.getRoleName(),(node.name or '')[:100]] for node in list(self.nodes())[:140]]})
            except Exception:
                pass

    def dispatch(self, label, fixture, app, choice=None, close=True):
        self.phase = label
        path, raw, sentinel, _ = fixture
        try:
            row = self.open_dolphin(path)
            if choice is None:
                self.click(row, repeat='2')
                self.emit({'gesture':'Dolphin double-click'})
            else:
                self.chooser(row,app,choice)
            observed = self.body(app,path,raw,sentinel)
            if close:
                self.close(observed)
            return observed
        except Exception:
            self.failure()
            raise
        finally:
            if self.dolphin and self.dolphin.poll() is None:
                self.dolphin.terminate()
                self.dolphin.wait(timeout=10)

    def run(self, mode):
        check(self.ats.Registry.getDesktop(0) is not None, 'Missing disposable AT-SPI desktop')
        check(self.gio.DesktopAppInfo.new(MARK) is not None and self.gio.DesktopAppInfo.new(KATE) is not None,
              'Admitted editor registrations missing')
        fixtures = []
        for folder, name, sentinel in FIXTURES:
            path = self.root/folder/name
            path.parent.mkdir()
            raw = f'# Synthetic document\n\n{sentinel}\n'.encode()
            path.write_bytes(raw)
            mime = self.gio.File.new_for_path(str(path)).query_info('standard::content-type',0,None).get_content_type()
            check(mime == MIME,'Unexpected Markdown MIME type')
            fixtures.append((path,raw,sentinel,path.stat().st_mtime_ns))
        a,b,c,d = fixtures
        self.preference()
        if mode == 'inventory':
            self.phase = 'inventory'
            try:
                self.chooser(self.open_dolphin(a[0]), 'MarkWriter', False, apply=False)
                self.preference()
            except Exception:
                self.failure()
                raise
            finally:
                if self.dolphin:
                    self.dolphin.terminate()
                    self.dolphin.wait(timeout=10)
            return {'status':'inventory-only'}
        self.dispatch('select-incumbent',a,'Kate',choice=True)
        initial = self.preference(KATE)
        self.dispatch('one-time',a,'MarkWriter',choice=False)
        check(self.preference(KATE) == initial,'One-time Open With changed the incumbent')
        self.dispatch('incumbent-still-default',b,'Kate')
        self.dispatch('opt-in',b,'MarkWriter',choice=True)
        self.preference(MARK)
        cold_starts = []
        for label, first, second in [('md-first',a,b),('markdown-first',c,d)]:
            cold = self.dispatch(label+'-cold',first,'MarkWriter',close=False)
            warm = self.dispatch(label+'-warm',second,'MarkWriter',close=False)
            check((cold['pid'],cold['startTick']) == (warm['pid'],warm['startTick']) and cold['owner'] != warm['owner'],
                  'Warm dispatch did not retain process and change owner')
            self.close(warm)
            cold_starts.append((cold['pid'],cold['startTick']))
        check(cold_starts[0] != cold_starts[1],'Opposite extension cold starts reused one process')
        self.dispatch('restore-incumbent',c,'Kate',choice=True)
        self.preference(KATE)
        self.dispatch('restored-md',a,'Kate')
        self.dispatch('restored-markdown',b,'Kate')
        self.preference(KATE)
        for path,raw,_,mtime in fixtures:
            check(path.read_bytes() == raw and path.stat().st_mtime_ns == mtime,'Fixture bytes or mtime changed')
        return {'status':'passed','fixtures':[{'name':p.name,'sha256':stamp(raw),'mtimeNs':mtime} for p,raw,_,mtime in fixtures]}


def main():
    mode, expected_elf = sys.argv[1:]
    root = Path(os.environ['MW_DOLPHIN_ROOT']).resolve()
    evidence = Path(os.environ['MW_DOLPHIN_EVIDENCE']).resolve()
    check(mode in ('inventory','lifecycle') and os.getuid() != 0 and root.name.startswith('mw-dolphin-choice.'), 'Require the synthetic hosted settings')
    check(root.parent == evidence.parent or root.parent in evidence.parents, 'Expected a dedicated runner evidence directory')
    check(os.environ.get('DISPLAY') and os.environ.get('DBUS_SESSION_BUS_ADDRESS') and os.environ.get('XDG_SESSION_TYPE') == 'x11', 'Missing disposable X11/D-Bus session')
    check(all(root in Path(os.environ[name]).resolve().parents for name in ('HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME','MARKWRITER_PROFILE_DIR')), 'Profile points outside synthetic root')
    check(not Path(os.environ['XDG_CONFIG_HOME']).joinpath('mimeapps.list').exists(), 'Expected an unselected synthetic profile')
    import pyatspi
    from gi.repository import Gio
    observer = Observer(root,evidence,expected_elf,pyatspi,Gio)
    try:
        result = observer.run(mode)
    except Exception as error:
        observer.failure()
        observer.emit({'failure':type(error).__name__})
        raise
    with (evidence/'result.json').open('x') as stream:
        json.dump({'platform':'Ubuntu 26.04 amd64 Dolphin/KIO Xvfb/Openbox', 'elfSha256':expected_elf, **result},stream,indent=2)
        stream.write('\n')


if __name__ == '__main__':
    main()
