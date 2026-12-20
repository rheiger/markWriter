#!/usr/bin/env python3
"""Stage synthetic source fixtures for tools/test-quicklook-color-package.sh.

Run with a new output path. The handoff directory is for Finder only. Never
pass its movies to the color probe, which intentionally bypasses dispatch.
--with-media uses a local FFmpeg with libx264 to make a small playable movie.
"""

import argparse
import hashlib
import json
import plistlib
import subprocess
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--with-media", action="store_true")
    args = parser.parse_args()
    root = args.output
    root.mkdir()
    manifest = {"visual": [], "limits": [], "handoff": []}
    for group in manifest:
        (root / group).mkdir()

    def add(group, filename, source, language=None, tokens=(), markers=(), fallback=None):
        data = source.encode() if isinstance(source, str) else source
        (root / group / filename).write_bytes(data)
        manifest[group].append(dict(filename=filename, language=language, digest=hashlib.sha256(data).hexdigest(),
                                    bytes=len(data), tokens=tokens, nativeMarkers=markers, fallback=fallback))

    objc = ('@interface Marker : NSObject\n- (void)show;\n@end\n'
            '@implementation Marker\n- (void)show { NSLog(@"Café"); }\n@end\n')
    mixed = ('#include <array>\nconstexpr int count = 42;\n'
             '@implementation Marker\n- (void)show { NSLog(@"Mixed"); }\n@end\n')
    xml = '<?xml version="1.0"?>\n<plist version="1.0"><dict><key>key</key><string>Café</string></dict></plist>\n'
    keyword, string, number = ".hljs-keyword", ".hljs-string", ".hljs-number"
    examples = [
        ("plain.m", "m", objc, [(keyword, "@interface"), (string, '@"Café"')]),
        ("mixed.mm", "mm", mixed, [(keyword, "constexpr"), (number, "42"),
                                  (keyword, "@implementation"), (string, '@"Mixed"')]),
        ("short.rs", "rs", 'fn main() { println!("Rust"); }\n', [(keyword, "fn"), (string, '"Rust"')]),
        ("short.swift", "swift", 'let title = "Swift"\n', [(keyword, "let"), (string, '"Swift"')]),
        ("xml.plist", "plist", xml, [(".hljs-name", "plist"), (string, '"1.0"')]),
        ("Dockerfile", "dockerfile", 'FROM scratch\nLABEL sample="COLOR"\n', [(keyword, "FROM"), (string, '"COLOR"')]),
        ("source.ts", "ts", "export const value: number = 73;\n", [(keyword, "export"), (number, "73")]),
        ("source.tsx", "tsx", 'const title = "Hello";\nconst badge = <strong>{title}</strong>;\n',
         [(keyword, "const"), (string, '"Hello"')]),
    ]
    fences = []
    for filename, label, source, tokens in examples:
        add("visual", filename, source, label, tokens)
        fences.append(f"~~~{label}\n{source}~~~\n")
    add("visual", "source-fences.md", "\n".join(fences), "markdown",
        [(keyword, "@interface"), (keyword, "constexpr"), (string, '@"Mixed"'), (number, "73")])
    tests = Path(__file__).resolve().parent
    add("visual", "colors.spec", (tests / "fixtures/source/colors.spec").read_bytes(), "finder-rpmspec",
        [(".hljs-comment", "# RPM preview · café"), (".hljs-attr", "Name"),
         (keyword, "%description"), (".hljs-variable", "%{name}")])
    samples = json.loads((tests.parents[2] / "tools/samples/fixtures.json").read_text(encoding="utf-8"))
    control = next(item for item in samples if item["name"] == "example.spec")
    add("limits", "example.spec", control["text"], markers=["Unsupported file type", "Name: fixture", "Version: 1"])
    add("visual", "binary.plist", plistlib.dumps({"key": "value"}, fmt=plistlib.FMT_BINARY),
        markers=["Decoded binary property list", "&lt;string&gt;value&lt;/string&gt;"])
    add("limits", "ambiguous.m", "% @interface Example\nfunction y = square(x)\n  y = x.^2;\nend\n",
        markers=["Showing literal text", "square(x)"])
    add("limits", "map.mm", '<map version="1.0"><node TEXT="Read me"/></map>', markers=["Showing literal text", "&lt;map"])
    add("limits", "binary.m", b"@interface Marker\n\x00", markers=["Binary data"])
    add("limits", "invalid.mm", b"\xff\xfe", markers=["UTF-8"])
    add("limits", "malformed.m", '@implementation Marker\nNSLog(@"<script>&',
        "objectivec", [(keyword, "@implementation"), (".hljs-built_in", "NSLog")], ["&lt;script&gt;&amp;"])
    add("limits", "long.mm", mixed + "//" + "x" * 16384, "objectivecpp", fallback="Source highlighting limit")
    add("limits", "over-color.m", objc + "x" * (128 * 1024) + "FINAL", markers=["128 KiB", "FINAL"])
    add("limits", "over-file.mm", b"x" * (1024 * 1024 + 1), markers=["1 MiB"])
    add("handoff", "Unrelated", "FROM scratch\n")
    for offset, stride in [(0, 188), (4, 192), (0, 204)]:
        packets = bytearray(b"A" * (stride * 4))
        packets[offset::stride] = b"GGGG"
        add("handoff", f"packets-{stride}.ts", packets)
    if args.with_media:
        movie = subprocess.check_output([
            "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24",
            "-t", "4", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-f", "mpegts", "pipe:1",
        ])
        if not 0 < len(movie) <= 1024 * 1024:
            raise ValueError("Movie must exercise byte inspection below the file-size limit")
        add("handoff", "playable.ts", movie)
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
