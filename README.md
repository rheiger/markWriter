# MarkWriter

MarkWriter is a cross-platform Markdown editor built with Rust, Tauri 2, React and TypeScript. Edit in CodeMirror 6 Markdown or Tiptap WYSIWYG, with a read-only Preview and self-contained HTML export.

## Download

**If Check for Updates fails in versions 2.32–2.35**, [download the latest stable release manually](https://github.com/rheiger/markWriter/releases/latest). Check the package against the release’s `SHA256SUMS`, save your work and follow the included upgrade instructions.

MarkWriter renders a bounded set of offline PlantUML sequence, class and flat component diagrams in the editor, exported HTML and Finder Quick Look. Download the Apple silicon macOS DMG, Windows x64 installer or Ubuntu 26.04 x64 DEB and verify it against `SHA256SUMS`. Debian 13 and Ubuntu 26.04 amd64 have separate [GNOME Files and Dolphin preview packages](docs/linux-preview-setup.md). Check the release for the matching distribution and Sushi version. The release includes installation and rollback instructions. [Latest release](https://github.com/rheiger/markWriter/releases/latest)

## Features

- Markdown and WYSIWYG editing, live Preview, independent windows, movable tabs, per-tab Undo/Redo, Find/Replace and tables.
- Native file operations and HTML export, local session recovery, themes and independent editor fonts.
- Offline syntax highlighting, Mermaid, [PlantUML sequence, class and flat component diagrams](docs/supported-markdown.md), [DOT](docs/dot-security.md), [DBML](docs/dbml-2.7.md), explicit math fences and [SQL DDL import preview](docs/sql-import-preview.md).
- Searchable offline **Help → User Guide** and a native **Help → Download Sample Files…** command.
- Default-on line numbers in Source, the raw pane of Split, WYSIWYG, and standalone Preview. On macOS, Finder Quick Look and the Preview pane also use the saved line-number preference.

Markdown is canonical. Navigation and view changes preserve its bytes. WYSIWYG preserves untouched source and may regenerate the syntax of edited blocks. Rendering is bounded and falls back to source when limits are exceeded. See [editing conventions](docs/supported-markdown.md) and [regex search](docs/regex-search.md). Plugins, draw.io and PDF export are not implemented.

## Build and develop

Start with [development environment setup](docs/development-setup.md) for machine checks, minimal installation, locked dependencies and an isolated desktop profile. The same guide applies to human developers and AI agents.

Use Node.js 24 or newer, npm 9 or newer, Rust 1.90 or newer and the platform’s Tauri prerequisites. See [CI](.github/workflows/v2-ci.yml) for platform dependencies.

```sh
npm --prefix frontend ci
npm run frontend:test
npm run frontend:lint
npm run frontend:build
(cd src-tauri && cargo test --locked)
```

On Windows x64, run `pwsh -File tools/stage-windows-preview.ps1` from the repository root before native tests or bundles. This step uses CMake and Visual Studio C++ to stage the bundled Explorer handler.

The [synthetic examples index](docs/examples.md) links sample documents, expected results, Help topics and isolated desktop checks.

For native development and a debug build without installation, follow the [isolated desktop launch and build instructions](docs/development-setup.md#5-launch-with-isolated-preferences-and-recovery). They use the pinned frontend Tauri CLI without a global CLI installation. A browser-only server does not provide native file dialogs, storage or menus.

## How we track work

MarkWriter uses [GitHub Issues](https://github.com/rheiger/markWriter/issues) as its public backlog. One repository keeps reports, implementation, and verification together. See the [roadmap and PI selection guidance](docs/roadmap.md) for current priorities, research candidates and redistribution checks. The legacy GitHub Project serves as a historical reference.

- Open or update an issue for a bug or feature. Include the affected version and platform, reproduction steps or expected behavior, and any remaining work. Use labels such as `bug`, `enhancement`, and the `P0`–`P3` priority levels to make the backlog easier to scan. Use a milestone when work is committed to a release.
- Link the issue from the [pull request](https://github.com/rheiger/markWriter/pulls) and record what was tested. Use `Fixes #…` when the PR resolves the full issue. For partial work, link the PR and summarize what remains in the issue.
- Review [GitHub Actions](https://github.com/rheiger/markWriter/actions) before merging and record shipped changes in the release notes. CI and packaging use GitHub-hosted runners. Record installed-app or physical desktop checks separately when they are needed.

## Project information

[Changelog](CHANGELOG.md) · [Release notes](docs/releases/) · [Architecture](docs/architecture.md) · [Document ownership](docs/document-ownership.md) · [Preview correspondence](docs/preview-correspondence.md) · [Project guidance](AGENTS.md)

Historical implementation and qualification documents are available in [Git history before cleanup](https://github.com/rheiger/markWriter/tree/3dcf648b412eaf9f73bef82e846f83ced0008156). Bundled dependency licenses and attribution are provided in the app and release notices. MarkWriter uses the [MIT License](LICENSE).
