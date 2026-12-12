# Shared sample fixture index

The [fixture catalog](../tools/samples/fixtures.json) supplies the exact filenames,
original synthetic sources or deterministic inline bytes, expected Finder
routing, and Swift fallback fragments or decline. The ZIP builder and macOS
registration probe use the same catalog. The ZIP contains the sample and
control rows, a generated `README.md` based on the
[sample walkthrough](../tools/samples/README.md), and the project's MIT
`LICENSE`. The probe-only files are staged for testing.

The [priority matrix](shell-preview-matrix.md#priority-cases) indexes Objective-C
and Objective-C++, Rust, Swift, both plist variants, the exact Dockerfile and
ignore names, TypeScript and TSX, JSONB, lock files, RPM spec, Markdown suffixes
and the mixed-fences example. It records registration, provider and output on
each Finder surface. The [other shell results](shell-preview-matrix.md#other-shells)
record Explorer, Sushi and Dolphin independently.

## Additional archive fixtures

The v2.35.10 Finder receipt verified visible markers from these archive entries
in both Space and the Preview pane, with the MarkWriter provider. The
expectations below describe the Swift fallback and grammar routes. The separate
color review confirmed `example.bash` and used additional CSS fixtures.

| Archive filename | Expected Finder output |
| --- | --- |
| `compact.json` | Indented JSON, exact large integer and final Unicode value. |
| `partial.jsonl`, `partial.ndjson` | Format records independently, report the invalid second record and retain the valid final record. |
| `element.xml`, `mixed.xml` | Element-only formatting, or escaped literal mixed-content XML with its notice. |
| `block.yaml`, `block.yml`, `flow-anchor.yaml`, `flow-anchor.yml` | Format block mappings and lists. Preserve flow collections, anchors and aliases in literal fallback. |
| `example.sh`, `example.bash`, `example.py`, `example.sql`, `example.toml` | Escaped source eligible for Bash, Python, SQL or TOML color. |
| `example.mk`, `example.mak`, `Makefile`, `GNUmakefile` | Escaped source eligible for Makefile color. The extensionless names require host registration to route. |
| `example.h`, `example.cpp`, `example.js`, `example.mjs`, `example.css` | Escaped source eligible for C, C++, JavaScript or CSS color. C headers use the C grammar. |
| `example.ps1`, `example.bat` | Escaped PowerShell or batch with narrow imported types. The batch sample preserves CRLF. |

## Probe-only fixtures

| Staged filename | Expected check |
| --- | --- |
| `example.md` | Standard Markdown suffix and heading. |
| `example.json`, `example.jsonl`, `example.ndjson`, `example.xml`, `example.yaml`, `example.yml` | Compact data samples for the registration and formatter controls. |
| `example.cfg`, `example.config`, `example.cmd`, `example.psd1`, `example.psm1` | Decline the unhandled suffix when another type declaration would otherwise route it. Preserve preexisting editor and provider choices. |
| `example.txt` | No broad text declaration. The direct renderer produces a literal notice if forced. |

## Examples beyond the archive

The [examples index](examples.md) covers editor fidelity and recovery,
backup restore, C-family fence detection, diagrams, explicit mathematics,
SQL import, active HTML export links and native shell walkthroughs.
`mixed-fences.md` already covers strong unlabeled detection, ambiguity,
explicit overrides and later neighbors. S7's compact adversarial input
belongs to automated and desktop regression testing.

A real playable MPEG stream and the packet-size controls are separate S3
assets. Keep those alongside the extracted text `example.ts` when testing
Finder. The two bytes in `binary.jsonb` exercise the binary rejection path.
RPM spec has literal preview coverage and no dedicated grammar. Markdown
suffix aliases have Finder evidence, while Explorer omits them and Linux
depends on the observed MIME mapping. Unqualified cases and broader formats
remain tracked under [#76](https://github.com/rheiger/markWriter/issues/76),
[#77](https://github.com/rheiger/markWriter/issues/77),
[#197](https://github.com/rheiger/markWriter/issues/197) and
[#284](https://github.com/rheiger/markWriter/issues/284).

## Run the shared checks

Run the archive and index checks from the repository root with Node 24
or newer. They independently extract the ZIP and compare entries and bytes.
On macOS, stage a disposable copy and run the Swift renderer and type checks.

```sh
node --test tools/build-samples.test.mjs
scratch=$(mktemp -d)
node tools/samples/fixtures.mjs "$scratch/fixtures"
xcrun swiftc tools/quicklook-registration-probe.swift -o "$scratch/probe"
"$scratch/probe" "$scratch/fixtures" > "$scratch/types-before.json"
cat native/quicklook/{PreviewRenderer,SimpleXMLFormatter,JSONFormatter,FinderBinaryPlist,SafeFileReader}.swift \
  native/quicklook/tests/main.swift | xcrun swift -
```

The package probe also compares the resolved type, matching declarations,
effective Open With application and fixture hashes after exact app
registration. PlugInKit records discovery. For desktop acceptance, record
the package and provider hashes, OS build, selected provider, visible markers
and token colors or fallback, and before/after fixture hashes for each
surface. The [shell matrix](shell-preview-matrix.md) holds qualification
results and the [structured Finder walkthrough](finder-structured-qualification.md)
covers renderer limits and coexistence.

For editor gutter acceptance, use the
[canonical source](../tools/fixtures/editor-gutters/source.md) with LF and
CRLF, each with and without a final newline. Compare app Preview, rendered
Split, Finder Space and Finder Preview pane separately. The Swift suite
also derives an oversized source control. [Gutter walkthrough](../tools/samples/README.md#editor-gutter-walkthrough)
