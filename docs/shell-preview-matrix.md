# Shell preview format and registration matrix

The Finder columns record ordinary provider selection and visible output for
the exact **v2.35.10 sample ZIP** on macOS 27.2.1 (26B131), arm64. The routing
column describes the current source. Finder selects a provider based on the
installed declarations, the resolved UTI and competing providers. Its
selection is separate from default-app registration and from renderer output.
[Finder release receipt](https://github.com/rheiger/markWriter/releases/download/v2.35.10/macos-finder-acceptance.json) ·
[Preview types](../native/quicklook/Info.plist) ·
[Custom type imports](../native/quicklook/SourceTypes.plist) ·
[Safe route](../native/quicklook/SafeFileReader.swift) ·
[Renderer](../native/quicklook/PreviewRenderer.swift)

**MW** means the observed provider was `com.markwriter.app.quicklook`.
**Native** means the receipt attributed the result to macOS. **Color** means
the separate Light and Dark token review attributed color on that surface.
Where it used another fixture, the filename appears in the cell. Other cells
report the visible output that was reviewed. The explicit labels shown below
are the canonical grammar and relevant filename-style aliases for Markdown
fences. They apply independently of Finder routing.
[Explicit label resolution](../frontend/src/lib/codeHighlight.ts)

Quick Look Markdown previews can color [explicit `sed` and `rpmspec` fences](supported-markdown.md#explicit-sed-and-rpm-spec-fences).
The `spec` label stays plain. Each fence can use up to 131,072 UTF-16 units,
16,384 per line and 24,576 spans, subject to shared limits of 262,144 ordinary
code units and 65,536 spans and the renderer deadline. Standalone sed stays
plain. Finder checks the contents of `.spec` files separately.

## RPM spec files

Select the [positive fixture](../native/quicklook/tests/fixtures/source/colors.spec)
in Finder. Press Space, then close Quick Look and show the Preview pane.
Look for distinct colors on the first comment, `Name`, `%description` and
`%{name}`. The `printf` line should stay plain. Repeat with the two-line
`example.spec` from the sample ZIP. Both lines should remain literal.

MarkWriter checks complete lines within the first 4 KiB of UTF-8. A final
line without a newline counts only at the end of the file. Each of `Name:`,
`Version:` and `Release:` must appear once with a simple nonempty value
before an exact `%description` or `%build` heading. Fields and headings
must start in the first column. A release may end in `%{?dist}`. Blank
lines, ordinary comments and simple Summary, License, URL, Source and
Source0 fields are allowed. Indented examples, a byte-order mark and
comments with macro openers keep the file plain. Other preambles can
fall back to plain text, even for valid RPM packages. No command runs
and no macro expands.

The same check controls the early selectable RTF reply and the HTML path.
Source over 128 KiB stays plain within the 1 MiB preview limit. Lines over
16,384 UTF-16 units or more than 24,576 tokens also trigger fallback.
The [controlled package probe](../tools/test-quicklook-color-package.sh)
checks text and colors independently of provider selection.

| Installed macOS 27.2.1 baseline | Space, Light and Dark | Preview pane, Light and Dark |
| --- | --- | --- |
| v2.40.2 `colors.spec` | MW PDF, plain | MW PDF, plain |
| v2.40.2 `example.spec` | MW PDF, plain | MW PDF, plain |

The [baseline comparison](https://github.com/rheiger/markWriter/issues/371#issuecomment-7890676834)
matched the verified extension process and timed PDF replies to each
capture. See the [installed candidate checks](https://github.com/rheiger/markWriter/issues/371)
for the package identity and results on each surface. The historical table
below uses the original sample.

## Priority cases

| Archive filename | Grammar and explicit fence labels | Safe Finder mapping and OS registration | v2.35.10 Finder Space | v2.35.10 Finder Preview pane |
| --- | --- | --- | --- | --- |
| `example.m` | Objective-C (`objectivec`, `objective-c`, `objc`, `obj-c`, `m`) | S3 adds `public.objective-c-source`; requires a matching `.m` suffix and clear bounded text for color | Native source | Native source |
| `example.mm` | Objective-C++ (`objectivecpp`, `objective-c++`, `objc++`, `obj-c++`, `mm`) | S3 adds `public.objective-c-plus-plus-source`; requires matching `.mm` and clear bounded text | Native source | Native source |
| `example.rs` | Rust (`rust`, `rs`) | `.rs` → Rust under `com.markwriter.rust-source` | MW source; color on `short.rs`, `build.rs` | MW source; color on `short.rs`, `build.rs` |
| `example.swift` | Swift (`swift`) | `.swift` → Swift under `public.swift-source` | MW source; color on `format.swift` | MW source; color on `format.swift` |
| `xml.plist` | XML (`xml`, `plist`) | XML plist recognized by its header; `.plist` under `com.apple.property-list` or `com.apple.xml-property-list` | MW XML with verified color on the version attribute, element and key | MW XML with verified color on the version attribute, element and key |
| `binary.plist` | XML after bounded decoding; explicit `plist` labels XML text | `.plist` plus valid `bplist00` data under `com.apple.property-list` | MW decoded XML and notice | MW decoded XML and notice |
| `Dockerfile` | Dockerfile (`dockerfile`, `docker`) | Case-sensitive exact filename eligible under `public.data` | MW source | MW source |
| `.gitignore`, `.dockerignore` | Ignore syntax (`ignore`, `gitignore`, `dockerignore`, `.gitignore`, `.dockerignore`) | Case-sensitive exact names eligible under `public.data` | MW literal glob visible | MW literal glob visible |
| `example.ts` | TypeScript (`typescript`, `ts`, `tsx`) | `.ts` needs bounded UTF-8 without transport framing; baseline UTI `public.mpeg-2-transport-stream`, S3 also checks bytes under `com.microsoft.typescript` | MW source | MW source |
| `example.tsx` | TypeScript (`typescript`, `ts`, `tsx`) | `.tsx` → TypeScript; observed `com.microsoft.typescript` | MW literal TSX markup visible | MW literal TSX markup visible |
| `example.jsonb` | JSON (`json`, `jsonb`) | `.jsonb` under `com.markwriter.jsonb`; validate bounded JSON then show source | MW JSON text | MW JSON text |
| `binary.jsonb` | Binary rejection | `.jsonb` under `com.markwriter.jsonb`; binary control bytes trigger the notice | MW binary JSONB notice | MW binary JSONB notice |
| `flake.lock` | JSON (`json`) | Exact `flake.lock` plus recognized JSON shape under `com.markwriter.lock-file` | MW Flake fields visible | MW Flake fields visible |
| `uv.lock` | TOML (`toml`) | Exact `uv.lock` plus recognized uv TOML markers under `com.markwriter.lock-file` | MW uv fields visible | MW uv fields visible |
| `example.lock` | Literal text | Generic `.lock` is eligible under `com.markwriter.lock-file` and takes unsupported-type fallback | MW literal content | MW literal content |
| `example.spec` | RPM spec fences (`rpmspec`), literal two-line control | `.spec` under `com.markwriter.rpm-spec`, [preamble check](#rpm-spec-files) | MW Name and Version fields visible | MW Name and Version fields visible |
| `source-fidelity.md`, `technical-writing.md`, `editor-gutters.md`, `example.markdown` | Markdown; explicit code and renderer labels inside the documents | `.md` and `.markdown` under `net.daringfireball.markdown` | MW checked visible prose or heading | MW checked visible prose or heading |
| `example.mdown`, `example.mkd` | Markdown | Both suffixes declared under `com.markwriter.markdown-alias`, which conforms to the Markdown UTI | MW Markdown heading | MW Markdown heading |
| `mixed-fences.md` | Markdown. The editor and HTML export can detect unlabeled code within [documented limits](supported-markdown.md#highlighting-unlabeled-code-fences). | `.md` under `net.daringfireball.markdown`. Finder colors recognized explicit labels and leaves unlabeled code plain. | MW heading and prose reviewed; fence-level check open | MW heading and prose reviewed; fence-level check open |

The release coexistence cases observed both the native generic preview and the
test competitor on `OtherFile`. The competitor also served `Dockerfile`.
S3's local type probe declined the unrelated generic `Unrelated` file before
reading it. It handed 188-, 192- and 204-byte packet controls and a synthetic
playable `.ts` to the native media URL. A local player decoded the playable
fixture. S3 Finder playback and controls remain to be checked.

S3's controlled native and WebKit run exercised `plain.m`, `mixed.mm` and
explicit Objective-C fences with distinct lexical styles. It also checked
ambiguity, binary and invalid UTF-8 rejection, malformed and long input, and
size-limit fallback. The color probe checked both light and dark render output
and selectable rich-source formats where applicable. Both installed Finder
surfaces require their own S3 observations, including provider identity,
selection, dark appearance and before/after file hashes. See the
[S6 fixture index](sample-fixture-coverage.md#run-the-shared-checks) for the
repeatable checks.

## Other shells

| Surface | OS registration and renderer | v2.35.10 installed evidence | Scope to verify |
| --- | --- | --- | --- |
| Windows x64 Explorer Preview pane | Installer registers `.md` and `.markdown` for the MarkWriter Preview Handler; bounded basic Markdown to RTF | Windows Server 2025 build 26100. Unicode Markdown and the `.markdown` selection case passed, the x64 Prevhost loaded the installed DLL at low integrity, and the fixture was preserved. [Explorer receipt](https://github.com/rheiger/markWriter/releases/download/v2.35.10/explorer.preview.json) | Exact archive files on the candidate. Alias suffixes and standalone source/data lie outside the installer registration. |
| Ubuntu x64 Nautilus Space (Sushi) | Optional user-local `text/markdown` viewer; bounded basic Gtk rendering | Ubuntu 26.04.1 LTS, Sushi `50.0-0ubuntu0.1`. The installed viewer displayed formatted Markdown and removal restored literal rendering. [Sushi receipt](https://github.com/rheiger/markWriter/releases/download/v2.35.10/sushi.preview.json) | Exact archive files and observed MIME on the candidate. Alias results depend on MIME classification. Standalone source/data lie outside companion scope. |
| Debian 13 amd64 GNOME Files Space (Sushi) | Optional user-local `text/markdown` viewer for Sushi `46.0-2` | Debian’s Files viewer is new in 2.36. The 2.35.10 release has no Debian viewer ZIP. | Use the [Debian ZIP](install-2.36.md#gnome-files-preview-on-debian-13-and-ubuntu-2604-amd64). Check literal source before installation, formatted Markdown with the viewer and literal source again after removal. |
| Ubuntu x64 and Debian amd64 Dolphin thumbnails | Optional `text/markdown` KIO thumbnail plugin | Ubuntu 26.04.1 LTS and Debian 13. Each showed the MarkWriter thumbnail after enablement and omitted it when disabled or removed. [Ubuntu receipt](https://github.com/rheiger/markWriter/releases/download/v2.35.10/dolphin.preview.json) · [Debian receipt](https://github.com/rheiger/markWriter/releases/download/v2.35.10/dolphin-debian.preview.json) | Exact archive files and observed MIME on the candidate. Alias results depend on MIME classification. Standalone source/data lie outside companion scope. |

## Limits and remaining desktop checks

Swift fallback escapes document text and limits input to 1 MiB. Optional
offline WebKit enrichment adds styles and richer Markdown within size and
time budgets. Markdown and fenced code have feature-specific limits. Stay
within the documented diagram and math subsets, and record visible fallback
and provider selection when a limit is exceeded. [Supported Markdown](supported-markdown.md) ·
[WebKit renderer](../native/quicklook/QuickLookWebRenderer.swift)

Use disposable profiles and the exact candidate package. Check Finder Space
and the Preview pane with the editor open and closed, in Light and Dark.
Record the selected executable or provider for each surface, followed by the
actual output, selection and file hashes. Run separate coexistence,
upgrade and rollback checks. Preserve existing associations and check
Open With separately. [SupportOS runbook](supportos-qualification.md)

For the earlier structured-data cases and formatting limits, see the
[structured Finder walkthrough](finder-structured-qualification.md). The
v2.35.10 release receipt also includes the two-surface catalog, image and
generic controls, app-open and cold observations, Light and Dark tokens,
gutter and selection checks, and rollback identities.

The [earlier Finder matrix](https://github.com/rheiger/markWriter/blob/v2.35.10/docs/shell-preview-matrix.md)
retains the hybrid TSX and JavaScript module DMG, earlier competing-provider
runs and PI 2.13 structured-format acceptance.
