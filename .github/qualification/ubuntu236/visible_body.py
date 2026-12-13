"""Check the exact visible synthetic body on alternative reads of one editor frame."""
import json
from hashlib import sha256
import re
import subprocess

from PIL import Image


def body_ocr(run, probe, crop, bounds, sentinel, diagnostics):
    x, y, width, height = bounds
    normalized = sentinel.casefold()
    readings = []
    with Image.open(probe) as source:
        if not (width > 0 and height > 0 and 0 <= x < x + width <= source.width and
                0 <= y < y + height <= source.height):
            raise RuntimeError('Foreground editor lies outside the retained display frame')
        editor = source.crop((x, y, x + width, y + height))
    capture_sha = sha256(probe.read_bytes()).hexdigest()
    # Every variant reads the same full-screen capture. The first retains the original OCR route.
    for method, frame, segmentation in (
        ('original', editor.resize((width * 2, height * 2)), '11'),
        ('native', editor, '11'),
        ('bilinear', editor.resize((width * 2, height * 2), Image.Resampling.BILINEAR), '6'),
    ):
        frame.save(crop)
        error = None
        try:
            text = run('tesseract', str(crop), 'stdout', '--psm', segmentation, timeout=8)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as failure:
            text = ''
            error = type(failure).__name__
        if method == 'original':
            accepted = normalized in re.sub(r'[^A-Za-z0-9]', '', text).casefold()
        else:
            lines = (re.sub(r'[^A-Za-z0-9]', '', line).casefold() for line in text.splitlines())
            accepted = any(line in {normalized, '3' + normalized} for line in lines)
        readings.append({'method':method, 'psm':segmentation, 'ocr':text, 'error':error, 'accepted':accepted,
                         'cropSha256':sha256(crop.read_bytes()).hexdigest()})
        record = {'captureSha256':capture_sha, 'readings':readings}
        diagnostics.write_text(json.dumps(record, indent=2) + '\n')
        if accepted:
            return text
    return None
