# MarkWriter PI 2.32 qualification

[PI ledger #285](https://github.com/rheiger/markWriter/issues/285) tracks [fixture inventory #286](https://github.com/rheiger/markWriter/issues/286), [native sample download #267](https://github.com/rheiger/markWriter/issues/267) and [initial editor gutters #287](https://github.com/rheiger/markWriter/issues/287).

## Public rollback baseline

Kickoff `main` was `349497e61611db164999596de52ec76cd7ffe000` locally and upstream. That commit has tree `a37104b7c0abd9eb4a776eac388d6a0458db54aa`, the same tree as the annotated tag `v2.31.9` at source `3e4e5185a698658702e9304caaa6ecbdf7e36cfa`. The exact tagged runs passed quality, packages and shell previews. The same-tree main run failed the Windows ordinary-user installed exercise. Keep its receipt separate from the successful tagged package. [Release](https://github.com/rheiger/markWriter/releases/tag/v2.31.9) · [PI 2.31 closeout](https://github.com/rheiger/markWriter/issues/265) · [Tagged quality](https://github.com/rheiger/markWriter/actions/runs/47688386587) · [Tagged packages](https://github.com/rheiger/markWriter/actions/runs/47688362967) · [Tagged shell previews](https://github.com/rheiger/markWriter/actions/runs/47688362996) · [Same-tree Windows failure](https://github.com/rheiger/markWriter/actions/runs/47688345793/job/146204922492)

Re-downloaded all 16 uploaded assets. Sizes and SHA-256 digests matched GitHub, and all 15 entries in `SHA256SUMS` passed. `SHA256SUMS` hashes to `d9f3ae1d30d25334e81e496b0c8dad83a4a3156348bbda303356063a548b65da`. The published 5,829-byte sample ZIP hashes to `e338dbac5962a463a53ad5e489f43268784723e3b97756a0b7a4a0a6f59fa437`. An independent rebuild from kickoff source matched byte for byte. Its five entries are `LICENSE`, `README.md`, `mixed-fences.md`, `source-fidelity.md` and `technical-writing.md`. [Public checksums](https://github.com/rheiger/markWriter/releases/download/v2.31.9/SHA256SUMS) · [Public manifest](https://github.com/rheiger/markWriter/releases/download/v2.31.9/release-manifest.json)

Downloaded the three exact tagged installed receipt archives, verified their archive digests against GitHub, and matched the sample Help, mixed-fence, backup and applicable rollback receipts against each platform manifest. Each installed sample archive matched the public ZIP. [macOS receipts](https://github.com/rheiger/markWriter/actions/runs/47688362967/artifacts/16004257833) · [Windows receipts](https://github.com/rheiger/markWriter/actions/runs/47688362967/artifacts/16005385544) · [Ubuntu receipts](https://github.com/rheiger/markWriter/actions/runs/47688362967/artifacts/16004921354)

On the arm64 macOS 27.2.1 (26B131) guest, verified the published DMG read-only, extracted its app into a disposable path, and verified its strict seals, arm64 executable, version and offline license files. The executable matched `7d732eb0322ad092940e0f5eb6a70314f97be14ff33d98878e5fae8046ada0f1` from the platform manifest. This verifies the rollback input. The downgrade and trial profile exercise use the cumulative candidate once built. [macOS manifest](https://github.com/rheiger/markWriter/releases/download/v2.31.9/macos-arm64.manifest.json)

The ordinary macOS baseline session ran with IP traffic denied and an isolated profile. Native Open selected a synthetic source-fidelity copy. The installed View menu switched between WYSIWYG, Source and Preview. The installed User Guide exposed its offline content and the legacy sample action. Normal Quit exited successfully. The synthetic file kept SHA-256 `20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e`.

## Local baseline

In an isolated checkout of the kickoff tree, Node 24.22.2 and npm 11.19.1 restored the frontend lockfile. Frontend tests passed 918 cases, lint and production build passed, and 37 repository tool tests passed. Rust 1.90.0 passed 76 locked tests with one ignored. The pinned Tauri CLI built the debug executable without installing or registering it. These are local source checks.

## Focused qualification

The native-download prototype ran from a locally built and ad hoc sealed macOS bundle in a disposable profile. The sandbox permitted only loopback IP, using a per-process trust root and a fixture restricted to the two versioned GitHub asset paths. The native Help menu opened the folder chooser, proposed `MarkWriter Samples` on a repeat request, and saved the exact baseline ZIP to a changed destination. The repeat showed the native replacement confirmation. Cancelling kept the original ZIP and produced no additional network request. The saved SHA-256 was `e338dbac5962a463a53ad5e489f43268784723e3b97756a0b7a4a0a6f59fa437`. The first provisional linker-signed bundle was not selectable by ordinary desktop automation. This was a provisional bundle, with production qualification still to follow.

## Candidate and tag evidence

Use the exact cumulative source and package digests in each receipt. Retain failed attempts before retrying. The guest available at kickoff can exercise the ordinary macOS app using isolated profiles. The pinned SupportOS host driver additionally requires control of the UTM host, the reviewed helper and the scoped offline guest. [SupportOS runbook](../supportos-qualification.md)
