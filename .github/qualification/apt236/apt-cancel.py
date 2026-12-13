"""Observe Ubuntu's stock AptURL question in one ordinary synthetic X11 session. Cancel only."""
import hashlib, json, os, re, shutil, stat, subprocess, sys, time
from pathlib import Path

HERE=Path(__file__).resolve().parent
HEADER='Install additional software?'
BODY="Do you want to install package 'gnome-sushi'?"
URI='apt:gnome-sushi'
VER='0.5.2ubuntu24'
SOURCE='9af4e460d663f89a2534c409f48f799116d62c53'
ELF='a25dbf1ed2cdb3107667971d568092473b55969a0ba2142ab222e288c5736947'
def need(ok,label):
    if not ok:raise ValueError(label)
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cmd(*args):
    return subprocess.check_output(args,text=True,timeout=3,stderr=subprocess.DEVNULL).strip()
def ticks():return int(float(Path('/proc/uptime').read_text().split()[0])*os.sysconf('SC_CLK_TCK'))
def preflight():
    need(os.getuid()==os.geteuid()!=0 and os.getenv('RUNNER_ENVIRONMENT')=='github-hosted' and
         os.getenv('GITHUB_ACTIONS')=='true' and os.getenv('GITHUB_SHA')==SOURCE,'ordinary hosted main only')
    w=Path(os.environ['MARKWRITER_PREVIEW_WORKSPACE'])
    need(w.resolve()==w and re.fullmatch(r'/tmp/markwriter-preview-setup\.[a-zA-Z0-9]+',str(w)) and
         w.stat().st_uid==os.getuid() and stat.S_IMODE(w.stat().st_mode)==0o700,'bad synthetic workspace')
    for key,name in [('XDG_CONFIG_HOME','config'),('XDG_DATA_HOME','data'),('MARKWRITER_PROFILE_DIR','profile')]:
        need(Path(os.environ[key]).resolve()==w/name,'unexpected profile')
    need(re.fullmatch(r':[0-9]+(?:\.0)?',os.environ['DISPLAY']) and os.getenv('DBUS_SESSION_BUS_ADDRESS') and
         all(k not in os.environ for k in ('APTURL_UI_FILE','UPDATE_MANAGER_FORCE_BACKEND_SYNAPTIC','UPDATE_MANAGER_FORCE_BACKEND_APTDAEMON','LD_PRELOAD','PYTHONPATH')),'unexpected desktop or handler override')
    need([x.split(': ')[1] for x in cmd('ip','-o','link','show').splitlines()]==['lo'] and not cmd('ip','-4','route','show','default') and
         not cmd('ip','-6','route','show','default'),'network isolation missing')
    need(digest(Path('/usr/bin/markwriter'))==ELF,'wrong editor')
    for name in ('apturl','apturl-common'):
        need(cmd('/usr/bin/dpkg-query','-W','-f=${db:Status-Status}:${Architecture}:${Version}',name)=='installed:amd64:'+VER,'unexpected handler version')
    pins=json.loads((HERE/'stock-pins.json').read_text())
    for path,pin in pins.items():
        p=Path(path)
        need(p.resolve()==p and p.is_file() and p.stat().st_uid==0 and not p.stat().st_mode & 0o022 and digest(p)==pin,'handler file differs '+path)
    need(all(shutil.which(name)=='/usr/bin/'+name for name in ('apturl','apturl-gtk')),'unexpected program lookup')
    from gi.repository import Gio
    app=Gio.AppInfo.get_default_for_uri_scheme('apt')
    need(app and app.get_id()=='apturl.desktop' and app.get_filename()=='/usr/share/applications/apturl.desktop' and
         app.get_commandline()=='apturl %u' and app.supports_uris(),'stock apt: desktop handler unavailable')
    # Import only. No GtkUI, handler, installer, transaction or authentication object is created.
    from AptUrl.gtk.GtkUI import GtkUI
    from AptUrl.gtk.backend.InstallBackendAptdaemon import InstallBackendAptdaemon
    from gi.repository import Gtk
    need(GtkUI.__module__=='AptUrl.gtk.GtkUI' and
         InstallBackendAptdaemon.__module__=='AptUrl.gtk.backend.InstallBackendAptdaemon','wrong GTK backend')
    need(Gtk.IconTheme.get_default().load_icon('package-x-generic',16,0) is not None,'missing GTK package icon')
    return dict(handler=app.get_id(),version=VER,pins=digest(HERE/'stock-pins.json'),tick=ticks(),
                backendImport=InstallBackendAptdaemon.__module__,packageIcon=True)
def active():
    w=cmd('xdotool','getactivewindow')
    need(w.isdecimal() and int(w)>0,'invalid active XID')
    return w,int(cmd('xdotool','getwindowpid',w))
def identity(pid):
    p=Path('/proc')/str(pid)
    if p.stat().st_uid!=os.getuid() or (p/'exe').resolve()!=Path('/usr/bin/python3').resolve():return None
    argv=(p/'cmdline').read_bytes().split(b'\0')
    if argv!=[b'/usr/bin/python3',b'/usr/bin/apturl-gtk',URI.encode(),b'']:return None
    fields=(p/'stat').read_text().rsplit(') ',1)[1].split()
    return int(fields[19]) if fields[0] not in ('Z','X') else None
def target(dialog,ats):
    stack=[dialog]; labels=[];buttons=[];count=0
    while stack:
        node=stack.pop();count+=1
        need(count<=100,'unexpected handler accessibility tree')
        state=node.getState()
        if state.contains(ats.STATE_SHOWING):
            name=(node.name or '').replace('_','').strip()
            if node.getRole()==ats.ROLE_LABEL:labels.append(name)
            if node.getRole()==ats.ROLE_PUSH_BUTTON:buttons.append((name,node))
        stack.extend(node)
    if labels.count(HEADER)!=1 or labels.count(BODY)!=1 or len(buttons)!=2:return None
    names=sorted(name for name,node in buttons)
    # GtkBuilder uses a custom alignment, image and _Install label inside the second button.
    if names!=['Cancel','Install'] and not (names==['','Cancel'] and labels.count('Install')==1):return None
    cancel,=[n for k,n in buttons if k=='Cancel']
    if cancel.getState().contains(ats.STATE_SENSITIVE):return cancel
def observe(ats,since,report=None,owner=None):
    def note(kind):
        if report is not None:report[kind]=report.get(kind,0)+1
    note('polls')
    window,pid=active()
    start=identity(pid)
    if start is None or start<since:
        note('editor' if pid==owner else 'unmatched')
        return None
    note('exactHandler')
    dialogs=[n for app in ats.Registry.getDesktop(0) if app.get_process_id()==pid for n in app
             if n.getRole()==ats.ROLE_DIALOG and n.getState().contains(ats.STATE_SHOWING)]
    if len(dialogs)!=1:return None
    note('oneShowingDialog')
    cancel=target(dialogs[0],ats)
    if cancel is None:return None
    return window,pid,start,cancel
def wait_for(call,label):
    end=time.monotonic()+14
    while time.monotonic()<end:
        try:
            value=call()
            if value:return value
        except (FileNotFoundError,ProcessLookupError,subprocess.SubprocessError):pass
        time.sleep(.15)
    raise ValueError('timeout: '+label)
def timeout_evidence(ats,since,owner,seen):
    # Only the disposable preflighted display. Never save a foreign title, input, argv or frame.
    out=HERE.parent/'package-acceptance-results/ubuntu-preview-setup'
    need(out.resolve()==out and out.is_dir() and out.stat().st_uid==os.getuid(),'unsafe diagnostic directory')
    data=dict(timeout='exact stock prompt',observations=seen,actionDispatched=False,frame=False)
    def inspect():
        # Count only accessible applications whose exact stock executable, UID, argv
        # and start time match. A background handler must never be activated.
        matched=0
        for app in ats.Registry.getDesktop(0):
            try:
                app_pid=app.get_process_id()
                if app_pid<=1 or app_pid==owner:continue
                when=identity(app_pid)
                if when is not None and when>=since:matched+=1
            except (OSError,LookupError):continue
        data['freshAccessibleHandlers']=matched
        xid,pid=active()
        if pid==owner:
            data['active']='editor'
            return
        start=identity(pid)
        if start is None or start<since:
            data['active']='unmatched'
            return
        data.update(active='exact-handler',pid=pid,startTick=start,requestTick=since,window=xid)
        def exact():
            return active()==(xid,pid) and identity(pid)==start
        # Preserve only a screenshot of this exact, active, fresh system AptURL client.
        # Keep the temporary capture outside the uploaded evidence tree. Recheck before retaining.
        import tempfile
        frame=out/'apt-timeout.png'
        with tempfile.TemporaryDirectory(dir=HERE.parent) as tmp:
            shot=Path(tmp)/'handler.png'
            if exact():
                try:
                    cmd('/usr/bin/scrot','-w',xid,str(shot))
                    if exact() and shot.is_file() and not shot.is_symlink() and 8<shot.stat().st_size<8*1024**2:
                        contents=shot.read_bytes()
                        need(contents.startswith(b'\x89PNG\r\n\x1a\n'),'invalid capture')
                        with frame.open('xb') as stream:stream.write(contents)
                        data.update(frame=True,sha256=hashlib.sha256(contents).hexdigest())
                except (OSError,subprocess.SubprocessError):
                    data['frameError']=True
        if not exact():return
        apps=[a for a in ats.Registry.getDesktop(0) if a.get_process_id()==pid]
        data['accessibleApps']=len(apps)
        if len(apps)!=1:return
        nodes=list(apps[0])
        need(len(nodes)<=12,'too many windows')
        data['top']=[]
        for node in nodes:
            role={ats.ROLE_DIALOG:'dialog',ats.ROLE_ALERT:'alert',ats.ROLE_FRAME:'frame'}.get(node.getRole(),'other')
            info=dict(role=role,showing=node.getState().contains(ats.STATE_SHOWING))
            data['top'].append(info)
            if not info['showing']:continue
            summary={'header':0,'body':0,'installLabel':0,'otherLabels':0,'buttons':[]}
            info['summary']=summary
            stack=[node]
            for _ in range(100):
                if not stack:break
                n=stack.pop()
                if n.getState().contains(ats.STATE_SHOWING):
                    kind=n.getRole()
                    if kind in (ats.ROLE_LABEL,ats.ROLE_PUSH_BUTTON):
                        label=(n.name or '').replace('_','').strip()
                        if kind==ats.ROLE_LABEL:
                            summary[{HEADER:'header',BODY:'body','Install':'installLabel'}.get(label,'otherLabels')]+=1
                        else:
                            summary['buttons'].append({'name':label if label in ('Cancel','Install','') else 'other',
                                'sensitive':n.getState().contains(ats.STATE_SENSITIVE)})
                stack.extend(n)
            if stack:summary['truncated']=True
    try:inspect()
    except Exception as exc:data['diagnosticError']=type(exc).__name__
    with (out/'apt-timeout.json').open('x') as f:json.dump(data,f,indent=2)

def cancel(since,owner):
    import pyatspi as ats
    need(0<since<=ticks() and ticks()-since<90*os.sysconf('SC_CLK_TCK'),'stale request')
    mark=Path('/proc')/str(owner)
    need(mark.stat().st_uid==os.getuid() and (mark/'exe').resolve()==Path('/usr/bin/markwriter') and
         digest(mark/'exe')==ELF,'wrong requesting app')
    editor_start=(mark/'stat').read_text().rsplit(') ',1)[1].split()[19]
    from gi.repository import GLib
    seen={}
    def current():
        try:return observe(ats,since,seen,owner)
        except (GLib.Error,LookupError):return None
    try:window,pid,start,_=wait_for(current,'exact stock prompt')
    except ValueError as exc:
        if str(exc)=='timeout: exact stock prompt':
            try:timeout_evidence(ats,since,owner,seen)
            except Exception as failure:print('No timeout receipt:',type(failure).__name__,file=sys.stderr)
        raise
    frame=HERE.parent/'package-acceptance-results/ubuntu-preview-setup/apt-question.png'
    need(not os.path.lexists(frame) and frame.parent.resolve()==frame.parent,'unsafe screenshot')
    cmd('scrot',str(frame))
    repeat=observe(ats,since)
    need(repeat and repeat[:3]==(window,pid,start),'question changed after capture')
    button=repeat[3]
    action=button.queryAction()
    need(action.nActions==1 and action.getName(0).lower() in ('click','press','activate') and
         button.name.replace('_','').strip()=='Cancel' and active()==(window,pid) and identity(pid)==start,'cancel target changed')
    need(action.doAction(0),'native cancel refused')
    # Never replay the action if its result is ambiguous.
    def closed():
        try:
            if identity(pid)==start:return False
        except (FileNotFoundError,ProcessLookupError):pass
        foreground,active_pid=active()
        if active_pid!=owner or foreground==window or (mark/'exe').resolve()!=Path('/usr/bin/markwriter'):return False
        need((mark/'stat').read_text().rsplit(') ',1)[1].split()[19]==editor_start,'requesting editor was replaced')
        return foreground
    returned=wait_for(closed,'AptURL exit and return to editor')
    return dict(window=window,pid=pid,startTick=start,uri=URI,body=BODY,header=HEADER,button='Cancel',actions=1,
                questionSHA256=digest(frame),returnedWindow=returned,editorPID=owner,editorStartTick=int(editor_start))
if __name__=='__main__':
    info=preflight()
    if sys.argv[1:]==['preflight']:print(json.dumps(info))
    elif len(sys.argv)==4 and sys.argv[1]=='cancel':print(json.dumps(cancel(int(sys.argv[2]),int(sys.argv[3]))))
    else:raise SystemExit('Expected preflight or cancel')
