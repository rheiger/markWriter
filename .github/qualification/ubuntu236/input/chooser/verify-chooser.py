"""Verify the native hosted Nautilus chooser's exact targets and image evidence."""
import hashlib
import json
from pathlib import Path
import re
import sys

if not __debug__:
    raise SystemExit('Verification requires assertions')

MARK = 'MarkWriter.desktop'
TEXT = 'org.gnome.TextEditor.desktop'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(directory, label):
    return json.loads((directory / (label+'.json')).read_bytes())


def verify_evidence(run, fresh, candidate, source):
    evidence = run / 'evidence'
    clean = fresh / 'evidence'
    final = read(evidence,'result')
    assert (final['passed'],final['candidateElfSha256'],final['source'],final['environment']) == (
        True,candidate,source,'Ubuntu 26.04 amd64 real Nautilus on disposable GitHub-hosted X11/Openbox')
    fixtures = {row['name']: row for row in final['fixtures']}
    assert list(fixtures) == ['A Alpha.md','B Beta.markdown','C Gamma.markdown','D Delta.md']
    for item in fixtures.values():
        path = run/'chooser-fixtures'/item['name']
        assert sha(path) == item['sha256'] and item['mtimeNs'] > 0
    unselected = read(clean,'fresh-no-prior-choice')
    assert unselected['explicit'] == {} and (unselected['effective'] is None or isinstance(unselected['effective'],str))
    assert sha(clean/'fresh-files.png') == unselected['frameSha256']

    def opened(row, app, label, fixture):
        assert row['fixture'] == fixture and row['pid'] > 0
        assert re.fullmatch('[0-9a-f]{64}',row['processSha256'])
        assert sha(evidence/(label+'-editor.png')) == row['frameSha256']
        if app == 'MarkWriter':
            assert row['processExe'] == '/usr/bin/markwriter' and row['processSha256'] == candidate
            assert row['contentSha256'] == fixtures[fixture]['sha256'] and row['documentId'] and row['startTick']
        else:
            assert row['processExe'] == '/usr/bin/gnome-text-editor'
        text = (evidence/(label+'-ocr.txt')).read_text()
        marker = 'S9Visible'+fixture.split()[1].split('.')[0]+'42'
        assert marker.lower() in re.sub(r'[^a-zA-Z0-9]','',text).lower()

    steps = [('initial-incumbent','initial-incumbent','Text Editor',True,TEXT,'A Alpha.md'),
             ('one-time','one-time','MarkWriter',False,TEXT,'A Alpha.md'),
             ('opt-in','opt-in','MarkWriter',True,MARK,'B Beta.markdown'),
             ('restored-incumbent','restore','Text Editor',True,TEXT,'A Alpha.md')]
    for label,prefix,app,always,expected,fixture in steps:
        row = read(evidence,label)
        assert row['app'] == app and row['fixture'] == fixture and row['persistent'] is always
        assert row['choice']['effective'] == expected
        assert [item.split(';')[0] for item in row['choice']['explicit'].values()] == [expected]
        states = row['switches']
        checks = [state['checked'] for state in states]
        assert checks[-1] is always and (not always or checks[-2:] == [False,True])
        for index,state in enumerate(states):
            stage = 'before' if index == 0 else 'after' if always and index == len(states)-1 else 'reset'
            assert state['method'].get('atspiChecked',state['checked']) is state['checked']
            assert sha(evidence/f'{prefix}-switch-{stage}-full.png') == state['fullFrameSha256']
            assert sha(evidence/f'{prefix}-switch-{stage}-label.png') == state['labelFrameSha256']
        assert sha(evidence/f'{prefix}-confirm-before.png') == row['preConfirmationSha256']
        assert (evidence/f'{prefix}-confirmed-open-label.png').stat().st_size > 32
        opened(row['opened'],app,'restore-confirm' if prefix == 'restore' else prefix,fixture)
    cold_starts = []
    for label,first,second in [('md-first','A Alpha.md','B Beta.markdown'),('markdown-first','C Gamma.markdown','D Delta.md')]:
        row = read(evidence,label)
        cold,warm = row['cold'],row['warm']
        assert (cold['pid'],cold['startTick']) == (warm['pid'],warm['startTick']) and cold['documentId'] != warm['documentId']
        assert row['choice']['effective'] == MARK and [item.split(';')[0] for item in row['choice']['explicit'].values()] == [MARK]
        opened(cold,'MarkWriter',label+'-cold',first)
        opened(warm,'MarkWriter',label+'-warm',second)
        cold_starts.append((cold['pid'],cold['startTick']))
    assert cold_starts[0] != cold_starts[1]
    opened(read(evidence,'restored-incumbent')['doubleClick'],'Text Editor','restore-double','B Beta.markdown')
    print('PASS native visible chooser targets, checkbox states, exact executable, both launch orders and restored incumbent')


if __name__ == '__main__':
    run, fresh, candidate, source = sys.argv[1:]
    verify_evidence(Path(run),Path(fresh),candidate,source)
