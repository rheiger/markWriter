"""Supplement source chooser driver with exact-package lifecycle observations."""
import json
import os
from pathlib import Path
import re
import sys

from PIL import Image

import chooser as visible
from incumbent_seed import displace_text_default

PHASES = ('before', 'baseline', 'upgraded', 'rolled-back', 'candidate-return', 'removed', 'reinstalled')
MARK = visible.MARK
TEXT = visible.TEXT


def check(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def read_fixtures(folder):
    return [
        (folder / 'A Alpha.md', b'# A Alpha\n\nS9LifecycleAlpha42\n', 'S9LifecycleAlpha42'),
        (folder / 'B Beta.markdown', b'# B Beta\n\nS9LifecycleBeta42\n', 'S9LifecycleBeta42'),
    ]


def chooser_closed(window):
    if visible.run('xdotool','getactivewindow') != window:
        return False
    for node in visible.hosted.descendants(visible.pyatspi.Registry.getDesktop(0)):
        try:
            if node.getRoleName() in ('dialog','file chooser') and node.getState().contains(visible.pyatspi.STATE_SHOWING):
                if 'open file' in (node.name or '').lower() or 'open items' in (node.name or '').lower():
                    return False
        except (LookupError, RuntimeError, NotImplementedError):
            continue
    return True


def cancel_open_with(window, phase, center_x, title_y, title_region):
    hosted = visible.hosted
    pid = visible.run('xdotool', 'getwindowpid', window)
    check(pid.isdecimal() and int(pid) > 0, 'Open With has no owned Files process')
    visible.process_image(int(pid), '/usr/bin/nautilus')

    def active_files():
        return (visible.run('xdotool', 'getactivewindow') == window and
                visible.run('xdotool', 'getwindowpid', window) == pid)

    check(active_files(), 'Files is not foreground before Cancel')
    cancel_region = (center_x-204,title_y-15,85,30)
    sample = visible.evidence/f'{phase}-open-with-cancel-label.png'
    x, y = hosted.visible_point(r'Cancel', sample, cancel_region)
    check(active_files(), 'Files lost foreground before Cancel')
    visible.run('xdotool', 'mousemove', str(x), str(y), 'click', '1')
    visible.wait('Nautilus native Cancel dismissed the chooser', lambda: active_files() and chooser_closed(window), 10)

    after = visible.screenshot(phase+'-open-with-cancel-after')
    with Image.open(after) as frame:
        for region, pattern, label in (
            (title_region,r'Open (?:File|Items)','title'),
            (cancel_region,r'Cancel','cancel'),
        ):
            x, y, width, height = region
            crop = visible.evidence/f'{phase}-open-with-after-{label}-ocr.png'
            frame.crop((x,y,x+width,y+height)).save(crop)
            observed = visible.run('tesseract', str(crop), 'stdout', '--psm', '6', timeout=8)
            check(re.search(pattern,observed,re.IGNORECASE) is None, f'Open With {label} is still visible after Cancel')
    check(active_files() and chooser_closed(window), 'Files chooser state changed after Cancel capture')
    return {'window':window, 'pid':int(pid), 'labelSha256':visible.digest(sample.read_bytes()),
            'afterSha256':visible.digest(after.read_bytes()), 'dismissed':True}


def open_with_list(window, path, phase, installed):
    hosted = visible.hosted
    x, y = hosted.fixture_tile(window, path, phase+'-open-with')
    visible.run('xdotool', 'mousemove', str(x), str(y), 'click', '1', 'click', '3', 'sleep', '0.35')
    context = visible.screenshot(phase+'-open-with-context')
    hosted.click_visible_text(r'Open With(?:\.{3}|…)?', visible.evidence/f'{phase}-open-with-context-ocr.png', (x+6,y+26,211,52))
    xwin, ywin, width, height = hosted.window_geometry(window)
    center_x = xwin + width//2
    title_region = (center_x-80,ywin+27,160,38)
    _, title_y = hosted.visible_point(r'Open (?:File|Items)', visible.evidence/f'{phase}-open-with-title.png', title_region)
    if installed:
        visible.run('xdotool', 'type', '--clearmodifiers', 'MarkWriter')
        top = title_y+96
        hosted.visible_point(r'[^a-z0-9]*MarkWriter[^a-z0-9]*', visible.evidence/f'{phase}-open-with-markwriter.png',
                             (xwin+width//2-160,top,330,min(350,ywin+height-top-38)))
    dialog = visible.screenshot(phase+'-open-with-dialog')
    cancelled = cancel_open_with(window, phase, center_x, title_y, title_region)
    return {'contextSha256': visible.digest(context.read_bytes()), 'dialogSha256': visible.digest(dialog.read_bytes()),
            'visibleMarkWriterConfirmed': installed, 'cancel':cancelled}


def main(mode, phase):
    check(os.environ.get('MARKWRITER_SYNTHETIC_X11') == '1' and os.getuid() != 0 and os.environ.get('DISPLAY'),
          'Require the installed-package synthetic X11 session')
    check(phase in PHASES and mode in ('unselected', 'incumbent'), 'Unexpected lifecycle control')
    root = visible.root
    evidence = visible.evidence
    folder = root / 'lifecycle-fixtures'
    fixtures = read_fixtures(folder)
    if phase == 'before':
        folder.mkdir()
        meta = []
        for path, raw, _ in fixtures:
            with path.open('xb') as out:
                out.write(raw)
            check(visible.hosted.Gio.File.new_for_path(str(path)).query_info('standard::content-type', 0, None).get_content_type() == 'text/markdown',
                  'Synthetic fixtures must share Markdown MIME eligibility')
            meta.append({'name': path.name, 'sha256': visible.digest(raw), 'size': len(raw), 'mtimeNs': path.stat().st_mtime_ns})
        visible.record('fixtures', meta)
    meta = json.loads((evidence / 'fixtures.json').read_bytes())
    expect_installed = phase not in ('before', 'removed')
    initial = visible.choice()
    check((MARK in initial['recommended']) is expect_installed, 'Open With recommendation differs from installed editor state')
    if mode == 'unselected':
        check(not initial['explicit'], 'Package transition selected a user default')
    elif phase == 'before':
        check(not initial['explicit'], 'Initial incumbent account must be unselected')
    else:
        visible.expect_choice(TEXT, TEXT)
    window = visible.hosted.launch_files(folder, phase)
    frame = visible.screenshot(phase+'-files')
    menu = open_with_list(window, fixtures[0][0], phase, expect_installed)
    events = []
    if mode == 'incumbent' and phase == 'before':
        path, raw, sentinel = fixtures[0]
        displace_text_default(visible, window, path, raw, sentinel, 'before-incumbent-preseed', initial)
        consent = visible.chooser(window, path, phase+'-incumbent', 'Text Editor', True)
        opened_before = visible.text_editor(path, sentinel, phase+'-seed')
        check(visible.expect_choice(TEXT, TEXT)['effective'] == TEXT, 'Visible incumbent selection failed')
        visible.record('seed-visible-incumbent', {**consent, 'opened': opened_before})
        visible.close(opened_before)
    effective = visible.choice()['effective']
    check(effective in (MARK, TEXT) and (mode != 'unselected' or initial['effective'] == effective),
          'Unselected fallback changed or unsupported, cannot verify both dispatches')
    if mode == 'incumbent' or effective in (MARK, TEXT):
        for index, (path, raw, sentinel) in enumerate(fixtures):
            label = f'{phase}-dispatch-{index}'
            visible.hosted.double_click(window, path, label)
            if effective == MARK:
                editor = visible.markwriter(path, raw, sentinel, label)
            else:
                editor = visible.text_editor(path, sentinel, label)
            events.append(editor)
        if effective == MARK:
            check(events[0]['pid'] == events[1]['pid'] and events[0]['startTick'] == events[1]['startTick'] and
                  events[0]['documentId'] != events[1]['documentId'], 'Unselected warm editor failed to preserve process ownership')
        visible.close(events[-1])
    final = visible.choice()
    check(len(events) == 2 and final['effective'] == effective, 'Missing dispatch or unexpected handler change')
    if mode == 'incumbent':
        visible.expect_choice(TEXT, TEXT)
    else:
        check(not final['explicit'], 'Opening used a persistent choice in the unselected profile')
    for (path, raw, _), old in zip(fixtures, meta):
        check(path.read_bytes() == raw and path.stat().st_mtime_ns == old['mtimeNs'] and visible.digest(raw) == old['sha256'],
              'Desktop dispatch changed a synthetic document')
    visible.record(phase, {'passed': True, 'phase': phase, 'account': mode, 'before': initial, 'choice': final,
                           'expectedInstalled': expect_installed, 'version': os.environ['PACKAGE_VERSION'],
                           'installedSha256': os.environ['CANDIDATE_ELF_SHA256'] or None,
                           'filesFrameSha256': visible.digest(frame.read_bytes()), 'menu': menu, 'dispatch': events})


if __name__ == '__main__':
    try:
        main(*sys.argv[1:])
    except Exception:
        visible.screenshot(sys.argv[2] + '-failure')
        raise
