"""Observe real Dolphin/KIO gestures in a disposable X11 session."""
import configparser
import csv
from collections import defaultdict
from hashlib import sha256
import json
from io import StringIO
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
CHOOSER_TITLES = {'open with','choose application','open with — dolphin','choose application — dolphin'}
BUTTON_ROLES = {'button','push button'}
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


def pointer_position():
    raw = command('xdotool','getmouselocation','--shell',timeout=1)
    matches = re.findall(r'(?m)^([XY])=(-?[0-9]+)$',raw)
    positions = dict(matches)
    if sorted(axis for axis, _ in matches) == ['X','Y']:
        return int(positions['X']),int(positions['Y'])


def move_pointer(point):
    x,y = point
    check(0 <= x < 1440 and 0 <= y < 900,'Pointer target lies outside the synthetic X11 display')
    # A synchronous xdotool move can wait for coordinate change at an already reached point.
    command('xdotool','mousemove',str(x),str(y),timeout=2)
    wait(f'pointer at {x},{y}',lambda: pointer_position() == point,3)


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


def label_point(tsv, popup, pattern, scale=3):
    """Return the one exact recognized row's point in absolute X11 screen coordinates."""
    px,py,width,height = popup
    if not (0 <= px < 1440 and 0 <= py < 900 and 0 < width <= 600 and 0 < height <= 650 and
            px+width <= 1440 and py+height <= 900):
        raise ValueError('Popup bounds are outside the admitted desktop region')
    groups = defaultdict(list)
    for word in csv.DictReader(StringIO(tsv),delimiter='\t'):
        if word['level'] == '5' and word['text'].strip():
            groups[tuple(word[field] for field in ('page_num','block_num','par_num','line_num'))].append(word)
    matches = []
    for items in groups.values():
        row = ' '.join(word['text'].strip() for word in items).casefold()
        # Tesseract can split a terminal ellipsis into several TSV words.
        row = re.sub(r' *\. *\. *\.$', '...', row)
        row = re.sub(r' +…$', '…', row)
        if not re.fullmatch(pattern,row):
            continue
        # The first label words are sufficient for the gesture. Avoid centering on a remote arrow/shortcut.
        words = items[:2]
        if len(words) != 2 or any(float(word['conf']) < 60 for word in words):
            continue
        left, top = min(int(word['left']) for word in words), min(int(word['top']) for word in words)
        right = max(int(word['left'])+int(word['width']) for word in words)
        bottom = max(int(word['top'])+int(word['height']) for word in words)
        if 0 <= left < right <= width*scale and 0 <= top < bottom <= height*scale:
            matches.append((px+(left+right)//(2*scale),py+(top+bottom)//(2*scale),row))
    if not matches:
        return None
    if len(matches) > 1:
        raise RuntimeError('Ambiguous exact OCR menu row')
    return matches[0]


def xids(raw):
    return {str(int(identifier,16)) for identifier in re.findall(r'(?m)^ +((?:0x)[0-9a-fA-F]+) ',raw)}


def window_links(raw):
    links = {}
    for line in raw.splitlines():
        match = re.match(r'^(WM_TRANSIENT_FOR|WM_CLIENT_LEADER)\(WINDOW\).*?window id # (0x[0-9a-fA-F]+)',line)
        if match and int(match[2],16):
            links[match[1]] = str(int(match[2],16))
    return links


def popup_bounds(raw):
    if not re.search(r'Map State: IsViewable\b',raw):
        return None
    values = []
    for key in ('Absolute upper-left X','Absolute upper-left Y','Width','Height'):
        match = re.search(r'(?m)^ +'+key+r': +(-?\d+)$',raw)
        if not match:
            return None
        values.append(int(match[1]))
    x,y,w,h = values
    if 0 <= x < 1440 and 0 <= y < 900 and 40 <= w <= 600 and 18 <= h <= 650 and x+w <= 1440 and y+h <= 900:
        return tuple(values)


def cancel_completed(owned_visible, former_dialog, original_window, active):
    return (former_dialog != original_window and former_dialog not in owned_visible and
            original_window in owned_visible and active == original_window)


def body_ocr(frame, scaled, transcript, sentinel):
    from PIL import Image
    with Image.open(frame) as image:
        check(0 < image.width <= 1440 and 0 < image.height <= 900, 'Editor screenshot falls outside the isolated display')
        rgb = image.convert('RGB')
        for factor, method in ((2, Image.Resampling.BILINEAR), (3, Image.Resampling.BICUBIC)):
            rgb.resize((image.width*factor,image.height*factor),method).save(scaled)
            text = command('tesseract',str(scaled),'stdout','--psm','11',timeout=9)
            transcript.write_text(text+'\n')
            if any(sentinel.casefold() in re.sub(r'[^a-zA-Z0-9]','',line).casefold() for line in text.splitlines()):
                return {'scale':factor,'resampling':method.name.lower()}


def fresh_mime_default():
    # A fresh process prevents stale GIO in-process defaults during the KIO preference transitions.
    raw = command(sys.executable,'-B','-c',
                  'import json; from gi.repository import Gio; app=Gio.AppInfo.get_default_for_type("text/markdown",False); print(json.dumps(app.get_id() if app else None))')
    value = json.loads(raw)
    check(value is None or re.fullmatch(r'[a-zA-Z0-9._+-]+\.desktop',value), 'Unexpected user MIME service readback')
    return value


class Observer:
    def __init__(self, root, evidence, expected_elf, ats, gio):
        self.root, self.evidence, self.expected_elf, self.ats, self.gio = root, evidence, expected_elf, ats, gio
        self.phase = 'preflight'
        self.dolphin = None
        self.dolphin_window = None
        self.latest_popups = []

    def emit(self, record):
        with (self.evidence/'events.ndjson').open('a') as stream:
            stream.write(json.dumps({'phase': self.phase, **record})+'\n')

    def screen(self, label, window=None):
        path = self.evidence/(label+'.png')
        check(not path.exists(), 'Evidence screenshot already exists')
        argv = ['scrot'] + (['--window',window] if window else []) + [str(path)]
        command(*argv)
        return path, stamp(path.read_bytes())

    def preference_snapshot(self):
        config = Path(os.environ['XDG_CONFIG_HOME'])
        data = Path(os.environ['XDG_DATA_HOME'])/'applications'
        paths = sorted(config.glob('*mimeapps.list')) + sorted(data.glob('*mimeapps.list'))
        personal = explicit_choices(paths)
        snapshot = {'explicit': sorted({apps[0] for apps in personal.values()}), 'effective': fresh_mime_default(),
                    'configDigests': {str(path.relative_to(self.root)):stamp(path.read_bytes()) for path in paths}}
        return personal,snapshot

    def preference(self, expected=None):
        personal,snapshot = self.preference_snapshot()
        self.emit({'preference':snapshot})
        check(snapshot['explicit'] == ([expected] if expected else []), 'Wrong explicit per-user Markdown choice')
        if expected:
            check(snapshot['effective'] == expected, 'Effective Markdown choice differs from user choice')
        return personal

    def nodes(self, origin=None):
        if origin is None:
            desktop = self.ats.Registry.getDesktop(0)
            queue = [app for app in desktop if app.get_process_id() == self.dolphin.pid]
        else:
            queue = [origin]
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

    def find(self, label, roles, pattern, origin=None):
        def unique():
            rows = [node for node in self.nodes(origin) if node.getRoleName() in roles and re.fullmatch(pattern, compact(node.name))]
            if len(rows) == 1:
                return rows[0]
        return wait(label, unique)

    def click(self, node, button='1', repeat='1'):
        x,y,w,h = node.queryComponent().getExtents(self.ats.DESKTOP_COORDS)
        check(0 <= x < 1440 and 0 <= y < 900 and w > 0 and h > 0 and x+w <= 1440 and y+h <= 900,
              'Accessible gesture target lies outside the synthetic X11 display')
        self.click_point((x+w//2,y+h//2),button,repeat)

    def click_point(self, point, button='1', repeat='1'):
        active = command('xdotool','getactivewindow',timeout=2)
        check(active.isdecimal() and int(active) > 0,'Pointer click requires a foreground X11 window')
        move_pointer(point)
        check(command('xdotool','getactivewindow',timeout=2) == active,'Foreground changed before pointer click')
        command('xdotool','click','--repeat',repeat,'--delay','100',button)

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
        self.dolphin_window = wait('activated exact Dolphin window', foreground, 8)
        self.emit({'ownedDolphinWindow':self.dolphin_window})
        return self.find('selected synthetic Dolphin file', {'list item','tree item','table cell','icon'}, re.escape(compact(path.name)))

    def ownership(self):
        observed = process(self.dolphin.pid)
        bound = self.dolphin_window
        check(observed and (observed['pid'],observed['startTick'],observed['exe']) ==
              (bound['pid'],bound['startTick'],DOLPHIN), 'Dolphin process changed during menu observation')
        # Keep full root-tree IDs as well. Qt override-redirect menus need not publish _NET_WM_PID.
        tree = xids(command('xwininfo','-root','-tree'))
        pid_windows = set(command('xdotool','search','--onlyvisible','--pid',str(observed['pid'])).splitlines())
        return tree,pid_windows

    def popup(self, previous, anchor, links):
        tree,pid_windows = self.ownership()
        previous_tree, previous_pid = previous
        candidates = []
        newly_visible = (tree-previous_tree) | (pid_windows-previous_pid)
        for wid in sorted(newly_visible,key=int):
            try:
                xinfo = command('xwininfo','-id',wid)
                bounds = popup_bounds(xinfo)
                if not bounds:
                    continue
                x,y,w,h = bounds
                ax,ay = anchor
                # Both Qt popup origins may be adjusted to fit the screen or a submenu may open to the left.
                if not y-120 <= ay <= y+h+120 or min(abs(x-ax),abs(x+w-ax)) > 420:
                    continue
                properties = command('xprop','-id',wid,'_NET_WM_PID','WM_TRANSIENT_FOR','WM_CLIENT_LEADER')
            except subprocess.CalledProcessError:
                continue
            advertised = re.search(r'(?m)^_NET_WM_PID\(CARDINAL\) = (\d+)$', properties)
            relations = window_links(properties)
            owner = 'unproven'
            if advertised:
                owner = 'process-id' if int(advertised[1]) == self.dolphin.pid else 'foreign-process'
            elif relations.get('WM_TRANSIENT_FOR') in links:
                owner = 'owned-transient'
            elif relations.get('WM_CLIENT_LEADER') in links:
                owner = 'owned-client-leader'
            elif any(wid in xids(command('xwininfo','-id',parent,'-tree')) for parent in links):
                owner = 'owned-x11-descendant'
            candidates.append({'window':wid,'bounds':bounds,'ownership':owner,'inPidSearch':wid in pid_windows,
                               'overrideRedirect':'Override Redirect State: yes' in xinfo})
        self.latest_popups = candidates
        accepted = [candidate for candidate in candidates if candidate['ownership'] in ('process-id','owned-transient','owned-client-leader','owned-x11-descendant')]
        check(len(accepted) <= 1, 'Ambiguous owned popup windows')
        return accepted[0] if accepted else None

    def popup_row(self, name, previous, anchor, links, pattern):
        from PIL import Image
        image_path = self.evidence/(name+'-last.png')
        crop_path = self.evidence/(name+'-crop-last.png')
        tsv_path = self.evidence/(name+'-ocr-last.tsv')
        def recognize():
            candidate = self.popup(previous,anchor,links)
            if not candidate:
                return None
            x,y,w,h = candidate['bounds']
            command('scrot','--overwrite',str(image_path))
            with Image.open(image_path) as frame:
                crop = frame.convert('RGB').crop((x,y,x+w,y+h)).resize((w*3,h*3),Image.Resampling.BILINEAR)
                crop.save(crop_path)
            tsv = command('tesseract',str(crop_path),'stdout','--psm','6','tsv',timeout=6)
            tsv_path.write_text(tsv+'\n')
            point = label_point(tsv,candidate['bounds'],pattern)
            if point:
                return candidate,point
        candidate,point = wait('exact OCR row in the owned '+name,recognize,10)
        for suffix, path in (('.png',image_path),('-crop.png',crop_path),('-ocr.tsv',tsv_path)):
            path.rename(self.evidence/(name+suffix))
        self.emit({'popup':{**candidate,'label':point[2],'point':list(point[:2]),
                  'resampling':'bilinear',
                  'frameSha256':stamp((self.evidence/(name+'.png')).read_bytes()),
                  'cropSha256':stamp((self.evidence/(name+'-crop.png')).read_bytes()),
                  'ocrSha256':stamp((self.evidence/(name+'-ocr.tsv')).read_bytes())}})
        return candidate,point

    def open_chooser(self, row):
        bound = self.dolphin_window
        before = self.ownership()
        main_properties = command('xprop','-id',bound['window'],'WM_CLIENT_LEADER')
        leader = window_links(main_properties).get('WM_CLIENT_LEADER')
        links = {bound['window']}
        if leader:
            links.add(leader)
        x,y,w,h = row.queryComponent().getExtents(self.ats.DESKTOP_COORDS)
        anchor = (x+w//2,y+h//2)
        self.click(row,'3')
        menu,point = self.popup_row(self.phase+'-context',before,anchor,links,
                                    r'open with(?:\s*[>›»]|\.{3}|…)')
        if point[2][-1] in '>›»':
            prior_submenu = self.ownership()
            move_pointer(point[:2])
            _,point = self.popup_row(self.phase+'-submenu',prior_submenu,point[:2],links|{menu['window']},
                                     r'other application(?:\.{3}|…)?')
        self.click_point(point[:2])

    def owned_chooser(self):
        window = self.window(DOLPHIN)
        main = self.dolphin_window
        if (window and window['window'] != main['window'] and window['pid'] == main['pid'] and
                window['startTick'] == main['startTick'] and compact(window['title']) in CHOOSER_TITLES):
            return window

    def chooser(self, row, app, persistent, apply=True):
        fixture = compact(row.name)
        check(fixture, 'The selected Dolphin row has no exact fixture name')
        self.open_chooser(row)
        dialog = wait('owned Dolphin chooser window', self.owned_chooser)
        title = r'(?:open with|choose application)(?: — dolphin)?'
        contents = self.find('Dolphin application dialog accessible scope', {'dialog'}, title)
        self.find('exact selected fixture shown by the chooser', {'label','text'}, r'.* '+re.escape(fixture),contents)
        checkbox = self.find('remember association checkbox', {'check box'}, r'remember application association .*',contents)
        check(not checkbox.getState().contains(self.ats.STATE_CHECKED), 'Chooser initially remembered an association')
        check(self.owned_chooser() == dialog, 'Dolphin chooser lost foreground before filtering')
        command('xdotool','type','--clearmodifiers',app)
        # Qt exposes prior choices in the editable combo separately from the installed-app tree.
        results = self.find('registered application tree', {'tree'}, r'.*',contents)
        candidate = self.find('registered application result', {'tree item','table cell'}, re.escape(compact(app)),results)
        check(self.owned_chooser() == dialog,'Dolphin chooser lost foreground before selecting the installed application')
        self.click(candidate)
        wait('application selection', lambda: candidate.getState().contains(self.ats.STATE_SELECTED) or candidate.getState().contains(self.ats.STATE_FOCUSED))
        if persistent:
            self.click(checkbox)
            wait('checked remember state', lambda: checkbox.getState().contains(self.ats.STATE_CHECKED))
        check(checkbox.getState().contains(self.ats.STATE_CHECKED) is persistent, 'Wrong remember state before confirmation')
        _, frame = self.screen(self.phase+'-dialog')
        self.emit({'chooser': {'application': app, 'rememberBefore': False, 'rememberAtConfirmation': persistent,
                               'window': dialog['window'], 'pid': dialog['pid'], 'frameSha256': frame}})
        check(self.owned_chooser() == dialog, 'Dolphin chooser lost foreground before confirmation')
        if apply:
            self.click(self.find('Open With OK', BUTTON_ROLES, r'ok',contents))
        else:
            original = self.dolphin_window['window']
            before = self.viewable_windows((original,dialog['window']))
            check(before == {original,dialog['window']}, 'Need both exact main and chooser windows mapped before Cancel')
            self.click(self.find('Open With Cancel', BUTTON_ROLES, r'cancel',contents))
            def dismissed():
                active = command('xdotool','getactivewindow')
                visible = self.viewable_windows((original,dialog['window']))
                return cancel_completed(visible,dialog['window'],original,active)
            wait('native Cancel unmapped the exact chooser and restored Dolphin focus',dismissed)
            _, after = self.screen(self.phase+'-cancel-after')
            check(dismissed(),'Chooser state changed after the Cancel screenshot')
            self.emit({'cancel':{'formerChooser':dialog['window'],'mainWindow':original,'formerChooserViewable':False,
                                 'mainForeground':True,'frameSha256':after}})

    def viewable_windows(self, ids):
        tree = xids(command('xwininfo','-root','-tree'))
        visible = set()
        for wid in ids:
            if wid in tree and re.search(r'Map State: IsViewable\b',command('xwininfo','-id',wid)):
                visible.add(wid)
        return visible

    def body(self, app, path, raw, sentinel):
        seen = wait(app+' foreground and filename', lambda: self.window(APPS[app],path.name),40)
        if app == 'MarkWriter':
            check(stamp((Path('/proc')/str(seen['pid'])/'exe').read_bytes()) == self.expected_elf, 'Running ELF differs from admitted bytes')
            workspace = Path(os.environ['MARKWRITER_PROFILE_DIR'])/'workspace.json'
            seen['owner'] = wait('active MarkWriter document workspace',lambda: workspace_observation(path,raw,workspace),25)
        identity = {key:value for key,value in seen.items() if key != 'owner'}
        self.emit({'foregroundEditor':{**seen,'fixture':path.name,'contentSha256':stamp(raw)},
                   'launchPreference':self.preference_snapshot()[1]})
        frame = self.evidence/(self.phase+'-body-last.png')
        scaled = self.evidence/(self.phase+'-body-ocr-last.png')
        transcript = self.evidence/(self.phase+'-body-ocr-last.txt')
        def visible_body():
            if self.window(APPS[app],path.name) != identity:
                return None
            command('scrot','--overwrite','--window',seen['window'],str(frame))
            return body_ocr(frame,scaled,transcript,sentinel)
        ocr = wait('foreground editor body', visible_body, 22)
        candidate = stamp(frame.read_bytes())
        ocr.update({'imageSha256':stamp(scaled.read_bytes()),'transcriptSha256':stamp(transcript.read_bytes())})
        for suffix,path_to_keep in (('-body.png',frame),('-body-ocr.png',scaled),('-body-ocr.txt',transcript)):
            path_to_keep.rename(self.evidence/(self.phase+suffix))
        check(self.window(APPS[app],path.name) == identity, 'Editor foreground changed during capture')
        seen.update({'fixture':path.name,'contentSha256':stamp(raw),'frameSha256':candidate,'visibleBody':ocr})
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
        if self.latest_popups:
            self.emit({'popupCandidates':self.latest_popups})
        try:
            current = self.window(DOLPHIN)
            if current:
                self.emit({'ownedForegroundAtFailure':current})
        except (OSError, subprocess.SubprocessError):
            pass
        for args in (('xprop','-root','_NET_SUPPORTING_WM_CHECK','_NET_ACTIVE_WINDOW','_NET_CLIENT_LIST'),
                     ('xdotool','getactivewindow'), ('xdotool','getmouselocation','--shell')):
            try:
                self.emit({'x11Command':list(args),'output':command(*args,timeout=2)})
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
        self.latest_popups = []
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
