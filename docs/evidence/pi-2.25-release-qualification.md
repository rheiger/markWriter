# PI 2.25 release qualification

[MarkWriter v2.25.4](https://github.com/rheiger/markWriter/releases/tag/v2.25.4) points to `6e183a8bb9e24a60edaa54d5c38709b4eb4eba27`. The public asset set was downloaded again and verified against the release manifest and all 14 SHA-256 entries. [PI record](https://github.com/rheiger/markWriter/issues/216)

The unattended installed gate ran inside the dedicated offline Apple-silicon UTM guest on macOS 27.2.1 (26B131), using UTM 5.0.9 build 132 and guest Screen Recording. The pinned helper source was `e297218deb604782a6521c315a8602816791506f` with CDHash `aaa8e7b9171fd41ae2fbf4223085f3ac22cf6af3`. Both phases used LF and CRLF on different cold boots and a third boot for recovery. The installed editor saved exact fixture bytes with one native Save. The actual Finder preview invoked the expected sealed provider. Every test boot shut down gracefully.

| Artifact | macOS DMG SHA-256 | LF boot | CRLF boot | Recovery boot |
| --- | --- | --- | --- | --- |
| Merged | `956696f4002075c036c5ccad241777b0a8cd75023edaccc4f543b6922d7477b3` | `a6866bb4-935c-44c8-88c7-ed4ac2478146` | `f52cdedd-8e35-4b5c-b8c6-611c1ccca09c` | `0f324065-6ffc-4aa3-8ee6-2e8f4d8cdadf` |
| Tagged | `b57d6db58fd18983cefe413507441d8d33f97366ce316c158a2731ece1946b3f` | `d4f370de-4521-4bf8-bc57-5570d0208488` | `455af054-3027-4eee-bdc7-d1a3039593aa` | `32283356-66b8-47d4-9112-23ce661eaf87` |

Recovery rejected the bad digest before installation, cleaned the intentional live timeout, and qualified the next request with the expected provider.

## Hosted evidence

- Merged package checks. [Quality and native builds](https://github.com/rheiger/markWriter/actions/runs/46297772185) · [Production packages](https://github.com/rheiger/markWriter/actions/runs/46297772188) · [Shell previews](https://github.com/rheiger/markWriter/actions/runs/46297800430)
- Tagged package checks. [Quality and native builds](https://github.com/rheiger/markWriter/actions/runs/46299361920) · [Production packages](https://github.com/rheiger/markWriter/actions/runs/46299355312) · [Shell previews](https://github.com/rheiger/markWriter/actions/runs/46299355259)
