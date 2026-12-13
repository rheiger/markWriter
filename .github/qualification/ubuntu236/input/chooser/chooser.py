"""Drive real Nautilus selection, toggle, confirmation and file dispatch in owned X11 sessions."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

from PIL import Image
import pyatspi

root=Path(os.environ["MARKWRITER_ASSOCIATION_ROOT"])
evidence=Path(os.environ["MARKWRITER_ASSOCIATION_EVIDENCE"])
setup=importlib.util.spec_from_file_location("hosted",Path(__file__).with_name("hosted-tools.py"))
hosted=importlib.util.module_from_spec(setup)
setup.loader.exec_module(hosted)
run=hosted.command
wait=hosted.wait
MARK="MarkWriter.desktop"
TEXT="org.gnome.TextEditor.desktop"
switch_label=r".*Always use for this file type.*"
expected_exe=os.environ["CANDIDATE_ELF_SHA256"]

def digest(data):
    return hashlib.sha256(data).hexdigest()

def record(label,payload):
    with (evidence/f"{label}.json").open("x") as file:
        json.dump(payload,file,ensure_ascii=False,indent=2)
        file.write("\n")
    print(label,json.dumps(payload,ensure_ascii=False),flush=True)

def screenshot(name):
    path=evidence/f"{name}.png"
    assert not path.exists()
    run("scrot",str(path))
    return path

def ocr(path):
    return run("tesseract",str(path),"stdout","--psm","11",timeout=12)

def choice():
    state=hosted.mime_state()
    explicit=hosted.explicit_defaults()
    return {"effective":state["default"],"recommended":state["recommended"],"explicit":explicit}

def expect_choice(default,explicit):
    result=choice()
    assert result["effective"]==default,result
    values=[item.split(";")[0] for item in result["explicit"].values()]
    assert values==[explicit] if explicit else values==[],result
    return result

def find_switch():
    rows=[]
    for node in hosted.descendants(pyatspi.Registry.getDesktop(0)):
        try:
            name=node.name or ""
            role=node.getRoleName()
            if role not in ("switch","toggle button","check box") or (
                    role!="switch" and "always use" not in name.lower()):
                continue
            state=node.getState()
            if not state.contains(pyatspi.STATE_SHOWING):
                continue
            x,y,w,h=node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            if x>=0 and y>=0 and 10<=w<=100 and 10<=h<=55:
                rows.append((x+w//2,y+h//2,state.contains(pyatspi.STATE_CHECKED),name,role))
        except (LookupError,RuntimeError,NotImplementedError):
            continue
    return rows[0] if len(rows)==1 else None

def switch(window,label):
    # Capture a frame containing the actual visible label before deriving a pointer target.
    frame_path=screenshot(label+"-full")
    sample=evidence/f"{label}-label.png"
    xwin,ywin,width,height=hosted.window_geometry(window)
    x_text,y_text=hosted.visible_point(switch_label,sample,
                                      (xwin+width//2-200,ywin+height-76,400,58))
    row=find_switch()
    # GTK4 can report the switch's local extents as global under Xvfb.
    # Anchor the pointer to the verified visible footer and cross-check state independently.
    x,y=x_text+346,y_text+9
    with Image.open(frame_path) as frame:
        rgb=frame.convert("RGB")
        crop=rgb.crop((x-27,y-16,x+27,y+16))
        color=sum(max(p)-min(p)>47 and max(p)>105 for p in crop.getdata())
    checked=color>=90
    method={"kind":"visible footer color","saturatedPixels":color,"labelX":x_text,"labelY":y_text}
    if row:
        _,_,accessibility_checked,name,role=row
        assert accessibility_checked is checked,(row,color)
        method.update({"atspiChecked":accessibility_checked,"atspiName":name,"atspiRole":role})
    return {"x":x,"y":y,"checked":checked,"method":method,"labelFrameSha256":digest(sample.read_bytes()),"fullFrameSha256":digest(frame_path.read_bytes())}

def chooser(window,path,label,app,always):
    tile_x,tile_y=hosted.fixture_tile(window,path,label)
    run("xdotool","mousemove",str(tile_x),str(tile_y),"click","1","click","3","sleep","0.35")
    screenshot(label+"-context")
    hosted.click_visible_text(r"Open With(?:\.{3}|…)?",
                              evidence/f"{label}-context-ocr.png",(tile_x+6,tile_y+26,211,52))
    xwin,ywin,width,height=hosted.window_geometry(window)
    _,title_y=hosted.visible_point(r".*Open (?:File|Items).*",evidence/f"{label}-chooser.png",
                                    (xwin+width//2-180,ywin+12,360,57))
    run("xdotool","type","--clearmodifiers",app)
    list_top=title_y+96
    list_height=min(350,ywin+height-list_top-38)
    hosted.click_visible_text(r"[^a-z0-9]*"+re.escape(app)+r"[^a-z0-9]*",
                              evidence/f"{label}-app-row.png",
                              (xwin+width//2-160,list_top,330,list_height))
    time.sleep(.4)
    before=switch(window,label+"-switch-before")
    states=[before]
    if before["checked"]:
        # Explicitly visit off first so an inherited on state cannot count as our opt-in.
        run("xdotool","mousemove",str(before["x"]),str(before["y"]),"click","1","sleep","0.5")
        states.append(switch(window,label+"-switch-reset"))
        assert states[-1]["checked"] is False,states
    if always:
        off=states[-1]
        assert off["checked"] is False,states
        run("xdotool","mousemove",str(off["x"]),str(off["y"]),"click","1","sleep","0.5")
        states.append(switch(window,label+"-switch-after"))
        assert states[-1]["checked"] is True,states
    else:
        assert states[-1]["checked"] is False,states
    frame=screenshot(label+"-confirm-before")
    button_x,button_y=xwin+width//2+169,ywin+46
    button_crop=evidence/f"{label}-confirmed-open-label.png"
    with Image.open(frame) as image:
        image.crop((button_x-33,button_y-16,button_x+33,button_y+14)).resize((132,60)).save(button_crop)
    assert run("tesseract",str(button_crop),"stdout","--psm","7",timeout=12)=="Open"
    run("xdotool","mousemove",str(button_x),str(button_y),"click","1")
    return {"fixture":path.name,"app":app,"persistent":always,"switches":states,
            "preConfirmationSha256":digest(frame.read_bytes())}

def process_image(pid, expected):
    image=Path(f"/proc/{pid}/exe")
    resolved=image.resolve(strict=True)
    assert resolved==Path(expected).resolve(strict=True) and image.parent.stat().st_uid==os.getuid(), "Unexpected foreground executable"
    return {"processExe":str(resolved), "processSha256":digest(image.read_bytes())}

def text_editor(path,sentinel,label):
    window=wait("Text Editor active for fixture",lambda: foreground_title(path.name),50)
    pid=int(run("xdotool","getwindowpid",window))
    image=process_image(pid,"/usr/bin/gnome-text-editor")
    frame=editor_frame(label,sentinel,window)
    return {"window":window,"pid":pid,"fixture":path.name,"frameSha256":digest(frame.read_bytes()),**image}

def foreground_title(filename):
    active=run("xdotool","getactivewindow")
    return active if filename in run("xdotool","getwindowname",active) else None

def editor_frame(label,sentinel,window):
    # Wait for the compositor and OCR the foreground editor, including the exact text.
    probe=evidence/f"{label}-probe.png"
    def visible():
        probe.unlink(missing_ok=True)
        run("scrot",str(probe))
        assert run("xdotool","getactivewindow")==window
        x,y,w,h=hosted.window_geometry(window)
        crop=evidence/f"{label}-window-ocr.png"
        with Image.open(probe) as image:
            image.crop((x,y,x+w,y+h)).resize((2*w,2*h)).save(crop)
        text=ocr(crop)
        return text if sentinel.lower() in re.sub(r"[^A-Za-z0-9]","",text).lower() else None
    text=wait("visible sentinel "+sentinel,visible,30)
    (evidence/f"{label}-ocr.txt").write_text(text+"\n")
    return probe.rename(evidence/f"{label}-editor.png")

def markwriter(path,raw,sentinel,label):
    state=wait("active exact MarkWriter document",lambda: hosted.active_document(path),65)
    assert state["content"].encode()==raw and state["savedContent"].encode()==raw and not state["isDirty"],state
    window=wait("foreground MarkWriter",lambda: foreground_title(path.name),35)
    assert window==hosted.editor_window()
    pid=int(run("xdotool","getwindowpid",window))
    process=Path(f"/proc/{pid}")
    image=process_image(pid,"/usr/bin/markwriter")
    assert image["processSha256"]==expected_exe, "Live MarkWriter ELF pin mismatch"
    tick=(process/"stat").read_text().rsplit(") ",1)[1].split()[19]
    frame=editor_frame(label,sentinel,window)
    return {"window":window,"pid":pid,"startTick":tick,"fixture":path.name,"documentId":state["id"],
            "contentSha256":digest(raw),"frameSha256":digest(frame.read_bytes()),**image}

def process_running(pid):
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(") ",1)[1].split()[0] not in {"Z","X"}
    except FileNotFoundError:
        return False

def close(known):
    run("xdotool","windowactivate","--sync",known["window"],"key","alt+F4")
    def closed():
        return not process_running(known["pid"]) or run("xdotool","getactivewindow")!=known["window"]
    wait("normal editor close",closed,20)
    if "startTick" in known:
        wait("ordinary MarkWriter process exit",lambda:not process_running(known["pid"]),25)

def main(mode):
    directory=root/"chooser-fixtures"
    directory.mkdir()
    fixtures=[]
    for name,sentinel in [("A Alpha.md","S9VisibleAlpha42"),("B Beta.markdown","S9VisibleBeta42"),
                          ("C Gamma.markdown","S9VisibleGamma42"),("D Delta.md","S9VisibleDelta42")]:
        path=directory/name
        raw=f"# {name}\n\n{sentinel}\n".encode()
        path.write_bytes(raw)
        assert hosted.Gio.File.new_for_path(str(path)).query_info("standard::content-type",0,None).get_content_type()=="text/markdown"
        fixtures.append((path,raw,sentinel,path.stat().st_mtime_ns))
    window=hosted.launch_files(directory,mode)
    if mode=="fresh":
        initial=choice()
        assert not initial["explicit"],initial
        record("fresh-no-prior-choice",{**initial,"frameSha256":digest(screenshot("fresh-files").read_bytes())})
        return
    a,b,c,d=fixtures
    initial=choice()
    assert not initial["explicit"],initial
    incumbent=chooser(window,a[0],"initial-incumbent","Text Editor",True)
    active=text_editor(a[0],a[2],"initial-incumbent")
    record("initial-incumbent",{**incumbent,"opened":active,"choice":expect_choice(TEXT,TEXT)})
    close(active)

    once=chooser(window,a[0],"one-time","MarkWriter",False)
    active=markwriter(*a[:3],"one-time")
    record("one-time",{**once,"opened":active,"choice":expect_choice(TEXT,TEXT)})
    close(active)

    adopt=chooser(window,b[0],"opt-in","MarkWriter",True)
    active=markwriter(*b[:3],"opt-in")
    record("opt-in",{**adopt,"opened":active,"choice":expect_choice(MARK,MARK)})
    close(active)

    groups=[("md-first",a,b),("markdown-first",c,d)]
    for label,first,second in groups:
        hosted.double_click(window,first[0],label+"-cold")
        cold=markwriter(*first[:3],label+"-cold")
        hosted.double_click(window,second[0],label+"-warm")
        warm=markwriter(*second[:3],label+"-warm")
        assert (cold["pid"],cold["startTick"])==(warm["pid"],warm["startTick"])
        assert cold["documentId"]!=warm["documentId"]
        record(label,{"cold":cold,"warm":warm,"choice":expect_choice(MARK,MARK)})
        close(warm)
    # Cold starts in the two opposite-order tests must be distinct processes.
    rows=[json.loads((evidence/f"{label}.json").read_text())["cold"] for label,_,_ in groups]
    assert rows[0]["startTick"]!=rows[1]["startTick"]

    restored=chooser(window,a[0],"restore","Text Editor",True)
    active=text_editor(a[0],a[2],"restore-confirm")
    expect_choice(TEXT,TEXT)
    hosted.double_click(window,b[0],"restore-double")
    after=text_editor(b[0],b[2],"restore-double")
    record("restored-incumbent",{**restored,"opened":active,"doubleClick":after,"choice":expect_choice(TEXT,TEXT)})
    for path,raw,_,mtime in fixtures:
        assert path.read_bytes()==raw and path.stat().st_mtime_ns==mtime
    record("result",{"passed":True,"candidateElfSha256":expected_exe,"source":os.environ["CANDIDATE_SOURCE"],
           "environment":"Ubuntu 26.04 amd64 real Nautilus on disposable GitHub-hosted X11/Openbox",
           "fixtures":[{"name":p.name,"sha256":digest(raw),"mtimeNs":mtime} for p,raw,_,mtime in fixtures]})

if __name__=="__main__":
    try:
        main(sys.argv[1])
    except Exception:
        screenshot("first-failure")
        raise
