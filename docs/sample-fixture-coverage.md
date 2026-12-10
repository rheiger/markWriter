# Shared sample fixtures and preview coverage

The [fixture catalog](../tools/samples/fixtures.json) records each exact filename,
its original repository source or deterministic inline bytes, the Finder type
to look for, and the expected output fragments. The ZIP builder and macOS
registration probe stage from that same catalog. The [sample walkthrough](../tools/samples/README.md)
explains the desktop surfaces. The ZIP adds the inventory and exact filenames to
that walkthrough. Its `LICENSE` is the [project MIT license](../LICENSE).
The two plist variants preserve the old registration probe’s single
`key = value` dictionary as XML and binary. The batch example preserves CRLF.
The file named `binary.jsonb` contains a two-byte binary rejection control.

## macOS arm64

The registration column identifies the declaration or host-dependent route to
check. The type probe records resolved types, matching declarations, the
effective Open With application and the SHA-256 of each exact fixture before and
after package registration. The associated PlugInKit receipt records discovery
by installed bundle path. The Swift test checks the exact staged bytes against
the catalog’s fallback HTML fragments or provider decline. Syntax-color claims
need WebKit or desktop output. The preview matrix records past desktop
observations by package and OS. [Shell preview matrix](shell-preview-matrix.md)

| Exact archive filenames | Fallback or renderer expectation | Finder registration | Finder Space evidence |
| --- | --- | --- | --- |
| `source-fidelity.md`, `technical-writing.md`, `mixed-fences.md`, `editor-gutters.md`, `example.markdown` | Readable Markdown. The fixture catalog checks prose and fence markers; the app covers math and diagrams separately. | Declared Markdown type for both suffixes | Prior packages exercised other `.md` inputs. These exact filenames and bytes are pending. |
| `example.mdown`, `example.mkd` | Markdown heading when routed | Host-dependent controls | Pending |
| `compact.json` | Indented data, exact integer and final Unicode text | Declared JSON | Structured example observed on the PI 2.13 test DMG. Current package pending. |
| `partial.jsonl`, `partial.ndjson` | Per-record formatting, a second-record warning and visible final record | Declared JSON Lines types | Both structured examples observed on the PI 2.13 test DMG. Current package pending. |
| `element.xml`, `mixed.xml` | Element-only formatting and mixed-content literal fallback respectively | Declared XML | Both structured examples observed on the PI 2.13 test DMG. Current package pending. |
| `block.yaml`, `block.yml`, `flow-anchor.yaml`, `flow-anchor.yml` | Block formatting and flow/anchor/alias literal fallback | Declared YAML for both suffixes | Formatted and literal routes observed on the PI 2.13 test DMG under both suffixes. Current package pending. |
| `example.sh`, `example.bash`, `example.py`, `example.sql`, `example.toml` | Escaped source eligible for Bash, Python, SQL or TOML color | Shell, Python and SQL declarations, plus both TOML declarations. Bash resolved through the Shell supertype on the documented host. | Pending |
| `example.mk`, `example.mak` | Escaped source eligible for Makefile color | Declared Make source type | Pending |
| `Makefile`, `GNUmakefile` | Escaped source eligible for Makefile color when routed | Exact-name renderer controls. Finder route pending. | Pending |
| `example.h`, `example.cpp`, `example.js`, `example.css` | Escaped source eligible for C, C++, JavaScript and CSS color respectively | Declared C header, C++, JavaScript and CSS types | Color observed on other fixture bytes in the earlier macOS 26.6.2 candidate. Current exact cases pending. |
| `example.mjs`, `example.tsx` | Escaped source eligible for JavaScript and TypeScript color respectively | JavaScript and TypeScript types on the documented macOS 27.2.1 host | Color observed on other fixture bytes in the hybrid v2.8.2/v2.9.1 test DMG. Current exact cases pending. |
| `example.ps1`, `example.bat` | Escaped PowerShell and batch source eligible for lexical color | Narrow imported types. The hosted probe requires the expected type on hosts without a competing declaration. | Pending |
| `Dockerfile`, `.dockerignore`, `.gitignore` | Escaped Dockerfile and ignore-file source eligible for syntax color when routed | Exact-name renderer controls. Finder routes pending. | Pending |
| `xml.plist`, `binary.plist` | XML lexical color when routed, binary rejection notice when forced through the renderer | Narrow XML declaration. Generic and binary plist remain with OS and existing providers. | Pending for both controls |
| `example.jsonb`, `binary.jsonb` | JSON text color and explicit binary rejection when routed | No dedicated declaration | Pending for both controls |
| `flake.lock`, `uv.lock`, `example.lock`, `example.spec` | Recognized Flake JSON and uv TOML are eligible for color. The generic lock and RPM spec remain literal. | No dedicated registrations | Pending for all four controls |
| `example.ts` | Declined before reading | Preserve the MPEG transport stream type and default editor | Historical real MPEG preview preserved on macOS 27.2.1. This text control and real-media coexistence on the current package are pending. |
| `example.rs`, `example.swift` | Escaped source eligible for Rust and Swift syntax color | Dedicated Rust and Swift source types | Pending for both controls |
| `example.m`, `example.mm` | Unsupported-type literal fallback if forced to the standalone renderer | No dedicated declarations | Pending for both controls |

Every listed filename still needs a separate **Finder Preview pane** receipt
on the current package. For Finder Space, the historical structured evidence
uses the macOS 27.2.1 (26B131) PI 2.13 test DMG with source
`5413349980258e4978ef19130157ce76bdff7a25` and the
`com.markwriter.app.quicklook` provider. See the matrix for the authoritative
source, sealed package and renderer digests, observed output, and unchanged
fixture sizes and hashes. The earlier color observations are contextual and do
not establish the current sample bytes. [Historical Finder receipts](shell-preview-matrix.md)

## Windows and Ubuntu

| Exact archive filenames | Windows x64 Explorer | Ubuntu 26.04 x64 Nautilus/Sushi | Ubuntu 26.04 x64 Dolphin |
| --- | --- | --- | --- |
| `source-fidelity.md`, `technical-writing.md`, `mixed-fences.md`, `editor-gutters.md`, `example.markdown` | Installer registers both suffixes for bounded Markdown-to-RTF previews. Exact-file installed checks pending. | Optional Sushi 50.0-0ubuntu0.1 renders bounded Markdown as Gtk text when MIME is `text/markdown`. Exact-file installed selection pending. | Optional plugin supplies a Markdown thumbnail when MIME is `text/markdown`. Exact-file installed selection pending. |
| `example.mdown`, `example.mkd` | Outside the installer’s registered Markdown suffixes. | No suffix-specific guarantee. Record the MIME type and provider if qualified. | No suffix-specific guarantee. Record the MIME type and provider if qualified. |
| All other rows | Outside MarkWriter’s Explorer provider scope. | Outside MarkWriter’s Sushi provider scope. | Outside MarkWriter’s Dolphin plugin scope. |

Use the installed package workflow for the Explorer registration, RTF renderer
and driver checks and the individual Linux add-on tests for Sushi and Dolphin.
Record any actual file-manager observations separately. Release receipts from
PI 2.31 cover the earlier archive and installation, including its extracted
fidelity sample. [Production package workflow](../.github/workflows/tauri-prerelease.yml) ·
[Native shell workflow](../.github/workflows/shell-previews.yml) ·
[PI 2.31 closeout](https://github.com/rheiger/markWriter/issues/265)

## Run the shared checks

On macOS, stage disposable copies into a new folder and compile the read-only
type probe from the repository root. The production package harness also reruns
the probe after registering its exact installed app.

```sh
scratch=$(mktemp -d)
node tools/samples/fixtures.mjs "$scratch/fixtures"
xcrun swiftc tools/quicklook-registration-probe.swift -o "$scratch/probe"
"$scratch/probe" "$scratch/fixtures" > "$scratch/types-before.json"
cat native/quicklook/{PreviewRenderer,SimpleXMLFormatter,JSONFormatter,SafeFileReader}.swift \
  native/quicklook/tests/main.swift | xcrun swift -
```

The [structured Finder walkthrough](finder-structured-qualification.md) gives
the visual expected results and isolated provider coexistence procedure. For
each installed observation record the exact filename, architecture and OS/build,
package version and SHA-256, provider bundle identifier and executable path and
SHA-256, the surface exercised, expected and observed rendering, and the
before/after fixture digests. For `.ts`, bring a separately validated synthetic
MPEG transport stream alongside the text fixture and compare its existing
provider and Open With result.

For the editor, use the [canonical gutter source](../tools/fixtures/editor-gutters/source.md)
with LF and CRLF, each with and without a final newline. The canonical bytes
have SHA-256
`c77f6999e534121b25b822eb85de697426aa77f2981a9bc3bacd988dab88138f`.
The source anchors are the TSX payload at lines 10–11, rendered Mermaid at
14–17, and resumed heading at line 19. Math at 21–23, an unknown fence at
25–27, and malformed Mermaid at 29–32 distinguish rendering from readable
fallback. The Swift suite also derives an oversized version for its local
truncated-source check. Record app Preview, rendered Split, Finder Space and
Finder Preview pane separately for [#281](https://github.com/rheiger/markWriter/issues/281).
Standalone routing and rendering changes remain tracked under
[#284](https://github.com/rheiger/markWriter/issues/284).
