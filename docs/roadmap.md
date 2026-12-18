# MarkWriter roadmap

The [live backlog](https://github.com/rheiger/markWriter/issues) owns acceptance criteria and delivery status. This roadmap records the 30 November 2026 triage against v2.27.3. Use it when selecting a PI and revise it when priorities change.

## Selecting work

Use the [PI working agreement and current proposal](plans/README.md) to turn the selected issue into a small, testable iteration. Keep reusable process improvements in the repository so a new host can start from the same instructions.

| GitHub label | Planning meaning |
| --- | --- |
| P0 | Active release blocker or confirmed data-loss defect. |
| P1 | Candidate for the next PI discussion. An issue can qualify on the value of its first investigation. |
| P2 | Valuable follow-on work or a bounded study. |
| P3 | Defer until demand, capacity or a product decision justifies the effort. |

Use **research** for an investigation and **observing** while awaiting a representative report. **Late 2.x** and **3.x discovery** describe when to reconsider an idea. Assign a numbered milestone when a PI commits to a release outcome. Select a bounded child story if only part of an issue fits the milestone.

## Release and engineering priorities

| When | Outcome and first useful step |
| --- | --- |
| First quick win | [Examples and documentation #197](https://github.com/rheiger/markWriter/issues/197). Index existing synthetic examples, expected behavior, Help/manual coverage and tests. Update feature descriptions and changelog entries with product changes. |
| Every release | [Package license evidence #239](https://github.com/rheiger/markWriter/issues/239) shipped with v2.28.3. Verify the full MarkWriter MIT text and third-party materials in the actual DMG, Windows installation and main DEB. |
| Next PI candidates | [Updates #125](https://github.com/rheiger/markWriter/issues/125), [PDF #41](https://github.com/rheiger/markWriter/issues/41), [language detection #44](https://github.com/rheiger/markWriter/issues/44) and [concurrent edits #199](https://github.com/rheiger/markWriter/issues/199). Begin with signed and notarized macOS distribution, a real macOS PDF from the existing fixture, a bounded unlabeled-fence preference, or a two-process recovery experiment respectively. |
| Follow-on | Study original-file autosave with concurrent edits (#167/#199). Maintain one editor-to-shell coverage matrix (#76/#77). Split layout persistence from shortcut remapping (#166). Qualify physical display removal separately from cross-window drag (#163). Start the second Linux distribution with Fedora RPM (#168). |
| Bounded investigations | Evaluate portable Markdown dialect and formatting choices (#22) and one actual graphical edit with Apply, Cancel and Undo (#19). Select one question per IP sprint or PI stretch objective from the [research parent #240](https://github.com/rheiger/markWriter/issues/240). Record the owner, time box, evidence, decision and smallest follow-up. |
| Late 2.x | Maintain searchable Help now. Revisit guided onboarding and a chaptered demo when interactions stabilize (#236/#57). Start a translation when a locale reviewer can maintain it (#60). |
| Future-cycle discovery | Keep the visualization roadmap (#182), Vega-Lite (#186), D2 (#187), WaveDrom (#188), broader PlantUML (#238) and draw.io (#5) demand-led. Evaluate collaboration (#200), plugins (#6) and other document modes (#7) during 3.x discovery. |
| Observe or retire | Await representative feedback on large Python fences (#176). The general console logging proposal (#29) was declined. A specific development-only diagnostic can be proposed when needed. Sequence, class and flat component PlantUML support fulfilled the agreed scope of #31. |

## Redistribution in release planning

For a new or upgraded dependency, identify what the published artifacts actually redistribute, including generated runtimes, embedded libraries, fonts, icons, skins and sample documents. Record exact versions and provenance, review compatibility with the project’s MIT distribution and retain applicable upstream terms. Document required attributions, notices, modifications and corresponding source. Carry unresolved licensing questions into the feasibility decision before adopting a component.

Verify the materials in each affected packaged output, including shell extensions or separately distributed helpers. Record the package identity and the offline location of the project license and third-party notices. The [PlantUML provenance record](../notices/PlantUML-1.2026.10-provenance.txt) provides an example. The [release check issue](https://github.com/rheiger/markWriter/issues/239) records the completed main-package evidence and the continuing release check.
