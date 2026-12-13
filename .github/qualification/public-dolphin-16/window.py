"""Observe only. No input to the external handler or any OS prompt."""
import json, os, subprocess, sys, time
from pathlib import Path
from gi.repository import Gio

def need(v):
    if not v:raise ValueError('HOLD handler observation')
def cmd(*args):
    return subprocess.check_output(args,text=True,timeout=4,stderr=subprocess.DEVNULL).strip()
def identity(pkg):
    info=Gio.File.new_for_path(str(pkg)).query_info('standard::content-type',Gio.FileQueryInfoFlags.NONE,None)
    mime=info.get_content_type()
    need(mime in ('application/vnd.debian.binary-package','application/x-deb','application/x-debian-package'))
    app=Gio.AppInfo.get_default_for_type(mime,False)
    need(app is not None)
    name=Path(app.get_executable()).name
    need(name in ('gdebi-gtk','qapt-deb-installer'))
    exe=Path('/usr/bin')/name
    owner=cmd('dpkg-query','-S',str(exe))
    need(exe.is_file() and owner.split(':',1)[0] in ('gdebi','qapt-deb-installer'))
    return dict(handler=name,desktop=app.get_id(),mime=mime,owner=owner)
def observe(pkg,out):
    ident=identity(pkg)
    stop=time.monotonic()+35
    def active():
        w=cmd('xdotool','getactivewindow')
        pid=int(cmd('xdotool','getwindowpid',w))
        proc=Path('/proc')/str(pid)
        need(proc.stat().st_uid==os.getuid()!=0)
        args=[os.fsdecode(s) for s in (proc/'cmdline').read_bytes().split(b'\0') if s]
        exe=str((proc/'exe').resolve(strict=True))
        name=ident['handler']
        need(any(x in (name,'/usr/bin/'+name) for x in args[:2]))
        need(exe==str((Path('/usr/bin')/name).resolve()) or
             (name=='gdebi-gtk' and exe==str(Path('/usr/bin/python3').resolve()) and args[1]=='/usr/bin/gdebi-gtk'))
        need(sum(x in (str(pkg),pkg.as_uri()) for x in args)==1)
        title=cmd('xdotool','getwindowname',w)
        need(title and not any(s in title.lower() for s in ('password','authentication','authorize','error')))
        return dict(window=w,pid=pid,exe=exe,arg=str(pkg),title=title,uid=os.getuid())
    while time.monotonic()<stop:
        try:
            a=active()
            time.sleep(1.5)
            if active()!=a:continue
            cmd('scrot',str(out/'handler.png'))
            need(active()==a)
            return {**ident,**a}
        except (ValueError,OSError,subprocess.SubprocessError,IndexError):
            if (out/'handler.png').exists():raise
            time.sleep(.4)
    raise ValueError('No stable ordinary GIO installer observed with exact cached path')
if __name__=='__main__':
    pkg=Path(sys.argv[1])
    need(pkg.resolve(strict=True)==pkg and pkg.is_file() and pkg.stat().st_uid==os.getuid()!=0)
    print(json.dumps(observe(pkg,Path(sys.argv[2]))))
